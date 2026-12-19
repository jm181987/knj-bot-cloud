import test from 'node:test';
import assert from 'node:assert/strict';
import {resolveManualState} from '../src/db.js';

// Regression: pausing from one surface recorded manual=true under the LID
// identity; resuming from the CRM (by phone) wrote manual=false under the
// phone JID. The old bool_or over both identity rows kept the conversation
// paused forever, so after "Reactivar IA" the bot never answered again.
// Latest explicit write across identities must win.
const pn = '59894920949@s.whatsapp.net';
const lid = '123456@lid';
const row = (contact, manual, updated_at, paused_until = null) =>
  ({contact, manual, paused_until, updated_at});

test('resume by phone clears an older pause recorded under the LID', () => {
  const rows = [
    row(lid, true, '2026-12-18T10:00:00Z'),   // operator inbox / human send
    row(pn, false, '2026-12-18T10:05:00Z')    // CRM "Reactivar IA" by phone
  ];
  assert.equal(resolveManualState(rows, Date.parse('2026-12-18T10:06:00Z')), false);
});

test('pause by phone still pauses a LID chat with an older resume', () => {
  const rows = [
    row(lid, false, '2026-12-18T10:00:00Z'),
    row(pn, true, '2026-12-18T10:05:00Z')
  ];
  assert.equal(resolveManualState(rows, Date.parse('2026-12-18T10:06:00Z')), true);
});

test('human takeover after resume pauses again; timed pause expires', () => {
  const now = Date.parse('2026-12-18T12:00:00Z');
  assert.equal(resolveManualState([
    row(pn, false, '2026-12-18T10:05:00Z'),
    row(lid, true, '2026-12-18T11:00:00Z')
  ], now), true);
  assert.equal(resolveManualState([
    row(pn, true, '2026-12-18T10:00:00Z', '2026-12-18T11:00:00Z')
  ], now), false, 'expired paused_until resumes on its own');
  assert.equal(resolveManualState([
    row(pn, true, '2026-12-18T10:00:00Z', '2026-12-18T13:00:00Z')
  ], now), true);
  assert.equal(resolveManualState([], now), false);
  assert.equal(resolveManualState(null, now), false);
});

test('pause -> human replies -> resume -> next message is AI-eligible', () => {
  // Simulate chat_modes rows as each surface writes them, resolving with the
  // same function the engine (runtimeManual) uses.
  const rows = new Map();
  let clock = Date.parse('2026-12-18T10:00:00Z');
  const write = (contact, manual) => {
    clock += 60000;
    rows.set(contact, row(contact, manual, new Date(clock).toISOString()));
  };
  const aiAnswers = () => !resolveManualState([...rows.values()], clock);

  write(pn, true);                       // CRM pauses by phone
  assert.equal(aiAnswers(), false);
  write(lid, true);                      // human replies from LID thread
  assert.equal(aiAnswers(), false);
  write(pn, false);                      // CRM reactivates by phone
  assert.equal(aiAnswers(), true, 'AI must answer the next message after resume');
});

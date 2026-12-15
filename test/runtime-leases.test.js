import test from 'node:test';
import assert from 'node:assert/strict';
import {createRuntimeLeases} from '../src/runtime-leases.js';

const fakePool = {query: async () => { throw Error('unexpected query'); }};

test('lease controller rejects invalid worker IDs and lease TTLs', () => {
  for (const workerId of ['a', '', null, 123]) assert.throws(() => createRuntimeLeases(fakePool, {workerId}), /worker ID/);
  for (const ttlMs of [0, 999, 120001, '1000', NaN]) assert.throws(() => createRuntimeLeases(fakePool, {ttlMs}), /TTL/);
  assert.notEqual(createRuntimeLeases(fakePool).workerId, createRuntimeLeases(fakePool).workerId);
});

test('lease controller rejects invalid IDs and another worker token without SQL', async () => {
  const a = createRuntimeLeases(fakePool);
  const b = createRuntimeLeases(fakePool);
  for (const id of ['', '0', '-1', '1.2', '1;SELECT', 0, 1.5, 9007199254740992, '9223372036854775808', null]) {
    await assert.rejects(a.claim(id), /Invalid runtime ID/);
  }
  const token = {botId: '1', generation: '1', workerId: a.workerId};
  await assert.rejects(b.renew(token), /does not belong/);
  await assert.rejects(b.release(token), /does not belong/);
  await assert.rejects(b.withLease(token, () => {}), /does not belong/);
});

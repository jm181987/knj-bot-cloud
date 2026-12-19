// Global AI-reactivation rule (KNJ side).
//
// 1. When an agent reactivates the AI for a conversation, the AI answers the
//    customer's pending message (not only the next one) and may then transfer
//    to the same or another ACTIVE area created for that company, >=65%,
//    naming the CRM-informed agent + area. Area validity itself lives in
//    area-routing.js (routing_areas/routing_agents per bot/company); this
//    module only decides what "pending" means so every surface (CRM API,
//    operator panel, settings, 10-minute timer) agrees.
// 2. If the customer waits >10 minutes without any reply, the AI reactivates
//    automatically and answers; the CRM may drive that timer itself through
//    the same idempotent resume endpoint, and the engine tick also scans for
//    it. Both paths claim the pending batch atomically (reply_status ->
//    'queued'), so whichever fires first answers exactly once.
//
// "Pending" = the trailing incoming batch after the last outgoing message
// (bot, human or phone/unknown: any outgoing means somebody already
// answered), whose reply was suppressed by a pause/disabled/busy state
// instead of being sent. History-sync rows, opted-out rows and rows already
// queued/processing/sent are never pending. Media placeholders without a
// caption/transcript carry no text to answer, so they are not claimed here
// (the next text message still gets the full history as context).

export const AI_REACTIVATION_TIMEOUT_MS = 10 * 60 * 1000;
// The automatic scan only revives recent pendings: on deploy (or after a long
// outage) it must not blast days-old conversations. An explicit agent/CRM
// reactivation has no age cap.
export const AI_REACTIVATION_AUTO_MAX_AGE_MS = 24 * 60 * 60 * 1000;
export const AI_REACTIVATION_REASONS = Object.freeze([
  'manual', 'timeout_10min', 'pause_expired', 'settings'
]);

// Reply statuses that mean "the customer is still waiting for an answer".
// 'error:*' is only retryable on an explicit reactivation, never by the
// automatic scan, so a failing gateway cannot loop every tick.
export const PENDING_REPLY_STATUSES = Object.freeze([
  'manual', 'bot_disabled', 'disconnected', 'busy', 'skipped',
  'gateway_disabled', 'subscription', 'changed'
]);

const MEDIA_PLACEHOLDERS = new Set([
  '[Imagen]', '[Audio]', '[Video]', '[Documento]', '[Sticker]',
  '[image]', '[audio]', '[video]', '[document]', '[media]'
]);

export function pendingBody(row) {
  const interpretation = typeof row?.interpretation === 'string'
    ? row.interpretation.trim() : '';
  const body = typeof row?.body === 'string' ? row.body.trim() : '';
  if (body && !MEDIA_PLACEHOLDERS.has(body)) return body;
  return interpretation;
}

export function isPendingReplyStatus(status, { includeErrors = false } = {}) {
  if (PENDING_REPLY_STATUSES.includes(status)) return true;
  return includeErrors && typeof status === 'string' && (status.startsWith('error') || status === 'quota');
}

// rows: merged history of every identity of the person (phone JID + LID),
// any order. Returns the trailing pending batch in chronological order
// (oldest first, capped to the most recent `maxItems`), or [] when there is
// nothing to answer: last word was outgoing, batch already answered/in
// flight, or no usable text.
export function selectPendingBatch(rows, { includeErrors = false, maxItems = 8 } = {}) {
  const list = (Array.isArray(rows) ? rows : [])
    .filter(r => r && (r.direction === 'in' || r.direction === 'out') && !r.wa_revoked_at)
    .sort((a, b) => (Number(a.id) || 0) - (Number(b.id) || 0));
  let start = list.length;
  while (start > 0 && list[start - 1].direction === 'in') start--;
  const trailing = list.slice(start);
  if (!trailing.length) return [];
  // Any trailing row already answered or in flight means this batch is (or
  // is being) handled; never answer it twice.
  if (trailing.some(r => ['queued', 'processing', 'sent'].includes(r.reply_status))) return [];
  const batch = trailing.filter(r =>
    isPendingReplyStatus(r.reply_status, { includeErrors }) && pendingBody(r));
  // A trailing row we cannot claim (history sync, opt-out, bare media) after
  // the claimable ones means the customer's latest word is not the pending
  // text; answering the older text would be out of context.
  if (!batch.length || batch.at(-1) !== trailing.at(-1)) return [];
  return batch.slice(-Math.max(1, maxItems));
}

export function pendingAgeMs(batch, now = Date.now()) {
  const first = Array.isArray(batch) ? batch[0] : null;
  const at = first?.created_at instanceof Date
    ? first.created_at.getTime() : Date.parse(first?.created_at || '');
  return Number.isFinite(at) ? Math.max(0, now - at) : null;
}

// Automatic (tick) eligibility: pending older than the 10-minute rule but
// not stale, or any age when a timed pause already expired.
export function autoResumeDue(batch, { now = Date.now(), pauseExpired = false } = {}) {
  const age = pendingAgeMs(batch, now);
  if (age === null) return false;
  if (age > AI_REACTIVATION_AUTO_MAX_AGE_MS) return false;
  return pauseExpired || age > AI_REACTIVATION_TIMEOUT_MS;
}

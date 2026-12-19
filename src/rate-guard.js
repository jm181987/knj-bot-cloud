// Shared outbound rate protection: Retry-After parsing and exponential
// backoff with full jitter. Used by every path that talks to a third party
// or to a customer CRM (AI gateway, webhook delivery, Telegram) so a 429
// from the other side slows us down instead of being retried in a storm.
//
// Rules encoded here:
// - A server-provided Retry-After (delta-seconds or HTTP-date) is a floor:
//   we never retry sooner than the other side asked.
// - Without it, delay doubles per consecutive failure (base, 2*base, ...)
//   capped, with full jitter (uniform in [cap/2, cap]) so many bots /
//   instances that failed together do not retry in lockstep.
// - Delays are always capped so a hostile or buggy Retry-After cannot park
//   a queue forever; the cap is generous (minutes), not seconds.

export function parseRetryAfterMs(value, now = Date.now()) {
  if (value === null || value === undefined) return null;
  const raw = String(value).trim();
  if (!raw) return null;
  if (/^\d+$/.test(raw)) return Number(raw) * 1000;
  const at = Date.parse(raw);
  if (Number.isFinite(at)) return Math.max(0, at - now);
  return null;
}

// Header access that works with fetch Headers and plain-object mocks.
export function retryAfterMsFromHeaders(headers, now = Date.now()) {
  if (!headers) return null;
  const value = typeof headers.get === 'function'
    ? headers.get('retry-after')
    : headers['retry-after'] ?? headers['Retry-After'];
  return parseRetryAfterMs(value, now);
}

export function backoffMs(attempt, {
  baseMs = 1000,
  capMs = 60000,
  retryAfterMs = null,
  random = Math.random
} = {}) {
  const exp = Math.min(capMs, baseMs * 2 ** Math.max(0, Math.min(20, attempt - 1)));
  // Full jitter in the upper half: at least exp/2, never synchronized.
  const jittered = exp / 2 + random() * (exp / 2);
  const floor = Number.isFinite(retryAfterMs) ? Math.max(0, retryAfterMs) : 0;
  // Retry-After is honored up to a 5-minute ceiling.
  return Math.min(300000, Math.max(jittered, floor));
}

export const sleep = ms => new Promise(resolve => {
  const timer = setTimeout(resolve, Math.max(0, ms));
  timer.unref?.();
});

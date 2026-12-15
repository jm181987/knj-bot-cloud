import {performance} from 'node:perf_hooks';

/**
 * Supervisor for a future distributed runtime. Not called by app.js.
 * run(botId, context) must synchronously disable new side effects on abort,
 * close its socket and settle only when resources are closed. It must check
 * context.assertActive() before external effects and use context.withLease()
 * for guarded DB writes. This is not an exactly-once guarantee for WhatsApp.
 */
export function createRuntimeWorker({leases, wanted, run, capacity = 10, intervalMs, onError = () => {}}) {
  if (!Number.isInteger(capacity) || capacity < 1 || capacity > 100) throw Error('Invalid worker capacity');
  const ttl = leases?.ttlMs;
  if (!Number.isInteger(ttl) || ttl < 1000 || ttl > 120000) throw Error('Invalid worker lease TTL');
  intervalMs ??= Math.floor(ttl / 4);
  if (!Number.isInteger(intervalMs) || intervalMs < 1 || intervalMs > ttl / 3) throw Error('Invalid worker interval');
  if (typeof wanted !== 'function' || typeof run !== 'function') throw Error('Worker callbacks required');

  const slots = new Map();
  const margin = Math.min(1000, Math.floor(ttl / 4));
  let closing = false, activeTick = null, interval = null, shuttingDown = null;
  const report = error => { try { onError(error); } catch {} };

  function invalidate(slot, reason) {
    clearTimeout(slot.timer);
    if (!slot.controller.signal.aborted) slot.controller.abort(Error(reason));
  }

  function setDeadline(slot, requestStarted) {
    clearTimeout(slot.timer);
    // Conservative local deadline: do not assume DB and process clocks agree.
    slot.deadline = requestStarted + ttl - margin;
    const remaining = slot.deadline - performance.now();
    if (remaining <= 0) invalidate(slot, 'lease deadline passed');
    else {
      slot.timer = setTimeout(() => invalidate(slot, 'lease deadline passed'), remaining);
      slot.timer.unref?.();
    }
  }

  function assertActive(slot) {
    if (performance.now() >= slot.deadline) invalidate(slot, 'lease deadline passed');
    if (slot.controller.signal.aborted) throw slot.controller.signal.reason;
  }

  async function release(lease) {
    try { await leases.release(lease); } catch (error) { report(error); }
  }

  function launch(botId, lease, requestStarted) {
    const slot = {lease, controller: new AbortController(), deadline: 0, timer: null};
    slots.set(botId, slot);
    setDeadline(slot, requestStarted);
    const context = Object.freeze({
      signal: slot.controller.signal,
      assertActive: () => assertActive(slot),
      async withLease(work) {
        assertActive(slot);
        try {
          const result = await leases.withLease(slot.lease, work);
          if (!result.accepted) invalidate(slot, 'ownership lost');
          assertActive(slot);
          return result.value;
        } catch (error) {
          invalidate(slot, 'guarded work failed');
          throw error;
        }
      }
    });
    slot.finished = (async () => {
      let safeToRelease = false;
      try {
        // Defer execution so slot.finished is initialized even on synchronous failure.
        await Promise.resolve();
        if (!slot.controller.signal.aborted) await run(botId, context);
        safeToRelease = true;
      } catch (error) {
        // A rejected run does not prove that its socket has been closed.
        // Do not release early: another worker must wait for the existing TTL.
        report(error);
      } finally {
        invalidate(slot, 'worker run ended');
        if (safeToRelease) await release(slot.lease);
        if (slots.get(botId) === slot) slots.delete(botId);
      }
    })();
  }

  async function reconcile() {
    if (closing) return;
    try {
      const rows = await wanted();
      const ids = [...new Set(rows.map(row => String(row.id)))];
      const desired = new Set(ids);
      for (const [id, slot] of slots) {
        if (!desired.has(id)) { invalidate(slot, 'bot no longer eligible'); continue; }
        if (slot.controller.signal.aborted) continue;
        const started = performance.now();
        if (started >= slot.deadline) { invalidate(slot, 'lease deadline passed'); continue; }
        const renewed = await leases.renew(slot.lease);
        if (!renewed) { invalidate(slot, 'ownership lost'); continue; }
        // A timer or shutdown may have invalidated us while the query ran.
        if (slot.controller.signal.aborted || slots.get(id) !== slot) continue;
        slot.lease = renewed;
        setDeadline(slot, started);
      }
      for (const id of ids) {
        if (closing || slots.size >= capacity) break;
        if (slots.has(id)) continue;
        const started = performance.now();
        const lease = await leases.claim(id);
        if (!lease) continue;
        if (closing) { await release(lease); break; }
        launch(id, lease, started);
      }
    } catch (error) {
      // Fail closed across all bots, including those not yet renewed this tick.
      for (const slot of slots.values()) invalidate(slot, 'coordination failed');
      throw error;
    }
  }

  function tick() {
    if (closing) return Promise.resolve();
    if (!activeTick) {
      activeTick = reconcile().finally(() => { activeTick = null; });
    }
    return activeTick;
  }
  return {
    tick,
    start() {
      if (closing) throw Error('Worker already shut down');
      if (!interval) {
        interval = setInterval(() => { void tick().catch(report); }, intervalMs);
        interval.unref?.();
      }
      return tick();
    },
    activeIds() {
      return [...slots].filter(([,slot]) => !slot.controller.signal.aborted && performance.now() < slot.deadline).map(([id]) => id);
    },
    shutdown() {
      if (!shuttingDown) {
        closing = true;
        clearInterval(interval);
        for (const slot of slots.values()) invalidate(slot, 'worker shutting down');
        shuttingDown = (async () => {
          await activeTick?.catch(report);
          await Promise.all([...slots.values()].map(slot => slot.finished));
        })();
      }
      return shuttingDown;
    }
  };
}

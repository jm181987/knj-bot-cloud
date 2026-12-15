import test from 'node:test';
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {createRuntimeWorker} from '../src/runtime-worker.js';

function fakeBroker(ttlMs = 1000) {
  const held = new Map(), generations = new Map();
  function worker(workerId) {
    const valid = lease => held.get(lease.botId) === lease;
    return {
      ttlMs,
      async claim(botId) {
        if (held.has(botId)) return null;
        const generation = (generations.get(botId) || 0) + 1;
        generations.set(botId,generation);
        const lease = {botId,workerId,generation};
        held.set(botId,lease); return lease;
      },
      async renew(lease) { return valid(lease) ? lease : null; },
      async release(lease) { if (!valid(lease)) return false; held.delete(lease.botId); return true; },
      async withLease(lease, work) { return valid(lease) ? {accepted:true,value:await work()} : {accepted:false}; }
    };
  }
  return {held,worker};
}

function runHarness() {
  const active = new Map(), events = [];
  const run = label => (id,context) => {
    context.assertActive();
    assert.ok(!active.has(id),'a bot must not start twice');
    active.set(id,context);
    events.push(['start',label,id]);
    return new Promise(resolve => {
      context.signal.addEventListener('abort',() => {
        active.delete(id); events.push(['stop',label,id]); resolve();
      },{once:true});
    });
  };
  return {run, active, events};
}

test('two supervisors divide capacity and transfer an assignment only after stopping', async () => {
  const broker = fakeBroker(), harness = runHarness();
  const wanted = async () => [{id:1},{id:2},{id:3},{id:4}];
  const a = createRuntimeWorker({leases:broker.worker('a'),wanted,run:harness.run('a'),capacity:2});
  const b = createRuntimeWorker({leases:broker.worker('b'),wanted,run:harness.run('b'),capacity:3});
  try {
    await Promise.all([a.tick(),a.tick(),b.tick()]);
    assert.equal(harness.active.size,4);
    assert.ok(a.activeIds().length<=2);
    const owned = a.activeIds();
    await a.shutdown();
    assert.ok(owned.every(id => !harness.active.has(id)));
    await b.tick();
    assert.equal(b.activeIds().length,3);
    assert.ok(harness.events.some(e=>e[0]==='stop'&&e[1]==='a'));
  } finally { await Promise.all([a.shutdown(),b.shutdown()]); }
  assert.equal(broker.held.size,0);
});

test('failed heartbeat aborts all work and blocks guarded actions', async () => {
  const broker = fakeBroker(), harness = runHarness(), leases = broker.worker('a');
  const worker = createRuntimeWorker({leases,wanted:async()=>[{id:1},{id:2}],run:harness.run('a')});
  try {
    await worker.tick();
    const first = harness.active.get('1'), second = harness.active.get('2');
    assert.equal(await first.withLease(async()=>42),42);
    leases.renew = async () => {throw Error('database unavailable');};
    await assert.rejects(worker.tick(),/database unavailable/);
    assert.ok(first.signal.aborted && second.signal.aborted);
    assert.deepEqual(worker.activeIds(),[]);
    assert.throws(()=>first.assertActive(),/coordination failed/);
    await assert.rejects(first.withLease(()=>assert.fail('stale work executed')),/coordination failed/);
  } finally { await worker.shutdown(); }
});

test('loss of ownership invalidates the individual bot without stopping another', async () => {
  const broker = fakeBroker(), harness = runHarness(), leases = broker.worker('a');
  const worker = createRuntimeWorker({leases,wanted:async()=>[{id:1},{id:2}],run:harness.run('a')});
  try {
    await worker.tick();
    const old = harness.active.get('1');
    broker.held.set('1',{botId:'1',workerId:'other',generation:2});
    await worker.tick();
    assert.ok(old.signal.aborted);
    assert.deepEqual(worker.activeIds(),['2']);
    assert.ok(harness.active.has('2'));
    assert.equal(broker.held.get('1').workerId,'other');
  } finally { await worker.shutdown(); }
});

test('local deadline aborts work without waiting for the next reconciliation', async () => {
  const broker = fakeBroker(), harness = runHarness();
  const worker = createRuntimeWorker({leases:broker.worker('a'),wanted:async()=>[{id:1}],run:harness.run('a')});
  try {
    await worker.tick();
    const context = harness.active.get('1');
    await delay(900);
    assert.ok(context.signal.aborted);
    assert.throws(()=>context.assertActive(),/deadline/);
    assert.deepEqual(worker.activeIds(),[]);
  } finally { await worker.shutdown(); }
});

test('a failed run does not release ownership prematurely', async () => {
  const broker = fakeBroker(), leases = broker.worker('a');
  const errors = [];
  const worker = createRuntimeWorker({leases,wanted:async()=>[{id:1}],run:async()=>{throw Error('socket shutdown uncertain');},onError:error=>errors.push(error.message)});
  try {
    await worker.tick();
    await delay(0);
    assert.equal(broker.held.get('1')?.workerId,'a');
    assert.deepEqual(worker.activeIds(),[]);
    assert.deepEqual(errors,['socket shutdown uncertain']);
  } finally { await worker.shutdown(); }
});

test('shutdown during a claim does not start a bot or leave its lease held', async () => {
  const broker = fakeBroker(), underlying = broker.worker('a');
  let unblock, entered;
  const waitForClaim = new Promise(resolve => {entered=resolve;});
  const gate = new Promise(resolve => {unblock=resolve;});
  const leases = {...underlying,async claim(id){entered(); await gate; return underlying.claim(id);}};
  const worker = createRuntimeWorker({leases,wanted:async()=>[{id:1}],run:()=>assert.fail('started during shutdown')});
  const tick = worker.tick();
  await waitForClaim;
  const stop = worker.shutdown();
  unblock();
  await Promise.all([tick,stop]);
  assert.equal(broker.held.size,0);
  assert.deepEqual(worker.activeIds(),[]);
});

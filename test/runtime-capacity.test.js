import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {runtimeCapacity} from '../src/runtime-capacity.js';
import {createMultiBot} from '../src/multibot.js';

test('capacity is backward compatible and bounded', () => {
  for (const value of [undefined, null, '', ' ', 0, -1, '0', 101, '1000', '10.5', '1e2', 'bad', Infinity, true, {}]) {
    assert.equal(runtimeCapacity(value), 10, String(value));
  }
  for (const value of [1, 10, 11, 50, 100]) {
    assert.equal(runtimeCapacity(value), value);
    assert.equal(runtimeCapacity(String(value)), value);
  }
  const warnings = [];
  assert.equal(runtimeCapacity('bad', {warn: message => warnings.push(message)}), 10);
  assert.equal(warnings.length, 1);
});

function fakeRuntime(max) {
  const wanted = Array.from({length: 13}, (_, i) => i + 1);
  const sockets = [];
  const statuses = new Map();
  const credentials = new Map();
  const db = {
    runtimeWanted: async () => wanted.map(id => ({id})),
    runtimeSecret: async (id, label) => credentials.get(id + ':' + label),
    runtimeSecrets: async (id, changes) => {
      for (const change of changes) {
        credentials.set(id + ':' + change.label, change.value);
      }
    },
    runtimeStatus: async (id, status) => statuses.set(String(id), status),
    runtimeDesired: async (id, desired) => {
      assert.equal(desired, false);
      wanted.splice(wanted.indexOf(Number(id)), 1);
    }
  };
  const lib = {
    BufferJSON: {replacer: (k, v) => v, reviver: (k, v) => v},
    initAuthCreds: () => ({registered: false}),
    makeWASocket: opts => {
      const socket = {ev: new EventEmitter(), opts, ended: false, end() { this.ended = true; }};
      sockets.push(socket);
      return socket;
    }
  };
  const bot = createMultiBot({db, key: 'a'.repeat(64), load: async () => lib, max});
  return {bot, sockets, statuses, credentials};
}

test('runtime without configuration still admits ten sessions', async () => {
  const {bot, sockets, statuses} = fakeRuntime();
  await bot.tick();
  assert.equal(sockets.length, 10);
  assert.equal(statuses.get('11'), 'capacity_wait');
});

test('runtime can admit more than ten sessions with explicit capacity and reuses a free slot', async () => {
  const {bot, sockets, statuses, credentials} = fakeRuntime('12');
  await bot.tick();
  assert.equal(sockets.length, 12);
  assert.equal(statuses.get('13'), 'capacity_wait');
  const original = sockets.slice();
  const saved = credentials.get('1:creds');
  await bot.tick();
  assert.equal(sockets.length, 12, 'reconciliation must not duplicate active sockets');
  await bot.action(1, 'stop');
  await bot.tick();
  assert.equal(sockets.length, 13);
  assert.equal(original[0].ended, true);
  assert.ok(original.slice(1).every(socket => !socket.ended), 'other sessions stay live');
  assert.equal(statuses.get('13'), 'starting');
  assert.equal(credentials.get('1:creds'), saved, 'stopping must preserve encrypted credentials');
});

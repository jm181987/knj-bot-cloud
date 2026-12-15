import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';
import pg from 'pg';
import {createDatabase} from '../src/db.js';
import {createMultiBot, vault} from '../src/multibot.js';

const url = process.env.KNJ_TEST_DB_URL;
if (process.env.KNJ_REQUIRE_TEST_DB === '1' && !url) throw Error('KNJ_TEST_DB_URL is required for the integration job');
const key = 'a'.repeat(64); // Fake test key; never a production credential.
const contact = '59800000000@s.whatsapp.net';

async function eventually(check) {
  const deadline = Date.now() + 5000;
  while (!(await check())) {
    if (Date.now() >= deadline) throw Error('Timed out waiting for runtime state');
    await delay(25);
  }
}

test('runtime capacity, recovery, isolation and quotas with PostgreSQL', {
  skip: !url,
  timeout: 60000
}, async () => {
  // This suite initializes tables and changes fixtures. Refuse any non-local or reused DB.
  const parsed = new URL(url);
  assert.equal(parsed.protocol, 'postgresql:');
  assert.equal(parsed.hostname, '127.0.0.1');
  assert.equal(parsed.pathname, '/knj_runtime_test');
  assert.equal(parsed.username, 'knj_test');
  assert.equal(parsed.search, '');
  assert.ok(process.env.DATABASE_CA_BASE64, 'A trusted test CA must be supplied');
  assert.equal(process.env.DATABASE_TLS_MODE, 'verify-full');
  const probe = new pg.Client({
    connectionString: url,
    ssl: {rejectUnauthorized: true, ca: Buffer.from(process.env.DATABASE_CA_BASE64, 'base64').toString('utf8')}
  });
  await probe.connect();
  try {
    const {rows} = await probe.query("SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema='public'");
    assert.equal(rows[0].n, 0, 'Use a fresh disposable test database, never production');
    const ssl = await probe.query('SELECT ssl FROM pg_stat_ssl WHERE pid=pg_backend_pid()');
    assert.equal(ssl.rows[0].ssl, true);
  } finally {
    await probe.end();
  }

  const db = createDatabase(url);
  const ids = [];
  const sockets = [];
  let sequence = 0;
  const lib = {
    BufferJSON: {replacer: (k, v) => v, reviver: (k, v) => v},
    initAuthCreds: () => ({sequence: ++sequence, registered: false}),
    makeWASocket: opts => {
      const socket = {opts, ev: new EventEmitter(), ended: false, end() { this.ended = true; }};
      sockets.push(socket);
      return socket;
    }
  };
  const bot = createMultiBot({db, key, load: async () => lib, max: 12});
  try {
    await db.initAdvanced();
    await db.initRuntime();
    await db.initRuntimeInbox();
    await db.initTenantWorkspace();
    await db.initTenantNames();
    await db.initTenantMedia();
    await db.initConversationEnhancements();
    // Two or more distinct companies; same external ID/contact in two tenants.
    for (let i = 1; i <= 13; i++) {
      const created = await db.manualActivate({
        name: 'Test company ' + i, slug: 'test-company-' + i, plan: 'test',
        currency: 'UYU', fee: 0, email: 'test' + i + '@example.invalid',
        bot: {name: 'Test bot ' + i, limit: 2, users: 1, expires: null}
      }, 'test-token-' + i);
      ids.push(created.bot);
      await db.runtimeDesired(created.bot, true);
    }

    await bot.tick();
    assert.equal(sockets.length, 12);
    assert.equal((await db.runtimeConfig(ids[12])).runtime_status, 'capacity_wait');
    const active = sockets.slice();
    await bot.tick();
    assert.equal(sockets.length, 12);

    // Pairing and restart persist encrypted creds in the actual DB.
    active[0].ev.emit('connection.update', {qr: 'fake-qr'});
    await eventually(async () => (await bot.view(ids[0])).qr === 'fake-qr');
    active[0].opts.auth.creds.registered = true;
    active[0].ev.emit('creds.update', {});
    await eventually(async () => {
      const value = await db.runtimeSecret(ids[0], 'creds');
      return value && JSON.parse(vault(key, ids[0]).open(value, 'creds')).registered;
    });
    const encrypted = await db.runtimeSecret(ids[0], 'creds');
    assert.throws(() => vault(key, ids[1]).open(encrypted, 'creds'));
    active[0].ev.emit('connection.update', {connection: 'close', lastDisconnect: {error: {output: {statusCode: 515}}}});
    await eventually(async () => (await db.runtimeConfig(ids[0])).runtime_status === 'pairing_restart');
    await bot.tick();
    assert.equal(sockets.length, 13);
    assert.equal(sockets[12].opts.auth.creds.registered, true);
    assert.equal(sockets[12].opts.auth.creds.sequence, active[0].opts.auth.creds.sequence);

    // Shared DB, distinct tenants and duplicate delivery protection.
    assert.equal(await db.runtimeMessage(ids[0], contact, 'same-event', 'in', 'company one'), true);
    assert.equal(await db.runtimeMessage(ids[0], contact, 'same-event', 'in', 'duplicate'), false);
    assert.equal(await db.runtimeMessage(ids[1], contact, 'same-event', 'in', 'company two'), true);
    assert.deepEqual((await db.runtimeChat(ids[0], contact)).map(m => m.body), ['company one']);
    assert.deepEqual((await db.runtimeChat(ids[1], contact)).map(m => m.body), ['company two']);
    await db.runtimeSetManual(ids[0], contact, true);
    assert.equal(await db.runtimeManual(ids[0], contact), true);
    assert.equal(await db.runtimeManual(ids[1], contact), false);
    const reservations = await Promise.all(Array.from({length: 5}, () => db.runtimeReserve(ids[0])));
    assert.equal(reservations.filter(Boolean).length, 2);
    assert.equal(await db.runtimeReserve(ids[1]), true);

    // Releasing a slot does not reset credentials, messages or other bots.
    const saved = await db.runtimeSecret(ids[0], 'creds');
    await bot.action(ids[0], 'stop');
    await bot.tick();
    assert.equal(sockets.length, 14);
    assert.equal((await db.runtimeConfig(ids[12])).runtime_status, 'starting');
    assert.ok(active.slice(1).every(s => !s.ended));
    assert.equal(await db.runtimeSecret(ids[0], 'creds'), saved);
    assert.equal((await db.runtimeHistory(ids[0])).length, 1);
  } finally {
    for (const id of ids) await bot.action(id, 'stop').catch(() => {});
    await db.close();
  }
});

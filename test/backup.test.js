import test from 'node:test';
import assert from 'node:assert/strict';
import { vault, createAuthStore } from '../src/multibot.js';
import {
  assertRestoreAllowed, backupManifest, parseSecrets, pgDumpArgs, pgEnv,
  pgRestoreArgs, restoreSecrets, sameDatabase, serializeSecrets,
  verifyEncryptedCreds, verifyManifest,
} from '../src/backup.js';

// Fixture: base de test en memoria, nunca produccion ni credenciales reales.
// Clave de prueba (64 hex) y credenciales inventadas de un bot ficticio.
const MASTER = 'b'.repeat(64);
const lib = {
  BufferJSON: { replacer: (k, v) => v, reviver: (k, v) => v },
  initAuthCreds: () => ({ registered: false, me: null }),
  proto: {},
};
function fakeDb() {
  const rows = new Map();
  return {
    rows,
    runtimeSecret: async (id, label) => rows.get(id + '\n' + label),
    runtimeSecrets: async (id, changes) => {
      for (const v of changes) {
        if (v.value === null) rows.delete(id + '\n' + v.label);
        else rows.set(id + '\n' + v.label, v.value);
      }
    },
    exportRows: () => [...rows.entries()].map(([k, value]) => {
      const [bot_id, label] = k.split('\n');
      return { bot_id: Number(bot_id), label, value };
    }),
  };
}

test('backup: las credenciales cifradas restauran y descifran (round-trip completo)', async () => {
  // 1) Bot ficticio 7 con sesion "vinculada" en la base de origen.
  const origen = fakeDb();
  const store1 = createAuthStore(origen, 7, lib, vault(MASTER, 7));
  const first = await store1();
  first.state.creds.registered = true;
  first.state.creds.me = { id: '59899000000:1@s.whatsapp.net' };
  await first.saveCreds();
  await first.state.keys.set({ session: { '59899000001': { x: 1 } } });

  // 2) Backup logico de sesiones -> archivo -> parseo.
  const archivo = serializeSecrets(origen.exportRows(), '2026-12-20T00:00:00.000Z');
  assert.ok(!archivo.includes('59899000000'), 'el export no debe contener la credencial en claro');
  const rows = parseSecrets(archivo);
  assert.equal(rows.length, 2);

  // 3) Restore en una base de test vacia y distinta.
  const destino = fakeDb();
  const count = await restoreSecrets(rows, async (botId, label, value) =>
    destino.runtimeSecrets(botId, [{ label, value }]));
  assert.equal(count, 2);

  // 4) La sesion restaurada se lee igual que la original.
  const store2 = createAuthStore(destino, 7, lib, vault(MASTER, 7));
  const restored = await store2();
  assert.equal(restored.state.creds.registered, true);
  assert.deepEqual(restored.state.creds.me, { id: '59899000000:1@s.whatsapp.net' });
  assert.deepEqual(await restored.state.keys.get('session', ['59899000001']), { '59899000001': { x: 1 } });

  // 5) verify-secrets: descifra con la clave correcta, falla con otra.
  assert.deepEqual(verifyEncryptedCreds(rows, MASTER, vault), { total: 1, ok: 1, failed: [] });
  assert.deepEqual(verifyEncryptedCreds(rows, 'c'.repeat(64), vault), { total: 1, ok: 0, failed: [7] });
});

test('backup: parseSecrets rechaza formato ajeno, duplicados y filas invalidas', () => {
  assert.throws(() => parseSecrets('no json'), /invalido/);
  assert.throws(() => parseSecrets('{"format":"otro","rows":[]}'), /formato/);
  const dup = serializeSecrets([{ bot_id: 1, label: 'creds', value: 'x' }]);
  const parsed = JSON.parse(dup); parsed.rows.push({ bot_id: 1, label: 'creds', value: 'y' });
  assert.throws(() => parseSecrets(JSON.stringify(parsed)), /duplicada/);
  assert.throws(() => serializeSecrets([{ bot_id: 'x', label: 'creds', value: 'v' }]), /invalida/);
});

test('backup: manifiesto sha256 detecta un dump corrupto o truncado', () => {
  const data = Buffer.from('dump-de-prueba');
  const manifest = backupManifest({ file: 'x.dump', data });
  assert.equal(verifyManifest(manifest, data), true);
  assert.throws(() => verifyManifest(manifest, Buffer.from('dump-de-pruebX')), /sha256/);
  assert.throws(() => verifyManifest(manifest, data.subarray(0, 4)), /sha256/);
});

test('backup: restore se niega a pisar la base de origen sin opt-in explicito', () => {
  const prod = 'postgres://knj:secreto@db.interna:5432/knj_prod';
  const test_ = 'postgres://knj:secreto@db.interna:5432/knj_restore_test';
  assert.equal(sameDatabase(prod, prod), true);
  assert.equal(sameDatabase(prod, test_), false);
  assert.throws(() => assertRestoreAllowed({ sourceUrl: prod, targetUrl: prod }), /misma base/);
  assert.throws(() => assertRestoreAllowed({ sourceUrl: prod }), /--target-url/);
  assert.doesNotThrow(() => assertRestoreAllowed({ sourceUrl: prod, targetUrl: test_ }));
  assert.doesNotThrow(() => assertRestoreAllowed({ sourceUrl: prod, targetUrl: prod, allowSameTarget: true }));
});

test('backup: la contrasena va por entorno, nunca en los argumentos de pg_dump/pg_restore', () => {
  const url = 'postgres://knj:secreto@db.interna:5433/knj_prod?sslmode=require';
  const env = pgEnv(url, {});
  assert.equal(env.PGPASSWORD, 'secreto');
  assert.equal(env.PGHOST, 'db.interna');
  assert.equal(env.PGPORT, '5433');
  assert.equal(env.PGDATABASE, 'knj_prod');
  assert.equal(env.PGSSLMODE, 'require');
  assert.ok(!pgDumpArgs('x.dump').join(' ').includes('secreto'));
  assert.ok(!pgRestoreArgs('x.dump').join(' ').includes('secreto'));
  assert.deepEqual(pgDumpArgs('x.dump').slice(0, 1), ['-Fc']);
});

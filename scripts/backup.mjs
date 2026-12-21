#!/usr/bin/env node
// Backup / restore de la base y de las sesiones cifradas de WhatsApp.
// Procedimiento completo: docs/backup-restore.md
//
//   node scripts/backup.mjs backup         --out knj-2026-12-20.dump
//   node scripts/backup.mjs restore        --in knj-2026-12-20.dump --target-url postgres://.../knj_restore_test
//   node scripts/backup.mjs export-secrets --out sesiones.json
//   node scripts/backup.mjs import-secrets --in sesiones.json --target-url postgres://.../knj_restore_test
//   node scripts/backup.mjs verify-secrets [--target-url postgres://.../knj_restore_test]
//
// Origen: DATABASE_URL del entorno. Destino de restore/import: siempre
// explicito con --target-url y distinto del origen salvo --allow-same-target.
// Nunca imprime URLs, contrasenas ni valores cifrados/descifrados.
import { spawn } from 'node:child_process';
import { chmod, readFile, writeFile } from 'node:fs/promises';
import {
  assertRestoreAllowed, backupManifest, parseSecrets, pgDumpArgs, pgEnv,
  pgRestoreArgs, restoreSecrets, serializeSecrets, verifyEncryptedCreds, verifyManifest,
} from '../src/backup.js';

const args = process.argv.slice(2);
const command = args[0];
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const flag = (name) => args.includes(name);
const sourceUrl = process.env.DATABASE_URL || '';
const targetUrl = opt('--target-url') || '';

function run(cmd, cmdArgs, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, cmdArgs, { env, stdio: ['ignore', 'inherit', 'inherit'] });
    child.on('error', (e) => reject(Error(e.code === 'ENOENT'
      ? cmd + ' no esta instalado aqui. Ejecutalo donde haya cliente PostgreSQL de version >= a la del servidor (p. ej. el contenedor de Postgres en Coolify); ver docs/backup-restore.md'
      : cmd + ' fallo: ' + (e.code || e.name))));
    child.on('close', (code) => code === 0 ? resolve() : reject(Error(cmd + ' salio con codigo ' + code)));
  });
}

async function withDb(url, fn) {
  const { default: pg } = await import('pg');
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try { return await fn(client); } finally { await client.end().catch(() => {}); }
}

async function main() {
  if (command === 'backup') {
    const out = opt('--out');
    if (!out) throw Error('Falta --out <archivo.dump>');
    if (!sourceUrl) throw Error('Falta DATABASE_URL en el entorno');
    await run('pg_dump', pgDumpArgs(out), pgEnv(sourceUrl));
    const data = await readFile(out);
    await writeFile(out + '.manifest.json', JSON.stringify(backupManifest({ file: out, data }), null, 2) + '\n', { mode: 0o600 });
    await chmod(out, 0o600).catch(() => {});
    console.log('Backup OK:', out, '(' + data.length + ' bytes) + manifiesto sha256. Guardalo fuera del servidor junto a MASTER_ENCRYPTION_KEY (aparte).');
  } else if (command === 'restore') {
    const input = opt('--in');
    if (!input) throw Error('Falta --in <archivo.dump>');
    assertRestoreAllowed({ sourceUrl, targetUrl, allowSameTarget: flag('--allow-same-target') });
    const data = await readFile(input);
    try {
      const manifest = JSON.parse(await readFile(input + '.manifest.json', 'utf8'));
      verifyManifest(manifest, data);
      console.log('Manifiesto verificado (sha256 OK).');
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
      console.warn('Aviso: sin manifiesto .manifest.json, no se pudo verificar integridad.');
    }
    await run('pg_restore', pgRestoreArgs(input), pgEnv(targetUrl));
    console.log('Restore OK en la base destino. Siguiente paso: verify-secrets contra esa base (sin arrancar bots duplicados).');
  } else if (command === 'export-secrets') {
    const out = opt('--out');
    if (!out) throw Error('Falta --out <archivo.json>');
    if (!sourceUrl) throw Error('Falta DATABASE_URL en el entorno');
    const rows = await withDb(sourceUrl, async (c) =>
      (await c.query('SELECT bot_id, label, value FROM public.knj_runtime_secrets ORDER BY bot_id, label')).rows);
    await writeFile(out, serializeSecrets(rows), { mode: 0o600 });
    console.log('Sesiones cifradas exportadas:', rows.length, 'filas. Archivo secreto: con MASTER_ENCRYPTION_KEY equivale a las sesiones.');
  } else if (command === 'import-secrets') {
    const input = opt('--in');
    if (!input) throw Error('Falta --in <archivo.json>');
    assertRestoreAllowed({ sourceUrl, targetUrl, allowSameTarget: flag('--allow-same-target') });
    const rows = parseSecrets(await readFile(input, 'utf8'));
    const count = await withDb(targetUrl, async (c) => {
      await c.query('BEGIN');
      try {
        const n = await restoreSecrets(rows, (botId, label, value) =>
          c.query('INSERT INTO public.knj_runtime_secrets(bot_id,label,value) VALUES($1,$2,$3) ON CONFLICT(bot_id,label) DO UPDATE SET value=excluded.value', [botId, label, value]));
        await c.query('COMMIT');
        return n;
      } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; }
    });
    console.log('Sesiones importadas:', count, 'filas. Verifica con verify-secrets.');
  } else if (command === 'verify-secrets') {
    const url = targetUrl || sourceUrl;
    if (!url) throw Error('Falta --target-url o DATABASE_URL');
    const masterKey = process.env.MASTER_ENCRYPTION_KEY || '';
    if (!/^[a-f0-9]{64}$/i.test(masterKey)) throw Error('Falta MASTER_ENCRYPTION_KEY valida (64 hex) en el entorno');
    const { vault } = await import('../src/multibot.js');
    const rows = await withDb(url, async (c) =>
      (await c.query("SELECT bot_id, label, value FROM public.knj_runtime_secrets WHERE label='creds' ORDER BY bot_id")).rows);
    const result = verifyEncryptedCreds(rows, masterKey, vault);
    console.log('Credenciales cifradas que descifran con la clave actual:', result.ok + '/' + result.total);
    if (result.total === 0) { console.error('No hay credenciales (label=creds) en esa base: restore incompleto o base equivocada.'); process.exitCode = 1; }
    if (result.failed.length) { console.error('No descifran (bot_id):', result.failed.join(', '), '- clave distinta o datos corruptos.'); process.exitCode = 1; }
  } else {
    console.error('Uso: node scripts/backup.mjs <backup|restore|export-secrets|import-secrets|verify-secrets> [opciones]  (ver docs/backup-restore.md)');
    process.exitCode = 2;
  }
}

main().catch((e) => { console.error('Error:', e.message); process.exitCode = 1; });

// Logica pura de backup/restore (ver docs/backup-restore.md y scripts/backup.mjs).
//
// Hecho clave: las sesiones de WhatsApp NO son archivos. Las credenciales y
// claves de Baileys viven cifradas con AES-256-GCM en la tabla
// public.knj_runtime_secrets (bot_id, label, value), con clave derivada de
// MASTER_ENCRYPTION_KEY + bot_id (ver vault() en src/multibot.js). Por eso un
// backup util = dump de PostgreSQL + MASTER_ENCRYPTION_KEY guardada APARTE
// (fuera de la base). Sin esa clave, el dump no restaura ninguna sesion.
import { createHash } from 'node:crypto';

export function parseDatabaseUrl(raw) {
  let url;
  try { url = new URL(String(raw || '')); } catch { throw Error('DATABASE_URL invalida'); }
  if (!/^postgres(ql)?:$/.test(url.protocol)) throw Error('DATABASE_URL debe ser postgres://');
  const database = decodeURIComponent(url.pathname.replace(/^\//, ''));
  if (!url.hostname || !database) throw Error('DATABASE_URL incompleta (falta host o base)');
  return {
    host: url.hostname,
    port: url.port || '5432',
    user: decodeURIComponent(url.username || ''),
    password: decodeURIComponent(url.password || ''),
    database,
    sslmode: url.searchParams.get('sslmode') || '',
  };
}

// La contrasena va por entorno (PGPASSWORD), nunca en argv: los argumentos
// son visibles en `ps` para cualquier usuario del host.
export function pgEnv(rawUrl, baseEnv = process.env) {
  const c = parseDatabaseUrl(rawUrl);
  const env = {
    ...baseEnv,
    PGHOST: c.host,
    PGPORT: c.port,
    PGDATABASE: c.database,
    PGUSER: c.user,
    PGPASSWORD: c.password,
  };
  if (c.sslmode) env.PGSSLMODE = c.sslmode;
  return env;
}

export function pgDumpArgs(file) {
  // Formato custom (-Fc): comprimido y restaurable selectivamente con pg_restore.
  return ['-Fc', '--no-owner', '--no-privileges', '-f', file];
}

export function pgRestoreArgs(file) {
  // --clean --if-exists permite restaurar sobre una base de prueba ya creada
  // (vacia o con un restore anterior) sin errores por objetos existentes.
  return ['--clean', '--if-exists', '--no-owner', '--no-privileges', '--exit-on-error', file];
}

export function sameDatabase(a, b) {
  if (!a || !b) return false;
  const x = parseDatabaseUrl(a), y = parseDatabaseUrl(b);
  return x.host === y.host && x.port === y.port && x.database === y.database;
}

// Freno anti-desastre: restaurar sobre la misma base de origen (produccion)
// exige opt-in explicito. El flujo normal de prueba restaura en OTRA base.
export function assertRestoreAllowed({ sourceUrl, targetUrl, allowSameTarget = false } = {}) {
  if (!targetUrl) throw Error('Falta la base destino (--target-url): nunca se restaura sobre DATABASE_URL por defecto');
  parseDatabaseUrl(targetUrl);
  if (sourceUrl && sameDatabase(sourceUrl, targetUrl) && !allowSameTarget) {
    throw Error('El destino es la misma base que DATABASE_URL (produccion). Para una prueba usa otra base; si de verdad quieres pisarla, agrega --allow-same-target');
  }
}

export function sha256Hex(data) {
  return createHash('sha256').update(data).digest('hex');
}

export function backupManifest({ file, data, createdAt = new Date().toISOString() }) {
  return { format: 'knj-db-backup', version: 1, file, created_at: createdAt, bytes: data.length, sha256: sha256Hex(data) };
}

export function verifyManifest(manifest, data) {
  if (!manifest || manifest.format !== 'knj-db-backup') throw Error('Manifiesto de backup invalido');
  if (manifest.bytes !== data.length || manifest.sha256 !== sha256Hex(data)) {
    throw Error('El backup no coincide con su manifiesto (sha256/tamano): archivo corrupto o truncado, no restaurar');
  }
  return true;
}

// Export logico de las sesiones cifradas (complemento del dump completo).
// Los valores siguen cifrados, pero el archivo + MASTER_ENCRYPTION_KEY =
// sesiones de WhatsApp: tratarlo como secreto, nunca commitearlo.
export function serializeSecrets(rows, createdAt = new Date().toISOString()) {
  const clean = rows.map((r) => {
    const bot_id = Number(r.bot_id), label = String(r.label || ''), value = String(r.value || '');
    if (!Number.isSafeInteger(bot_id) || !label || !value) throw Error('Fila de knj_runtime_secrets invalida');
    return { bot_id, label, value };
  }).sort((a, b) => a.bot_id - b.bot_id || a.label.localeCompare(b.label));
  return JSON.stringify({ format: 'knj-runtime-secrets', version: 1, created_at: createdAt, rows: clean }, null, 2) + '\n';
}

export function parseSecrets(text) {
  let data;
  try { data = JSON.parse(String(text)); } catch { throw Error('Archivo de sesiones invalido (no es JSON)'); }
  if (!data || data.format !== 'knj-runtime-secrets' || !Array.isArray(data.rows)) {
    throw Error('Archivo de sesiones invalido (formato no reconocido)');
  }
  const seen = new Set();
  return data.rows.map((r) => {
    const bot_id = Number(r?.bot_id), label = String(r?.label || ''), value = String(r?.value || '');
    if (!Number.isSafeInteger(bot_id) || !label || !value) throw Error('Fila de sesiones invalida');
    const key = bot_id + '\n' + label;
    if (seen.has(key)) throw Error('Fila de sesiones duplicada para bot ' + bot_id);
    seen.add(key);
    return { bot_id, label, value };
  });
}

// upsert(botId, label, value): en produccion es un INSERT ... ON CONFLICT
// dentro de una transaccion; en tests, un Map. Los bot_id deben existir en
// knj_managed_bots (FK): importar sesiones exige la base ya restaurada.
export async function restoreSecrets(rows, upsert) {
  let count = 0;
  for (const r of rows) { await upsert(r.bot_id, r.label, r.value); count++; }
  return count;
}

// Prueba de que las credenciales cifradas restauradas descifran con la
// MASTER_ENCRYPTION_KEY actual, sin imprimir ningun valor. vaultFn es
// vault() de src/multibot.js (inyectado para no acoplar este modulo).
export function verifyEncryptedCreds(rows, masterKey, vaultFn) {
  const creds = rows.filter((r) => r.label === 'creds');
  const failed = [];
  for (const r of creds) {
    try { vaultFn(masterKey, r.bot_id).open(r.value, 'creds'); }
    catch { failed.push(Number(r.bot_id)); }
  }
  return { total: creds.length, ok: creds.length - failed.length, failed };
}

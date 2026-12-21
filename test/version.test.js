import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolveCommit, versionInfo } from '../src/version.js';

const SHA = 'a3c2ef0123456789abcdef0123456789abcdef01';

test('version: usa SOURCE_COMMIT de Coolify cuando es un SHA valido', () => {
  assert.equal(resolveCommit({ SOURCE_COMMIT: SHA }), SHA);
  assert.deepEqual(versionInfo({ SOURCE_COMMIT: SHA }), {
    status: 'ok',
    service: 'KNJ BOT CLOUD',
    commit: SHA,
    commitShort: 'a3c2ef0',
  });
});

test('version: sin variable de commit devuelve unknown, no inventa', () => {
  assert.equal(resolveCommit({}), 'unknown');
  assert.equal(resolveCommit({ SOURCE_COMMIT: '', GIT_COMMIT: '  ' }), 'unknown');
  assert.equal(versionInfo({}).commitShort, 'unknown');
});

test('version: descarta HEAD, ramas y texto arbitrario y sigue con la siguiente candidata', () => {
  assert.equal(resolveCommit({ SOURCE_COMMIT: 'HEAD' }), 'unknown');
  assert.equal(resolveCommit({ SOURCE_COMMIT: 'main' }), 'unknown');
  assert.equal(resolveCommit({ SOURCE_COMMIT: 'refs/heads/main', GIT_COMMIT: SHA }), SHA);
  assert.equal(resolveCommit({ SOURCE_COMMIT: 'no-es-un-sha!!', GIT_SHA: SHA }), SHA);
});

test('version: normaliza mayusculas y espacios, acepta SHA corto', () => {
  assert.equal(resolveCommit({ SOURCE_COMMIT: '  ' + SHA.toUpperCase() + ' ' }), SHA);
  assert.equal(resolveCommit({ GIT_COMMIT: 'A3C2EF0' }), 'a3c2ef0');
});

test('version: no expone otros valores del entorno', () => {
  const info = versionInfo({ SOURCE_COMMIT: SHA, MASTER_ENCRYPTION_KEY: 'secreto', DATABASE_URL: 'postgres://x' });
  assert.deepEqual(Object.keys(info).sort(), ['commit', 'commitShort', 'service', 'status']);
  assert.ok(!JSON.stringify(info).includes('secreto'));
});

test('version: la ruta /version esta registrada junto a /health en app.js', () => {
  const app = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
  assert.match(app, /path==='\/version'/);
  assert.match(app, /versionInfo\(\)/);
});

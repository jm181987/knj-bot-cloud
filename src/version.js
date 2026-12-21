// Commit desplegado, sin inventar: solo se acepta un SHA hexadecimal
// (7-64 caracteres) venido del entorno de build/runtime. Cualquier otro
// valor (vacio, "HEAD", nombre de rama, texto arbitrario) se descarta y se
// sigue con la siguiente candidata; si ninguna sirve, "unknown".
// No se expone ninguna otra variable de entorno.
//
// Orden de candidatas:
//   SOURCE_COMMIT  variable predefinida de Coolify con el commit de origen.
//                  En Compose hay que mapearla (ver compose.yaml / README);
//                  en el Dockerfile entra como build arg y queda en ENV.
//   GIT_COMMIT     nombre generico usado por otros builders/CI.
//   GIT_SHA        idem.
export const COMMIT_ENV_VARS = ['SOURCE_COMMIT', 'GIT_COMMIT', 'GIT_SHA'];

const SHA_RE = /^[0-9a-f]{7,64}$/i;

export function resolveCommit(env = process.env) {
  for (const name of COMMIT_ENV_VARS) {
    const value = String(env?.[name] ?? '').trim();
    if (SHA_RE.test(value)) return value.toLowerCase();
  }
  return 'unknown';
}

export function versionInfo(env = process.env) {
  const commit = resolveCommit(env);
  return {
    status: 'ok',
    service: 'KNJ BOT CLOUD',
    commit,
    commitShort: commit === 'unknown' ? 'unknown' : commit.slice(0, 7),
  };
}

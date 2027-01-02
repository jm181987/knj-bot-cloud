// Retención y borrado permanente (punto 5: lo declarado en las páginas
// legales es exactamente lo que el código hace).
//
// - Papelera: empresas/bots eliminados se conservan TRASH_RETENTION_DAYS
//   días para poder restaurarlos; vencido ese plazo, el job de retención
//   los borra de forma permanente (conversaciones, adjuntos, credenciales
//   y configuración incluidos).
// - Adjuntos de canales: el contenido binario vence a los 30 días igual
//   que los adjuntos runtime; quedan metadatos y el mensaje.
export const TRASH_RETENTION_DAYS = 30;
export const ATTACHMENT_RETENTION_DAYS = 30;

export function purgeDueAt(deletedAt, days = TRASH_RETENTION_DAYS) {
  const t = new Date(deletedAt).getTime();
  if (!Number.isFinite(t)) return null;
  return new Date(t + days * 86400000);
}

export function isPurgeDue(deletedAt, now = new Date(), days = TRASH_RETENTION_DAYS) {
  const due = purgeDueAt(deletedAt, days);
  return !!due && due.getTime() <= new Date(now).getTime();
}

const IDENT = /^[a-z_][a-z0-9_]*$/;
export function validIdent(name) {
  return typeof name === 'string' && IDENT.test(name);
}

// A partir del catálogo (information_schema.columns) arma la lista de
// tablas a limpiar por bot_id/company_id antes de borrar la fila núcleo.
// Excluye las tablas núcleo y cualquier identificador no seguro: los
// nombres salen del catálogo de la propia base, nunca del usuario, y aun
// así se validan antes de interpolarlos en SQL.
export function cleanupTargets(catalogRows, column) {
  if (!['bot_id', 'company_id'].includes(column)) throw Error('Invalid cleanup column');
  const core = new Set(['knj_companies', 'knj_managed_bots']);
  const seen = new Set();
  const out = [];
  for (const row of catalogRows || []) {
    const table = row?.table_name;
    if (row?.column_name !== column || !validIdent(table) || core.has(table) || seen.has(table)) continue;
    seen.add(table);
    out.push(table);
  }
  return out.sort();
}

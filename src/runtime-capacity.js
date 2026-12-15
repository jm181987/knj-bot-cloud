// Keep this bounded to the number of eligible rows selected by db.runtimeWanted().
export const DEFAULT_RUNTIME_CAPACITY = 10;
export const MAX_RUNTIME_CAPACITY = 100;

export function runtimeCapacity(value, {warn = () => {}} = {}) {
  if (value === undefined || value === null || value === '') return DEFAULT_RUNTIME_CAPACITY;
  const validType = typeof value === 'string' || typeof value === 'number';
  const raw = validType ? String(value).trim() : '';
  if (validType && !raw) return DEFAULT_RUNTIME_CAPACITY;
  const limit = Number(raw);
  if (/^[0-9]+$/.test(raw) && Number.isSafeInteger(limit) && limit >= 1 && limit <= MAX_RUNTIME_CAPACITY) {
    return limit;
  }
  warn('MULTIBOT_MAX_SESSIONS invalid; keeping the default capacity of 10');
  return DEFAULT_RUNTIME_CAPACITY;
}

// PostgreSQL pool size. One pool is shared by every company, bot runtime
// and the management API, so with many companies syncing at once the pool
// (not the per-key rate limit) becomes the contention point: requests queue
// for a connection while holding a rate-limit slot. The default preserves
// the historical size; raise DATABASE_POOL_MAX (1-32) only as far as the
// database's own connection budget allows, counting every app replica.
export function databasePoolMax(env=process.env){
  const raw=env.DATABASE_POOL_MAX;
  if(raw===undefined||raw==='')return 4;
  if(!/^\d{1,2}$/.test(raw)||Number(raw)<1||Number(raw)>32)throw Error('Invalid DATABASE_POOL_MAX');
  return Number(raw);
}

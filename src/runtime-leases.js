import {randomUUID} from 'node:crypto';

const MAX_BIGINT = 9223372036854775807n;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function bigintId(value) {
  if (!['string', 'bigint', 'number'].includes(typeof value) ||
      (typeof value === 'number' && !Number.isSafeInteger(value))) throw Error('Invalid runtime ID');
  const raw = String(value);
  if (!/^[1-9][0-9]{0,18}$/.test(raw) || BigInt(raw) > MAX_BIGINT) throw Error('Invalid runtime ID');
  return raw;
}

const eligible = `b.deleted_at IS NULL AND c.deleted_at IS NULL
  AND b.local_runtime AND b.desired_running AND b.enabled
  AND c.status IN ('active','trial') AND (b.expires IS NULL OR b.expires>=CURRENT_DATE)`;
const current = `SELECT l.bot_id,l.worker_id,l.generation,l.expires_at
  FROM public.knj_runtime_leases l
  JOIN public.knj_managed_bots b ON b.id=l.bot_id
  JOIN public.knj_companies c ON c.id=b.company_id
  WHERE l.bot_id=$1 AND l.expires_at>clock_timestamp() AND ${eligible}`;

function leaseRow(row) {
  return row ? Object.freeze({
    botId: String(row.bot_id), workerId: row.worker_id,
    generation: String(row.generation), expiresAt: row.expires_at
  }) : null;
}

/**
 * PostgreSQL ownership primitive for a future distributed runtime.
 * Not instantiated by app.js. Each process must use a fresh workerId.
 * A lease fences DB work, not external WhatsApp sends. Do not use it to
 * run concurrent live runtime replicas until the caller enforces ownership.
 */
export function createRuntimeLeases(pool, {workerId = randomUUID(), ttlMs = 15000} = {}) {
  if (typeof workerId !== 'string' || !UUID.test(workerId)) throw Error('Invalid runtime worker ID');
  workerId = workerId.toLowerCase();
  if (!Number.isInteger(ttlMs) || ttlMs < 1000 || ttlMs > 120000) throw Error('Invalid runtime lease TTL');

  const tokenArgs = lease => {
    if (!lease || lease.workerId !== workerId) throw Error('Lease does not belong to this worker');
    return [bigintId(lease.botId), workerId, bigintId(lease.generation)];
  };
  return {
    workerId,
    ttlMs,
    async init() {
      await pool.query(`CREATE TABLE IF NOT EXISTS public.knj_runtime_leases (
        bot_id bigint PRIMARY KEY REFERENCES public.knj_managed_bots(id) ON DELETE CASCADE,
        worker_id uuid NOT NULL,
        generation bigint NOT NULL CHECK(generation>0),
        expires_at timestamptz NOT NULL
      )`);
    },
    async claim(botId) {
      const {rows} = await pool.query(`INSERT INTO public.knj_runtime_leases AS l
        (bot_id,worker_id,generation,expires_at)
        SELECT b.id,$2::uuid,1,clock_timestamp()+($3::int*interval '1 millisecond')
        FROM public.knj_managed_bots b JOIN public.knj_companies c ON c.id=b.company_id
        WHERE b.id=$1 AND ${eligible}
        ON CONFLICT (bot_id) DO UPDATE
        SET worker_id=EXCLUDED.worker_id,generation=l.generation+1,
          expires_at=clock_timestamp()+($3::int*interval '1 millisecond')
        WHERE l.expires_at<=clock_timestamp()
        RETURNING bot_id,worker_id,generation,expires_at`, [bigintId(botId),workerId,ttlMs]);
      return leaseRow(rows[0]);
    },
    async renew(lease) {
      const {rows} = await pool.query(`UPDATE public.knj_runtime_leases l
        SET expires_at=clock_timestamp()+($4::int*interval '1 millisecond')
        FROM public.knj_managed_bots b JOIN public.knj_companies c ON c.id=b.company_id
        WHERE l.bot_id=$1 AND l.worker_id=$2 AND l.generation=$3 AND b.id=l.bot_id
          AND l.expires_at>clock_timestamp() AND ${eligible}
        RETURNING l.bot_id,l.worker_id,l.generation,l.expires_at`, [...tokenArgs(lease),ttlMs]);
      return leaseRow(rows[0]);
    },
    async release(lease) {
      // Keep the row so the next owner always receives a higher generation.
      const result = await pool.query(`UPDATE public.knj_runtime_leases
        SET expires_at='-infinity'::timestamptz
        WHERE bot_id=$1 AND worker_id=$2 AND generation=$3 AND expires_at>clock_timestamp()`,
      tokenArgs(lease));
      return result.rowCount === 1;
    },
    async owner(botId) {
      const {rows} = await pool.query(current,[bigintId(botId)]);
      return leaseRow(rows[0]);
    },
    async withLease(lease, work) {
      // Only short PostgreSQL operations through this client, never network IO.
      // Lock the lease row so another worker cannot claim it during the transaction.
      const args = tokenArgs(lease);
      if (typeof work !== 'function') throw Error('Lease work must be a function');
      const client = await pool.connect();
      let broken = false;
      try {
        await client.query('BEGIN');
        const locked = await client.query(`SELECT 1 FROM public.knj_runtime_leases
          WHERE bot_id=$1 AND worker_id=$2 AND generation=$3 FOR UPDATE`, args);
        const valid = async () => (await client.query(current + ' AND l.worker_id=$2 AND l.generation=$3', args)).rowCount === 1;
        if (!locked.rowCount || !await valid()) {
          await client.query('ROLLBACK');
          return {accepted: false};
        }
        const value = await work(client);
        if (!await valid()) {
          await client.query('ROLLBACK');
          return {accepted: false};
        }
        await client.query('COMMIT');
        return {accepted: true, value};
      } catch (error) {
        try { await client.query('ROLLBACK'); } catch { broken = true; }
        throw error;
      } finally {
        client.release(broken);
      }
    }
  };
}

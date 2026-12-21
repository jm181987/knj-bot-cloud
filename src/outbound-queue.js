// Persistent, idempotent outbound queue for WhatsApp text sends (MVP).
//
// Scope: manual panel text (`send`, no quote) and management-API plain
// text (`sendApi`, type text, no quote). AI replies, voice, attachments,
// followups, booking/owner alerts, forwards, edits, revokes, reactions,
// quoted replies and non-text API payloads do NOT go through this queue.
//
// Guarantee (honest, not exactly-once): the intent is recorded in
// Postgres BEFORE the first send attempt, with a per-intent idempotency
// key and a pre-generated WhatsApp message id (Baileys accepts it via
// sendMessage options.messageId). A confirmed row is never resent. A row
// that was never attempted (pending) is retried on reconnect/tick. A row
// whose attempt outcome is uncertain (unknown, or a stale 'sending' left
// by a crash) is retried with the SAME WhatsApp message id, bounded by
// maxAttempts: WhatsApp/clients normally dedupe by stanza id, but that
// is not a documented exactly-once promise, so a duplicate remains
// possible in the narrow window where the first attempt actually
// delivered and its confirmation was lost. After maxAttempts the row
// stays 'unknown' for manual review instead of retrying forever.
export const outboundQueueLimits=Object.freeze({
 maxPendingPerBot:20,
 maxAttempts:5,
 staleSendingMs:5*60*1000,
 pendingExpireMs:24*60*60*1000
});
// Backoff after an uncertain attempt, indexed by attempts already made.
export const outboundRetryDelayMs=attempts=>
 [30_000,120_000,600_000,1_800_000][Math.min(Math.max(attempts,1),4)-1];

const columns='id,bot_id,idempotency_key,wa_message_id,contact,body,history_body,source,status,attempts,next_attempt_at,claimed_at,confirmed_at,last_error,created_at,updated_at';

export function createOutboundQueueStore(pool){
 return {
  // Idempotent migration, same init* pattern as the rest of db.js.
  // Requires knj_managed_bots (initAdvanced/initRuntime) to exist first.
  async initOutboundQueue(){
   await pool.query(`CREATE TABLE IF NOT EXISTS public.knj_outbound_queue (
     id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
     bot_id bigint NOT NULL REFERENCES public.knj_managed_bots(id) ON DELETE CASCADE,
     idempotency_key text NOT NULL,
     wa_message_id text NOT NULL,
     contact text NOT NULL,
     body text NOT NULL,
     history_body text NOT NULL,
     source text NOT NULL CHECK(source IN ('manual','api')),
     status text NOT NULL DEFAULT 'pending'
       CHECK(status IN ('pending','sending','confirmed','unknown','expired')),
     attempts integer NOT NULL DEFAULT 0,
     next_attempt_at timestamptz NOT NULL DEFAULT now(),
     claimed_at timestamptz,
     confirmed_at timestamptz,
     last_error text,
     created_at timestamptz NOT NULL DEFAULT now(),
     updated_at timestamptz NOT NULL DEFAULT now(),
     UNIQUE(bot_id,idempotency_key),
     UNIQUE(bot_id,wa_message_id))`);
   await pool.query("CREATE INDEX IF NOT EXISTS knj_outbound_queue_due_idx ON public.knj_outbound_queue(bot_id,status,next_attempt_at,id)");
  },
  // Record the intent before sending. Returns the row, the existing row
  // when the idempotency key was already recorded, or null when the bot
  // already has maxPendingPerBot unconfirmed rows (caller maps to busy).
  async outboundEnqueue(id,{key,waId,contact,body,historyBody,source}){
   const c=await pool.connect();
   try{
    await c.query('BEGIN');
    await c.query('SELECT pg_advisory_xact_lock(721050,$1::int)',[id]);
    const existing=(await c.query(
     `SELECT ${columns} FROM public.knj_outbound_queue WHERE bot_id=$1 AND idempotency_key=$2`,
     [id,key])).rows[0];
    if(existing){await c.query('COMMIT');return existing}
    const pending=Number((await c.query(
     "SELECT count(*)::int AS n FROM public.knj_outbound_queue WHERE bot_id=$1 AND status IN ('pending','sending','unknown') AND attempts<$2",
     [id,outboundQueueLimits.maxAttempts])).rows[0].n);
    if(pending>=outboundQueueLimits.maxPendingPerBot){
     await c.query('COMMIT');return null;
    }
    const row=(await c.query(
     `INSERT INTO public.knj_outbound_queue(bot_id,idempotency_key,wa_message_id,contact,body,history_body,source)
      VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING ${columns}`,
     [id,key,waId,contact,body,historyBody,source])).rows[0];
    await c.query('COMMIT');
    return row;
   }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e}
   finally{c.release()}
  },
  // Atomically claim one attempt. Only the caller that wins this UPDATE
  // may call sendMessage, so a double tick (or two processes) cannot
  // send the same row twice in parallel. Confirmed/expired rows and
  // rows that exhausted maxAttempts are never claimable.
  async outboundClaim(id,queueId){
   return (await pool.query(
    `UPDATE public.knj_outbound_queue
     SET status='sending',attempts=attempts+1,claimed_at=now(),updated_at=now()
     WHERE bot_id=$1 AND id=$2 AND attempts<$3 AND (
       (status IN ('pending','unknown') AND next_attempt_at<=now())
       OR (status='sending' AND claimed_at<now()-($4::bigint*interval '1 millisecond')))
     RETURNING ${columns}`,
    [id,queueId,outboundQueueLimits.maxAttempts,outboundQueueLimits.staleSendingMs])).rows[0]||null;
  },
  // Mark confirmed with the WhatsApp id Baileys returned. Never moves a
  // confirmed row back, and a confirmed row is never resent.
  async outboundConfirm(id,queueId,waId){
   return (await pool.query(
    `UPDATE public.knj_outbound_queue
     SET status='confirmed',wa_message_id=$3,confirmed_at=now(),last_error=NULL,updated_at=now()
     WHERE bot_id=$1 AND id=$2 AND status IN ('sending','unknown','pending')
     RETURNING ${columns}`,
    [id,queueId,waId])).rows[0]||null;
  },
  // The attempt may or may not have delivered: park it as unknown with
  // backoff. The retry reuses the same pre-generated wa_message_id.
  async outboundUnknown(id,queueId,errorCode,delayMs){
   return (await pool.query(
    `UPDATE public.knj_outbound_queue
     SET status='unknown',last_error=$3,
         next_attempt_at=now()+($4::bigint*interval '1 millisecond'),updated_at=now()
     WHERE bot_id=$1 AND id=$2 AND status='sending'
     RETURNING ${columns}`,
    [id,queueId,String(errorCode||'unknown').slice(0,80),
     Math.max(0,Math.floor(delayMs)||0)])).rows[0]||null;
  },
  // Rows due for an attempt on this bot, oldest first. Never-attempted
  // rows older than pendingExpireMs expire instead of sending stale
  // text a day later; unknown rows stop via maxAttempts, keeping their
  // 'unknown' status for manual review.
  async outboundDue(id,limit=3){
   await pool.query(
    `UPDATE public.knj_outbound_queue SET status='expired',updated_at=now()
     WHERE bot_id=$1 AND status='pending' AND attempts=0
       AND created_at<now()-($2::bigint*interval '1 millisecond')`,
    [id,outboundQueueLimits.pendingExpireMs]);
   return (await pool.query(
    `SELECT ${columns} FROM public.knj_outbound_queue
     WHERE bot_id=$1 AND attempts<$2 AND (
       (status IN ('pending','unknown') AND next_attempt_at<=now())
       OR (status='sending' AND claimed_at<now()-($3::bigint*interval '1 millisecond')))
     ORDER BY id LIMIT $4`,
    [id,outboundQueueLimits.maxAttempts,outboundQueueLimits.staleSendingMs,
     Math.min(Math.max(Math.floor(limit)||3,1),20)])).rows;
  }
 };
}

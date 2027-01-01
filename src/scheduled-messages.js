// Scheduled WhatsApp messages ("envío programado").
//
// A user with permission over a bot schedules a plain-text WhatsApp
// message (bot, international number, text, date/time in
// America/Montevideo) from the panel. Rows persist in Postgres
// (knj_scheduled_messages, created by the idempotent init* migration,
// no manual SQL) so they survive restarts/deploys.
//
// Delivery guarantee (honest, at-least-once with dedupe): each row is
// created with a pre-generated WhatsApp message id and is claimed
// atomically (pending -> sending) before any send attempt, so two
// ticks/processes can never claim the same row in parallel and a
// cancelled/sent row is never sent. If the process dies after WhatsApp
// accepted the message but before the row is marked sent, the stale
// 'sending' row is reclaimed and retried with the SAME WhatsApp
// message id (Baileys sendMessage options.messageId); WhatsApp/clients
// normally dedupe by stanza id, but that is not a documented
// exactly-once promise, so a duplicate remains possible in that narrow
// window. Same stance as outbound-queue.js.
//
// Bot disconnected / send failure: bounded retries with backoff
// (1, 5, 15, 60 minutes), max 5 attempts; after that the row stays
// 'failed' with the last error code visible in the panel. No infinite
// retries and no stale sends: a row still pending 24 h after its
// scheduled time fails as 'expired' instead of sending a day late.
import {randomBytes} from 'node:crypto';

export const scheduledLimits=Object.freeze({
 maxTextLength:4000,
 maxAttempts:5,
 staleSendingMs:5*60*1000,
 expireAfterMs:24*60*60*1000,
 maxPendingPerBot:100,
 maxFutureMs:366*24*60*60*1000
});
export const scheduledRetryDelayMs=attempts=>
 [60_000,300_000,900_000,3_600_000][Math.min(Math.max(attempts,1),4)-1];

const esc=v=>String(v??'').replace(/[&<>\"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

// International number -> WhatsApp JID. Accepts +598 94 920 949,
// 0059894920949, 59894920949. Requires country code: 8-15 digits,
// first digit non-zero (E.164). A leading 0 (national format) is
// rejected so the user adds the country code instead of guessing.
export function normalizePhone(input){
 const raw=String(input??'').trim();
 const digits=raw.replace(/[\s().-]/g,'').replace(/^\+/,'').replace(/^00/,'');
 if(!/^[1-9]\d{7,14}$/.test(digits))return null;
 return {phone:'+'+digits,jid:digits+'@s.whatsapp.net'};
}

// Parse a datetime-local value ("2026-12-26T10:30") as wall time in
// America/Montevideo and return the UTC instant. Offset is derived
// from Intl so it stays correct if Uruguay ever reintroduces DST.
export function montevideoToUtc(value){
 const m=/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(String(value??'').trim());
 if(!m)return null;
 const [,y,mo,d,h,mi,s]=m.map(Number);
 if(mo<1||mo>12||d<1||d>31||h>23||mi>59||(s||0)>59)return null;
 const wallAsUtc=Date.UTC(y,mo-1,d,h,mi,s||0);
 // Offset of America/Montevideo at that instant: format the instant
 // in the zone, reinterpret as UTC, difference is the offset.
 const parts=new Intl.DateTimeFormat('en-US',{timeZone:'America/Montevideo',
  year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',
  second:'2-digit',hourCycle:'h23'}).formatToParts(new Date(wallAsUtc));
 const p=Object.fromEntries(parts.map(x=>[x.type,Number(x.value)]));
 const zonedAsUtc=Date.UTC(p.year,p.month-1,p.day,p.hour,p.minute,p.second);
 const utc=wallAsUtc-(zonedAsUtc-wallAsUtc);
 const date=new Date(utc);
 // Reject overflow dates (e.g. Feb 31 rolling into March).
 const back=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Montevideo',
  year:'numeric',month:'2-digit',day:'2-digit'}).format(date);
 if(back!==`${y}-${String(mo).padStart(2,'0')}-${String(d).padStart(2,'0')}`)return null;
 return date;
}

export function formatMontevideo(value){
 const date=value instanceof Date?value:new Date(value);
 if(!Number.isFinite(date.getTime()))return '';
 return new Intl.DateTimeFormat('es-UY',{timeZone:'America/Montevideo',
  day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',
  hourCycle:'h23'}).format(date);
}

// Validate panel input. Returns {botId,phone,jid,body,sendAt} or
// throws Error with a stable code the route maps to Spanish text.
export function scheduledInput({bot,phone,body,when},now=new Date()){
 if(!/^\d{1,18}$/.test(String(bot??'')))throw Error('invalid_bot');
 const normalized=normalizePhone(phone);
 if(!normalized)throw Error('invalid_phone');
 const text=String(body??'').trim();
 if(!text||text.length>scheduledLimits.maxTextLength)throw Error('invalid_text');
 const sendAt=montevideoToUtc(when);
 if(!sendAt)throw Error('invalid_when');
 if(sendAt.getTime()<=now.getTime())throw Error('past_when');
 if(sendAt.getTime()-now.getTime()>scheduledLimits.maxFutureMs)throw Error('far_when');
 return {botId:String(bot),phone:normalized.phone,jid:normalized.jid,body:text,sendAt};
}

const columns='id,bot_id,phone,contact,body,send_at,status,attempts,next_attempt_at,claimed_at,sent_at,wa_message_id,last_error,created_by,created_at,updated_at';

export function createScheduledStore(pool){
 return {
  // Idempotent migration, same init* pattern as the rest of db.js.
  // Requires knj_managed_bots (initAdvanced/initRuntime) first.
  // Automatic at startup: no manual SQL.
  async initScheduledMessages(){
   await pool.query(`CREATE TABLE IF NOT EXISTS public.knj_scheduled_messages (
     id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
     bot_id bigint NOT NULL REFERENCES public.knj_managed_bots(id) ON DELETE CASCADE,
     phone text NOT NULL,
     contact text NOT NULL,
     body text NOT NULL,
     send_at timestamptz NOT NULL,
     status text NOT NULL DEFAULT 'pending'
       CHECK(status IN ('pending','sending','sent','failed','cancelled')),
     attempts integer NOT NULL DEFAULT 0,
     next_attempt_at timestamptz,
     claimed_at timestamptz,
     sent_at timestamptz,
     wa_message_id text NOT NULL,
     last_error text,
     created_by text NOT NULL DEFAULT '',
     created_at timestamptz NOT NULL DEFAULT now(),
     updated_at timestamptz NOT NULL DEFAULT now())`);
   await pool.query("CREATE INDEX IF NOT EXISTS knj_scheduled_due_idx ON public.knj_scheduled_messages(status,send_at,id)");
   await pool.query("CREATE INDEX IF NOT EXISTS knj_scheduled_bot_idx ON public.knj_scheduled_messages(bot_id,send_at DESC,id DESC)");
  },
  // List only rows for the given bot ids (permission scope decided by
  // the caller: admin passes every bot, a client only their own).
  async scheduledList(botIds,limit=100){
   const ids=[...new Set((botIds||[]).map(String).filter(x=>/^\d{1,18}$/.test(x)))];
   if(!ids.length)return [];
   return (await pool.query(
    `SELECT ${columns} FROM public.knj_scheduled_messages
     WHERE bot_id=ANY($1::bigint[]) ORDER BY send_at DESC,id DESC LIMIT $2`,
    [ids,Math.min(Math.max(Math.floor(limit)||100,1),500)])).rows;
  },
  // Returns the row, or null when the bot already has the pending cap.
  async scheduledCreate({botId,phone,jid,body,sendAt,createdBy}){
   const c=await pool.connect();
   try{
    await c.query('BEGIN');
    await c.query('SELECT pg_advisory_xact_lock(721051,$1::int)',[botId]);
    const pending=Number((await c.query(
     "SELECT count(*)::int AS n FROM public.knj_scheduled_messages WHERE bot_id=$1 AND status IN ('pending','sending')",
     [botId])).rows[0].n);
    if(pending>=scheduledLimits.maxPendingPerBot){await c.query('COMMIT');return null}
    const row=(await c.query(
     `INSERT INTO public.knj_scheduled_messages(bot_id,phone,contact,body,send_at,wa_message_id,created_by)
      VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING ${columns}`,
     [botId,phone,jid,body,sendAt.toISOString(),
      '3EB0'+randomBytes(18).toString('hex').toUpperCase(),
      String(createdBy||'').slice(0,254)])).rows[0];
    await c.query('COMMIT');
    return row;
   }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e}
   finally{c.release()}
  },
  // Cancel only a still-pending row inside the caller's bot scope.
  // A row already claimed ('sending') cannot be cancelled.
  async scheduledCancel(id,botIds){
   const ids=[...new Set((botIds||[]).map(String).filter(x=>/^\d{1,18}$/.test(x)))];
   if(!/^\d{1,18}$/.test(String(id??''))||!ids.length)return null;
   return (await pool.query(
    `UPDATE public.knj_scheduled_messages
     SET status='cancelled',updated_at=now()
     WHERE id=$1 AND bot_id=ANY($2::bigint[]) AND status='pending'
     RETURNING ${columns}`,[id,ids])).rows[0]||null;
  },
  // Atomically claim due rows. Only the caller that wins each UPDATE
  // may send that row. Rows pending more than expireAfterMs past
  // their scheduled time fail as 'expired' instead of sending late.
  async scheduledClaimDue(now=new Date(),limit=10){
   await pool.query(
    `UPDATE public.knj_scheduled_messages
     SET status='failed',last_error='expired',updated_at=now()
     WHERE status='pending' AND attempts=0
       AND send_at<$1::timestamptz-($2::bigint*interval '1 millisecond')`,
    [now.toISOString(),scheduledLimits.expireAfterMs]);
   return (await pool.query(
    `UPDATE public.knj_scheduled_messages SET status='sending',
       attempts=attempts+1,claimed_at=$1::timestamptz,updated_at=now()
     WHERE id IN (
       SELECT id FROM public.knj_scheduled_messages
       WHERE attempts<$2 AND (
         (status='pending' AND send_at<=$1::timestamptz
           AND (next_attempt_at IS NULL OR next_attempt_at<=$1::timestamptz))
         OR (status='sending'
           AND claimed_at<$1::timestamptz-($3::bigint*interval '1 millisecond')))
       ORDER BY send_at,id LIMIT $4 FOR UPDATE SKIP LOCKED)
     RETURNING ${columns}`,
    [now.toISOString(),scheduledLimits.maxAttempts,
     scheduledLimits.staleSendingMs,
     Math.min(Math.max(Math.floor(limit)||10,1),50)])).rows;
  },
  async scheduledSent(id,waId){
   return (await pool.query(
    `UPDATE public.knj_scheduled_messages
     SET status='sent',wa_message_id=$2,sent_at=now(),last_error=NULL,updated_at=now()
     WHERE id=$1 AND status='sending' RETURNING ${columns}`,
    [id,waId])).rows[0]||null;
  },
  // Park a failed attempt: back to pending with backoff, or failed
  // for good once attempts are exhausted. Error code stays visible.
  async scheduledFailed(id,errorCode,now=new Date()){
   const row=(await pool.query(
    `SELECT attempts FROM public.knj_scheduled_messages WHERE id=$1 AND status='sending'`,
    [id])).rows[0];
   if(!row)return null;
   const code=String(errorCode||'send_failed').slice(0,80);
   if(row.attempts>=scheduledLimits.maxAttempts){
    return (await pool.query(
     `UPDATE public.knj_scheduled_messages
      SET status='failed',last_error=$2,updated_at=now()
      WHERE id=$1 AND status='sending' RETURNING ${columns}`,
     [id,code])).rows[0]||null;
   }
   const next=new Date(now.getTime()+scheduledRetryDelayMs(row.attempts));
   return (await pool.query(
    `UPDATE public.knj_scheduled_messages
     SET status='pending',last_error=$2,next_attempt_at=$3,updated_at=now()
     WHERE id=$1 AND status='sending' RETURNING ${columns}`,
    [id,code,next.toISOString()])).rows[0]||null;
  }
 };
}

// Worker: claims due rows and sends each through the injected sender
// (multibot.sendScheduled in production). A sender failure never
// throws out of tick; it is recorded on the row with bounded retry.
export function createScheduledWorker({store,send,now=()=>new Date(),log=console}){
 let running=false;
 return {
  async tick(){
   if(running)return {claimed:0,sent:0,failed:0};
   running=true;
   let sent=0,failed=0,rows=[];
   try{
    rows=await store.scheduledClaimDue(now(),10);
    for(const row of rows){
     try{
      const waId=await send(row);
      await store.scheduledSent(row.id,waId||row.wa_message_id);
      sent++;
     }catch(e){
      failed++;
      const code=String(e?.code||e?.message||e?.name||'send_failed');
      await store.scheduledFailed(row.id,/^[A-Za-z0-9_]+$/.test(code)?code:'send_failed',now())
       .catch(()=>log.error?.('Scheduled message failure record failed',String(row.id)));
      log.warn?.('Scheduled WhatsApp message attempt failed',String(row.bot_id),String(row.id),
       /^[A-Za-z0-9_]+$/.test(code)?code:'send_failed');
     }
    }
   }finally{running=false}
   return {claimed:rows.length,sent,failed};
  }
 };
}

const statusLabels={pending:'Pendiente',sending:'Enviando',sent:'Enviado',
 failed:'Fallido',cancelled:'Cancelado'};
const errorLabels={disconnected:'WhatsApp desconectado',inactive:'Bot o suscripción inactiva',
 expired:'Venció sin poder enviarse (más de 24 h)',send_unconfirmed:'WhatsApp no confirmó el envío',
 busy:'Cola de envío ocupada',invalid_message:'Mensaje inválido',WA_OFFICIAL_WINDOW:'Fuera de la ventana de 24 h de WhatsApp y sin plantilla por defecto configurada en Canales',CHANNEL_WA_WINDOW:'Fuera de la ventana de 24 h de WhatsApp: hace falta plantilla aprobada',CHANNEL_WA_TOKEN:'Token de Meta inválido o vencido: regenera el token permanente en Canales',CHANNEL_WA_TEMPLATE:'Plantilla de Meta inexistente, no aprobada o con variables incorrectas',CHANNEL_WA_UNDELIVERABLE:'El número no puede recibir WhatsApp',CHANNEL_WA_RATE:'Meta limitó la velocidad de envío',CHANNEL_WA_HTTP:'Meta no confirmó el envío de WhatsApp'};

// Full-width panel view: create form + scheduled list. bots:
// [{id,name,company_name?}], rows from scheduledList, canManage
// false renders read-only (viewer role).
export function scheduledView({bots,rows,csrf,canManage=true,notice='',error='',botNames={}}){
 const options=bots.map(b=>'<option value="'+esc(b.id)+'">'+esc(b.name)+
  (b.company_name?' · '+esc(b.company_name):'')+'</option>').join('');
 const form=canManage&&bots.length?
  '<section class="card"><h2>Programar un mensaje</h2>'+
  '<form method="post"><input type="hidden" name="csrf" value="'+esc(csrf)+'">'+
  '<label>Bot<select name="bot" required>'+options+'</select></label>'+
  '<label>Número de destino (con código de país)<input name="phone" required inputmode="tel" autocomplete="tel" placeholder="+598 94 920 949" maxlength="24"></label>'+
  '<label>Fecha y hora (hora de Uruguay)<input name="when" type="datetime-local" required></label>'+
  '<label>Mensaje<textarea name="body" required maxlength="'+scheduledLimits.maxTextLength+'" rows="4" placeholder="Texto del mensaje de WhatsApp"></textarea></label>'+
  '<p>Se envía desde el WhatsApp del bot elegido a la hora indicada. Si el bot está desconectado, reintenta hasta 5 veces con espera creciente y luego queda marcado como fallido.</p>'+
  '<button name="action" value="create">Programar envío</button></form></section>'
  :(canManage?'<section class="card"><p>No hay bots disponibles para programar envíos.</p></section>'
   :'<section class="card"><p role="status">Tu rol es Consulta: puedes ver los programados, pero no crear ni cancelar.</p></section>');
 const items=(rows||[]).map(r=>{
  const when=formatMontevideo(r.send_at);
  const detail=r.status==='sent'&&r.sent_at?'Enviado el '+formatMontevideo(r.sent_at)
   :r.status==='failed'?'Error: '+(errorLabels[r.last_error]||r.last_error||'desconocido')
   :r.status==='pending'&&r.last_error?'Último intento falló: '+(errorLabels[r.last_error]||r.last_error)+' · reintenta solo'
   :'';
  return '<article class="rule-item"><div><strong>'+esc(statusLabels[r.status]||r.status)+
   '</strong> · '+esc(botNames[String(r.bot_id)]||('Bot '+r.bot_id))+
   '<p>Para '+esc(r.phone)+' · '+esc(when)+' (Uruguay)</p>'+
   '<p>'+esc(r.body)+'</p>'+(detail?'<p>'+esc(detail)+'</p>':'')+
   (canManage&&r.status==='pending'
    ?'<form method="post"><input type="hidden" name="csrf" value="'+esc(csrf)+'">'+
     '<input type="hidden" name="id" value="'+esc(r.id)+'">'+
     '<button name="action" value="cancel">Cancelar</button></form>':'')+
   '</div></article>';
 }).join('');
 return '<h1>Envíos programados por WhatsApp</h1>'+
  (notice?'<p role="status">'+esc(notice)+'</p>':'')+
  (error?'<p role="alert">'+esc(error)+'</p>':'')+form+
  '<section class="card"><h2>Programados</h2>'+
  (items||'<p>Todavía no hay mensajes programados.</p>')+'</section>';
}

const inputErrors={invalid_bot:'Elegí un bot válido.',
 invalid_phone:'Número inválido: escribilo con código de país, por ejemplo +598 94 920 949.',
 invalid_text:'Escribí un mensaje de hasta '+scheduledLimits.maxTextLength+' caracteres.',
 invalid_when:'Fecha u hora inválida.',past_when:'La fecha y hora deben ser futuras (hora de Uruguay).',
 far_when:'La fecha no puede ser a más de un año.',forbidden:'No tenés permiso sobre ese bot.',
 full:'Ese bot ya tiene demasiados mensajes programados pendientes.',
 not_found:'Ese programado ya no está pendiente (pudo enviarse o cancelarse).'};

// Panel request handler, shared by the central admin (every bot) and
// the customer portal (only that client's bots). bots:
// [{id,name,company_name?,canManage}]. Permission scope is enforced
// here again on create/cancel, not only by hiding the form.
export async function scheduledRequest({req,res,bots,csrf,actor,store,readForm,html,page,redirect}){
 const visibleIds=bots.map(b=>String(b.id));
 const manageableIds=bots.filter(b=>b.canManage).map(b=>String(b.id));
 const botNames=Object.fromEntries(bots.map(b=>[String(b.id),
  b.name+(b.company_name?' · '+b.company_name:'')]));
 const render=async(status,notice='',error='')=>{
  const rows=await store.scheduledList(visibleIds);
  html(res,status,page('Envíos programados',scheduledView({
   bots:bots.filter(b=>b.canManage),rows,csrf,
   canManage:manageableIds.length>0,notice,error,botNames})));
  return true;
 };
 if(req.method==='GET'){
  const q=new URL(req.url,'http://localhost').searchParams;
  return render(200,q.get('saved')==='1'?'Mensaje programado.':
   q.get('cancelled')==='1'?'Programado cancelado.':'');
 }
 if(req.method!=='POST'){html(res,405,page('Envíos programados','Método no permitido'));return true}
 let form;try{form=await readForm(req)}catch{return render(400,'','Solicitud inválida.')}
 if(form.get('csrf')!==csrf){html(res,403,page('Envíos programados','Solicitud rechazada'));return true}
 try{
  if(form.get('action')==='create'){
   const input=scheduledInput({bot:form.get('bot'),phone:form.get('phone'),
    body:form.get('body'),when:form.get('when')});
   if(!manageableIds.includes(input.botId))throw Error('forbidden');
   const row=await store.scheduledCreate({...input,createdBy:actor});
   if(!row)throw Error('full');
   redirect(res,'/scheduled-messages?saved=1');return true;
  }
  if(form.get('action')==='cancel'){
   const row=await store.scheduledCancel(form.get('id'),manageableIds);
   if(!row)throw Error('not_found');
   redirect(res,'/scheduled-messages?cancelled=1');return true;
  }
  throw Error('invalid_bot');
 }catch(e){
  return render(e.message==='forbidden'?403:400,'',
   inputErrors[e.message]||'No se pudo guardar el programado. Revisá los datos.');
 }
}

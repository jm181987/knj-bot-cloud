import {newBotToken,tokenHash} from './entitlements.js';
import {enhancementSettings} from './conversation-enhancements.js';
import {conflict,missing,invalid} from './management-api-validation.js';
import {messageStatus,phoneToJid,senderIdentityFields,parityFields} from './messaging-webhook.js';
import {contactIdentityFields} from './identity.js';
import {defaults as agendaDefaults,appointmentPayload,upsertCrmAppointment,cancelCrmAppointment} from './booking.js';

// Projections intentionally exclude token_hash, ai_secret, runtime_qr and credential tables.
const companySelect='c.id::text AS id,c.name,c.slug,c.plan,c.status,c.currency,c.fee_cents::text AS fee_cents,c.email';
const botSelect="b.id::text AS id,b.company_id::text AS company_id,b.name,b.reply_limit,b.user_limit,b.expires::text AS expires,b.enabled,b.local_runtime,b.desired_running,b.runtime_status,b.last_seen,c.status AS company_status,(b.enabled AND c.status IN ('active','trial') AND (b.expires IS NULL OR b.expires>=CURRENT_DATE)) AS allowed";
const botFrom='public.knj_managed_bots b JOIN public.knj_companies c ON c.id=b.company_id';
const botWhere='b.deleted_at IS NULL AND c.deleted_at IS NULL AND ($2::bigint IS NULL OR b.company_id=$2)';
const companyColumns=['name','slug','plan','status','currency','fee_cents','email'];
const botColumns=['name','reply_limit','user_limit','expires','enabled'];
const accountSelect='email,role,enabled,revision::text AS revision';
const row=async(q,sql,args)=>(await q.query(sql,args)).rows[0]||null;
const companyResult=c=>c&&({...c,fee_cents:Number(c.fee_cents)});
async function company(q,id,scope,lock=false){return companyResult(await row(q,'SELECT '+companySelect+' FROM public.knj_companies c WHERE c.id=$1 AND c.deleted_at IS NULL AND ($2::bigint IS NULL OR c.id=$2)'+(lock?' FOR UPDATE OF c':''),[id,scope]))}
async function bot(q,id,scope,lock=false){return row(q,'SELECT '+botSelect+' FROM '+botFrom+' WHERE b.id=$1 AND '+botWhere+(lock?' FOR UPDATE OF c,b':''),[id,scope])}
async function audit(q,actor,action,target){await q.query('INSERT INTO public.knj_audit(actor,action,target) VALUES($1,$2,$3)',['api:'+actor,'api.'+action,target])}
// Audit target: destination company (and bot) plus the NAMES of changed
// fields only — never values, prompts, passwords, webhook secrets or the
// API token — so a global key's actions show who/what company/what changed.
const fieldList=(v,extra=[])=>[...Object.keys(v||{}),...extra].sort().join(',');
const settingsFieldList=v=>Object.keys(v).flatMap(k=>k==='conversation_settings'?Object.keys(v.conversation_settings).map(sub=>'conversation_settings.'+sub):[k]).sort().join(',');
const auditTarget=(companyId,botId,fields)=>'company:'+companyId+(botId?'/bot:'+botId:'')+(fields?' fields:'+fields:'');
async function transaction(pool,fn){const c=await pool.connect();try{await c.query('BEGIN');const v=await fn(c);await c.query('COMMIT');return v}catch(e){await c.query('ROLLBACK').catch(()=>{});throw e}finally{c.release()}}
async function update(q,table,id,fields,allowed){
  const keys=allowed.filter(k=>Object.hasOwn(fields,k));
  if(keys.length)await q.query('UPDATE public.'+table+' SET '+keys.map((k,i)=>k+'=$'+(i+2)).join(',')+' WHERE id=$1',[id,...keys.map(k=>fields[k])]);
}
async function assertAccountLimit(q,b,role,oldEmail){
  const counts=await row(q,"SELECT count(*) FILTER (WHERE enabled AND role='owner')::int AS owners,count(*) FILTER (WHERE enabled AND role<>'owner')::int AS members FROM public.knj_central_accounts WHERE bot_id=$1 AND ($2::text IS NULL OR email<>$2)",[b.id,oldEmail]);
  if(role==='owner'?counts.owners>=1:counts.members>=b.user_limit)throw conflict('Se alcanzó el límite de cuentas.');
}

// Messaging API projections. The webhook secret is stored as-is because HMAC
// signing needs it; it is never selected into an API response (secret_set only).
// Contact identity: chats may be stored under a WhatsApp LID (@lid) while the
// real phone JID is known via knj_runtime_contact_aliases. Projections resolve
// phone/jid/lid + display name additively; phone is null for unresolved LIDs
// (LID digits are not a dialable number). origin: bot|human|contact|unknown
// (unknown = outgoing stored before origin tracking or sent from the phone).
const aliasJoin='LEFT JOIN public.knj_runtime_contact_aliases al ON al.bot_id=m.bot_id AND (al.lid=m.contact OR al.pn=m.contact)';
const nameSelect="coalesce(nullif((SELECT name FROM public.knj_tenant_contacts WHERE bot_id=m.bot_id AND contact IN (m.contact,al.pn,al.lid) AND name<>'' ORDER BY CASE WHEN contact=m.contact THEN 0 ELSE 1 END LIMIT 1),''),(SELECT name FROM public.knj_tenant_names WHERE bot_id=m.bot_id AND contact IN (m.contact,al.pn,al.lid) ORDER BY CASE source WHEN 'saved' THEN 1 WHEN 'verified' THEN 2 ELSE 3 END LIMIT 1),'') AS contact_name";
const messageSelect="m.external_id AS id,m.contact,m.direction,m.body,m.created_at,m.wa_status,m.origin,coalesce(m.wa_type,a.kind,'text') AS type,a.mime AS media_mime,a.filename AS media_filename,m.wa_payload,m.quoted_external_id,m.quoted_preview,m.own_reaction,m.contact_reaction,m.wa_edited_at,m.wa_revoked_at,m.wa_forwarded,al.pn AS alias_pn,al.lid AS alias_lid,"+nameSelect;
const messageFrom='public.knj_runtime_messages m JOIN public.knj_managed_bots b ON b.id=m.bot_id JOIN public.knj_companies c ON c.id=b.company_id LEFT JOIN public.knj_runtime_attachments a ON a.message_id=m.id '+aliasJoin;
const messageType=r=>r.type!=='text'?r.type:({'[image]':'image','[document]':'document','[audio]':'audio','[video]':'video','[sticker]':'sticker','[Sticker]':'sticker'})[r.body]||'text';
// Parity projection shared by GET message/history and webhook enrichment:
// quoted ref, location/contact payload, ptt, reactions, edited/deleted.
const messageParity=r=>{
  const payload=r.wa_payload&&typeof r.wa_payload==='object'?r.wa_payload:{};
  return parityFields({
    quoted_message_id:r.quoted_external_id||undefined,quoted_preview:r.quoted_preview||undefined,
    location:payload.location,contact_card:payload.contact_card,ptt:payload.ptt===true,
    edited:r.wa_edited_at!=null,deleted:r.wa_revoked_at!=null,forwarded:r.wa_forwarded===true,
    ...(r.own_reaction||r.contact_reaction?{reaction:{
      emoji:r.own_reaction||r.contact_reaction,target_message_id:r.id,from_me:!!r.own_reaction}}:{})
  });
};
const messageResult=(instanceId,r)=>{
 if(!r)return null;
 const type=messageType(r);
 return {id:r.id,instance_id:String(instanceId),...contactIdentityFields(r.contact,r.alias_pn,r.alias_lid),
  contact_name:r.contact_name||null,body:r.body,type,
  media:['image','video','audio','document','sticker'].includes(type)
    ?{kind:type,mimetype:r.media_mime||(type==='sticker'?'image/webp':null),filename:r.media_filename||null}:null,
  ...messageParity(r),
  ...senderIdentityFields({direction:r.direction,origin:r.origin,contact_name:r.contact_name||null}),
  status:messageStatus(r.wa_status,r.direction),created_at:r.created_at};
};
// Agenda sync projection: the webhook appointment shape plus origin, so a
// CRM reconciling via GET can tell its own rows (source:'crm', external_id)
// from KNJ-originated ones (source:'knj', external_id null, id is KNJ's).
const appointmentResult=r=>({...appointmentPayload(r),source:r.source==='crm'?'crm':'knj',external_id:r.external_id??null});
const webhookResult=(instanceId,r)=>({instance_id:String(instanceId),url:r?.url??null,events:r?.events??[],enabled:!!r?.enabled,secret_set:!!r?.secret_set});
// Conversation AI state from chat_modes rows for the phone JID and its LID
// alias. manual = any active pause; paused_until = null when indefinite.
function conversationAiResult(instanceId,phone,r){
 const manual=!!r?.manual;
 return {instance_id:String(instanceId),...contactIdentityFields(phoneToJid(phone),phoneToJid(phone),r?.lid||null),
  contact_name:r?.contact_name||null,ai_enabled:!manual,manual,
  paused_until:manual?(r.paused_until||null):null,
  global_ai_enabled:!!r?.global_ai_enabled,
  effective_ai_enabled:!!r?.global_ai_enabled&&!manual,
  updated_at:r?.updated_at||null};
}
async function conversationAiRow(q,id,phone){
 const pn=phoneToJid(phone);
 return row(q,`SELECT b.ai_enabled AS global_ai_enabled,
   (SELECT lid FROM public.knj_runtime_contact_aliases WHERE bot_id=$1 AND pn=$2 LIMIT 1) AS lid,
   coalesce((SELECT manual AND (paused_until IS NULL OR paused_until>now()) FROM public.knj_runtime_chat_modes WHERE bot_id=$1 AND contact IN ($2,(SELECT lid FROM public.knj_runtime_contact_aliases WHERE bot_id=$1 AND pn=$2)) ORDER BY updated_at DESC,manual ASC LIMIT 1),false) AS manual,
   (SELECT CASE WHEN manual AND (paused_until IS NULL OR paused_until>now()) THEN paused_until ELSE NULL END FROM public.knj_runtime_chat_modes WHERE bot_id=$1 AND contact IN ($2,(SELECT lid FROM public.knj_runtime_contact_aliases WHERE bot_id=$1 AND pn=$2)) ORDER BY updated_at DESC,manual ASC LIMIT 1) AS paused_until,
   (SELECT max(updated_at) FROM public.knj_runtime_chat_modes WHERE bot_id=$1 AND contact IN ($2,(SELECT lid FROM public.knj_runtime_contact_aliases WHERE bot_id=$1 AND pn=$2))) AS updated_at,
   coalesce(nullif((SELECT name FROM public.knj_tenant_contacts WHERE bot_id=$1 AND contact IN ($2,(SELECT lid FROM public.knj_runtime_contact_aliases WHERE bot_id=$1 AND pn=$2)) AND name<>'' LIMIT 1),''),(SELECT name FROM public.knj_tenant_names WHERE bot_id=$1 AND contact IN ($2,(SELECT lid FROM public.knj_runtime_contact_aliases WHERE bot_id=$1 AND pn=$2)) ORDER BY CASE source WHEN 'saved' THEN 1 WHEN 'verified' THEN 2 ELSE 3 END LIMIT 1),'') AS contact_name
  FROM public.knj_managed_bots b WHERE b.id=$1`,[id,pn]);
}
export function createManagementStore(pool){
 let webhookTable=null,messagingTables=null,agendaTable=null;
 const ensureMessaging=()=>messagingTables??=(async()=>{
  await pool.query("CREATE TABLE IF NOT EXISTS public.knj_runtime_chat_modes(bot_id bigint NOT NULL REFERENCES public.knj_managed_bots(id),contact text NOT NULL,manual boolean NOT NULL DEFAULT false,PRIMARY KEY(bot_id,contact))");
  await pool.query("ALTER TABLE public.knj_runtime_chat_modes ADD COLUMN IF NOT EXISTS paused_until timestamptz, ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now(), ADD COLUMN IF NOT EXISTS updated_by text");
  await pool.query("ALTER TABLE public.knj_runtime_messages ADD COLUMN IF NOT EXISTS origin text");
  await pool.query("ALTER TABLE public.knj_runtime_messages ADD COLUMN IF NOT EXISTS wa_type text, ADD COLUMN IF NOT EXISTS wa_payload jsonb, ADD COLUMN IF NOT EXISTS quoted_external_id text, ADD COLUMN IF NOT EXISTS quoted_preview text, ADD COLUMN IF NOT EXISTS own_reaction text, ADD COLUMN IF NOT EXISTS contact_reaction text, ADD COLUMN IF NOT EXISTS wa_edited_at bigint, ADD COLUMN IF NOT EXISTS wa_revoked_at bigint, ADD COLUMN IF NOT EXISTS wa_forwarded boolean NOT NULL DEFAULT false");
  await pool.query("CREATE TABLE IF NOT EXISTS public.knj_runtime_contact_aliases(bot_id bigint NOT NULL REFERENCES public.knj_managed_bots(id) ON DELETE CASCADE,lid text NOT NULL,pn text NOT NULL,updated_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(bot_id,lid))");
  await pool.query("CREATE INDEX IF NOT EXISTS knj_runtime_contact_aliases_pn_idx ON public.knj_runtime_contact_aliases(bot_id,pn)");
  await pool.query("CREATE TABLE IF NOT EXISTS public.knj_tenant_names(bot_id bigint NOT NULL REFERENCES public.knj_managed_bots(id),contact text NOT NULL,source text NOT NULL,name text NOT NULL,PRIMARY KEY(bot_id,contact,source))");
  await pool.query("CREATE TABLE IF NOT EXISTS public.knj_tenant_contacts(bot_id bigint NOT NULL REFERENCES public.knj_managed_bots(id),contact text NOT NULL,name text NOT NULL DEFAULT '',stage text NOT NULL DEFAULT 'nuevo',tags text[] NOT NULL DEFAULT '{}',notes text NOT NULL DEFAULT '',PRIMARY KEY(bot_id,contact))");
 })().catch(e=>{messagingTables=null;throw e});
 const ensureAgenda=()=>agendaTable??=pool.query('CREATE TABLE IF NOT EXISTS public.knj_agenda(bot_id bigint PRIMARY KEY REFERENCES public.knj_managed_bots(id) ON DELETE CASCADE,data jsonb NOT NULL)').catch(e=>{agendaTable=null;throw e});
 const ensureWebhooks=()=>webhookTable??=pool.query("CREATE TABLE IF NOT EXISTS public.knj_bot_webhooks (bot_id bigint PRIMARY KEY REFERENCES public.knj_managed_bots(id) ON DELETE CASCADE,url text NOT NULL,secret text NOT NULL,events text[] NOT NULL DEFAULT '{}',enabled boolean NOT NULL DEFAULT true,created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now())").catch(e=>{webhookTable=null;throw e});
 return {
  async listCompanies(scope,after,limit){return (await pool.query('SELECT '+companySelect+' FROM public.knj_companies c WHERE c.deleted_at IS NULL AND c.id>$1 AND ($2::bigint IS NULL OR c.id=$2) ORDER BY c.id LIMIT $3',[after,scope,limit])).rows.map(companyResult)},
  company:(id,scope)=>company(pool,id,scope),
  async createCompany(v,actor){return transaction(pool,async q=>{
    const {id}=await row(q,'INSERT INTO public.knj_companies(name,slug,plan,status,currency,fee_cents,email) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id::text AS id',companyColumns.map(k=>v[k]));
    await audit(q,actor,'company.create',auditTarget(id,null,fieldList(v)));return company(q,id,null);
  })},
  async patchCompany(id,scope,v,actor){return transaction(pool,async q=>{
    if(!await company(q,id,scope,true))throw missing();
    await update(q,'knj_companies',id,v,companyColumns);
    await audit(q,actor,'company.update',auditTarget(id,null,fieldList(v)));return company(q,id,scope);
  })},
  async listBots(scope,filter,after,limit,localOnly=false){
    return (await pool.query('SELECT '+botSelect+' FROM '+botFrom+' WHERE b.id>$1 AND '+botWhere+' AND ($3::bigint IS NULL OR b.company_id=$3) AND (NOT $4::boolean OR b.local_runtime) ORDER BY b.id LIMIT $5',[after,scope,filter,localOnly,limit])).rows;
  },
  bot:(id,scope)=>bot(pool,id,scope),
  async createBot(v,scope,actor){return transaction(pool,async q=>{
    if(!await company(q,v.company_id,scope,true))throw missing();
    const {id}=await row(q,'INSERT INTO public.knj_managed_bots(company_id,name,token_hash,reply_limit,user_limit,expires,enabled,local_runtime) VALUES($1,$2,$3,$4,$5,$6,$7,true) RETURNING id::text AS id',[v.company_id,v.name,tokenHash(newBotToken()),v.reply_limit,v.user_limit,v.expires,v.enabled]);
    await audit(q,actor,'bot.create',auditTarget(v.company_id,id,fieldList(v)));return bot(q,id,scope);
  })},
  async patchBot(id,scope,v,actor){return transaction(pool,async q=>{
    const b=await bot(q,id,scope,true);if(!b)throw missing();
    await update(q,'knj_managed_bots',id,v,botColumns);
    await audit(q,actor,'bot.update',auditTarget(b.company_id,id,fieldList(v)));return bot(q,id,scope);
  })},
  async settings(id,scope){return row(pool,'SELECT b.id::text AS id,b.prompt,b.ai_enabled,b.prompt_updated_at,b.conversation_settings FROM '+botFrom+' WHERE b.id=$1 AND '+botWhere+' AND b.local_runtime',[id,scope])},
  async patchSettings(id,scope,v,actor,aiAvailable){return transaction(pool,async q=>{
    const b=await bot(q,id,scope,true);if(!b?.local_runtime)throw missing();
    if(v.ai_enabled===true&&!aiAvailable)throw conflict('La IA central no tiene una clave configurada.');
    const before=await row(q,'SELECT prompt,ai_enabled,conversation_settings FROM public.knj_managed_bots WHERE id=$1',[id]);
    const prompt=v.prompt??before.prompt,enabled=v.ai_enabled??before.ai_enabled;
    // Skip the write (and prompt_updated_at churn) when a re-sync sends
    // the same prompt/enabled values it already has.
    if(prompt!==before.prompt||enabled!==before.ai_enabled)await q.query('UPDATE public.knj_managed_bots SET prompt=$2,ai_enabled=$3,ai_secret=NULL,prompt_updated_at=now() WHERE id=$1',[id,prompt,enabled]);
    if(v.conversation_settings){const merged=enhancementSettings({...before.conversation_settings,...v.conversation_settings});await q.query('UPDATE public.knj_managed_bots SET conversation_settings=$2 WHERE id=$1',[id,JSON.stringify(merged)])}
    await audit(q,actor,'bot.settings.update',auditTarget(b.company_id,id,settingsFieldList(v)));
    return row(q,'SELECT id::text AS id,prompt,ai_enabled,prompt_updated_at,conversation_settings FROM public.knj_managed_bots WHERE id=$1',[id]);
  })},
  async listAccounts(id,scope,after,limit){
    if(!await bot(pool,id,scope))throw missing();
    // Repeat the scope predicate in the query (never rely solely on a preceding lookup).
    return (await pool.query('SELECT a.email,a.role,a.enabled,a.revision::text AS revision FROM public.knj_central_accounts a JOIN public.knj_managed_bots b ON b.id=a.bot_id JOIN public.knj_companies c ON c.id=b.company_id WHERE b.id=$1 AND '+botWhere+' AND a.email>$3 ORDER BY a.email LIMIT $4',[id,scope,after,limit])).rows;
  },
  async account(id,scope,email){return row(pool,'SELECT a.email,a.role,a.enabled,a.revision::text AS revision FROM public.knj_central_accounts a JOIN public.knj_managed_bots b ON b.id=a.bot_id JOIN public.knj_companies c ON c.id=b.company_id WHERE b.id=$1 AND '+botWhere+' AND a.email=$3',[id,scope,email])},
  async createAccount(id,scope,v,hash,actor){return transaction(pool,async q=>{
    const b=await bot(q,id,scope,true);if(!b)throw missing();
    if(await row(q,'SELECT 1 FROM public.knj_central_accounts WHERE bot_id=$1 AND email=$2',[id,v.email]))throw conflict('Ya existe la cuenta.');
    await assertAccountLimit(q,b,v.role,null);
    const a=await row(q,'INSERT INTO public.knj_central_accounts(bot_id,email,role,password_hash) VALUES($1,$2,$3,$4) RETURNING '+accountSelect,[id,v.email,v.role,hash]);
    await audit(q,actor,'account.create',auditTarget(b.company_id,id,fieldList(v,['password'])));return a;
  })},
  async patchAccount(id,scope,previous,v,hash,actor){return transaction(pool,async q=>{
    const b=await bot(q,id,scope,true);if(!b)throw missing();
    const old=await row(q,'SELECT '+accountSelect+' FROM public.knj_central_accounts WHERE bot_id=$1 AND email=$2 FOR UPDATE',[id,previous]);if(!old)throw missing();
    const next={email:v.email??old.email,role:v.role??old.role,enabled:v.enabled??old.enabled};
    if(old.role==='owner'&&next.role!=='owner')throw conflict('No se puede cambiar el rol del titular.');
    if(next.enabled&&(!old.enabled||next.role!==old.role))await assertAccountLimit(q,b,next.role,previous);
    const a=await row(q,'UPDATE public.knj_central_accounts SET email=$3,role=$4,enabled=$5,password_hash=coalesce($6,password_hash),revision=revision+1 WHERE bot_id=$1 AND email=$2 RETURNING '+accountSelect,[id,previous,next.email,next.role,next.enabled,hash??null]);
    await q.query('DELETE FROM public.knj_login_tickets WHERE bot_id=$1 AND email IN ($2,$3)',[id,previous,next.email]);
    if(old.role==='owner'&&next.email!==previous)await q.query('UPDATE public.knj_companies SET email=$3 WHERE id=$1 AND email=$2',[b.company_id,previous,next.email]);
    await audit(q,actor,'account.update',auditTarget(b.company_id,id,fieldList(v,hash?['password']:[])));return a;
  })},
  async getMessage(id,scope,messageId){
    await ensureMessaging();
    return messageResult(id,await row(pool,'SELECT '+messageSelect+' FROM '+messageFrom+' WHERE m.bot_id=$1 AND '+botWhere+' AND m.external_id=$3 ORDER BY m.id DESC LIMIT 1',[id,scope,messageId]));
  },
  async listConversations(id,scope,after,limit){
    if(!await bot(pool,id,scope))throw missing();
    await ensureMessaging();
    // Merge LID and phone-JID threads of the same person via the alias table.
    const rows=(await pool.query(`SELECT latest.contact,latest.alias_pn,latest.alias_lid,latest.body AS last_body,latest.direction AS last_direction,latest.origin AS last_origin,latest.created_at AS last_at,latest.id::text AS cursor,b.ai_enabled AS global_ai_enabled,
      coalesce(nullif((SELECT name FROM public.knj_tenant_contacts WHERE bot_id=$1 AND contact IN (latest.contact,latest.alias_pn,latest.alias_lid) AND name<>'' ORDER BY CASE WHEN contact=latest.contact THEN 0 ELSE 1 END LIMIT 1),''),(SELECT name FROM public.knj_tenant_names WHERE bot_id=$1 AND contact IN (latest.contact,latest.alias_pn,latest.alias_lid) ORDER BY CASE source WHEN 'saved' THEN 1 WHEN 'verified' THEN 2 ELSE 3 END LIMIT 1),'') AS contact_name,
      coalesce((SELECT manual AND (paused_until IS NULL OR paused_until>now()) FROM public.knj_runtime_chat_modes WHERE bot_id=$1 AND contact IN (latest.contact,latest.alias_pn,latest.alias_lid) ORDER BY updated_at DESC,manual ASC LIMIT 1),false) AS manual,
      (SELECT CASE WHEN manual AND (paused_until IS NULL OR paused_until>now()) THEN paused_until ELSE NULL END FROM public.knj_runtime_chat_modes WHERE bot_id=$1 AND contact IN (latest.contact,latest.alias_pn,latest.alias_lid) ORDER BY updated_at DESC,manual ASC LIMIT 1) AS paused_until
     FROM (SELECT DISTINCT ON (canonical) canonical,contact,alias_pn,alias_lid,body,direction,origin,created_at,id FROM (
       SELECT coalesce(al.pn,m.contact) AS canonical,m.contact,al.pn AS alias_pn,al.lid AS alias_lid,m.body,m.direction,m.origin,m.created_at,m.id
       FROM public.knj_runtime_messages m LEFT JOIN public.knj_runtime_contact_aliases al ON al.bot_id=m.bot_id AND (al.lid=m.contact OR al.pn=m.contact)
       WHERE m.bot_id=$1 AND (m.contact LIKE '%@s.whatsapp.net' OR m.contact LIKE '%@lid')
     ) merged ORDER BY canonical,id DESC) latest
     JOIN public.knj_managed_bots b ON b.id=$1 JOIN public.knj_companies c ON c.id=b.company_id
     WHERE ${botWhere} AND ($3::bigint IS NULL OR latest.id<$3) ORDER BY latest.id DESC LIMIT $4`,[id,scope,after,limit])).rows;
    return rows.map(r=>{const last=senderIdentityFields({direction:r.last_direction,origin:r.last_origin,contact_name:r.contact_name||null});
      return {...contactIdentityFields(r.contact,r.alias_pn,r.alias_lid),contact_name:r.contact_name||null,
      last_body:r.last_body,last_direction:last.direction,last_origin:last.origin,
      last_from_me:last.from_me,last_sender_type:last.sender_type,last_sender_name:last.sender_name,last_at:r.last_at,
      ai_enabled:!r.manual,manual:!!r.manual,paused_until:r.manual?(r.paused_until||null):null,
      global_ai_enabled:!!r.global_ai_enabled,effective_ai_enabled:!!r.global_ai_enabled&&!r.manual,
      cursor:r.cursor}});
  },
  async listConversationMessages(id,scope,contact,after,limit){
    if(!await bot(pool,id,scope))throw missing();
    await ensureMessaging();
    // contact is the phone JID; include the same person's LID thread too.
    const rows=(await pool.query('SELECT '+messageSelect+',m.id::text AS cursor FROM '+messageFrom+' WHERE m.bot_id=$1 AND '+botWhere+' AND (m.contact=$3 OR al.pn=$3 OR al.lid=$3) AND ($4::bigint IS NULL OR m.id<$4) ORDER BY m.id DESC LIMIT $5',[id,scope,contact,after,limit])).rows;
    return rows.map(r=>({...messageResult(id,r),cursor:r.cursor}));
  },
  async getMessageAttachment(id,scope,contact,messageId){
    await ensureMessaging();
    // Archived bytes for one message by external WhatsApp id. The company
    // scope predicate (botWhere) is repeated here, never relying solely on
    // the handler's preceding bot lookup, and the conversation match is
    // alias-aware like listConversationMessages: contact may be the phone
    // JID while the message is stored under the same person's LID (or the
    // reverse). Revoked messages never serve bytes (their archive row is
    // deleted on revoke; the predicate keeps that true even if a row
    // lingers). Content is only selected while unexpired, so an expired
    // archive reports {expired:true} without transferring bytes that must
    // not be served; a row archived without content (storage quota at
    // archive time) reports {unavailable:true}. No message, no archive
    // row, or another company all return null.
    const r=await row(pool,`SELECT a.filename,a.mime,a.kind,
      CASE WHEN a.expires_at>now() THEN a.content END AS content,
      (a.expires_at<=now()) AS expired
     FROM public.knj_runtime_messages m
     JOIN public.knj_managed_bots b ON b.id=m.bot_id
     JOIN public.knj_companies c ON c.id=b.company_id
     LEFT JOIN public.knj_runtime_attachments a ON a.message_id=m.id
     ${aliasJoin}
     WHERE m.bot_id=$1 AND ${botWhere} AND m.external_id=$3
       AND (m.contact=$4 OR al.pn=$4 OR al.lid=$4)
       AND m.wa_revoked_at IS NULL
     ORDER BY (a.message_id IS NOT NULL) DESC,m.id DESC LIMIT 1`,[id,scope,messageId,contact]);
    if(!r||r.filename==null)return null;
    if(r.expired)return {expired:true};
    if(!Buffer.isBuffer(r.content)||!r.content.length)return {unavailable:true};
    return {filename:r.filename,mime:r.mime,kind:r.kind,content:r.content};
  },
  async getConversationAi(id,scope,phone){
    const b=await bot(pool,id,scope);if(!b?.local_runtime)throw missing();
    await ensureMessaging();
    return conversationAiResult(id,phone,await conversationAiRow(pool,id,phone));
  },
  async setConversationAi(id,scope,phone,fields,actor){
    await ensureMessaging();
    return transaction(pool,async q=>{
      const b=await bot(q,id,scope,true);if(!b?.local_runtime)throw missing();
      const pn=phoneToJid(phone);
      const alias=await row(q,'SELECT lid FROM public.knj_runtime_contact_aliases WHERE bot_id=$1 AND pn=$2 LIMIT 1',[id,pn]);
      const contacts=[pn,...(alias?.lid?[alias.lid]:[])];
      for(const contact of contacts)
        await q.query("INSERT INTO public.knj_runtime_chat_modes(bot_id,contact,manual,paused_until,updated_at,updated_by) VALUES($1,$2,$3,$4,now(),$5) ON CONFLICT(bot_id,contact) DO UPDATE SET manual=excluded.manual,paused_until=excluded.paused_until,updated_at=now(),updated_by=excluded.updated_by",
          [id,contact,!fields.ai_enabled,fields.ai_enabled?null:fields.paused_until,'api:'+actor]);
      await audit(q,actor,fields.ai_enabled?'conversation.ai.resume':'conversation.ai.pause',auditTarget(b.company_id,id,fields.reason?'reason:'+fields.reason:undefined));
      return conversationAiResult(id,phone,await conversationAiRow(q,id,phone));
    });
  },
  async getWebhook(id,scope){
    if(!await bot(pool,id,scope))throw missing();
    await ensureWebhooks();
    return webhookResult(id,await row(pool,'SELECT w.url,w.events,w.enabled,(w.secret IS NOT NULL) AS secret_set FROM public.knj_bot_webhooks w JOIN public.knj_managed_bots b ON b.id=w.bot_id JOIN public.knj_companies c ON c.id=b.company_id WHERE w.bot_id=$1 AND '+botWhere,[id,scope]));
  },
  async putWebhook(id,scope,v,actor){
    await ensureWebhooks();
    return transaction(pool,async q=>{
      const b=await bot(q,id,scope,true);if(!b?.local_runtime)throw missing();
      const existing=await row(q,'SELECT secret FROM public.knj_bot_webhooks WHERE bot_id=$1 FOR UPDATE',[id]);
      const secret=v.secret??existing?.secret;
      if(!secret)throw invalid('El secreto del webhook es obligatorio la primera vez.');
      const saved=await row(q,'INSERT INTO public.knj_bot_webhooks(bot_id,url,secret,events,enabled) VALUES($1,$2,$3,$4,$5) ON CONFLICT(bot_id) DO UPDATE SET url=excluded.url,secret=excluded.secret,events=excluded.events,enabled=excluded.enabled,updated_at=now() RETURNING url,events,enabled,true AS secret_set',[id,v.url,secret,v.events,v.enabled]);
      await audit(q,actor,'webhook.update',auditTarget(b.company_id,id,fieldList(v)));
      return webhookResult(id,saved);
    });
  },
  async deleteWebhook(id,scope,actor){
    await ensureWebhooks();
    return transaction(pool,async q=>{
      const b=await bot(q,id,scope,true);if(!b?.local_runtime)throw missing();
      await q.query('DELETE FROM public.knj_bot_webhooks WHERE bot_id=$1',[id]);
      await audit(q,actor,'webhook.delete',auditTarget(b.company_id,id));
      return webhookResult(id,null);
    });
  },
  // CRM -> KNJ agenda sync. Same knj_agenda row the booking flow locks
  // (SELECT ... FOR UPDATE), so a CRM upsert and a chat booking serialize
  // and availability always sees both. Company scope is enforced by the
  // bot lookup (another company's instance is the generic 404).
  async listAppointments(id,scope){
    const b=await bot(pool,id,scope);if(!b?.local_runtime)throw missing();
    await ensureAgenda();
    const r=await row(pool,'SELECT data FROM public.knj_agenda WHERE bot_id=$1',[id]);
    const nowMs=Date.now();
    return (r?.data?.rows||[]).filter(x=>x.status!=='cancelada'&&x.start>nowMs)
      .sort((a,b)=>a.start-b.start).map(appointmentResult);
  },
  async putAppointment(id,scope,externalId,fields,actor){
    await ensureAgenda();
    return transaction(pool,async q=>{
      const b=await bot(q,id,scope,true);if(!b?.local_runtime)throw missing();
      await q.query('INSERT INTO public.knj_agenda(bot_id,data) VALUES($1,$2) ON CONFLICT DO NOTHING',[id,{config:agendaDefaults,rows:[],sessions:{}}]);
      const d=(await q.query('SELECT data FROM public.knj_agenda WHERE bot_id=$1 FOR UPDATE',[id])).rows[0].data;
      d.config={...agendaDefaults,...d.config};d.rows??=[];d.sessions??={};
      const saved=upsertCrmAppointment(d,externalId,fields);
      await q.query('UPDATE public.knj_agenda SET data=$2 WHERE bot_id=$1',[id,d]);
      await audit(q,actor,'appointment.upsert',auditTarget(b.company_id,id,fieldList(fields)));
      return appointmentResult(saved);
    });
  },
  async deleteAppointment(id,scope,externalId,actor){
    await ensureAgenda();
    return transaction(pool,async q=>{
      const b=await bot(q,id,scope,true);if(!b?.local_runtime)throw missing();
      await q.query('INSERT INTO public.knj_agenda(bot_id,data) VALUES($1,$2) ON CONFLICT DO NOTHING',[id,{config:agendaDefaults,rows:[],sessions:{}}]);
      const d=(await q.query('SELECT data FROM public.knj_agenda WHERE bot_id=$1 FOR UPDATE',[id])).rows[0].data;
      const saved=cancelCrmAppointment(d,externalId);
      if(!saved)throw missing();
      await q.query('UPDATE public.knj_agenda SET data=$2 WHERE bot_id=$1',[id,d]);
      await audit(q,actor,'appointment.delete',auditTarget(b.company_id,id));
      return appointmentResult(saved);
    });
  },
  // Internal only (webhook dispatch): includes the secret, never expose via API.
  async webhookConfigForDispatch(botId){
    await ensureWebhooks();
    return row(pool,'SELECT w.url,w.secret,w.events,w.enabled,b.company_id::text AS company_id FROM public.knj_bot_webhooks w JOIN public.knj_managed_bots b ON b.id=w.bot_id JOIN public.knj_companies c ON c.id=b.company_id WHERE w.bot_id=$1 AND b.deleted_at IS NULL AND c.deleted_at IS NULL',[botId]);
  },
  async messageForDispatch(botId,messageId){
    await ensureMessaging();
    const r=await row(pool,'SELECT '+messageSelect+' FROM '+messageFrom+' WHERE m.bot_id=$1 AND b.deleted_at IS NULL AND c.deleted_at IS NULL AND m.external_id=$2 ORDER BY m.id DESC LIMIT 1',[botId,messageId]);
    if(!r)return null;
    const {instance_id,...message}=messageResult(botId,r);
    return message;
  },
  audit:(actor,action,target)=>audit(pool,actor,action,target)
 };
}

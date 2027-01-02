import {bookingStore} from './booking.js';
import {createChannelStore} from './channel-store.js';
import {createOutboundQueueStore} from './outbound-queue.js';
import {createScheduledStore} from './scheduled-messages.js';
import {createDataSourceStore} from './data-sources.js';
import {createQuotaAlertStore,createQuotaAlerter} from './quota-alerts.js';
import {normalizeFlow} from './visual-flow.js';
import {duplicateManagedBot} from './bot-duplication.js';
import {createManagementKeyStore} from './management-key-store.js';
import {createManagementStore} from './management-api-store.js';
import {attachmentLimit,safeAttachmentName,inlineAttachmentMime} from './chat-attachments.js';
import {canonicalJid} from './identity.js';
import {searchRuntimeMessages} from './chat-search.js';
import {starredMessages,pinnedMessage,applyMessageMark} from './message-marks.js';
import {databasePoolMax} from './pool-config.js';
import {TRASH_RETENTION_DAYS,cleanupTargets} from './retention.js';
import {PENDING_REPLY_STATUSES,AI_REACTIVATION_TIMEOUT_MS,AI_REACTIVATION_AUTO_MAX_AGE_MS} from './ai-reactivation.js';
import pg from 'pg';
const {Pool}=pg;
async function mergeProfiles(c,alias,pn){
 await c.query("INSERT INTO public.knj_contact_names(contact_id,saved_name,push_name,verified_name) SELECT $2,saved_name,push_name,verified_name FROM public.knj_contact_names WHERE contact_id=$1 ON CONFLICT(contact_id) DO UPDATE SET saved_name=coalesce(nullif(knj_contact_names.saved_name,''),excluded.saved_name),push_name=coalesce(nullif(knj_contact_names.push_name,''),excluded.push_name),verified_name=coalesce(nullif(knj_contact_names.verified_name,''),excluded.verified_name)",[alias,pn]);
 await c.query("DELETE FROM public.knj_contact_names WHERE contact_id=$1",[alias]);
 if((await c.query("SELECT to_regclass('public.knj_crm') AS t")).rows[0].t)await c.query("INSERT INTO public.knj_crm(contact_id,name,tags,notes,stage) SELECT $2,name,tags,notes,stage FROM public.knj_crm WHERE contact_id=$1 ON CONFLICT(contact_id) DO UPDATE SET name=coalesce(nullif(knj_crm.name,''),excluded.name)",[alias,pn]);
 for(const table of ['knj_crm_tasks','knj_quotes','knj_crm_activity'])if((await c.query("SELECT to_regclass($1) AS t",['public.'+table])).rows[0].t)await c.query("UPDATE public."+table+" SET contact_id=$2 WHERE contact_id=$1",[alias,pn]);
 if((await c.query("SELECT to_regclass('public.knj_crm_owners') AS t")).rows[0].t)await c.query("INSERT INTO public.knj_crm_owners(contact_id,owner_email,value_cents,currency) SELECT $2,owner_email,value_cents,currency FROM public.knj_crm_owners WHERE contact_id=$1 ON CONFLICT DO NOTHING",[alias,pn]);
}
// Manual (AI paused) state for one person may live under two identities:
// the phone JID and the WhatsApp LID. Rows are written from different
// surfaces (CRM API by phone, operator inbox by LID thread, human sends),
// and an alias row may only be learned after a pause was recorded under
// the other identity. The most recent explicit write across identities
// wins; a bool_or over both rows made a resume by phone unable to clear
// an older LID pause, so the AI never answered again after reactivating.
export function resolveManualState(rows,now=Date.now()){
 const list=(Array.isArray(rows)?rows:[]).filter(r=>r&&typeof r.manual==='boolean');
 if(!list.length)return false;
 const at=r=>{const t=r.updated_at instanceof Date?r.updated_at.getTime():Date.parse(r.updated_at||'');return Number.isFinite(t)?t:0};
 list.sort((a,b)=>at(b)-at(a)||Number(a.manual)-Number(b.manual));
 const latest=list[0];
 if(!latest.manual)return false;
 if(!latest.paused_until)return true;
 const until=latest.paused_until instanceof Date?latest.paused_until.getTime():Date.parse(latest.paused_until);
 return !Number.isFinite(until)||until>now;
}
export function createDatabase(url=process.env.DATABASE_URL){
  if(!url) throw new Error('DATABASE_URL is required');
  const parsed=new URL(url);
  if(!['postgres:','postgresql:'].includes(parsed.protocol)) throw new Error('Invalid database protocol');
  // Require verified TLS for the external database. Trust a private CA via NODE_EXTRA_CA_CERTS if needed.
  for(const key of ['sslmode','sslcert','sslkey','sslrootcert','uselibpqcompat']) parsed.searchParams.delete(key);
  const mode=process.env.DATABASE_TLS_MODE||'verify-full';
  if(!['verify-full','require'].includes(mode))throw new Error('Invalid DATABASE_TLS_MODE');
  const ca=process.env.DATABASE_CA_BASE64?Buffer.from(process.env.DATABASE_CA_BASE64,'base64').toString('utf8'):undefined;
  if(mode==='require')console.warn('Database TLS encryption enabled without certificate verification; use verify-full for production');
  const pool=new Pool({connectionString:parsed.toString(),ssl:{rejectUnauthorized:mode==='verify-full',...(ca?{ca}:{})},max:databasePoolMax(),connectionTimeoutMillis:5000,idleTimeoutMillis:30000,statement_timeout:10000});
  pool.on('error',()=>console.error('Database idle connection error'));
  const quotaAlertStore=createQuotaAlertStore(pool);
  const quotaAlerter=createQuotaAlerter({store:quotaAlertStore});
  return {
    ...bookingStore(pool),...createOutboundQueueStore(pool),...createScheduledStore(pool),...createDataSourceStore(pool),...quotaAlertStore,channels:createChannelStore(pool),
    management:createManagementStore(pool),
    managementKeys:createManagementKeyStore(pool),
    async init(){
      await pool.query(`CREATE TABLE IF NOT EXISTS public.knj_bot_messages (
        id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        contact_id TEXT NOT NULL,
        incoming TEXT NOT NULL,
        outgoing TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`);
      await pool.query('CREATE INDEX IF NOT EXISTS knj_bot_messages_contact_idx ON public.knj_bot_messages (contact_id, id DESC)');
    },
    async initInbox(){
      await pool.query("CREATE TABLE IF NOT EXISTS public.knj_chat_events (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, contact_id text NOT NULL, direction text NOT NULL CHECK(direction IN ('in','out')), body text NOT NULL, source text NOT NULL, external_id text UNIQUE, created_at timestamptz NOT NULL DEFAULT now())");
      await pool.query("CREATE INDEX IF NOT EXISTS knj_chat_events_contact_idx ON public.knj_chat_events(contact_id,id DESC)");
      await pool.query("CREATE TABLE IF NOT EXISTS public.knj_chat_modes (contact_id text PRIMARY KEY, manual boolean NOT NULL DEFAULT false)");
      await pool.query("INSERT INTO public.knj_chat_events(contact_id,direction,body,source,external_id,created_at) SELECT contact_id,'in',incoming,'legacy','legacy-in-'||id,created_at FROM public.knj_bot_messages WHERE incoming<>'' UNION ALL SELECT contact_id,'out',outgoing,'legacy','legacy-out-'||id,created_at FROM public.knj_bot_messages WHERE outgoing<>'' ON CONFLICT(external_id) DO NOTHING");
    },
    async initAliases(){await pool.query("CREATE TABLE IF NOT EXISTS public.knj_contact_aliases (lid text PRIMARY KEY,pn text NOT NULL)");await pool.query("CREATE TABLE IF NOT EXISTS public.knj_contact_names (contact_id text PRIMARY KEY,saved_name text NOT NULL DEFAULT '',push_name text NOT NULL DEFAULT '',verified_name text NOT NULL DEFAULT '')")},
    async saveContactName(r){const contact=canonicalJid(r.contact);if(!contact)return;await pool.query("INSERT INTO public.knj_contact_names(contact_id,saved_name,push_name,verified_name) VALUES(coalesce((SELECT pn FROM public.knj_contact_aliases WHERE lid=$1),$1),$2,$3,$4) ON CONFLICT(contact_id) DO UPDATE SET saved_name=coalesce(nullif(excluded.saved_name,''),knj_contact_names.saved_name),push_name=coalesce(nullif(excluded.push_name,''),knj_contact_names.push_name),verified_name=coalesce(nullif(excluded.verified_name,''),knj_contact_names.verified_name)",[contact,r.savedName||'',r.pushName||'',r.verifiedName||''])},
    async repairIdentities(){const {rows}=await pool.query("SELECT DISTINCT contact_id FROM public.knj_chat_events");for(const r of rows){const normalized=canonicalJid(r.contact_id);if(normalized&&normalized!==r.contact_id)await this.mergeIdentity(r.contact_id,await this.resolveContact(normalized))}},
    async mergeIdentity(alias,pn){const c=await pool.connect();try{await c.query('BEGIN');await c.query("SELECT pg_advisory_xact_lock(721039)");await c.query("UPDATE public.knj_chat_events SET contact_id=$2 WHERE contact_id=$1",[alias,pn]);await c.query("INSERT INTO public.knj_chat_modes(contact_id,manual) SELECT $2,manual FROM public.knj_chat_modes WHERE contact_id=$1 ON CONFLICT(contact_id) DO UPDATE SET manual=knj_chat_modes.manual OR excluded.manual",[alias,pn]);await c.query("DELETE FROM public.knj_chat_modes WHERE contact_id=$1",[alias]);await mergeProfiles(c,alias,pn);await c.query('COMMIT')}catch(e){await c.query('ROLLBACK');throw e}finally{c.release()}},
    async resolveContact(contact){contact=canonicalJid(contact)||contact;const {rows}=await pool.query("SELECT pn FROM public.knj_contact_aliases WHERE lid=$1",[contact]);return rows[0]?.pn||contact},
    async linkContact({lid,pn}){
      if(!/^\d+@lid$/.test(lid)||!/^\d+@s\.whatsapp\.net$/.test(pn))return;
      const c=await pool.connect();try{await c.query('BEGIN');await c.query("SELECT pg_advisory_xact_lock(721039)");
      const existing=await c.query("SELECT pn FROM public.knj_contact_aliases WHERE lid=$1",[lid]);if(existing.rows[0]&&existing.rows[0].pn!==pn){await c.query('ROLLBACK');return}
      await c.query("INSERT INTO public.knj_contact_aliases(lid,pn) VALUES($1,$2) ON CONFLICT DO NOTHING",[lid,pn]);
      await c.query("UPDATE public.knj_chat_events SET contact_id=$2 WHERE contact_id=$1",[lid,pn]);
      await c.query("INSERT INTO public.knj_chat_modes(contact_id,manual) SELECT $2,manual FROM public.knj_chat_modes WHERE contact_id=$1 ON CONFLICT(contact_id) DO UPDATE SET manual=knj_chat_modes.manual OR excluded.manual",[lid,pn]);
      await c.query("DELETE FROM public.knj_chat_modes WHERE contact_id=$1",[lid]);
      await mergeProfiles(c,lid,pn);
      await c.query('COMMIT')}catch(e){await c.query('ROLLBACK');throw e}finally{c.release()}
    },
    async chatEvent(contact,direction,body,source,externalId=null,date=new Date()){contact=canonicalJid(contact)||contact;const c=await pool.connect();try{await c.query('BEGIN');await c.query("SELECT pg_advisory_xact_lock(721039)");const alias=await c.query("SELECT pn FROM public.knj_contact_aliases WHERE lid=$1",[contact]);contact=alias.rows[0]?.pn||contact;if(externalId?.startsWith('wa:')){const suffix=externalId.slice(externalId.indexOf(':',3)+1);const duplicate=await c.query("SELECT id FROM public.knj_chat_events WHERE contact_id=$1 AND direction=$2 AND external_id LIKE 'wa:%' AND substring(external_id from position(':' in substring(external_id from 4))+4)=$3 LIMIT 1",[contact,direction,suffix]);if(duplicate.rowCount){await c.query('COMMIT');return false}}const r=await c.query("INSERT INTO public.knj_chat_events(contact_id,direction,body,source,external_id,created_at) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(external_id) DO NOTHING RETURNING id",[contact,direction,body.slice(0,8000),source,externalId,date]);await c.query('COMMIT');return r.rowCount>0}catch(e){await c.query('ROLLBACK');throw e}finally{c.release()}},
    async chatList(){const {rows}=await pool.query("SELECT recent.*,coalesce(nullif(n.saved_name,''),nullif(n.verified_name,''),nullif(n.push_name,''),'') AS name FROM (SELECT DISTINCT ON (contact_id) contact_id,body,direction,created_at FROM public.knj_chat_events ORDER BY contact_id,created_at DESC,id DESC) recent LEFT JOIN public.knj_contact_names n USING(contact_id) ORDER BY created_at DESC LIMIT 200");return rows.sort((a,b)=>new Date(b.created_at)-new Date(a.created_at)).slice(0,200)},
    async replyHistory(contact,withMedia=true,currentId=''){const {rows}=await pool.query(withMedia?"SELECT e.direction,e.body,e.external_id,m.mime AS media_mime,m.interpretation FROM public.knj_chat_events e LEFT JOIN public.knj_media m ON m.event_id=e.id WHERE e.contact_id=$1 AND (e.direction='out' OR e.id<=coalesce((SELECT id FROM public.knj_chat_events WHERE external_id=$2),e.id)) ORDER BY e.created_at DESC,e.id DESC LIMIT 17":"SELECT direction,body,external_id FROM public.knj_chat_events e WHERE contact_id=$1 AND (direction='out' OR id<=coalesce((SELECT id FROM public.knj_chat_events WHERE external_id=$2),e.id)) ORDER BY created_at DESC,id DESC LIMIT 17",[contact,currentId]);return rows.reverse()},
    async chatHistory(contact,withMedia=true){const {rows}=await pool.query(withMedia?"SELECT e.*,m.mime AS media_mime,m.name AS media_name,m.interpretation FROM public.knj_chat_events e LEFT JOIN public.knj_media m ON m.event_id=e.id WHERE e.contact_id=$1 ORDER BY e.created_at DESC,e.id DESC LIMIT 200":"SELECT * FROM public.knj_chat_events WHERE contact_id=$1 ORDER BY created_at DESC,id DESC LIMIT 200",[contact]);return rows.reverse()},
    async chatMode(contact){const {rows}=await pool.query("SELECT manual FROM public.knj_chat_modes WHERE contact_id=$1",[contact]);return rows[0]?.manual===true},
    async setChatMode(contact,manual){await pool.query("INSERT INTO public.knj_chat_modes(contact_id,manual) VALUES($1,$2) ON CONFLICT(contact_id) DO UPDATE SET manual=excluded.manual",[contact,manual])},
    async initMedia(){await pool.query("CREATE TABLE IF NOT EXISTS public.knj_media (event_id bigint PRIMARY KEY REFERENCES public.knj_chat_events(id) ON DELETE CASCADE,mime text NOT NULL,name text NOT NULL,content bytea NOT NULL,interpretation text NOT NULL DEFAULT '')")},
    async saveMedia(externalId,info,buffer){await pool.query("INSERT INTO public.knj_media(event_id,mime,name,content) SELECT id,$2,$3,$4 FROM public.knj_chat_events WHERE external_id=$1 ON CONFLICT(event_id) DO NOTHING",[externalId,info.mime,info.name,buffer])},
    async mediaInterpretation(externalId,text){await pool.query("UPDATE public.knj_media SET interpretation=$2 WHERE event_id=(SELECT id FROM public.knj_chat_events WHERE external_id=$1)",[externalId,text.slice(0,8000)])},
    async mediaGet(id){const {rows}=await pool.query("SELECT mime,name,content FROM public.knj_media WHERE event_id=$1",[id]);return rows[0]},
    async initTeam(){
      await pool.query("CREATE TABLE IF NOT EXISTS public.knj_team (email text PRIMARY KEY, password_hash text NOT NULL, role text NOT NULL CHECK(role IN ('agent','viewer')), enabled boolean NOT NULL DEFAULT true, revision bigint NOT NULL DEFAULT 1)");
      await pool.query("CREATE TABLE IF NOT EXISTS public.knj_audit (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, actor text NOT NULL, action text NOT NULL, target text NOT NULL DEFAULT '', created_at timestamptz NOT NULL DEFAULT now())");
    },
    async teamList(){const {rows}=await pool.query("SELECT email,role,enabled,revision FROM public.knj_team ORDER BY email LIMIT 200");return rows},
    async teamGet(email){const {rows}=await pool.query("SELECT * FROM public.knj_team WHERE email=$1",[email]);return rows[0]},
    async teamCount(){const {rows}=await pool.query("SELECT count(*)::int AS n FROM public.knj_team WHERE enabled");return rows[0].n},
    async teamSaveLimited(email,hash,role,limit){const c=await pool.connect();try{await c.query('BEGIN');await c.query('SELECT pg_advisory_xact_lock(721043)');const existing=(await c.query("SELECT enabled FROM public.knj_team WHERE email=$1",[email])).rows[0];const count=(await c.query("SELECT count(*)::int AS n FROM public.knj_team WHERE enabled")).rows[0].n;if(limit!==null&&!existing?.enabled&&count>=limit)throw Error('User limit');await c.query("INSERT INTO public.knj_team(email,password_hash,role) VALUES($1,$2,$3) ON CONFLICT(email) DO UPDATE SET password_hash=excluded.password_hash,role=excluded.role,enabled=true,revision=knj_team.revision+1",[email,hash,role]);await c.query('COMMIT')}catch(e){await c.query('ROLLBACK');throw e}finally{c.release()}},
    async teamSave(email,hash,role){await pool.query("INSERT INTO public.knj_team(email,password_hash,role) VALUES($1,$2,$3) ON CONFLICT(email) DO UPDATE SET password_hash=excluded.password_hash,role=excluded.role,enabled=true,revision=knj_team.revision+1",[email,hash,role])},
    async teamDisable(email){await pool.query("UPDATE public.knj_team SET enabled=false,revision=revision+1 WHERE email=$1",[email])},
    async audit(actor,action,target=''){await pool.query("INSERT INTO public.knj_audit(actor,action,target) VALUES($1,$2,$3)",[actor,action,target])},
    async auditList(){const {rows}=await pool.query("SELECT actor,action,target,created_at FROM public.knj_audit ORDER BY id DESC LIMIT 200");return rows},
    async initWorkspace(){
      await pool.query("CREATE TABLE IF NOT EXISTS public.knj_crm (contact_id text PRIMARY KEY,name text NOT NULL DEFAULT '',tags jsonb NOT NULL DEFAULT '[]',notes text NOT NULL DEFAULT '',stage text NOT NULL DEFAULT 'nuevo')");
      await pool.query("CREATE TABLE IF NOT EXISTS public.knj_rules (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,keyword text NOT NULL,answer text NOT NULL)");
      await pool.query("CREATE TABLE IF NOT EXISTS public.knj_workspace (id integer PRIMARY KEY CHECK(id=1),knowledge text NOT NULL DEFAULT '')");
      await pool.query("CREATE TABLE IF NOT EXISTS public.knj_chat_reads (contact_id text PRIMARY KEY,last_id bigint NOT NULL)");
    },
    async initBinding(){await pool.query("CREATE TABLE IF NOT EXISTS public.knj_bot_binding (id integer PRIMARY KEY CHECK(id=1),url text NOT NULL,secret text NOT NULL,updated_at timestamptz NOT NULL DEFAULT now())")},
    async loadBinding(){return (await pool.query("SELECT url,secret FROM public.knj_bot_binding WHERE id=1")).rows[0]},
    async saveBinding(v,replace=false){await pool.query("INSERT INTO public.knj_bot_binding(id,url,secret) VALUES(1,$1,$2) ON CONFLICT(id) "+(replace?"DO UPDATE SET url=excluded.url,secret=excluded.secret,updated_at=now()":"DO NOTHING"),[v.url,v.secret])},
    async initSubscription(){await pool.query("CREATE TABLE IF NOT EXISTS public.knj_usage_monthly (period text PRIMARY KEY,replies bigint NOT NULL DEFAULT 0)")},
    async usage(period){const {rows}=await pool.query("SELECT replies FROM public.knj_usage_monthly WHERE period=$1",[period]);return Number(rows[0]?.replies||0)},
    async reserveReply(period,limit){const r=await pool.query("INSERT INTO public.knj_usage_monthly(period,replies) SELECT $1,1 WHERE $2::bigint IS NULL OR $2>0 ON CONFLICT(period) DO UPDATE SET replies=knj_usage_monthly.replies+1 WHERE $2::bigint IS NULL OR knj_usage_monthly.replies<$2 RETURNING replies",[period,limit]);return r.rowCount>0},
    async initAdvanced(){
      await pool.query("CREATE TABLE IF NOT EXISTS public.knj_applications (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,name text NOT NULL,email text NOT NULL,plan text NOT NULL,details text NOT NULL,status text NOT NULL DEFAULT 'pending',created_at timestamptz NOT NULL DEFAULT now())");
      await pool.query("CREATE TABLE IF NOT EXISTS public.knj_companies (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,name text NOT NULL,slug text NOT NULL UNIQUE,domain text UNIQUE,plan text NOT NULL,status text NOT NULL,currency text NOT NULL,fee_cents bigint NOT NULL)");
      await pool.query("ALTER TABLE public.knj_companies ADD COLUMN IF NOT EXISTS email text NOT NULL DEFAULT ''");
      await pool.query("ALTER TABLE public.knj_applications ADD COLUMN IF NOT EXISTS company_id bigint REFERENCES public.knj_companies(id)");
      await pool.query("ALTER TABLE public.knj_companies ALTER COLUMN domain DROP NOT NULL");
      await pool.query("CREATE TABLE IF NOT EXISTS public.knj_managed_bots (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,company_id bigint NOT NULL REFERENCES public.knj_companies(id),name text NOT NULL,token_hash text NOT NULL UNIQUE,reply_limit integer NOT NULL,user_limit integer NOT NULL,expires date,enabled boolean NOT NULL DEFAULT true,last_seen timestamptz)");
      await pool.query("CREATE TABLE IF NOT EXISTS public.knj_company_payments (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,company_id bigint NOT NULL REFERENCES public.knj_companies(id),reference text NOT NULL,currency text NOT NULL,value_cents bigint NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),UNIQUE(company_id,reference))");
      await pool.query("CREATE TABLE IF NOT EXISTS public.knj_flows (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,title text NOT NULL,keyword text NOT NULL,stage text NOT NULL,yes_reply text NOT NULL,no_reply text NOT NULL,enabled boolean NOT NULL DEFAULT false)");
      await pool.query("CREATE TABLE IF NOT EXISTS public.knj_quote_headers (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,contact_id text NOT NULL,currency text NOT NULL,status text NOT NULL DEFAULT 'borrador',created_at timestamptz NOT NULL DEFAULT now())");
      await pool.query("CREATE TABLE IF NOT EXISTS public.knj_quote_lines (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,quote_id bigint NOT NULL REFERENCES public.knj_quote_headers(id),product_name text NOT NULL,quantity integer NOT NULL,unit_cents bigint NOT NULL)");
      await pool.query("CREATE TABLE IF NOT EXISTS public.knj_custom_fields (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,name text NOT NULL UNIQUE,type text NOT NULL)");
      await pool.query("CREATE TABLE IF NOT EXISTS public.knj_custom_values (contact_id text NOT NULL,field_id bigint REFERENCES public.knj_custom_fields(id),value text NOT NULL,PRIMARY KEY(contact_id,field_id))");
      await pool.query("CREATE TABLE IF NOT EXISTS public.knj_knowledge_docs (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,title text NOT NULL,body text NOT NULL,created_at timestamptz NOT NULL DEFAULT now())");
    },
    async applicationAdd(v){const c=await pool.connect();try{await c.query('BEGIN');await c.query('SELECT pg_advisory_xact_lock(721042)');const r=await c.query("INSERT INTO public.knj_applications(name,email,plan,details) SELECT $1,$2,$3,$4 WHERE NOT EXISTS (SELECT 1 FROM public.knj_applications WHERE email=$2 AND created_at>now()-interval '1 day') AND (SELECT count(*) FROM public.knj_applications WHERE created_at>now()-interval '1 day')<200",[v.name,v.email,v.plan,v.details]);await c.query('COMMIT');return r.rowCount>0}catch(e){await c.query('ROLLBACK');throw e}finally{c.release()}},
    async applications(){return (await pool.query("SELECT * FROM public.knj_applications ORDER BY id DESC LIMIT 500")).rows},
    async approveApplication(id,v,hash){const c=await pool.connect();try{await c.query('BEGIN');const {rows}=await c.query("SELECT * FROM public.knj_applications WHERE id=$1 FOR UPDATE",[id]);const a=rows[0];if(!a||a.company_id||a.status==='declined')throw Error('Application unavailable');const company=(await c.query("INSERT INTO public.knj_companies(name,slug,domain,plan,status,currency,fee_cents,email) VALUES($1,$2,$3,$4,'trial',$5,$6,$7) RETURNING id",[a.name,v.slug,null,a.plan,v.currency,v.fee,a.email])).rows[0];const bot=(await c.query("INSERT INTO public.knj_managed_bots(company_id,name,token_hash,reply_limit,user_limit,expires,local_runtime) VALUES($1,$2,$3,$4,$5,$6,true) RETURNING id",[company.id,v.botName,hash,v.limit,v.users,v.expires])).rows[0];await c.query("UPDATE public.knj_applications SET status='approved',company_id=$2 WHERE id=$1",[id,company.id]);await c.query('COMMIT');return {company:company.id,bot:bot.id,email:a.email}}catch(e){await c.query('ROLLBACK');throw e}finally{c.release()}},
    async applicationStatus(id,status){await pool.query("UPDATE public.knj_applications SET status=$2 WHERE id=$1 AND deleted_at IS NULL",[id,status])},
    async managedBotUpdate(id,v){await pool.query("UPDATE public.knj_managed_bots SET name=$2,reply_limit=$3,user_limit=$4,expires=$5 WHERE id=$1 AND deleted_at IS NULL",[id,v.name,v.limit,v.users,v.expires])},
    async manualActivate(v,hash){const c=await pool.connect();try{await c.query('BEGIN');const company=(await c.query("INSERT INTO public.knj_companies(name,slug,domain,plan,status,currency,fee_cents,email) VALUES($1,$2,$3,$4,'active',$5,$6,$7) RETURNING id",[v.name,v.slug,null,v.plan,v.currency,v.fee,v.email])).rows[0];const b=v.bot;const bot=(await c.query("INSERT INTO public.knj_managed_bots(company_id,name,token_hash,reply_limit,user_limit,expires,local_runtime) VALUES($1,$2,$3,$4,$5,$6,true) RETURNING id",[company.id,b.name,hash,b.limit,b.users,b.expires])).rows[0];await c.query('COMMIT');return {company:company.id,bot:bot.id,email:v.email}}catch(e){await c.query('ROLLBACK');throw e}finally{c.release()}},
    async renewManagedBot(v){const c=await pool.connect();try{await c.query('BEGIN');const r=await c.query("SELECT b.company_id FROM public.knj_managed_bots b JOIN public.knj_companies c ON c.id=b.company_id WHERE b.id=$1 AND b.deleted_at IS NULL AND c.deleted_at IS NULL FOR UPDATE OF c,b",[v.id]);if(!r.rowCount)throw Error('Unknown bot');const company=r.rows[0].company_id;if(v.payment){if(String(company)!==v.payment.company)throw Error('Wrong company');await c.query("INSERT INTO public.knj_company_payments(company_id,reference,currency,value_cents) VALUES($1,$2,$3,$4)",[company,v.payment.reference,v.payment.currency,v.payment.value])}await c.query("UPDATE public.knj_managed_bots SET expires=$2,enabled=true WHERE id=$1",[v.id,v.expires]);await c.query("UPDATE public.knj_companies SET status='active' WHERE id=$1",[company]);await c.query('COMMIT');return company}catch(e){await c.query('ROLLBACK');throw e}finally{c.release()}},
    async companySetStatus(id,status){await pool.query("UPDATE public.knj_companies SET status=$2 WHERE id=$1",[id,status])},
    async initCentralAccounts(){await pool.query("CREATE TABLE IF NOT EXISTS public.knj_central_accounts (bot_id bigint NOT NULL REFERENCES public.knj_managed_bots(id),email text NOT NULL,password_hash text NOT NULL,role text NOT NULL CHECK(role IN ('owner','agent','viewer')),enabled boolean NOT NULL DEFAULT true,revision bigint NOT NULL DEFAULT 1,PRIMARY KEY(bot_id,email))");await pool.query("CREATE TABLE IF NOT EXISTS public.knj_login_tickets (hash text PRIMARY KEY,bot_id bigint NOT NULL REFERENCES public.knj_managed_bots(id),email text NOT NULL,revision bigint NOT NULL,expires timestamptz NOT NULL)")},
        async initExtensionPasswords(){await pool.query("CREATE TABLE IF NOT EXISTS public.knj_extension_passwords (bot_id bigint PRIMARY KEY REFERENCES public.knj_managed_bots(id) ON DELETE CASCADE,password_hash text NOT NULL,revision bigint NOT NULL DEFAULT 1,updated_by text NOT NULL DEFAULT '',updated_at timestamptz NOT NULL DEFAULT now())")},
async initRuntime(){await pool.query("ALTER TABLE public.knj_companies ADD COLUMN IF NOT EXISTS deleted_at timestamptz");await pool.query("ALTER TABLE public.knj_managed_bots ADD COLUMN IF NOT EXISTS deleted_at timestamptz");await pool.query("ALTER TABLE public.knj_managed_bots ADD COLUMN IF NOT EXISTS local_runtime boolean NOT NULL DEFAULT false, ADD COLUMN IF NOT EXISTS desired_running boolean NOT NULL DEFAULT false, ADD COLUMN IF NOT EXISTS runtime_status text NOT NULL DEFAULT 'stopped', ADD COLUMN IF NOT EXISTS runtime_qr text, ADD COLUMN IF NOT EXISTS prompt text NOT NULL DEFAULT '', ADD COLUMN IF NOT EXISTS ai_secret text, ADD COLUMN IF NOT EXISTS prompt_updated_at timestamptz, ADD COLUMN IF NOT EXISTS ai_enabled boolean NOT NULL DEFAULT false, ADD COLUMN IF NOT EXISTS whatsapp_provider text NOT NULL DEFAULT 'baileys'");await pool.query("ALTER TABLE public.knj_managed_bots ALTER COLUMN prompt SET DEFAULT ''");await pool.query("UPDATE public.knj_managed_bots SET prompt='' WHERE prompt_updated_at IS NULL AND prompt='Eres un asistente de atención al cliente.'");await pool.query("CREATE TABLE IF NOT EXISTS public.knj_runtime_secrets (bot_id bigint REFERENCES public.knj_managed_bots(id) ON DELETE CASCADE,label text,value text NOT NULL,PRIMARY KEY(bot_id,label))");await pool.query("CREATE TABLE IF NOT EXISTS public.knj_runtime_messages (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,bot_id bigint REFERENCES public.knj_managed_bots(id),contact text NOT NULL,external_id text NOT NULL,direction text NOT NULL,body text NOT NULL,created_at timestamptz DEFAULT now(),UNIQUE(bot_id,external_id,direction))");await pool.query("CREATE TABLE IF NOT EXISTS public.knj_runtime_usage (bot_id bigint REFERENCES public.knj_managed_bots(id),period text NOT NULL,replies integer NOT NULL DEFAULT 0,PRIMARY KEY(bot_id,period))")},
    async runtimeSecret(id,label){return (await pool.query("SELECT value FROM public.knj_runtime_secrets WHERE bot_id=$1 AND label=$2",[id,label])).rows[0]?.value},
    async runtimeSecrets(id,changes){const c=await pool.connect();try{await c.query('BEGIN');for(const v of changes){if(v.value===null)await c.query("DELETE FROM public.knj_runtime_secrets WHERE bot_id=$1 AND label=$2",[id,v.label]);else await c.query("INSERT INTO public.knj_runtime_secrets(bot_id,label,value) VALUES($1,$2,$3) ON CONFLICT(bot_id,label) DO UPDATE SET value=excluded.value",[id,v.label,v.value])}await c.query('COMMIT')}catch(e){await c.query('ROLLBACK');throw e}finally{c.release()}},
    async runtimeResetAuth(id){const c=await pool.connect();try{await c.query('BEGIN');const r=await c.query("UPDATE public.knj_managed_bots SET runtime_status='stopped',runtime_qr=NULL,desired_running=false WHERE id=$1 AND local_runtime RETURNING id",[id]);if(!r.rowCount)throw Error('Unknown local bot');await c.query("DELETE FROM public.knj_runtime_secrets WHERE bot_id=$1",[id]);await c.query('COMMIT')}catch(e){await c.query('ROLLBACK');throw e}finally{c.release()}},
    async runtimeDesired(id,running){const r=await pool.query("UPDATE public.knj_managed_bots SET local_runtime=true,desired_running=$2 WHERE id=$1 AND deleted_at IS NULL AND EXISTS(SELECT 1 FROM public.knj_companies c WHERE c.id=company_id AND c.deleted_at IS NULL) AND (local_runtime OR last_seen IS NULL) RETURNING id",[id,running]);if(!r.rowCount)throw Error('Bot already linked externally or not found')},
    async runtimeStatus(id,status,qr){await pool.query("UPDATE public.knj_managed_bots SET runtime_status=$2,runtime_qr=$3 WHERE id=$1 AND local_runtime",[id,status,qr])},
    async runtimeWanted(){return (await pool.query("SELECT b.id,b.name,b.runtime_status,c.name AS company_name FROM public.knj_managed_bots b JOIN public.knj_companies c ON c.id=b.company_id WHERE b.deleted_at IS NULL AND c.deleted_at IS NULL AND b.local_runtime AND b.desired_running AND b.enabled AND coalesce(b.whatsapp_provider,'baileys')<>'official' AND c.status IN ('active','trial') AND (b.expires IS NULL OR b.expires>=CURRENT_DATE) ORDER BY b.id LIMIT 100")).rows},
    async runtimeAllowed(id){return (await pool.query("SELECT 1 FROM public.knj_managed_bots b JOIN public.knj_companies c ON c.id=b.company_id WHERE b.id=$1 AND b.deleted_at IS NULL AND c.deleted_at IS NULL AND b.local_runtime AND b.desired_running AND b.enabled AND c.status IN ('active','trial') AND (b.expires IS NULL OR b.expires>=CURRENT_DATE)",[id])).rowCount>0},
    // NULL consent means inherit the bot setting; true/false remain explicit choices.
    async initConversationEnhancements(){await pool.query("ALTER TABLE public.knj_managed_bots ADD COLUMN IF NOT EXISTS conversation_settings jsonb NOT NULL DEFAULT '{}'");await pool.query("CREATE TABLE IF NOT EXISTS public.knj_followup_consent (bot_id bigint REFERENCES public.knj_managed_bots(id),contact text NOT NULL,consent boolean DEFAULT false,last_sent_id bigint,PRIMARY KEY(bot_id,contact))");await pool.query("ALTER TABLE public.knj_followup_consent ALTER COLUMN consent DROP NOT NULL");await pool.query("CREATE TABLE IF NOT EXISTS public.knj_owner_alerts (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,bot_id bigint NOT NULL REFERENCES public.knj_managed_bots(id) ON DELETE CASCADE,contact text NOT NULL,rule text NOT NULL,status text NOT NULL DEFAULT 'pending',reason text,created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now())");await pool.query("CREATE INDEX IF NOT EXISTS knj_owner_alerts_recent_idx ON public.knj_owner_alerts(bot_id,contact,rule,created_at DESC)")},
    // Reserva atómica del aviso al dueño: una sola vez por bot, contacto y
    // regla dentro del enfriamiento. Un aviso fallido libera el reintento
    // a la hora; uno enviado o en curso bloquea hasta cumplir el plazo.
    async ownerAlertClaim(id,contact,rule,cooldownHours){const hours=Math.min(720,Math.max(1,Number(cooldownHours)||24));return (await pool.query("INSERT INTO public.knj_owner_alerts(bot_id,contact,rule) SELECT $1,$2,$3 WHERE NOT EXISTS(SELECT 1 FROM public.knj_owner_alerts WHERE bot_id=$1 AND contact=$2 AND rule=$3 AND ((status IN ('sent','pending','queued') AND created_at>now()-($4::int*interval '1 hour')) OR (status='failed' AND created_at>now()-interval '1 hour'))) RETURNING id",[id,contact,rule,hours])).rows[0]?.id||null},
    async ownerAlertResult(id,claimId,status,reason){await pool.query("UPDATE public.knj_owner_alerts SET status=$3,reason=$4,updated_at=now() WHERE bot_id=$1 AND id=$2",[id,claimId,status,reason?String(reason).slice(0,160):null])},
    async ownerAlertRecent(id,limit=5){return (await pool.query("SELECT id,contact,rule,status,reason,created_at FROM public.knj_owner_alerts WHERE bot_id=$1 ORDER BY id DESC LIMIT $2",[id,Math.min(Math.max(Math.floor(limit)||5,1),20)])).rows},
    async conversationSettingsSave(id,settings){await pool.query("UPDATE public.knj_managed_bots SET conversation_settings=$2 WHERE id=$1 AND local_runtime",[id,JSON.stringify(settings)])},
    async contactMemory(id,contact){return (await pool.query("SELECT direction,body FROM (SELECT direction,CASE WHEN body='[Audio]' AND interpretation IS NOT NULL THEN interpretation ELSE body END AS body,id FROM public.knj_runtime_messages WHERE bot_id=$1 AND contact=$2 AND direction='in' AND wa_revoked_at IS NULL AND created_at>now()-interval '30 days' ORDER BY id DESC LIMIT 30 OFFSET 12) m ORDER BY id",[id,contact])).rows},
    async followupConsentStatus(id,contact){return (await pool.query("SELECT coalesce(c.consent,b.conversation_settings->'followupConsentDefault'='true'::jsonb,false) AS consent FROM public.knj_managed_bots b LEFT JOIN public.knj_followup_consent c ON c.bot_id=b.id AND c.contact=$2 WHERE b.id=$1 AND b.local_runtime",[id,contact])).rows[0]?.consent===true},
    async followupConsent(id,contact,consent){await pool.query("INSERT INTO public.knj_followup_consent(bot_id,contact,consent) VALUES($1,$2,$3) ON CONFLICT(bot_id,contact) DO UPDATE SET consent=excluded.consent",[id,contact,consent])},
    async followupCandidates(id,hours){return (await pool.query("SELECT t.contact,m.id,m.body FROM public.knj_tenant_contacts t JOIN public.knj_managed_bots b ON b.id=t.bot_id LEFT JOIN public.knj_followup_consent c ON c.bot_id=t.bot_id AND c.contact=t.contact JOIN LATERAL (SELECT id,body,direction,created_at,wa_revoked_at FROM public.knj_runtime_messages WHERE bot_id=t.bot_id AND contact=t.contact ORDER BY id DESC LIMIT 1) m ON true WHERE t.bot_id=$1 AND b.local_runtime AND coalesce(c.consent,b.conversation_settings->'followupConsentDefault'='true'::jsonb,false) AND t.stage IN ('contactado','negociacion') AND m.direction='out' AND m.wa_revoked_at IS NULL AND m.created_at<now()-($2::int*interval '1 hour') AND m.created_at>now()-interval '7 days' AND c.last_sent_id IS NULL LIMIT 10",[id,hours])).rows},
    async claimFollowup(id,contact,messageId){return (await pool.query("INSERT INTO public.knj_followup_consent AS c (bot_id,contact,consent,last_sent_id) SELECT b.id,$2,NULL,$3 FROM public.knj_managed_bots b LEFT JOIN public.knj_followup_consent prior ON prior.bot_id=b.id AND prior.contact=$2 WHERE b.id=$1 AND b.local_runtime AND coalesce(prior.consent,b.conversation_settings->'followupConsentDefault'='true'::jsonb,false) AND prior.last_sent_id IS NULL AND $3=(SELECT max(id) FROM public.knj_runtime_messages WHERE bot_id=$1 AND contact=$2) AND EXISTS(SELECT 1 FROM public.knj_runtime_messages WHERE bot_id=$1 AND contact=$2 AND id=$3 AND wa_revoked_at IS NULL) ON CONFLICT(bot_id,contact) DO UPDATE SET last_sent_id=excluded.last_sent_id WHERE c.last_sent_id IS NULL AND coalesce(c.consent,(SELECT conversation_settings->'followupConsentDefault'='true'::jsonb FROM public.knj_managed_bots WHERE id=$1),false) RETURNING contact",[id,contact,messageId])).rowCount>0},
    async runtimeConfig(id){return (await pool.query("SELECT b.id,b.name,b.local_runtime,b.desired_running,b.runtime_status,b.whatsapp_provider,b.prompt,b.ai_secret,b.ai_enabled,b.prompt_updated_at,b.conversation_settings,b.visual_flow,c.name AS company_name FROM public.knj_managed_bots b JOIN public.knj_companies c ON c.id=b.company_id WHERE b.id=$1 AND b.deleted_at IS NULL AND c.deleted_at IS NULL AND b.local_runtime",[id])).rows[0]},
    async runtimeSave(id,prompt,secret,enabled){
      const {rows}=await pool.query(`UPDATE public.knj_managed_bots
       SET prompt=$2,ai_secret=$3,ai_enabled=$4,prompt_updated_at=now()
       WHERE id=$1 AND local_runtime AND deleted_at IS NULL RETURNING prompt,ai_enabled`,[id,prompt,secret,enabled]);
      return rows[0];
    },
    async runtimeSaveQuote(id,contact,external,quotedId){await pool.query("UPDATE public.knj_runtime_messages SET quoted_message_id=$4 WHERE bot_id=$1 AND contact=$2 AND external_id=$3 AND direction='out' AND wa_revoked_at IS NULL",[id,contact,external,quotedId])},
    async runtimeSaveQuoteReference(id,contact,external,direction,quote){
      await pool.query("UPDATE public.knj_runtime_messages SET quoted_external_id=$5, quoted_preview=CASE WHEN EXISTS(SELECT 1 FROM public.knj_runtime_revocations r WHERE r.bot_id=$1 AND r.contact=$2 AND r.external_id=$5) THEN '[Mensaje eliminado]' ELSE $6 END WHERE bot_id=$1 AND contact=$2 AND external_id=$3 AND direction=$4 AND wa_revoked_at IS NULL",[id,contact,external,direction,quote.external,quote.preview]);
    },
    // Parity content metadata (sticker/location/contact/ptt + quoted ref)
    // for messages whose kind cannot be derived from an attachment row.
    async runtimeMessageMeta(id,contact,external,direction,{type=null,payload=null,quotedExternalId=null}={}){
      await pool.query("UPDATE public.knj_runtime_messages SET wa_type=coalesce($5,wa_type),wa_payload=coalesce($6::jsonb,wa_payload),quoted_external_id=coalesce($7,quoted_external_id) WHERE bot_id=$1 AND contact=$2 AND external_id=$3 AND direction=$4 AND wa_revoked_at IS NULL",
        [id,contact,external,direction,type,payload?JSON.stringify(payload):null,quotedExternalId]);
    },
    // One message by external (WhatsApp) id within a bot, any chat: the
    // management-API actions route addresses messages this way. Includes
    // the fields edit/revoke/forward eligibility checks need.
    async runtimeMessageByExternal(id,external){
      return (await pool.query(`SELECT m.id,m.contact,m.direction,m.body,m.external_id,m.wa_status,m.wa_text_sent_at,m.wa_edited_at,m.wa_sent_at,m.wa_revoked_at,m.wa_forward_kind,m.wa_forwarded,m.wa_type,m.wa_payload,m.quoted_external_id,m.own_reaction,m.contact_reaction,a.filename AS attachment_name,a.kind AS attachment_kind,(a.content IS NOT NULL AND a.expires_at>now()) AS attachment_available
        FROM public.knj_runtime_messages m LEFT JOIN public.knj_runtime_attachments a ON a.message_id=m.id
        WHERE m.bot_id=$1 AND m.external_id=$2 ORDER BY m.id DESC LIMIT 1`,[id,external])).rows[0]||null;
    },
    async runtimeOwnReaction(id,contact,external,emoji,direction,timestamp=Date.now()){return this.runtimeReaction(id,{contacts:[contact],external,emoji,direction,own:true,timestamp})},
    async runtimeReaction(id,{contacts,external,direction,own,emoji,timestamp}){
      const field=own?'own_reaction':'contact_reaction',stamp=own?'own_reaction_at':'contact_reaction_at';
      const result=await pool.query(`UPDATE public.knj_runtime_messages SET ${field}=$5,${stamp}=$6 WHERE bot_id=$1 AND contact=ANY($2::text[]) AND external_id=$3 AND direction=$4 AND wa_revoked_at IS NULL AND (${stamp} IS NULL OR ${stamp}<$6 OR (${stamp}=$6 AND ${field} IS DISTINCT FROM $5))`,[id,contacts,external,direction,emoji||null,timestamp]);
      return result.rowCount>0;
    },
    async runtimeStampText(id,contact,external,timestamp){await pool.query("UPDATE public.knj_runtime_messages SET wa_text_sent_at=coalesce(wa_text_sent_at,$4),wa_sent_at=coalesce(wa_sent_at,$4) WHERE bot_id=$1 AND contact=$2 AND external_id=$3 AND direction='out' AND wa_revoked_at IS NULL",[id,contact,external,timestamp])},
    async runtimeStampForward(id,contact,external,direction,kind,forwarded=false){
      if(!['text','image','video','audio','document','blocked'].includes(kind))return;
      await pool.query("UPDATE public.knj_runtime_messages SET wa_forward_kind=CASE WHEN wa_forward_kind='blocked' OR $5='blocked' THEN 'blocked' ELSE coalesce(wa_forward_kind,$5) END,wa_forwarded=wa_forwarded OR $6 WHERE bot_id=$1 AND contact=$2 AND external_id=$3 AND direction=$4 AND wa_revoked_at IS NULL",[id,contact,external,direction,kind,!!forwarded]);
    },
    async runtimeStampSent(id,contact,external,timestamp){await pool.query("UPDATE public.knj_runtime_messages SET wa_sent_at=coalesce(wa_sent_at,$4) WHERE bot_id=$1 AND contact=$2 AND external_id=$3 AND direction='out' AND wa_revoked_at IS NULL",[id,contact,external,timestamp])},
    async runtimeRevoke(id,{contacts,external,direction,timestamp}){
      const c=await pool.connect();try{
        await c.query('BEGIN');
        // Serialize with the archive writer so revoked media cannot be restored by an in-flight upload.
        await c.query("SELECT id FROM public.knj_managed_bots WHERE id=$1 FOR UPDATE",[id]);
        await c.query("INSERT INTO public.knj_runtime_revocations(bot_id,contact,external_id,direction,revoked_at) SELECT $1,contact,$3,$4,$5 FROM unnest($2::text[]) AS t(contact) ON CONFLICT DO NOTHING",[id,contacts,external,direction,timestamp]);
        const result=await c.query("UPDATE public.knj_runtime_messages SET wa_revoked_at=coalesce(wa_revoked_at,$5),body='[Mensaje eliminado]',interpretation=NULL,document_text=NULL,document_name=NULL,document_scope=NULL,document_partial=NULL,document_expires_at=NULL,own_reaction=NULL,contact_reaction=NULL,quoted_message_id=NULL,quoted_external_id=NULL,quoted_preview=NULL,wa_type=NULL,wa_payload=NULL,wa_status=NULL,reply_status=NULL,reply_source=NULL,reply_prompt_at=NULL,media_status=NULL,wa_starred=false WHERE bot_id=$1 AND contact=ANY($2::text[]) AND external_id=$3 AND direction=$4 AND wa_revoked_at IS NULL RETURNING id",[id,contacts,external,direction,timestamp]);
        const ids=result.rows.map(r=>r.id);
        if(ids.length){await c.query("DELETE FROM public.knj_runtime_attachments WHERE message_id=ANY($1::bigint[])",[ids]);await c.query("DELETE FROM public.knj_runtime_chat_pins WHERE bot_id=$1 AND message_id=ANY($2::bigint[])",[id,ids])}
        await c.query("UPDATE public.knj_runtime_messages SET quoted_preview='[Mensaje eliminado]' WHERE bot_id=$1 AND contact=ANY($2::text[]) AND (quoted_external_id=$3 OR quoted_message_id=ANY($4::bigint[])) AND wa_revoked_at IS NULL",[id,contacts,external,ids]);
        await c.query('COMMIT');return result.rowCount>0;
      }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e}finally{c.release()}
    },
    async runtimeEditText(id,{contacts,external,direction,body,timestamp}){
      const result=await pool.query("UPDATE public.knj_runtime_messages m SET body=$5,wa_edited_at=$6 WHERE m.bot_id=$1 AND m.contact=ANY($2::text[]) AND m.external_id=$3 AND m.direction=$4 AND m.wa_revoked_at IS NULL AND (m.wa_edited_at IS NULL OR m.wa_edited_at<$6 OR (m.wa_edited_at=$6 AND m.body IS DISTINCT FROM $5)) AND NOT EXISTS (SELECT 1 FROM public.knj_runtime_attachments a WHERE a.message_id=m.id)",[id,contacts,external,direction,body,timestamp]);
      return result.rowCount>0;
    },
    async runtimeWaStatus(id,contact,external,status){if(!Number.isInteger(status)||status<0||status>5)return;await pool.query("UPDATE public.knj_runtime_messages SET wa_status=CASE WHEN $4::smallint=0 THEN CASE WHEN wa_status IS NULL OR wa_status<2 THEN 0 ELSE wa_status END ELSE greatest(coalesce(wa_status,0),$4::smallint) END WHERE bot_id=$1 AND contact=$2 AND external_id=$3 AND direction='out' AND wa_revoked_at IS NULL",[id,contact,external,status])},
    async runtimeMessage(id,contact,external,direction,body,live=false,origin=null){return (await pool.query("INSERT INTO public.knj_runtime_messages AS m(bot_id,contact,external_id,direction,body,inbox_live,origin) SELECT $1,$2,$3,$4,$5,$6,$7 WHERE NOT EXISTS (SELECT 1 FROM public.knj_runtime_revocations WHERE bot_id=$1 AND contact=$2 AND external_id=$3 AND direction=$4) ON CONFLICT(bot_id,external_id,direction) DO UPDATE SET origin=excluded.origin WHERE excluded.origin IS NOT NULL AND m.origin IS DISTINCT FROM excluded.origin",[id,contact,external,direction,body.slice(0,8000),live,origin])).rowCount>0},
    async runtimeOutgoingAttachment(id,contact,external,body,origin='human'){await pool.query("INSERT INTO public.knj_runtime_messages AS m(bot_id,contact,external_id,direction,body,origin) SELECT $1,$2,$3,'out',$4,$5 WHERE NOT EXISTS (SELECT 1 FROM public.knj_runtime_revocations WHERE bot_id=$1 AND contact=$2 AND external_id=$3 AND direction='out') ON CONFLICT(bot_id,external_id,direction) DO UPDATE SET body=excluded.body,origin=coalesce(excluded.origin,m.origin) WHERE m.contact=excluded.contact AND m.wa_revoked_at IS NULL",[id,contact,external,body.slice(0,8000),origin])},
    async initRuntimeAttachments(){
      await pool.query("CREATE TABLE IF NOT EXISTS public.knj_runtime_attachments (message_id bigint PRIMARY KEY REFERENCES public.knj_runtime_messages(id) ON DELETE CASCADE, filename text NOT NULL, mime text NOT NULL, kind text NOT NULL, size integer NOT NULL CHECK(size>0 AND size<=16777216), content bytea CHECK(content IS NULL OR octet_length(content)=size), expires_at timestamptz NOT NULL DEFAULT now()+interval '30 days')");
      await pool.query("CREATE INDEX IF NOT EXISTS knj_runtime_attachments_expiry_idx ON public.knj_runtime_attachments(expires_at) WHERE content IS NOT NULL");
    },
    async runtimeStoreAttachment(id,contact,external,direction,attachment){
      const {bytes,kind,mime}=attachment;
      if(!Buffer.isBuffer(bytes)||!bytes.length||bytes.length>attachmentLimit||!['image','video','audio','document'].includes(kind)||!['in','out'].includes(direction))throw Error('Invalid attachment');
      const c=await pool.connect();try{
        await c.query('BEGIN');
        // Serialize archive writes per bot so two workers cannot exceed the storage quota.
        if(!(await c.query("SELECT id FROM public.knj_managed_bots WHERE id=$1 AND local_runtime AND deleted_at IS NULL FOR UPDATE",[id])).rowCount){await c.query('ROLLBACK');return false}
        const m=(await c.query("SELECT id FROM public.knj_runtime_messages WHERE bot_id=$1 AND contact=$2 AND external_id=$3 AND direction=$4 AND wa_revoked_at IS NULL",[id,contact,external,direction])).rows[0];
        if(!m){await c.query('ROLLBACK');return false}
        const existing=(await c.query("SELECT (content IS NOT NULL AND expires_at>now()) AS available FROM public.knj_runtime_attachments WHERE message_id=$1",[m.id])).rows[0];
        if(existing){await c.query('COMMIT');return existing.available}
        const used=Number((await c.query("SELECT coalesce(sum(a.size),0) AS used FROM public.knj_runtime_attachments a JOIN public.knj_runtime_messages m ON m.id=a.message_id WHERE m.bot_id=$1 AND a.content IS NOT NULL AND a.expires_at>now()",[id])).rows[0].used);
        const keep=used+bytes.length<=512*1024*1024;
        await c.query("INSERT INTO public.knj_runtime_attachments(message_id,filename,mime,kind,size,content) VALUES($1,$2,$3,$4,$5,$6)",[m.id,safeAttachmentName(attachment.name),inlineAttachmentMime(bytes,kind,mime)||'application/octet-stream',kind,bytes.length,keep?bytes:null]);
        await c.query('COMMIT');return keep;
      }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e}finally{c.release()}
    },
    async runtimeAttachment(id,contact,messageId){return (await pool.query("SELECT a.filename,a.mime,a.kind,a.size,a.content FROM public.knj_runtime_attachments a JOIN public.knj_runtime_messages m ON m.id=a.message_id WHERE m.bot_id=$1 AND m.contact=$2 AND m.id=$3 AND m.wa_revoked_at IS NULL AND a.expires_at>now() AND a.content IS NOT NULL",[id,contact,messageId])).rows[0]},
    async runtimeExpireAttachments(){return (await pool.query("WITH due AS (SELECT message_id FROM public.knj_runtime_attachments WHERE content IS NOT NULL AND expires_at<=now() ORDER BY expires_at LIMIT 200 FOR UPDATE SKIP LOCKED) UPDATE public.knj_runtime_attachments a SET content=NULL FROM due WHERE a.message_id=due.message_id")).rowCount},
    async initRuntimeInbox(){
      await pool.query(`ALTER TABLE public.knj_runtime_messages ADD COLUMN IF NOT EXISTS inbox_live boolean NOT NULL DEFAULT false`);
      await pool.query(`CREATE TABLE IF NOT EXISTS public.knj_runtime_reads(
        bot_id bigint NOT NULL REFERENCES public.knj_managed_bots(id) ON DELETE CASCADE,
        email text NOT NULL, contact text NOT NULL, through_id bigint NOT NULL,
        PRIMARY KEY(bot_id,email,contact))`);
      await pool.query("ALTER TABLE public.knj_runtime_messages ADD COLUMN IF NOT EXISTS quoted_message_id bigint");await pool.query("ALTER TABLE public.knj_runtime_messages ADD COLUMN IF NOT EXISTS wa_type text, ADD COLUMN IF NOT EXISTS wa_payload jsonb");await pool.query("ALTER TABLE public.knj_runtime_messages ADD COLUMN IF NOT EXISTS quoted_external_id text, ADD COLUMN IF NOT EXISTS quoted_preview text");await pool.query("ALTER TABLE public.knj_runtime_messages ADD COLUMN IF NOT EXISTS own_reaction text");await pool.query("ALTER TABLE public.knj_runtime_messages ADD COLUMN IF NOT EXISTS contact_reaction text, ADD COLUMN IF NOT EXISTS own_reaction_at bigint, ADD COLUMN IF NOT EXISTS contact_reaction_at bigint");await pool.query("ALTER TABLE public.knj_runtime_messages ADD COLUMN IF NOT EXISTS wa_status smallint");await pool.query("ALTER TABLE public.knj_runtime_messages ADD COLUMN IF NOT EXISTS wa_text_sent_at bigint, ADD COLUMN IF NOT EXISTS wa_edited_at bigint, ADD COLUMN IF NOT EXISTS wa_sent_at bigint, ADD COLUMN IF NOT EXISTS wa_revoked_at bigint");await pool.query("ALTER TABLE public.knj_runtime_messages ADD COLUMN IF NOT EXISTS wa_forward_kind text, ADD COLUMN IF NOT EXISTS wa_forwarded boolean NOT NULL DEFAULT false");await pool.query("CREATE TABLE IF NOT EXISTS public.knj_runtime_revocations(bot_id bigint NOT NULL REFERENCES public.knj_managed_bots(id) ON DELETE CASCADE, contact text NOT NULL, external_id text NOT NULL, direction text NOT NULL, revoked_at bigint NOT NULL, PRIMARY KEY(bot_id,contact,external_id,direction))");await pool.query("CREATE INDEX IF NOT EXISTS knj_runtime_messages_chat_idx ON public.knj_runtime_messages(bot_id,contact,id DESC)");await pool.query("CREATE TABLE IF NOT EXISTS public.knj_runtime_chat_modes(bot_id bigint NOT NULL REFERENCES public.knj_managed_bots(id),contact text NOT NULL,manual boolean NOT NULL DEFAULT false,PRIMARY KEY(bot_id,contact))");await pool.query("ALTER TABLE public.knj_runtime_chat_modes ADD COLUMN IF NOT EXISTS paused_until timestamptz, ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now(), ADD COLUMN IF NOT EXISTS updated_by text");await pool.query("ALTER TABLE public.knj_runtime_messages ADD COLUMN IF NOT EXISTS origin text");await pool.query("CREATE TABLE IF NOT EXISTS public.knj_runtime_contact_aliases(bot_id bigint NOT NULL REFERENCES public.knj_managed_bots(id) ON DELETE CASCADE,lid text NOT NULL,pn text NOT NULL,updated_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(bot_id,lid))");await pool.query("CREATE INDEX IF NOT EXISTS knj_runtime_contact_aliases_pn_idx ON public.knj_runtime_contact_aliases(bot_id,pn)");await pool.query("ALTER TABLE public.knj_runtime_messages ADD COLUMN IF NOT EXISTS wa_starred boolean NOT NULL DEFAULT false");await pool.query(`CREATE INDEX IF NOT EXISTS knj_runtime_unread_idx ON public.knj_runtime_messages(bot_id,contact,id)
       WHERE direction='in' AND inbox_live AND wa_revoked_at IS NULL`);
      await pool.query("CREATE INDEX IF NOT EXISTS knj_runtime_messages_starred_idx ON public.knj_runtime_messages(bot_id,contact,id DESC) WHERE wa_starred AND wa_revoked_at IS NULL");await pool.query("CREATE TABLE IF NOT EXISTS public.knj_runtime_chat_pins(bot_id bigint NOT NULL REFERENCES public.knj_managed_bots(id) ON DELETE CASCADE,contact text NOT NULL,message_id bigint NOT NULL REFERENCES public.knj_runtime_messages(id) ON DELETE CASCADE,PRIMARY KEY(bot_id,contact))")},
    async initTenantWorkspace(){await pool.query("ALTER TABLE public.knj_managed_bots ADD COLUMN IF NOT EXISTS visual_flow_draft jsonb, ADD COLUMN IF NOT EXISTS visual_flow jsonb, ADD COLUMN IF NOT EXISTS visual_flow_revision integer NOT NULL DEFAULT 0");await pool.query("CREATE TABLE IF NOT EXISTS public.knj_tenant_contacts(bot_id bigint NOT NULL REFERENCES public.knj_managed_bots(id),contact text NOT NULL,name text NOT NULL DEFAULT '',stage text NOT NULL DEFAULT 'nuevo',tags text[] NOT NULL DEFAULT '{}',notes text NOT NULL DEFAULT '',PRIMARY KEY(bot_id,contact))");await pool.query("CREATE TABLE IF NOT EXISTS public.knj_tenant_tasks(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,bot_id bigint NOT NULL REFERENCES public.knj_managed_bots(id),contact text NOT NULL DEFAULT '',title text NOT NULL,due date NOT NULL,done boolean NOT NULL DEFAULT false)");await pool.query("CREATE TABLE IF NOT EXISTS public.knj_tenant_knowledge(bot_id bigint PRIMARY KEY REFERENCES public.knj_managed_bots(id),body text NOT NULL DEFAULT '')");await pool.query("CREATE TABLE IF NOT EXISTS public.knj_tenant_rules(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,bot_id bigint NOT NULL REFERENCES public.knj_managed_bots(id),keyword text NOT NULL,answer text NOT NULL,match text NOT NULL,priority integer NOT NULL,enabled boolean NOT NULL DEFAULT true)");await pool.query("CREATE TABLE IF NOT EXISTS public.knj_tenant_audit(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,bot_id bigint NOT NULL REFERENCES public.knj_managed_bots(id),actor text NOT NULL,action text NOT NULL,created_at timestamptz NOT NULL DEFAULT now())")},
    async initTenantNames(){await pool.query("CREATE TABLE IF NOT EXISTS public.knj_tenant_names(bot_id bigint NOT NULL REFERENCES public.knj_managed_bots(id),contact text NOT NULL,source text NOT NULL,name text NOT NULL,PRIMARY KEY(bot_id,contact,source))")},
    async tenantNameSave(id,v){await pool.query("INSERT INTO public.knj_tenant_names(bot_id,contact,source,name) VALUES($1,$2,$3,$4) ON CONFLICT(bot_id,contact,source) DO UPDATE SET name=excluded.name",[id,v.contact,v.source,v.name])},
    async tenantContactName(id,contact){return (await pool.query("SELECT coalesce(nullif((SELECT name FROM public.knj_tenant_contacts WHERE bot_id=$1 AND contact IN ($2,(SELECT pn FROM public.knj_runtime_contact_aliases WHERE bot_id=$1 AND lid=$2),(SELECT lid FROM public.knj_runtime_contact_aliases WHERE bot_id=$1 AND pn=$2)) AND name<>'' ORDER BY CASE WHEN contact=$2 THEN 0 ELSE 1 END LIMIT 1),''),(SELECT name FROM public.knj_tenant_names WHERE bot_id=$1 AND contact IN ($2,(SELECT pn FROM public.knj_runtime_contact_aliases WHERE bot_id=$1 AND lid=$2),(SELECT lid FROM public.knj_runtime_contact_aliases WHERE bot_id=$1 AND pn=$2)) ORDER BY CASE source WHEN 'saved' THEN 1 WHEN 'verified' THEN 2 ELSE 3 END LIMIT 1),'') AS name",[id,contact])).rows[0].name},
    async tenantStats(id){return (await pool.query("SELECT b.name,b.runtime_status,c.name AS company_name,c.plan,(SELECT count(DISTINCT contact) FROM public.knj_runtime_messages WHERE bot_id=b.id) AS contacts,(SELECT count(*) FROM public.knj_runtime_messages WHERE bot_id=b.id AND direction='in') AS incoming,(SELECT count(*) FROM public.knj_runtime_messages WHERE bot_id=b.id AND direction='out') AS outgoing,(SELECT count(*) FROM public.knj_tenant_tasks WHERE bot_id=b.id AND NOT done) AS tasks FROM public.knj_managed_bots b JOIN public.knj_companies c ON c.id=b.company_id WHERE b.id=$1",[id])).rows[0]},
    async tenantContacts(id){return (await pool.query("SELECT m.contact,coalesce(nullif(c.name,''),n.name,'') AS name,coalesce(c.name,'') AS custom_name,coalesce(c.stage,'nuevo') AS stage,coalesce(c.tags,'{}') AS tags,coalesce(c.notes,'') AS notes,m.messages,m.last_seen FROM (SELECT contact,max(id) AS latest,count(*)::text AS messages,max(created_at) AS last_seen FROM public.knj_runtime_messages WHERE bot_id=$1 GROUP BY contact ORDER BY latest DESC LIMIT 200) m LEFT JOIN public.knj_tenant_contacts c ON c.bot_id=$1 AND c.contact=m.contact LEFT JOIN LATERAL (SELECT name FROM public.knj_tenant_names WHERE bot_id=$1 AND contact=m.contact ORDER BY CASE source WHEN 'saved' THEN 1 WHEN 'verified' THEN 2 ELSE 3 END LIMIT 1) n ON true ORDER BY m.latest DESC",[id])).rows},
    async tenantContactSave(id,v){const r=await pool.query("INSERT INTO public.knj_tenant_contacts(bot_id,contact,name,stage,tags,notes) SELECT $1,$2,$3,$4,$5,$6 WHERE EXISTS(SELECT 1 FROM public.knj_runtime_messages WHERE bot_id=$1 AND contact=$2) ON CONFLICT(bot_id,contact) DO UPDATE SET name=excluded.name,stage=excluded.stage,tags=excluded.tags,notes=excluded.notes RETURNING contact",[id,v.contact,v.name,v.stage,v.tags,v.notes]);if(!r.rowCount)throw Error('Unknown contact')},
    async tenantTasks(id){return (await pool.query("SELECT id,contact,title,due::text,done FROM public.knj_tenant_tasks WHERE bot_id=$1 ORDER BY done,due,id LIMIT 200",[id])).rows},
    async tenantTaskAdd(id,v){const r=await pool.query("INSERT INTO public.knj_tenant_tasks(bot_id,contact,title,due) SELECT $1,$2,$3,$4 WHERE $2='' OR EXISTS(SELECT 1 FROM public.knj_runtime_messages WHERE bot_id=$1 AND contact=$2) RETURNING id",[id,v.contact,v.title,v.due]);if(!r.rowCount)throw Error('Unknown contact')},
    async tenantTaskDone(id,task,done){await pool.query("UPDATE public.knj_tenant_tasks SET done=$3 WHERE bot_id=$1 AND id=$2",[id,task,done])},
    async visualFlowContext(id){return (await pool.query("SELECT coalesce(b.prompt,'') AS prompt,coalesce(k.body,'') AS knowledge FROM public.knj_managed_bots b JOIN public.knj_companies c ON c.id=b.company_id LEFT JOIN public.knj_tenant_knowledge k ON k.bot_id=b.id WHERE b.id=$1 AND b.local_runtime AND b.deleted_at IS NULL AND c.deleted_at IS NULL",[id])).rows[0]},
    async visualFlowState(id){return (await pool.query("SELECT b.id::text AS id,b.name,c.name AS company_name,b.visual_flow_draft AS draft,b.visual_flow AS published,b.visual_flow_revision AS revision FROM public.knj_managed_bots b JOIN public.knj_companies c ON c.id=b.company_id WHERE b.id=$1 AND b.local_runtime AND b.deleted_at IS NULL AND c.deleted_at IS NULL",[id])).rows[0]},
    async visualFlowWrite(id,{action,graph,revision},actor){
     if(!['save','publish','pause'].includes(action)||!Number.isInteger(revision)||revision<0||revision>=2147483647)throw Error('Invalid flow operation');
     const value=action==='pause'?null:JSON.stringify(normalizeFlow(graph,{publish:action==='publish'}));
     const r=await pool.query("WITH changed AS (UPDATE public.knj_managed_bots b SET visual_flow_draft=CASE WHEN $2='pause' THEN b.visual_flow_draft ELSE $3::jsonb END,visual_flow=CASE WHEN $2='publish' THEN $3::jsonb WHEN $2='pause' THEN NULL ELSE b.visual_flow END,visual_flow_revision=b.visual_flow_revision+1 FROM public.knj_companies c WHERE b.company_id=c.id AND b.id=$1 AND b.visual_flow_revision=$4 AND b.local_runtime AND b.deleted_at IS NULL AND c.deleted_at IS NULL RETURNING b.id,b.visual_flow_draft AS draft,b.visual_flow AS published,b.visual_flow_revision AS revision), audited AS (INSERT INTO public.knj_tenant_audit(bot_id,actor,action) SELECT id,$5,'visual_flow:'||$2 FROM changed) SELECT draft,published,revision FROM changed",[id,action,value,revision,actor]);
     return r.rows[0];
    },
    async visualFlowContactStage(id,contact){return (await pool.query("SELECT stage FROM public.knj_tenant_contacts WHERE bot_id=$1 AND contact=$2",[id,contact])).rows[0]?.stage||'nuevo'},
    async tenantKnowledge(id){return (await pool.query("SELECT body FROM public.knj_tenant_knowledge WHERE bot_id=$1",[id])).rows[0]?.body||''},
    async tenantKnowledgeSave(id,body){await pool.query("INSERT INTO public.knj_tenant_knowledge(bot_id,body) VALUES($1,$2) ON CONFLICT(bot_id) DO UPDATE SET body=excluded.body",[id,body])},
    async tenantRules(id){return (await pool.query("SELECT id,keyword,answer,match,priority,enabled FROM public.knj_tenant_rules WHERE bot_id=$1 ORDER BY priority,id LIMIT 200",[id])).rows},
    async tenantRuleAdd(id,v){await pool.query("INSERT INTO public.knj_tenant_rules(bot_id,keyword,answer,match,priority) VALUES($1,$2,$3,$4,$5)",[id,v.keyword,v.answer,v.match,v.priority])},
    async tenantRuleChange(id,rule,action){if(action==='delete')await pool.query("DELETE FROM public.knj_tenant_rules WHERE bot_id=$1 AND id=$2",[id,rule]);else await pool.query("UPDATE public.knj_tenant_rules SET enabled=$3 WHERE bot_id=$1 AND id=$2",[id,rule,action==='enable'])},
    async reserveUpgradeRequest(id,period,quota,level,email,used){return (await pool.query("INSERT INTO public.knj_plan_upgrade_requests(bot_id,period,quota,level,email,used,status) VALUES($1,$2,$3,$4,$5,$6,'sending') ON CONFLICT(bot_id,period,quota,level) DO UPDATE SET email=excluded.email,used=excluded.used,status='sending',updated_at=now() WHERE knj_plan_upgrade_requests.status='failed' AND knj_plan_upgrade_requests.updated_at<now()-interval '30 seconds' OR knj_plan_upgrade_requests.status='sending' AND knj_plan_upgrade_requests.updated_at<now()-interval '2 minutes' RETURNING bot_id",[id,period,quota,level,email,used])).rowCount>0},
    async finishUpgradeRequest(id,period,quota,level,status){await pool.query("UPDATE public.knj_plan_upgrade_requests SET status=$5,updated_at=now() WHERE bot_id=$1 AND period=$2 AND quota=$3 AND level=$4 AND status='sending'",[id,period,quota,level,status])},
    async upgradeRequests(filter='open',page=0){const params=[filter,page*50];const rows=(await pool.query("SELECT r.*,b.name AS bot_name,c.name AS company_name,c.plan,b.reply_limit AS current_limit FROM public.knj_plan_upgrade_requests r JOIN public.knj_managed_bots b ON b.id=r.bot_id JOIN public.knj_companies c ON c.id=b.company_id WHERE ($1='all' OR ($1='open' AND r.management_status<>'attended') OR r.management_status=$1) ORDER BY r.created_at DESC,r.bot_id DESC,r.period DESC,r.quota DESC,r.level LIMIT 51 OFFSET $2",params)).rows;const counts=(await pool.query("SELECT management_status,count(*)::int AS total FROM public.knj_plan_upgrade_requests GROUP BY management_status")).rows;return {rows:rows.slice(0,50),more:rows.length>50,counts}},
    async manageUpgradeRequest(v,actor){const result=await pool.query("UPDATE public.knj_plan_upgrade_requests SET management_status=$5,management_note=$6,managed_by=$7,managed_at=now() WHERE bot_id=$1 AND period=$2 AND quota=$3 AND level=$4 RETURNING bot_id",[v.bot,v.period,v.quota,v.level,v.status,v.note,actor]);if(!result.rowCount)throw Error('Unknown request')},
    async upgradeRequestStatus(id,period,quota,level){return (await pool.query("SELECT status FROM public.knj_plan_upgrade_requests WHERE bot_id=$1 AND period=$2 AND quota=$3 AND level=$4",[id,period,quota,level])).rows[0]?.status||null},
    async portalUsage(ids){return (await pool.query("SELECT b.id::text AS bot_id,b.name,b.reply_limit,coalesce(u.replies,0) AS used,to_char(now() AT TIME ZONE 'UTC','YYYY-MM') AS period FROM public.knj_managed_bots b JOIN public.knj_companies c ON c.id=b.company_id LEFT JOIN public.knj_runtime_usage u ON u.bot_id=b.id AND u.period=to_char(now() AT TIME ZONE 'UTC','YYYY-MM') WHERE b.id=ANY($1::bigint[]) AND b.local_runtime AND b.deleted_at IS NULL AND c.deleted_at IS NULL",[ids])).rows},
    async tenantSubscription(id){return (await pool.query("SELECT c.plan,c.status AS company_status,b.expires::text,b.reply_limit,b.user_limit,coalesce(u.replies,0) AS used FROM public.knj_managed_bots b JOIN public.knj_companies c ON c.id=b.company_id LEFT JOIN public.knj_runtime_usage u ON u.bot_id=b.id AND u.period=to_char(now() AT TIME ZONE 'UTC','YYYY-MM') WHERE b.id=$1",[id])).rows[0]},
    async tenantAudit(id){return (await pool.query("SELECT actor,action,created_at FROM public.knj_tenant_audit WHERE bot_id=$1 ORDER BY id DESC LIMIT 200",[id])).rows},
    async tenantAuditAdd(id,actor,action){await pool.query("INSERT INTO public.knj_tenant_audit(bot_id,actor,action) VALUES($1,$2,$3)",[id,actor,action])},
    async tenantMemberSave(v,hash,actor){const c=await pool.connect();try{await c.query('BEGIN');const b=(await c.query("SELECT user_limit FROM public.knj_managed_bots WHERE id=$1 AND local_runtime FOR UPDATE",[v.bot])).rows[0];if(!b||!['agent','viewer'].includes(v.role))throw Error('Invalid member');const owner=(await c.query("SELECT 1 FROM public.knj_central_accounts WHERE bot_id=$1 AND email=$2 AND enabled AND role='owner'",[v.bot,actor])).rowCount;if(!owner)throw Error('Forbidden');const target=(await c.query("SELECT role FROM public.knj_central_accounts WHERE bot_id=$1 AND email=$2",[v.bot,v.email])).rows[0];if(target?.role==='owner')throw Error('Cannot change owner');const n=(await c.query("SELECT count(*)::int AS n FROM public.knj_central_accounts WHERE bot_id=$1 AND enabled AND role<>'owner' AND email<>$2",[v.bot,v.email])).rows[0].n;if(n>=b.user_limit)throw Error('Account limit');await c.query("INSERT INTO public.knj_central_accounts(bot_id,email,password_hash,role) VALUES($1,$2,$3,$4) ON CONFLICT(bot_id,email) DO UPDATE SET password_hash=excluded.password_hash,role=excluded.role,enabled=true,revision=knj_central_accounts.revision+1 WHERE knj_central_accounts.role<>'owner'",[v.bot,v.email,hash,v.role]);await c.query('COMMIT')}catch(e){await c.query('ROLLBACK');throw e}finally{c.release()}},
    async tenantMemberDisable(id,email,actor){await pool.query("UPDATE public.knj_central_accounts SET enabled=false,revision=revision+1 WHERE bot_id=$1 AND email=$2 AND role<>'owner' AND EXISTS(SELECT 1 FROM public.knj_central_accounts a WHERE a.bot_id=$1 AND a.email=$3 AND a.enabled AND a.role='owner')",[id,email,actor])},
    async runtimeUnread(ids,email){
      if(!ids.length)return [];
      return (await pool.query(`SELECT u.bot_id::text,u.contact,u.total,b.name AS bot_name,
        coalesce(nullif(c.name,''),n.name,'') AS name FROM (
        SELECT m.bot_id,m.contact,count(*)::int AS total,max(m.id) AS latest
        FROM public.knj_runtime_messages m LEFT JOIN public.knj_runtime_reads r
          ON r.bot_id=m.bot_id AND r.contact=m.contact AND r.email=$2
        WHERE m.bot_id=ANY($1::bigint[]) AND m.direction='in' AND m.inbox_live
          AND m.wa_revoked_at IS NULL AND m.id>coalesce(r.through_id,0)
        GROUP BY m.bot_id,m.contact
      ) u JOIN public.knj_managed_bots b ON b.id=u.bot_id
      LEFT JOIN public.knj_tenant_contacts c ON c.bot_id=u.bot_id AND c.contact=u.contact
      LEFT JOIN LATERAL (SELECT name FROM public.knj_tenant_names WHERE bot_id=u.bot_id AND contact=u.contact
        ORDER BY CASE source WHEN 'saved' THEN 1 WHEN 'verified' THEN 2 ELSE 3 END LIMIT 1) n ON true
      ORDER BY u.latest DESC`,[ids,email])).rows
    },
    async runtimeReadThrough(bot,email,contact,id){
      await pool.query(`INSERT INTO public.knj_runtime_reads AS r(bot_id,email,contact,through_id)
        SELECT bot_id,$2,contact,id FROM public.knj_runtime_messages
        WHERE bot_id=$1 AND contact=$3 AND id=$4 AND direction='in'
        ON CONFLICT(bot_id,email,contact) DO UPDATE SET through_id=excluded.through_id
        WHERE r.through_id<excluded.through_id`,[bot,email,contact,id])
    },
    async runtimeNotifications(ids,cursor){if(cursor===null){const r=await pool.query("SELECT coalesce(max(id),0)::text AS cursor FROM public.knj_runtime_messages WHERE bot_id=ANY($1::bigint[]) AND direction='in'",[ids]);return {cursor:r.rows[0].cursor,messages:[]}}const r=await pool.query("SELECT m.id::text,m.bot_id::text,m.contact,left(m.body,160) AS body,b.name AS bot_name,coalesce(nullif(c.name,''),n.name,'') AS name FROM public.knj_runtime_messages m JOIN public.knj_managed_bots b ON b.id=m.bot_id LEFT JOIN public.knj_tenant_contacts c ON c.bot_id=m.bot_id AND c.contact=m.contact LEFT JOIN LATERAL (SELECT name FROM public.knj_tenant_names WHERE bot_id=m.bot_id AND contact=m.contact ORDER BY CASE source WHEN 'saved' THEN 1 WHEN 'verified' THEN 2 ELSE 3 END LIMIT 1) n ON true WHERE m.bot_id=ANY($1::bigint[]) AND m.direction='in' AND m.id>$2::bigint ORDER BY m.id LIMIT 50",[ids,cursor]);return {cursor:r.rows.at(-1)?.id||cursor,messages:r.rows}},
    async brandVersions(){return Object.fromEntries((await pool.query("SELECT kind,version FROM public.knj_platform_brand")).rows.map(r=>[r.kind,r.version]))},
    async brandAsset(kind){return (await pool.query("SELECT mime,content,version FROM public.knj_platform_brand WHERE kind=$1",[kind])).rows[0]},
    async brandSave(kind,mime,content,version){await pool.query("INSERT INTO public.knj_platform_brand(kind,mime,content,version) VALUES($1,$2,$3,$4) ON CONFLICT(kind) DO UPDATE SET mime=excluded.mime,content=excluded.content,version=excluded.version",[kind,mime,content,version])},
    async initProfitability(){await pool.query("CREATE TABLE IF NOT EXISTS public.knj_ai_rates(model text PRIMARY KEY,input_usd numeric(14,6) NOT NULL,output_usd numeric(14,6) NOT NULL)");await pool.query("CREATE TABLE IF NOT EXISTS public.knj_bot_economics(bot_id bigint PRIMARY KEY REFERENCES public.knj_managed_bots(id),server numeric(14,6) NOT NULL,support numeric(14,6) NOT NULL,other numeric(14,6) NOT NULL,audio numeric(14,6) NOT NULL,revenue numeric(14,6))");await pool.query("CREATE TABLE IF NOT EXISTS public.knj_profit_settings(id integer PRIMARY KEY CHECK(id=1),markup numeric(6,2) NOT NULL)");await pool.query("CREATE TABLE IF NOT EXISTS public.knj_ai_cost_events(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,bot_id bigint REFERENCES public.knj_managed_bots(id),created_at timestamptz NOT NULL DEFAULT now(),model text NOT NULL,kind text NOT NULL,input_tokens bigint,output_tokens bigint,cost_usd numeric(24,12))");await pool.query("CREATE INDEX IF NOT EXISTS knj_ai_cost_month_idx ON public.knj_ai_cost_events(created_at,bot_id)")},
    async recordAiUsage(bot,kind,event){if(!bot)return;await pool.query("INSERT INTO public.knj_ai_cost_events(bot_id,model,kind,input_tokens,output_tokens,cost_usd) SELECT $1,$2,$3,$4,$5,CASE WHEN $4::bigint IS NOT NULL AND $5::bigint IS NOT NULL AND r.model IS NOT NULL THEN ($4::numeric*r.input_usd+$5::numeric*r.output_usd)/1000000 ELSE NULL END FROM (SELECT 1) x LEFT JOIN public.knj_ai_rates r ON r.model=$2",[bot,event.model,kind,event.usage.input,event.usage.output])},
    async saveAiRate(v){await pool.query("INSERT INTO public.knj_ai_rates(model,input_usd,output_usd) VALUES($1,$2,$3) ON CONFLICT(model) DO UPDATE SET input_usd=excluded.input_usd,output_usd=excluded.output_usd",[v.model,v.input,v.output])},
    async saveEconomics(v){await pool.query("INSERT INTO public.knj_bot_economics(bot_id,server,support,other,audio,revenue) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(bot_id) DO UPDATE SET server=excluded.server,support=excluded.support,other=excluded.other,audio=excluded.audio,revenue=excluded.revenue",[v.bot,v.server,v.support,v.other,v.audio,v.revenue])},
    async saveMarkup(v){await pool.query("INSERT INTO public.knj_profit_settings(id,markup) VALUES(1,$1) ON CONFLICT(id) DO UPDATE SET markup=excluded.markup",[v])},
    async profitability(){const rows=(await pool.query("WITH events AS (SELECT bot_id,kind,count(*) AS calls,sum(input_tokens) AS input_tokens,sum(output_tokens) AS output_tokens,sum(cost_usd) AS ai_cost,count(*) FILTER(WHERE cost_usd IS NULL AND kind<>'transcription') AS unpriced FROM public.knj_ai_cost_events WHERE created_at>=date_trunc('month',now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' GROUP BY bot_id,kind), totals AS (SELECT bot_id,sum(calls) AS calls,sum(input_tokens) AS input_tokens,sum(output_tokens) AS output_tokens,sum(ai_cost) AS ai_cost,sum(unpriced) AS unpriced,sum(calls) FILTER(WHERE kind='transcription') AS audio_calls,string_agg(kind||': '||calls,', ' ORDER BY kind) AS kinds FROM events GROUP BY bot_id) SELECT b.id,b.name,b.company_id,c.name AS company_name,c.currency,c.fee_cents,c.plan,c.deleted_at AS company_deleted_at,b.deleted_at,b.reply_limit,coalesce(u.replies,0) AS used,e.server,e.support,e.other,e.audio,e.revenue,(e.bot_id IS NOT NULL) AS configured,t.calls,t.input_tokens,t.output_tokens,t.ai_cost,t.unpriced,t.audio_calls,t.kinds FROM public.knj_managed_bots b JOIN public.knj_companies c ON c.id=b.company_id LEFT JOIN public.knj_bot_economics e ON e.bot_id=b.id LEFT JOIN totals t ON t.bot_id=b.id LEFT JOIN public.knj_runtime_usage u ON u.bot_id=b.id AND u.period=to_char(now() AT TIME ZONE 'UTC','YYYY-MM') WHERE b.local_runtime AND ((b.deleted_at IS NULL AND c.deleted_at IS NULL) OR t.calls>0 OR u.replies>0) ORDER BY c.name,b.name,b.id")).rows;return {rows,rates:(await pool.query("SELECT * FROM public.knj_ai_rates ORDER BY model")).rows,markup:Number((await pool.query("SELECT markup FROM public.knj_profit_settings WHERE id=1")).rows[0]?.markup||5),period:new Date().toISOString().slice(0,7)}},
    async initTenantMedia(){await pool.query("CREATE TABLE IF NOT EXISTS public.knj_platform_brand(kind text PRIMARY KEY CHECK(kind IN ('logo','social')),mime text NOT NULL,content bytea NOT NULL,version text NOT NULL)");await pool.query("ALTER TABLE public.knj_platform_brand DROP CONSTRAINT IF EXISTS knj_platform_brand_kind_check");await pool.query("ALTER TABLE public.knj_platform_brand ADD CONSTRAINT knj_platform_brand_kind_check CHECK(kind IN ('logo','social','app180','app192','app512'))");await pool.query("CREATE TABLE IF NOT EXISTS public.knj_plan_upgrade_requests (bot_id bigint REFERENCES public.knj_managed_bots(id),period text NOT NULL,quota integer NOT NULL,level text NOT NULL,email text NOT NULL,used integer NOT NULL,status text NOT NULL,updated_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(bot_id,period,quota,level))");await pool.query("ALTER TABLE public.knj_plan_upgrade_requests ADD COLUMN IF NOT EXISTS management_status text NOT NULL DEFAULT 'pending', ADD COLUMN IF NOT EXISTS management_note text NOT NULL DEFAULT '', ADD COLUMN IF NOT EXISTS managed_by text, ADD COLUMN IF NOT EXISTS managed_at timestamptz, ADD COLUMN IF NOT EXISTS created_at timestamptz");await pool.query("UPDATE public.knj_plan_upgrade_requests SET created_at=updated_at WHERE created_at IS NULL");await pool.query("ALTER TABLE public.knj_plan_upgrade_requests ALTER COLUMN created_at SET DEFAULT now(), ALTER COLUMN created_at SET NOT NULL");await pool.query("ALTER TABLE public.knj_runtime_messages ADD COLUMN IF NOT EXISTS interpretation text, ADD COLUMN IF NOT EXISTS media_status text, ADD COLUMN IF NOT EXISTS reply_status text, ADD COLUMN IF NOT EXISTS reply_source text, ADD COLUMN IF NOT EXISTS reply_prompt_at timestamptz, ADD COLUMN IF NOT EXISTS document_text text, ADD COLUMN IF NOT EXISTS document_name text, ADD COLUMN IF NOT EXISTS document_scope text, ADD COLUMN IF NOT EXISTS document_partial boolean, ADD COLUMN IF NOT EXISTS document_expires_at timestamptz");await pool.query("CREATE INDEX IF NOT EXISTS knj_runtime_document_expiry_idx ON public.knj_runtime_messages(document_expires_at) WHERE document_text IS NOT NULL")},
    async runtimeClaimLive(id,contact,external){return (await pool.query("UPDATE public.knj_runtime_messages SET reply_status='queued',inbox_live=true WHERE bot_id=$1 AND contact=$2 AND external_id=$3 AND direction='in' AND wa_revoked_at IS NULL AND reply_status='history' RETURNING id",[id,contact,external])).rowCount>0},
    async runtimeReplyResult(id,external,status,source=null,promptAt=null){await pool.query("UPDATE public.knj_runtime_messages SET reply_status=$3,reply_source=$4,reply_prompt_at=$5 WHERE bot_id=$1 AND external_id=$2 AND direction='in' AND wa_revoked_at IS NULL",[id,external,status,source,promptAt])},
    async runtimeMediaResult(id,external,status,interpretation=null){await pool.query("UPDATE public.knj_runtime_messages SET media_status=$3,interpretation=$4 WHERE bot_id=$1 AND external_id=$2 AND direction='in' AND wa_revoked_at IS NULL",[id,external,status,interpretation])},
    async runtimeSaveDocumentText(id,contact,external,doc){if(typeof doc?.text!=='string'||!doc.text.trim()||doc.text.length>24000)throw Error('Invalid document text');return (await pool.query("UPDATE public.knj_runtime_messages SET document_text=$4,document_name=$5,document_scope=$6,document_partial=$7,document_expires_at=created_at+interval '30 days' WHERE bot_id=$1 AND contact=$2 AND external_id=$3 AND direction='in' AND wa_revoked_at IS NULL AND created_at>now()-interval '30 days' RETURNING id",[id,contact,external,doc.text,String(doc.name||'Documento').slice(0,160),String(doc.scope||'').slice(0,450),doc.partial===true])).rowCount>0},
    async runtimeDocumentContext(id,contact,external,quotedExternal=null){return (await pool.query("SELECT document_text AS text,document_name AS name,document_scope AS scope,document_partial AS partial FROM public.knj_runtime_messages m WHERE m.bot_id=$1 AND m.contact=$2 AND m.direction='in' AND m.wa_revoked_at IS NULL AND m.document_text IS NOT NULL AND m.document_expires_at>now() AND m.id<(SELECT id FROM public.knj_runtime_messages WHERE bot_id=$1 AND contact=$2 AND external_id=$3 AND direction='in') AND ($4::text IS NULL OR m.external_id=$4) ORDER BY m.id DESC LIMIT 3",[id,contact,external,quotedExternal])).rows},
    async runtimeExpireDocumentTexts(){return (await pool.query("WITH due AS (SELECT id FROM public.knj_runtime_messages WHERE document_text IS NOT NULL AND document_expires_at<=now() ORDER BY document_expires_at LIMIT 200 FOR UPDATE SKIP LOCKED) UPDATE public.knj_runtime_messages m SET document_text=NULL,document_name=NULL,document_scope=NULL,document_partial=NULL,document_expires_at=NULL FROM due WHERE m.id=due.id")).rowCount},
    async runtimeContactExists(id,contact){return (await pool.query('SELECT EXISTS(SELECT 1 FROM public.knj_runtime_messages WHERE bot_id=$1 AND contact=$2) AS present',[id,contact])).rows[0]?.present===true},
    async runtimeOperatorChats(bot,email){
      // The first message ID identifies this thread without exposing the WhatsApp address.
      return (await pool.query(`SELECT t.first_id::text AS id,t.contact,
        coalesce(nullif(c.name,''),n.name,'') AS name,coalesce(cm.manual,false) AS manual,
        CASE WHEN m.wa_revoked_at IS NULL THEN left(m.body,150) ELSE '[Mensaje eliminado]' END AS body,
        m.created_at,m.direction,
        (SELECT count(*)::int FROM public.knj_runtime_messages x WHERE x.bot_id=$1 AND x.contact=t.contact
          AND x.direction='in' AND x.inbox_live AND x.wa_revoked_at IS NULL AND x.id>coalesce(r.through_id,0)) AS unread
        FROM (SELECT contact,min(id) AS first_id,max(id) AS latest FROM public.knj_runtime_messages
          WHERE bot_id=$1 GROUP BY contact ORDER BY max(id) DESC LIMIT 200) t
        JOIN public.knj_runtime_messages m ON m.id=t.latest AND m.bot_id=$1
        LEFT JOIN public.knj_runtime_chat_modes cm ON cm.bot_id=$1 AND cm.contact=t.contact
        LEFT JOIN public.knj_runtime_reads r ON r.bot_id=$1 AND r.contact=t.contact AND r.email=$2
        LEFT JOIN public.knj_tenant_contacts c ON c.bot_id=$1 AND c.contact=t.contact
        LEFT JOIN LATERAL (SELECT name FROM public.knj_tenant_names WHERE bot_id=$1 AND contact=t.contact
          ORDER BY CASE source WHEN 'saved' THEN 1 WHEN 'verified' THEN 2 ELSE 3 END LIMIT 1) n ON true
        ORDER BY t.latest DESC`,[bot,email])).rows
    },
    async runtimeOperatorContact(bot,id){
      return (await pool.query(`SELECT m.contact,b.runtime_status='connected' AND b.desired_running AND b.enabled AS enabled
        FROM public.knj_runtime_messages m JOIN public.knj_managed_bots b ON b.id=m.bot_id
        WHERE m.bot_id=$1 AND m.id=$2 AND b.deleted_at IS NULL AND b.local_runtime`,[bot,id])).rows[0]
    },
    async runtimeChats(id){return (await pool.query("SELECT latest.*,coalesce(nullif(c.name,''),n.name,'') AS name FROM (SELECT DISTINCT ON(contact) contact,body,direction,created_at,id FROM public.knj_runtime_messages WHERE bot_id=$1 ORDER BY contact,id DESC) latest LEFT JOIN public.knj_tenant_contacts c ON c.bot_id=$1 AND c.contact=latest.contact LEFT JOIN LATERAL (SELECT name FROM public.knj_tenant_names WHERE bot_id=$1 AND contact=latest.contact ORDER BY CASE source WHEN 'saved' THEN 1 WHEN 'verified' THEN 2 ELSE 3 END LIMIT 1) n ON true ORDER BY latest.id DESC LIMIT 200",[id])).rows},
    async runtimeSearchMessages(id,contact,input){return searchRuntimeMessages(pool,id,contact,input)},
    async runtimeStarredMessages(id,contact,before){return starredMessages(pool,id,contact,before)},
    async runtimePinnedMessage(id,contact){return pinnedMessage(pool,id,contact)},
    async runtimeMarkMessage(id,contact,input){return applyMessageMark(pool,id,contact,input)},
    async runtimeChat(id,contact){return (await pool.query(`SELECT recent.*,a.filename AS attachment_name,a.kind AS attachment_kind,a.mime AS attachment_mime,a.size AS attachment_size,a.expires_at AS attachment_expires_at,(a.content IS NOT NULL AND a.expires_at>now()) AS attachment_available,(a.expires_at<=now()) AS attachment_expired,
      q.id AS resolved_quoted_message_id,q.direction AS quoted_direction,q.body AS quoted_body,qa.filename AS quoted_attachment_name
      FROM (SELECT direction,body,created_at,id,external_id,wa_status,wa_text_sent_at,wa_edited_at,wa_sent_at,wa_revoked_at,wa_starred,wa_forward_kind,wa_forwarded,own_reaction,contact_reaction,quoted_message_id,quoted_external_id,quoted_preview,wa_type,wa_payload,interpretation,media_status,reply_status,reply_source,reply_prompt_at,CASE WHEN document_expires_at>now() THEN document_name END AS document_name,CASE WHEN document_expires_at>now() THEN document_scope END AS document_scope,CASE WHEN document_expires_at>now() THEN document_partial END AS document_partial FROM public.knj_runtime_messages WHERE bot_id=$1 AND contact=$2 ORDER BY id DESC LIMIT 200) recent
      LEFT JOIN public.knj_runtime_attachments a ON a.message_id=recent.id
      LEFT JOIN LATERAL (SELECT original.id,original.direction,original.body FROM public.knj_runtime_messages original
        WHERE original.bot_id=$1 AND original.contact=$2 AND original.id<>recent.id
        AND (original.id=recent.quoted_message_id OR (recent.quoted_message_id IS NULL AND original.external_id=recent.quoted_external_id))
        ORDER BY original.id DESC LIMIT 1) q ON recent.quoted_message_id IS NOT NULL OR recent.quoted_external_id IS NOT NULL
      LEFT JOIN public.knj_runtime_attachments qa ON qa.message_id=q.id ORDER BY recent.id`,[id,contact])).rows},
    // Manual (AI paused) is alias-aware: pausing by phone JID also pauses the
    // same person's LID chat and vice versa. paused_until NULL = indefinite.
    // Latest explicit write across identities wins (see resolveManualState),
    // so resuming by phone clears an older pause recorded under the LID.
    async runtimeManual(id,contact){return resolveManualState((await pool.query("SELECT contact,manual,paused_until,updated_at FROM public.knj_runtime_chat_modes WHERE bot_id=$1 AND (contact=$2 OR contact=(SELECT pn FROM public.knj_runtime_contact_aliases WHERE bot_id=$1 AND lid=$2) OR contact=(SELECT lid FROM public.knj_runtime_contact_aliases WHERE bot_id=$1 AND pn=$2))",[id,contact])).rows)},
    async runtimeSetManual(id,contact,manual,pausedUntil=null,updatedBy=null){
      // Write both identities when the alias is known, keeping the phone
      // and LID rows in sync no matter which surface toggled the pause.
      const alias=(await pool.query("SELECT lid,pn FROM public.knj_runtime_contact_aliases WHERE bot_id=$1 AND (lid=$2 OR pn=$2) LIMIT 1",[id,contact]).catch(()=>({rows:[]}))).rows[0];
      const contacts=[...new Set([contact,alias?.lid,alias?.pn].filter(Boolean))];
      for(const target of contacts)
        await pool.query("INSERT INTO public.knj_runtime_chat_modes(bot_id,contact,manual,paused_until,updated_at,updated_by) VALUES($1,$2,$3,$4,now(),$5) ON CONFLICT(bot_id,contact) DO UPDATE SET manual=excluded.manual,paused_until=excluded.paused_until,updated_at=now(),updated_by=excluded.updated_by",[id,target,manual,manual?pausedUntil:null,updatedBy]);
    },
    // AI reactivation: atomically claim the pending trailing incoming batch
    // of one person (all their identities: phone JID + LID) so exactly one
    // caller answers it, however many surfaces reactivate at once (agent in
    // the CRM, the CRM 10-minute timer, the engine tick, another process).
    // Pending = incoming after the last outgoing of any origin, suppressed
    // by pause/disabled/busy (see ai-reactivation.js); the claim flips
    // reply_status to 'queued' in the same statement that selects it, and a
    // batch already queued/processing/sent is never claimed again. Bare
    // media placeholders without caption/transcript are not claimable text.
    // Returns claimed rows oldest-first (max 8), [] when nothing is pending.
    async runtimeClaimPendingReply(id,contacts,{includeErrors=false}={}){
      const list=[...new Set((Array.isArray(contacts)?contacts:[contacts]).filter(c=>typeof c==='string'&&c))];
      if(!list.length)return [];
      const {rows}=await pool.query(`
        WITH thread AS (
          SELECT * FROM public.knj_runtime_messages
          WHERE bot_id=$1 AND contact=ANY($2::text[]) AND wa_revoked_at IS NULL
        ), bounds AS (
          SELECT coalesce(max(id) FILTER (WHERE direction='out'),0) AS last_out FROM thread
        ), trailing AS (
          SELECT t.* FROM thread t,bounds b WHERE t.direction='in' AND t.id>b.last_out
        ), claimable AS (
          SELECT * FROM trailing
          WHERE (reply_status=ANY($3::text[]) OR ($4::boolean AND reply_status LIKE 'error%'))
            AND (coalesce(nullif(btrim(body),''),'') NOT IN ('','[Imagen]','[Audio]','[Video]','[Documento]','[Sticker]','[image]','[audio]','[video]','[document]','[media]')
             OR coalesce(nullif(btrim(interpretation),''),'')<>'')
        )
        UPDATE public.knj_runtime_messages m SET reply_status='queued'
        WHERE m.bot_id=$1
          -- Direct eligibility on the updated row: under READ COMMITTED a
          -- concurrent claim blocks on the row lock and then re-checks this
          -- predicate against the new 'queued' version, so it claims nothing.
          AND (m.reply_status=ANY($3::text[]) OR ($4::boolean AND m.reply_status LIKE 'error%'))
          AND m.id IN (
          SELECT id FROM claimable
          WHERE NOT EXISTS (SELECT 1 FROM trailing WHERE reply_status IN ('queued','processing','sent'))
            AND (SELECT max(id) FROM claimable)=(SELECT max(id) FROM trailing)
          ORDER BY id DESC LIMIT 8
        )
        RETURNING m.id,m.contact,m.external_id,m.body,m.interpretation,m.created_at,m.reply_status`,
        [id,list,includeErrors?[...PENDING_REPLY_STATUSES,'quota']:PENDING_REPLY_STATUSES,includeErrors]);
      return rows.sort((a,b)=>Number(a.id)-Number(b.id));
    },
    // Automatic reactivation scan for one bot (engine tick): conversations
    // whose customer has waited >10 minutes with no outgoing reply (or whose
    // timed pause already expired), capped by age so a deploy/outage never
    // blasts stale chats. Returns one row per stored contact with the
    // reason; the engine re-checks manual/allowed/connected and claims
    // atomically before answering, so a CRM timer racing this scan still
    // answers exactly once. Bounded LIMIT keeps the 10s tick cheap.
    async runtimeResumeCandidates(id,{limit=5,minAgeMs=null}={}){
      const cap=Math.min(20,Math.max(1,Number(limit)||5));
      const {rows}=await pool.query(`
        WITH latest AS (
          SELECT DISTINCT ON (contact) contact,id,direction,created_at,reply_status
          FROM public.knj_runtime_messages
          WHERE bot_id=$1 AND wa_revoked_at IS NULL
            AND (contact LIKE '%@s.whatsapp.net' OR contact LIKE '%@lid')
          ORDER BY contact,id DESC
        ), modes AS (
          SELECT contact,manual,paused_until,updated_at,
            row_number() OVER (PARTITION BY contact ORDER BY updated_at DESC,manual ASC) AS rn
          FROM public.knj_runtime_chat_modes WHERE bot_id=$1
        )
        SELECT l.contact,l.id AS pending_id,l.created_at AS pending_since,
          CASE WHEN coalesce(m.manual,false) AND m.paused_until IS NOT NULL AND m.paused_until<=now()
               THEN 'pause_expired' ELSE 'timeout_10min' END AS reason
        FROM latest l
        LEFT JOIN modes m ON m.rn=1 AND (m.contact=l.contact
          OR m.contact=(SELECT pn FROM public.knj_runtime_contact_aliases WHERE bot_id=$1 AND lid=l.contact)
          OR m.contact=(SELECT lid FROM public.knj_runtime_contact_aliases WHERE bot_id=$1 AND pn=l.contact))
        WHERE l.direction='in' AND l.reply_status=ANY($2::text[])
          AND l.created_at>now()-($3::bigint||' milliseconds')::interval
          AND (
            ($4::bigint IS NOT NULL AND l.created_at<=now()-($4::bigint||' milliseconds')::interval)
            OR ($4::bigint IS NULL AND (
              l.created_at<=now()-($5::bigint||' milliseconds')::interval
              OR (coalesce(m.manual,false) AND m.paused_until IS NOT NULL AND m.paused_until<=now())
            ))
          )
        ORDER BY l.created_at ASC LIMIT $6`,
        [id,PENDING_REPLY_STATUSES,AI_REACTIVATION_AUTO_MAX_AGE_MS,
         minAgeMs===null?null:Math.max(0,Number(minAgeMs)||0),
         AI_REACTIVATION_TIMEOUT_MS,cap]);
      return rows;
    },
    async runtimeContactAliasSave(id,lid,pn){if(!/^\d+@lid$/.test(lid||'')||!/^\d+@s\.whatsapp\.net$/.test(pn||''))return;await pool.query("INSERT INTO public.knj_runtime_contact_aliases(bot_id,lid,pn) VALUES($1,$2,$3) ON CONFLICT(bot_id,lid) DO UPDATE SET pn=excluded.pn,updated_at=now() WHERE knj_runtime_contact_aliases.pn=excluded.pn",[id,lid,pn])},
    async runtimeContactAlias(id,contact){const r=(await pool.query("SELECT lid,pn FROM public.knj_runtime_contact_aliases WHERE bot_id=$1 AND (lid=$2 OR pn=$2) LIMIT 1",[id,contact])).rows[0];return r||null},
    async runtimeHistory(id){return (await pool.query("SELECT contact,direction,body,created_at FROM public.knj_runtime_messages WHERE bot_id=$1 ORDER BY id DESC LIMIT 100",[id])).rows},
    async runtimeReserve(id){const row=(await pool.query("INSERT INTO public.knj_runtime_usage(bot_id,period,replies) SELECT b.id,to_char(now() AT TIME ZONE 'UTC','YYYY-MM'),1 FROM public.knj_managed_bots b JOIN public.knj_companies c ON c.id=b.company_id WHERE b.id=$1 AND b.deleted_at IS NULL AND c.deleted_at IS NULL AND b.local_runtime AND b.desired_running AND b.enabled AND b.reply_limit>0 AND c.status IN ('active','trial') AND (b.expires IS NULL OR b.expires>=CURRENT_DATE) ON CONFLICT(bot_id,period) DO UPDATE SET replies=knj_runtime_usage.replies+1 WHERE knj_runtime_usage.replies<(SELECT reply_limit FROM public.knj_managed_bots WHERE id=$1) RETURNING replies,period,(SELECT reply_limit FROM public.knj_managed_bots WHERE id=$1) AS reply_limit,(SELECT name FROM public.knj_managed_bots WHERE id=$1) AS bot_name,(SELECT c.name FROM public.knj_companies c JOIN public.knj_managed_bots b ON b.company_id=c.id WHERE b.id=$1) AS company_name",[id])).rows[0];if(row)quotaAlerter.check({botId:id,company:row.company_name,bot:row.bot_name,used:row.replies,limit:row.reply_limit,period:row.period});else quotaAlerter.checkUnknown(id);return !!row},
    async portalCandidates(email){return (await pool.query("SELECT a.*,c.slug FROM public.knj_central_accounts a JOIN public.knj_managed_bots b ON b.id=a.bot_id JOIN public.knj_companies c ON c.id=b.company_id WHERE lower(btrim(a.email))=lower($1) AND a.enabled AND b.deleted_at IS NULL AND c.deleted_at IS NULL ORDER BY a.bot_id LIMIT 21",[email])).rows},
    async portalBots(email,ids){return (await pool.query("SELECT a.bot_id,a.role,a.revision,b.company_id,b.name,b.last_seen,b.local_runtime,b.enabled,b.runtime_status,c.status AS company_status,(b.enabled AND c.status IN ('active','trial') AND (b.expires IS NULL OR b.expires>=CURRENT_DATE)) AS allowed,c.name AS company_name,c.plan,CASE WHEN b.id=(SELECT min(x.id) FROM public.knj_managed_bots x WHERE x.company_id=b.company_id) THEN c.domain ELSE NULL END AS domain FROM public.knj_central_accounts a JOIN public.knj_managed_bots b ON b.id=a.bot_id JOIN public.knj_companies c ON c.id=b.company_id WHERE lower(btrim(a.email))=lower($1) AND a.enabled AND b.deleted_at IS NULL AND c.deleted_at IS NULL AND a.bot_id=ANY($2::bigint[])",[email,ids])).rows},
    // Contraseña compartida de acceso a la extensión, una por bot. Solo se
    // guarda el hash scrypt; el estado para la interfaz nunca lo expone.
    async extensionPassword(bot){return (await pool.query("SELECT p.password_hash,p.revision,p.updated_by,p.updated_at,b.id AS bot_id,b.name,b.enabled,b.local_runtime,c.name AS company_name,(b.enabled AND c.status IN ('active','trial') AND (b.expires IS NULL OR b.expires>=CURRENT_DATE)) AS allowed FROM public.knj_extension_passwords p JOIN public.knj_managed_bots b ON b.id=p.bot_id JOIN public.knj_companies c ON c.id=b.company_id WHERE p.bot_id=$1 AND b.deleted_at IS NULL AND c.deleted_at IS NULL",[bot])).rows[0]||null},
    async extensionPasswordStatus(bot){const r=(await pool.query("SELECT updated_by,updated_at FROM public.knj_extension_passwords WHERE bot_id=$1",[bot])).rows[0];return r?{configured:true,updatedBy:r.updated_by,updatedAt:r.updated_at}:{configured:false}},
    async extensionPasswordSave(bot,hash,actor){const c=await pool.connect();try{await c.query('BEGIN');const b=(await c.query("SELECT b.id FROM public.knj_managed_bots b JOIN public.knj_companies co ON co.id=b.company_id WHERE b.id=$1 AND b.local_runtime AND b.deleted_at IS NULL AND co.deleted_at IS NULL FOR UPDATE OF b",[bot])).rows[0];if(!b)throw Error('Unknown bot');const r=(await c.query("INSERT INTO public.knj_extension_passwords(bot_id,password_hash,updated_by) VALUES($1,$2,$3) ON CONFLICT(bot_id) DO UPDATE SET password_hash=excluded.password_hash,revision=public.knj_extension_passwords.revision+1,updated_by=excluded.updated_by,updated_at=now() RETURNING revision",[bot,hash,actor])).rows[0];await c.query("INSERT INTO public.knj_tenant_audit(bot_id,actor,action) VALUES($1,$2,'extension_password:set')",[bot,actor]);await c.query('COMMIT');return r.revision}catch(e){await c.query('ROLLBACK').catch(()=>{});throw e}finally{c.release()}},
    async extensionPasswordDelete(bot,actor){const c=await pool.connect();try{await c.query('BEGIN');const r=await c.query("DELETE FROM public.knj_extension_passwords WHERE bot_id=$1",[bot]);if(r.rowCount)await c.query("INSERT INTO public.knj_tenant_audit(bot_id,actor,action) VALUES($1,$2,'extension_password:disable')",[bot,actor]);await c.query('COMMIT');return !!r.rowCount}catch(e){await c.query('ROLLBACK').catch(()=>{});throw e}finally{c.release()}},
    async issueLoginTicket(hash,bot,email,revision){await pool.query("DELETE FROM public.knj_login_tickets WHERE expires<now()");const r=await pool.query("INSERT INTO public.knj_login_tickets(hash,bot_id,email,revision,expires) SELECT $1,bot_id,email,revision,now()+interval '60 seconds' FROM public.knj_central_accounts WHERE bot_id=$2 AND email=$3 AND revision=$4 AND enabled",[hash,bot,email,revision]);return r.rowCount>0},
    async consumeLoginTicket(hash,tokenHash){const {rows}=await pool.query("DELETE FROM public.knj_login_tickets t USING public.knj_managed_bots b,public.knj_central_accounts a WHERE t.hash=$1 AND t.expires>now() AND b.id=t.bot_id AND b.token_hash=$2 AND NOT b.local_runtime AND b.deleted_at IS NULL AND EXISTS(SELECT 1 FROM public.knj_companies c WHERE c.id=b.company_id AND c.deleted_at IS NULL) AND a.bot_id=t.bot_id AND a.email=t.email AND a.revision=t.revision AND a.enabled RETURNING a.email,a.role,a.revision",[hash,tokenHash]);return rows[0]},
    async centralAccounts(bot){return (await pool.query("SELECT email,role,enabled,revision FROM public.knj_central_accounts WHERE bot_id=$1 ORDER BY email",[bot])).rows},
    async centralAccountSave(v,hash){const c=await pool.connect();try{await c.query('BEGIN');const b=(await c.query("SELECT user_limit FROM public.knj_managed_bots WHERE id=$1 FOR UPDATE",[v.bot])).rows[0];if(!b)throw Error('Unknown bot');const counts=(await c.query("SELECT count(*) FILTER (WHERE enabled AND role='owner' AND email<>$2)::int AS owners,count(*) FILTER (WHERE enabled AND role<>'owner' AND email<>$2)::int AS members FROM public.knj_central_accounts WHERE bot_id=$1",[v.bot,v.email])).rows[0];if(v.role==='owner'?counts.owners>=1:counts.members>=b.user_limit)throw Error('Account limit');await c.query("INSERT INTO public.knj_central_accounts(bot_id,email,password_hash,role) VALUES($1,$2,$3,$4) ON CONFLICT(bot_id,email) DO UPDATE SET password_hash=excluded.password_hash,role=excluded.role,enabled=true,revision=knj_central_accounts.revision+1",[v.bot,v.email,hash,v.role]);await c.query('COMMIT')}catch(e){await c.query('ROLLBACK');throw e}finally{c.release()}},
    async centralAccountEdit(v,hash,actor=null){const c=await pool.connect();try{await c.query('BEGIN');const b=(await c.query("SELECT user_limit,local_runtime,company_id FROM public.knj_managed_bots WHERE id=$1 FOR UPDATE",[v.bot])).rows[0];if(!b)throw Error('Unknown bot');if(actor!==null){const allowed=(await c.query("SELECT 1 FROM public.knj_central_accounts WHERE bot_id=$1 AND email=$2 AND enabled AND role='owner'",[v.bot,actor])).rowCount;if(!b.local_runtime||!allowed||v.role==='owner')throw Error('Forbidden')}const old=(await c.query("SELECT email,role,enabled FROM public.knj_central_accounts WHERE bot_id=$1 AND email=$2 FOR UPDATE",[v.bot,v.previous])).rows[0];if(!old||actor!==null&&old.role==='owner')throw Error('Forbidden');if(old.role==='owner'&&v.role!=='owner')throw Error('Owner role must be retained');if(v.email!==v.previous&&(await c.query("SELECT 1 FROM public.knj_central_accounts WHERE bot_id=$1 AND email=$2",[v.bot,v.email])).rowCount)throw Error('Email already exists');if(old.enabled&&old.role!==v.role){const counts=(await c.query("SELECT count(*) FILTER (WHERE enabled AND role='owner' AND email<>$2)::int AS owners,count(*) FILTER (WHERE enabled AND role<>'owner' AND email<>$2)::int AS members FROM public.knj_central_accounts WHERE bot_id=$1",[v.bot,v.previous])).rows[0];if(v.role==='owner'?counts.owners>=1:counts.members>=b.user_limit)throw Error('Account limit')}await c.query("UPDATE public.knj_central_accounts SET email=$3,role=$4,password_hash=coalesce($5,password_hash),revision=revision+1 WHERE bot_id=$1 AND email=$2",[v.bot,v.previous,v.email,v.role,hash]);await c.query("DELETE FROM public.knj_login_tickets WHERE bot_id=$1 AND email IN ($2,$3)",[v.bot,v.previous,v.email]);if(old.role==='owner'&&v.email!==v.previous)await c.query("UPDATE public.knj_companies SET email=$3 WHERE id=$1 AND email=$2",[b.company_id,v.previous,v.email]);await c.query('COMMIT')}catch(e){await c.query('ROLLBACK');throw e}finally{c.release()}},
    async centralAccountEnable(bot,email){const c=await pool.connect();try{await c.query('BEGIN');const b=(await c.query("SELECT user_limit FROM public.knj_managed_bots WHERE id=$1 FOR UPDATE",[bot])).rows[0];const target=(await c.query("SELECT role,enabled FROM public.knj_central_accounts WHERE bot_id=$1 AND email=$2 FOR UPDATE",[bot,email])).rows[0];if(!b||!target)throw Error('Unknown account');if(!target.enabled){const counts=(await c.query("SELECT count(*) FILTER (WHERE enabled AND role='owner')::int AS owners,count(*) FILTER (WHERE enabled AND role<>'owner')::int AS members FROM public.knj_central_accounts WHERE bot_id=$1",[bot])).rows[0];if(target.role==='owner'?counts.owners>=1:counts.members>=b.user_limit)throw Error('Account limit');await c.query("UPDATE public.knj_central_accounts SET enabled=true,revision=revision+1 WHERE bot_id=$1 AND email=$2",[bot,email])}await c.query('COMMIT')}catch(e){await c.query('ROLLBACK');throw e}finally{c.release()}},
    async centralAccountDisable(bot,email){await pool.query("UPDATE public.knj_central_accounts SET enabled=false,revision=revision+1 WHERE bot_id=$1 AND email=$2",[bot,email])},
    async centralAccountForToken(hash,email){return (await pool.query("SELECT a.email,a.password_hash,a.role,a.enabled,a.revision FROM public.knj_central_accounts a JOIN public.knj_managed_bots b ON b.id=a.bot_id WHERE b.token_hash=$1 AND NOT b.local_runtime AND b.deleted_at IS NULL AND EXISTS(SELECT 1 FROM public.knj_companies c WHERE c.id=b.company_id AND c.deleted_at IS NULL) AND a.email=$2",[hash,email])).rows[0]},
    async managedBots(){return (await pool.query("SELECT b.id,b.company_id,b.name,b.local_runtime,b.runtime_status,b.enabled,b.reply_limit,b.user_limit,b.expires,b.last_seen,c.name AS company_name,coalesce(u.replies,0) AS used FROM public.knj_managed_bots b JOIN public.knj_companies c ON c.id=b.company_id LEFT JOIN public.knj_runtime_usage u ON u.bot_id=b.id AND u.period=to_char(now() AT TIME ZONE 'UTC','YYYY-MM') WHERE b.deleted_at IS NULL AND c.deleted_at IS NULL ORDER BY b.id DESC LIMIT 500")).rows},
    managedBotDuplicate:(v,actor)=>duplicateManagedBot(pool,v,actor),
    async managedBotAdd(v,hash){const r=await pool.query("INSERT INTO public.knj_managed_bots(company_id,name,token_hash,reply_limit,user_limit,expires,local_runtime) SELECT id,$2,$3,$4,$5,$6,true FROM public.knj_companies WHERE id=$1 AND deleted_at IS NULL",[v.company,v.name,hash,v.limit,v.users,v.expires]);if(!r.rowCount)throw Error('Company unavailable')},
    async managedBotToggle(id,enabled){await pool.query("UPDATE public.knj_managed_bots SET enabled=$2 WHERE id=$1 AND deleted_at IS NULL AND EXISTS(SELECT 1 FROM public.knj_companies c WHERE c.id=company_id AND c.deleted_at IS NULL)",[id,enabled])},
    async managedBotRotate(id,hash){const r=await pool.query("UPDATE public.knj_managed_bots SET token_hash=$2 WHERE id=$1",[id,hash]);if(!r.rowCount)throw Error('Unknown bot')},
    async managedEntitlement(hash){const {rows}=await pool.query("UPDATE public.knj_managed_bots b SET last_seen=now() FROM public.knj_companies c WHERE b.company_id=c.id AND b.token_hash=$1 AND NOT b.local_runtime AND b.deleted_at IS NULL AND c.deleted_at IS NULL RETURNING (b.enabled AND c.status IN ('active','trial') AND (b.expires IS NULL OR b.expires>=CURRENT_DATE)) AS allowed,c.plan,c.status,b.reply_limit AS \"messageLimit\",b.user_limit AS \"userLimit\",b.expires::text AS expires",[hash]);return rows[0]},
    async companies(){return (await pool.query("SELECT * FROM public.knj_companies WHERE deleted_at IS NULL ORDER BY id LIMIT 500")).rows},
    async trashList(){return {companies:(await pool.query("SELECT id,name,deleted_at FROM public.knj_companies WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC LIMIT 500")).rows,bots:(await pool.query("SELECT b.id,b.name,b.deleted_at,c.name AS company_name,c.deleted_at AS company_deleted_at FROM public.knj_managed_bots b JOIN public.knj_companies c ON c.id=b.company_id WHERE b.deleted_at IS NOT NULL ORDER BY b.deleted_at DESC LIMIT 500")).rows}},
    async trashChange(kind,id,restore){const c=await pool.connect();try{await c.query('BEGIN');if(kind==='company'){const row=(await c.query("SELECT id,deleted_at FROM public.knj_companies WHERE id=$1 FOR UPDATE",[id])).rows[0];if(!row||!!row.deleted_at!==restore)throw Error('Unavailable company');await c.query("UPDATE public.knj_companies SET deleted_at=CASE WHEN $2 THEN NULL ELSE now() END WHERE id=$1",[id,restore]);if(!restore){await c.query("UPDATE public.knj_managed_bots SET desired_running=false,runtime_qr=NULL WHERE company_id=$1",[id]);await c.query("UPDATE public.knj_central_accounts SET revision=revision+1 WHERE bot_id IN (SELECT id FROM public.knj_managed_bots WHERE company_id=$1)",[id]);await c.query("DELETE FROM public.knj_login_tickets WHERE bot_id IN (SELECT id FROM public.knj_managed_bots WHERE company_id=$1)",[id])}}else if(kind==='bot'){const row=(await c.query("SELECT b.deleted_at,c.deleted_at AS company_deleted FROM public.knj_managed_bots b JOIN public.knj_companies c ON c.id=b.company_id WHERE b.id=$1 FOR UPDATE OF c,b",[id])).rows[0];if(!row||row.company_deleted||!!row.deleted_at!==restore)throw Error('Unavailable bot');await c.query("UPDATE public.knj_managed_bots SET deleted_at=CASE WHEN $2 THEN NULL ELSE now() END,desired_running=false,runtime_qr=NULL WHERE id=$1",[id,restore]);if(!restore){await c.query("UPDATE public.knj_central_accounts SET revision=revision+1 WHERE bot_id=$1",[id]);await c.query("DELETE FROM public.knj_login_tickets WHERE bot_id=$1",[id])}}else throw Error('Invalid type');await c.query('COMMIT')}catch(e){await c.query('ROLLBACK');throw e}finally{c.release()}},
    // Borrado permanente de papelera (retención declarada: 30 días).
    // Limpia toda tabla pública con bot_id/company_id según el catálogo
    // real de la base (FKs viejas pueden diferir del código), con
    // savepoints para reintentar en otro orden cuando una FK bloquea.
    async trashPurge(kind,id){
      const c=await pool.connect();
      const clean=async(column,value)=>{
        const rows=(await c.query("SELECT table_name,column_name FROM information_schema.columns WHERE table_schema='public' AND column_name=$1",[column])).rows;
        let pending=cleanupTargets(rows,column);
        for(let pass=0;pass<pending.length+2&&pending.length;pass++){
          const rest=[];
          for(const table of pending){
            await c.query('SAVEPOINT purge_step');
            try{await c.query('DELETE FROM public."'+table+'" WHERE '+column+'=$1',[value]);await c.query('RELEASE SAVEPOINT purge_step')}
            catch(e){await c.query('ROLLBACK TO SAVEPOINT purge_step');await c.query('RELEASE SAVEPOINT purge_step');if(e?.code==='23503')rest.push(table);else if(e?.code!=='42P01')throw e}
          }
          if(rest.length===pending.length)throw Error('Purge blocked by foreign keys: '+rest.join(','));
          pending=rest;
        }
      };
      const purgeBot=async(botId)=>{await clean('bot_id',botId);await c.query('DELETE FROM public.knj_managed_bots WHERE id=$1',[botId])};
      try{
        await c.query('BEGIN');
        if(kind==='bot'){
          const row=(await c.query('SELECT id FROM public.knj_managed_bots WHERE id=$1 AND deleted_at IS NOT NULL FOR UPDATE',[id])).rows[0];
          if(!row)throw Error('Unavailable bot');
          await purgeBot(id);
        }else if(kind==='company'){
          const row=(await c.query('SELECT id FROM public.knj_companies WHERE id=$1 AND deleted_at IS NOT NULL FOR UPDATE',[id])).rows[0];
          if(!row)throw Error('Unavailable company');
          const bots=(await c.query('SELECT id FROM public.knj_managed_bots WHERE company_id=$1',[id])).rows;
          for(const b of bots)await purgeBot(b.id);
          await clean('company_id',id);
          await c.query('DELETE FROM public.knj_companies WHERE id=$1',[id]);
        }else throw Error('Invalid type');
        await c.query('COMMIT');
        return true;
      }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e}finally{c.release()}
    },
    async trashPurgeExpired(limit=20){
      const due="deleted_at<=now()-($1||' days')::interval";
      const companies=(await pool.query('SELECT id FROM public.knj_companies WHERE deleted_at IS NOT NULL AND '+due+' ORDER BY deleted_at LIMIT $2',[TRASH_RETENTION_DAYS,limit])).rows;
      const bots=(await pool.query('SELECT b.id FROM public.knj_managed_bots b JOIN public.knj_companies c ON c.id=b.company_id WHERE b.deleted_at IS NOT NULL AND c.deleted_at IS NULL AND b.'+due+' ORDER BY b.deleted_at LIMIT $2',[TRASH_RETENTION_DAYS,limit])).rows;
      let purged=0;
      for(const r of companies){await this.trashPurge('company',r.id);purged++}
      for(const r of bots){await this.trashPurge('bot',r.id);purged++}
      return purged;
    },
    async channelExpireAttachments(){
      if(!(await pool.query("SELECT to_regclass('public.knj_channel_attachments') AS t")).rows[0].t)return 0;
      return (await pool.query("WITH due AS (SELECT message_id FROM public.knj_channel_attachments WHERE content IS NOT NULL AND expires_at<=now() ORDER BY expires_at LIMIT 200 FOR UPDATE SKIP LOCKED) UPDATE public.knj_channel_attachments a SET content=NULL FROM due WHERE a.message_id=due.message_id")).rowCount;
    },
    async tenantExport(id){
      const bot=(await pool.query('SELECT b.id,b.name,c.name AS company_name,c.plan,c.status AS company_status,b.expires::text FROM public.knj_managed_bots b JOIN public.knj_companies c ON c.id=b.company_id WHERE b.id=$1 AND b.deleted_at IS NULL AND c.deleted_at IS NULL',[id])).rows[0];
      if(!bot)throw Error('Unknown bot');
      const q=async(sql,args=[id])=>(await pool.query(sql,args)).rows;
      const messages=await q('SELECT contact,direction,body,created_at FROM public.knj_runtime_messages WHERE bot_id=$1 ORDER BY id DESC LIMIT 5000');
      const total=Number((await pool.query('SELECT count(*)::bigint AS n FROM public.knj_runtime_messages WHERE bot_id=$1',[id])).rows[0].n);
      return {exported_at:new Date().toISOString(),bot:{id:String(bot.id),name:bot.name,company:bot.company_name,plan:bot.plan,company_status:bot.company_status,expires:bot.expires},
        contacts:await q('SELECT contact,name,stage,tags,notes FROM public.knj_tenant_contacts WHERE bot_id=$1 ORDER BY contact LIMIT 5000'),
        tasks:await q('SELECT contact,title,due::text,done FROM public.knj_tenant_tasks WHERE bot_id=$1 ORDER BY due,id LIMIT 5000'),
        knowledge:(await q('SELECT body FROM public.knj_tenant_knowledge WHERE bot_id=$1'))[0]?.body||'',
        rules:await q('SELECT keyword,answer,match,priority,enabled FROM public.knj_tenant_rules WHERE bot_id=$1 ORDER BY id LIMIT 1000'),
        messages:messages.reverse(),messages_total:total,messages_truncated:total>messages.length,
        note:'Adjuntos binarios no incluidos: se conservan 30 días y se descargan desde la bandeja. Sin contraseñas ni credenciales.'};
    },
    async companyAdd(v){await pool.query("INSERT INTO public.knj_companies(name,slug,domain,plan,status,currency,fee_cents) VALUES($1,$2,$3,$4,$5,$6,$7)",[v.name,v.slug,null,v.plan,v.status,v.currency,v.fee])},
    async companyUpdate(id,v){await pool.query("UPDATE public.knj_companies SET name=$2,slug=$3,plan=$4,status=$5,currency=$6,fee_cents=$7 WHERE id=$1 AND deleted_at IS NULL",[id,v.name,v.slug,v.plan,v.status,v.currency,v.fee])},
    async companyPayment(v){await pool.query("INSERT INTO public.knj_company_payments(company_id,reference,currency,value_cents) VALUES($1,$2,$3,$4)",[v.company,v.reference,v.currency,v.value])},
    async companyPayments(){return (await pool.query("SELECT p.*,c.name AS company_name FROM public.knj_company_payments p JOIN public.knj_companies c ON c.id=p.company_id ORDER BY p.id DESC LIMIT 500")).rows},
    async flows(){return (await pool.query("SELECT * FROM public.knj_flows ORDER BY id LIMIT 100")).rows},
    async flowAdd(v){await pool.query("INSERT INTO public.knj_flows(title,keyword,stage,yes_reply,no_reply) SELECT $1,$2,$3,$4,$5 WHERE (SELECT count(*) FROM public.knj_flows)<100",[v.title,v.keyword,v.stage,v.yes,v.no])},
    async flowToggle(id,enabled){await pool.query("UPDATE public.knj_flows SET enabled=$2 WHERE id=$1",[id,enabled])},
    async flowDelete(id){await pool.query("DELETE FROM public.knj_flows WHERE id=$1",[id])},
    async contactStage(c){const {rows}=await pool.query("SELECT stage FROM public.knj_crm WHERE contact_id=$1",[c]);return rows[0]?.stage||'nuevo'},
    async multiQuoteAdd(contact,lines){const c=await pool.connect();try{await c.query('BEGIN');const products=(await c.query("SELECT * FROM public.knj_products WHERE id=ANY($1::bigint[]) AND active",[lines.map(l=>l.product)])).rows;if(products.length!==lines.length||new Set(products.map(p=>p.currency)).size!==1)throw Error('Invalid products');const {rows}=await c.query("INSERT INTO public.knj_quote_headers(contact_id,currency) VALUES($1,$2) RETURNING id",[contact,products[0].currency]);for(const l of lines){const p=products.find(p=>String(p.id)===l.product);await c.query("INSERT INTO public.knj_quote_lines(quote_id,product_name,quantity,unit_cents) VALUES($1,$2,$3,$4)",[rows[0].id,p.name,l.qty,p.price_cents])}await c.query('COMMIT');return rows[0].id}catch(e){await c.query('ROLLBACK');throw e}finally{c.release()}},
    async multiQuotes(){return (await pool.query("SELECT * FROM public.knj_quote_headers ORDER BY id DESC LIMIT 500")).rows},
    async multiQuote(id){const {rows}=await pool.query("SELECT q.*,coalesce(c.name,'') AS name FROM public.knj_quote_headers q LEFT JOIN public.knj_crm c USING(contact_id) WHERE q.id=$1",[id]);return rows[0]?{quote:rows[0],lines:(await pool.query("SELECT * FROM public.knj_quote_lines WHERE quote_id=$1 ORDER BY id",[id])).rows}:null},
    async multiQuoteStatus(id,status){await pool.query("UPDATE public.knj_quote_headers SET status=$2 WHERE id=$1",[id,status])},
    async customFields(){return (await pool.query("SELECT * FROM public.knj_custom_fields ORDER BY id LIMIT 50")).rows},
    async customFieldAdd(name,type){await pool.query("INSERT INTO public.knj_custom_fields(name,type) SELECT $1,$2 WHERE (SELECT count(*) FROM public.knj_custom_fields)<50",[name,type])},
    async customValues(contact){return (await pool.query("SELECT * FROM public.knj_custom_values WHERE contact_id=$1",[contact])).rows},
    async customSave(contact,values){const c=await pool.connect();try{await c.query('BEGIN');for(const v of values)await c.query("INSERT INTO public.knj_custom_values(contact_id,field_id,value) VALUES($1,$2,$3) ON CONFLICT(contact_id,field_id) DO UPDATE SET value=excluded.value",[contact,v.id,v.value]);await c.query('COMMIT')}catch(e){await c.query('ROLLBACK');throw e}finally{c.release()}},
    async knowledgeDocs(){return (await pool.query("SELECT id,title,body,created_at FROM public.knj_knowledge_docs ORDER BY id LIMIT 50")).rows},
    async knowledgeDocAdd(title,body){await pool.query("INSERT INTO public.knj_knowledge_docs(title,body) SELECT $1,$2 WHERE (SELECT count(*) FROM public.knj_knowledge_docs)<50",[title,body])},
    async knowledgeDocDelete(id){await pool.query("DELETE FROM public.knj_knowledge_docs WHERE id=$1",[id])},
    async knowledgeContext(){const main=await this.knowledge();const docs=await this.knowledgeDocs();return [main,...docs.map(d=>d.title+'\n'+d.body)].join('\n\n').slice(0,612000)},
    async initCommercial(){
      await pool.query("CREATE TABLE IF NOT EXISTS public.knj_crm_owners (contact_id text PRIMARY KEY,owner_email text NOT NULL DEFAULT '',value_cents bigint NOT NULL DEFAULT 0,currency text NOT NULL DEFAULT 'UYU')");
      await pool.query("CREATE TABLE IF NOT EXISTS public.knj_products (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,name text NOT NULL,price_cents bigint NOT NULL CHECK(price_cents>=0),currency text NOT NULL,active boolean NOT NULL DEFAULT true)");
      await pool.query("CREATE TABLE IF NOT EXISTS public.knj_quotes (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,contact_id text NOT NULL,product_name text NOT NULL,quantity integer NOT NULL CHECK(quantity>0),unit_cents bigint NOT NULL,currency text NOT NULL,status text NOT NULL DEFAULT 'borrador',created_at timestamptz NOT NULL DEFAULT now())");
      await pool.query("CREATE TABLE IF NOT EXISTS public.knj_crm_activity (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,contact_id text NOT NULL,actor text NOT NULL,body text NOT NULL,created_at timestamptz NOT NULL DEFAULT now())");
    },
    async commercialList(){const {rows}=await pool.query("SELECT * FROM public.knj_crm_owners ORDER BY contact_id LIMIT 2000");return rows},
    async commercialSave(c,owner,value,currency){await pool.query("INSERT INTO public.knj_crm_owners(contact_id,owner_email,value_cents,currency) VALUES($1,$2,$3,$4) ON CONFLICT(contact_id) DO UPDATE SET owner_email=excluded.owner_email,value_cents=excluded.value_cents,currency=excluded.currency",[c,owner,value,currency])},
    async products(){const {rows}=await pool.query("SELECT * FROM public.knj_products ORDER BY active DESC,name LIMIT 500");return rows},
    async productAdd(name,price,currency){await pool.query("INSERT INTO public.knj_products(name,price_cents,currency) VALUES($1,$2,$3)",[name,price,currency])},
    async productArchive(id){await pool.query("UPDATE public.knj_products SET active=false WHERE id=$1",[id])},
    async quotes(){const {rows}=await pool.query("SELECT * FROM public.knj_quotes ORDER BY id DESC LIMIT 500");return rows},
    async quoteAdd(c,id,qty){const r=await pool.query("INSERT INTO public.knj_quotes(contact_id,product_name,quantity,unit_cents,currency) SELECT $1,name,$3,price_cents,currency FROM public.knj_products WHERE id=$2 AND active RETURNING id",[c,id,qty]);if(!r.rowCount)throw Error('Product unavailable')},
    async quoteStatus(id,status){await pool.query("UPDATE public.knj_quotes SET status=$2 WHERE id=$1",[id,status])},
    async activity(c,actor,body){await pool.query("INSERT INTO public.knj_crm_activity(contact_id,actor,body) VALUES($1,$2,$3)",[c,actor,body])},
    async activities(c){const {rows}=await pool.query("SELECT * FROM public.knj_crm_activity WHERE contact_id=$1 ORDER BY id DESC LIMIT 100",[c]);return rows},
    async initCrmTasks(){await pool.query("CREATE TABLE IF NOT EXISTS public.knj_crm_tasks (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,contact_id text NOT NULL,title text NOT NULL,due date NOT NULL,done boolean NOT NULL DEFAULT false,created_at timestamptz NOT NULL DEFAULT now())");await pool.query("CREATE INDEX IF NOT EXISTS knj_crm_tasks_due_idx ON public.knj_crm_tasks(done,due)")},
    async crmTasks(){const {rows}=await pool.query("SELECT t.*,t.due::text AS due,coalesce(c.name,'') AS name FROM public.knj_crm_tasks t LEFT JOIN public.knj_crm c USING(contact_id) ORDER BY t.done,t.due,t.id DESC LIMIT 300");return rows},
    async crmTaskAdd(contact,title,due){await pool.query("INSERT INTO public.knj_crm_tasks(contact_id,title,due) VALUES($1,$2,$3)",[contact,title,due])},
    async crmTaskDone(id,done){await pool.query("UPDATE public.knj_crm_tasks SET done=$2 WHERE id=$1",[id,done])},
    async importContacts(rows){const c=await pool.connect();let added=0;try{await c.query('BEGIN');for(const r of rows){const result=await c.query("INSERT INTO public.knj_crm(contact_id,name,tags) VALUES($1,$2,$3) ON CONFLICT DO NOTHING",[r.contact,r.name,JSON.stringify(r.tags)]);added+=result.rowCount}await c.query('COMMIT');return added}catch(e){await c.query('ROLLBACK');throw e}finally{c.release()}},
    async crmReport(){const {rows}=await pool.query("WITH ids AS (SELECT contact_id FROM public.knj_chat_events UNION SELECT contact_id FROM public.knj_crm) SELECT ids.contact_id,coalesce(c.stage,'nuevo') AS stage,coalesce(o.value_cents,0) AS value_cents,o.currency FROM ids LEFT JOIN public.knj_crm c USING(contact_id) LEFT JOIN public.knj_crm_owners o USING(contact_id) WHERE NOT EXISTS (SELECT 1 FROM public.knj_contact_aliases a WHERE a.lid=ids.contact_id)");return rows},
    async crmKnown(contact){const {rowCount}=await pool.query("SELECT 1 FROM public.knj_crm WHERE contact_id=$1 UNION SELECT 1 FROM public.knj_chat_events WHERE contact_id=$1 UNION SELECT 1 FROM public.knj_crm WHERE contact_id=$1 LIMIT 1",[contact]);return rowCount>0},
    async crmList(){const {rows}=await pool.query("WITH ids AS (SELECT contact_id,max(created_at) AS last_seen FROM public.knj_chat_events GROUP BY contact_id UNION ALL SELECT contact_id,NULL::timestamptz FROM public.knj_crm WHERE NOT EXISTS (SELECT 1 FROM public.knj_chat_events e WHERE e.contact_id=knj_crm.contact_id)) SELECT e.contact_id,max(e.last_seen) AS last_seen,coalesce(nullif(c.name,''),nullif(n.saved_name,''),nullif(n.verified_name,''),nullif(n.push_name,''),'') AS name,coalesce(c.tags,'[]'::jsonb) AS tags,coalesce(c.notes,'') AS notes,coalesce(c.stage,'nuevo') AS stage FROM ids e LEFT JOIN public.knj_crm c USING(contact_id) LEFT JOIN public.knj_contact_names n USING(contact_id) WHERE NOT EXISTS (SELECT 1 FROM public.knj_contact_aliases a WHERE a.lid=e.contact_id) GROUP BY e.contact_id,c.name,c.tags,c.notes,c.stage,n.saved_name,n.verified_name,n.push_name ORDER BY last_seen DESC NULLS LAST, e.contact_id LIMIT 200");return rows},
    async crmMove(contact,stage,expected){const c=await pool.connect();try{await c.query('BEGIN');await c.query("SELECT pg_advisory_xact_lock(721039)");const resolved=await c.query("SELECT pn FROM public.knj_contact_aliases WHERE lid=$1",[contact]);contact=resolved.rows[0]?.pn||contact;const exists=await c.query("SELECT 1 FROM public.knj_chat_events WHERE contact_id=$1 UNION SELECT 1 FROM public.knj_crm WHERE contact_id=$1 LIMIT 1",[contact]);if(!exists.rowCount){await c.query('ROLLBACK');return {status:'missing'}}const old=await c.query("SELECT stage FROM public.knj_crm WHERE contact_id=$1 FOR UPDATE",[contact]);const current=old.rows[0]?.stage||'nuevo';if(current!==expected){await c.query('ROLLBACK');return {status:'conflict',stage:current}}await c.query("INSERT INTO public.knj_crm(contact_id,stage) VALUES($1,$2) ON CONFLICT(contact_id) DO UPDATE SET stage=excluded.stage",[contact,stage]);await c.query('COMMIT');return {status:'ok',stage}}catch(e){await c.query('ROLLBACK');throw e}finally{c.release()}},
    async crmSave(contact,c){await pool.query("INSERT INTO public.knj_crm(contact_id,name,tags,notes,stage) VALUES($1,$2,$3,$4,$5) ON CONFLICT(contact_id) DO UPDATE SET name=excluded.name,tags=excluded.tags,notes=excluded.notes,stage=excluded.stage",[contact,c.name,JSON.stringify(c.tags),c.notes,c.stage])},
    async initRules(){await pool.query("ALTER TABLE public.knj_rules ADD COLUMN IF NOT EXISTS enabled boolean NOT NULL DEFAULT true, ADD COLUMN IF NOT EXISTS match text NOT NULL DEFAULT 'contains', ADD COLUMN IF NOT EXISTS priority integer NOT NULL DEFAULT 100")},
    async rules(){const {rows}=await pool.query("SELECT * FROM public.knj_rules ORDER BY priority,id LIMIT 100");return rows},
    async ruleToggle(id,enabled){await pool.query("UPDATE public.knj_rules SET enabled=$2 WHERE id=$1",[id,enabled])},
    async ruleUpdate(id,r){await pool.query("UPDATE public.knj_rules SET keyword=$2,answer=$3,match=$4,priority=$5 WHERE id=$1",[id,r.keyword,r.answer,r.match,r.priority])},
    async ruleAdd(r){await pool.query("INSERT INTO public.knj_rules(keyword,answer,match,priority) SELECT $1,$2,$3,$4 WHERE (SELECT count(*) FROM public.knj_rules)<100",[r.keyword,r.answer,r.match,r.priority])},
    async ruleDelete(id){await pool.query("DELETE FROM public.knj_rules WHERE id=$1",[id])},
    async knowledge(){const {rows}=await pool.query("SELECT knowledge FROM public.knj_workspace WHERE id=1");return rows[0]?.knowledge||''},
    async setKnowledge(value){await pool.query("INSERT INTO public.knj_workspace(id,knowledge) VALUES(1,$1) ON CONFLICT(id) DO UPDATE SET knowledge=excluded.knowledge",[value])},
    async unread(){const {rows}=await pool.query("SELECT e.contact_id,count(*)::int AS unread FROM public.knj_chat_events e LEFT JOIN public.knj_chat_reads r USING(contact_id) WHERE e.direction='in' AND e.id>coalesce(r.last_id,0) GROUP BY e.contact_id");return rows},
    async markRead(contact,id){await pool.query("INSERT INTO public.knj_chat_reads(contact_id,last_id) VALUES($1,$2) ON CONFLICT(contact_id) DO UPDATE SET last_id=greatest(knj_chat_reads.last_id,excluded.last_id)",[contact,id])},
    async save(contact,incoming,outgoing){
      await pool.query('INSERT INTO public.knj_bot_messages (contact_id,incoming,outgoing) VALUES ($1,$2,$3)',[String(contact),String(incoming).slice(0,8000),String(outgoing).slice(0,4000)]);
    },
    async stats(){
      const {rows}=await pool.query("SELECT count(*) FILTER (WHERE direction='out')::text AS messages, count(DISTINCT contact_id)::text AS contacts, count(*) FILTER (WHERE created_at >= now() - interval '24 hours')::text AS today FROM public.knj_chat_events");
      return rows[0];
    },
    async recent(){
      const {rows}=await pool.query("SELECT contact_id,CASE WHEN direction='in' THEN body ELSE '' END AS incoming,CASE WHEN direction='out' THEN body ELSE '' END AS outgoing,created_at FROM public.knj_chat_events ORDER BY created_at DESC,id DESC LIMIT 30");
      return rows;
    },
    async initStudio(){await pool.query("CREATE TABLE IF NOT EXISTS public.knj_ai_settings (id integer PRIMARY KEY CHECK(id=1), config jsonb NOT NULL, secret text NOT NULL)")},
    async loadStudio(){const {rows}=await pool.query("SELECT config,secret FROM public.knj_ai_settings WHERE id=1");return rows[0]},
    async saveStudio(config,secret){await pool.query("INSERT INTO public.knj_ai_settings(id,config,secret) VALUES(1,$1,$2) ON CONFLICT(id) DO UPDATE SET config=excluded.config,secret=excluded.secret",[JSON.stringify(config),secret])},
    async contacts(){const {rows}=await pool.query("SELECT e.contact_id,coalesce(nullif(n.saved_name,''),nullif(n.verified_name,''),nullif(n.push_name,''),'') AS name,count(*)::text AS messages,max(e.created_at) AS last_seen FROM public.knj_chat_events e LEFT JOIN public.knj_contact_names n USING(contact_id) GROUP BY e.contact_id,n.saved_name,n.verified_name,n.push_name ORDER BY last_seen DESC LIMIT 200");return rows},
    async health(){await pool.query('SELECT 1')},
    async close(){await pool.end()}
  };
}
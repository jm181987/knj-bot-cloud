import {canonicalJid} from './identity.js';
import pg from 'pg';
const {Pool}=pg;
async function mergeProfiles(c,alias,pn){
 await c.query("INSERT INTO public.knj_contact_names(contact_id,saved_name,push_name,verified_name) SELECT $2,saved_name,push_name,verified_name FROM public.knj_contact_names WHERE contact_id=$1 ON CONFLICT(contact_id) DO UPDATE SET saved_name=coalesce(nullif(knj_contact_names.saved_name,''),excluded.saved_name),push_name=coalesce(nullif(knj_contact_names.push_name,''),excluded.push_name),verified_name=coalesce(nullif(knj_contact_names.verified_name,''),excluded.verified_name)",[alias,pn]);
 await c.query("DELETE FROM public.knj_contact_names WHERE contact_id=$1",[alias]);
 if((await c.query("SELECT to_regclass('public.knj_crm') AS t")).rows[0].t)await c.query("INSERT INTO public.knj_crm(contact_id,name,tags,notes,stage) SELECT $2,name,tags,notes,stage FROM public.knj_crm WHERE contact_id=$1 ON CONFLICT(contact_id) DO UPDATE SET name=coalesce(nullif(knj_crm.name,''),excluded.name)",[alias,pn]);
 for(const table of ['knj_crm_tasks','knj_quotes','knj_crm_activity'])if((await c.query("SELECT to_regclass($1) AS t",['public.'+table])).rows[0].t)await c.query("UPDATE public."+table+" SET contact_id=$2 WHERE contact_id=$1",[alias,pn]);
 if((await c.query("SELECT to_regclass('public.knj_crm_owners') AS t")).rows[0].t)await c.query("INSERT INTO public.knj_crm_owners(contact_id,owner_email,value_cents,currency) SELECT $2,owner_email,value_cents,currency FROM public.knj_crm_owners WHERE contact_id=$1 ON CONFLICT DO NOTHING",[alias,pn]);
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
  const pool=new Pool({connectionString:parsed.toString(),ssl:{rejectUnauthorized:mode==='verify-full',...(ca?{ca}:{})},max:4,connectionTimeoutMillis:5000,idleTimeoutMillis:30000,statement_timeout:10000});
  pool.on('error',()=>console.error('Database idle connection error'));
  return {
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
    async repairIdentities(){const {rows}=await pool.query("SELECT DISTINCT contact_id FROM public.knj_chat_events WHERE contact_id ~ '^[0-9]+,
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
    async crmList(){const {rows}=await pool.query("SELECT e.contact_id,max(e.created_at) AS last_seen,coalesce(nullif(c.name,''),nullif(n.saved_name,''),nullif(n.verified_name,''),nullif(n.push_name,''),'') AS name,coalesce(c.tags,'[]'::jsonb) AS tags,coalesce(c.notes,'') AS notes,coalesce(c.stage,'nuevo') AS stage FROM public.knj_chat_events e LEFT JOIN public.knj_crm c USING(contact_id) LEFT JOIN public.knj_contact_names n USING(contact_id) GROUP BY e.contact_id,c.name,c.tags,c.notes,c.stage,n.saved_name,n.verified_name,n.push_name ORDER BY last_seen DESC LIMIT 200");return rows},
    async crmSave(contact,c){await pool.query("INSERT INTO public.knj_crm(contact_id,name,tags,notes,stage) VALUES($1,$2,$3,$4,$5) ON CONFLICT(contact_id) DO UPDATE SET name=excluded.name,tags=excluded.tags,notes=excluded.notes,stage=excluded.stage",[contact,c.name,JSON.stringify(c.tags),c.notes,c.stage])},
    async rules(){const {rows}=await pool.query("SELECT * FROM public.knj_rules ORDER BY id LIMIT 100");return rows},
    async ruleAdd(r){await pool.query("INSERT INTO public.knj_rules(keyword,answer) SELECT $1,$2 WHERE (SELECT count(*) FROM public.knj_rules)<100",[r.keyword,r.answer])},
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
 OR contact_id LIKE '%@c.us' OR contact_id ~ '^[0-9]+:[0-9]+@'");for(const r of rows){const pn=canonicalJid(r.contact_id);if(pn&&pn!==r.contact_id)await this.mergeIdentity(r.contact_id,pn)}},
    async mergeIdentity(alias,pn){const c=await pool.connect();try{await c.query('BEGIN');await c.query("SELECT pg_advisory_xact_lock(721039)");await c.query("UPDATE public.knj_chat_events SET contact_id=$2 WHERE contact_id=$1",[alias,pn]);await c.query("INSERT INTO public.knj_chat_modes(contact_id,manual) SELECT $2,manual FROM public.knj_chat_modes WHERE contact_id=$1 ON CONFLICT(contact_id) DO UPDATE SET manual=knj_chat_modes.manual OR excluded.manual",[alias,pn]);await c.query("DELETE FROM public.knj_chat_modes WHERE contact_id=$1",[alias]);await mergeProfiles(c,alias,pn);await c.query('COMMIT')}catch(e){await c.query('ROLLBACK');throw e}finally{c.release()}},
    async resolveContact(contact){const {rows}=await pool.query("SELECT pn FROM public.knj_contact_aliases WHERE lid=$1",[contact]);return rows[0]?.pn||contact},
    async linkContact({lid,pn}){
      if(!/^\d+@lid$/.test(lid)||!/^\d+@s\.whatsapp\.net$/.test(pn))return;
      const c=await pool.connect();try{await c.query('BEGIN');await c.query("SELECT pg_advisory_xact_lock(721039)");
      const existing=await c.query("SELECT pn FROM public.knj_contact_aliases WHERE lid=$1",[lid]);if(existing.rows[0]&&existing.rows[0].pn!==pn){await c.query('ROLLBACK');return}
      await c.query("INSERT INTO public.knj_contact_aliases(lid,pn) VALUES($1,$2) ON CONFLICT DO NOTHING",[lid,pn]);
      await c.query("UPDATE public.knj_chat_events SET contact_id=$2 WHERE contact_id=$1",[lid,pn]);
      await c.query("INSERT INTO public.knj_chat_modes(contact_id,manual) SELECT $2,manual FROM public.knj_chat_modes WHERE contact_id=$1 ON CONFLICT(contact_id) DO UPDATE SET manual=knj_chat_modes.manual OR excluded.manual",[lid,pn]);
      await c.query("DELETE FROM public.knj_chat_modes WHERE contact_id=$1",[lid]);
      // Keep CRM records intact; copy the alias profile only if the canonical contact has none.
      if((await c.query("SELECT to_regclass('public.knj_crm') AS t")).rows[0].t)await c.query("INSERT INTO public.knj_crm(contact_id,name,tags,notes,stage) SELECT $2,name,tags,notes,stage FROM public.knj_crm WHERE contact_id=$1 ON CONFLICT DO NOTHING",[lid,pn]);
      await c.query('COMMIT')}catch(e){await c.query('ROLLBACK');throw e}finally{c.release()}
    },
    async chatEvent(contact,direction,body,source,externalId=null,date=new Date()){const c=await pool.connect();try{await c.query('BEGIN');await c.query("SELECT pg_advisory_xact_lock(721039)");const alias=await c.query("SELECT pn FROM public.knj_contact_aliases WHERE lid=$1",[contact]);contact=alias.rows[0]?.pn||contact;if(externalId?.startsWith('wa:')){const suffix=externalId.slice(externalId.indexOf(':',3)+1);const duplicate=await c.query("SELECT id FROM public.knj_chat_events WHERE contact_id=$1 AND direction=$2 AND external_id LIKE 'wa:%' AND substring(external_id from position(':' in substring(external_id from 4))+4)=$3 LIMIT 1",[contact,direction,suffix]);if(duplicate.rowCount){await c.query('COMMIT');return false}}const r=await c.query("INSERT INTO public.knj_chat_events(contact_id,direction,body,source,external_id,created_at) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(external_id) DO NOTHING RETURNING id",[contact,direction,body.slice(0,8000),source,externalId,date]);await c.query('COMMIT');return r.rowCount>0}catch(e){await c.query('ROLLBACK');throw e}finally{c.release()}},
    async chatList(){const {rows}=await pool.query("SELECT * FROM (SELECT DISTINCT ON (contact_id) contact_id,body,direction,created_at FROM public.knj_chat_events ORDER BY contact_id,created_at DESC,id DESC) recent ORDER BY created_at DESC LIMIT 200");return rows.sort((a,b)=>new Date(b.created_at)-new Date(a.created_at)).slice(0,200)},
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
    async crmList(){const {rows}=await pool.query("SELECT e.contact_id,max(e.created_at) AS last_seen,coalesce(c.name,'') AS name,coalesce(c.tags,'[]'::jsonb) AS tags,coalesce(c.notes,'') AS notes,coalesce(c.stage,'nuevo') AS stage FROM public.knj_chat_events e LEFT JOIN public.knj_crm c USING(contact_id) GROUP BY e.contact_id,c.name,c.tags,c.notes,c.stage ORDER BY last_seen DESC LIMIT 200");return rows},
    async crmSave(contact,c){await pool.query("INSERT INTO public.knj_crm(contact_id,name,tags,notes,stage) VALUES($1,$2,$3,$4,$5) ON CONFLICT(contact_id) DO UPDATE SET name=excluded.name,tags=excluded.tags,notes=excluded.notes,stage=excluded.stage",[contact,c.name,JSON.stringify(c.tags),c.notes,c.stage])},
    async rules(){const {rows}=await pool.query("SELECT * FROM public.knj_rules ORDER BY id LIMIT 100");return rows},
    async ruleAdd(r){await pool.query("INSERT INTO public.knj_rules(keyword,answer) SELECT $1,$2 WHERE (SELECT count(*) FROM public.knj_rules)<100",[r.keyword,r.answer])},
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
    async contacts(){const {rows}=await pool.query("SELECT contact_id,count(*)::text AS messages,max(created_at) AS last_seen FROM public.knj_chat_events GROUP BY contact_id ORDER BY last_seen DESC LIMIT 200");return rows},
    async health(){await pool.query('SELECT 1')},
    async close(){await pool.end()}
  };
}

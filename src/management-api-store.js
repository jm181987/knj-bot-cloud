import {newBotToken,tokenHash} from './entitlements.js';
import {enhancementSettings} from './conversation-enhancements.js';
import {conflict,missing,invalid} from './management-api-validation.js';
import {jidToPhone,messageStatus} from './messaging-webhook.js';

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
const messageSelect="m.external_id AS id,m.contact,m.direction,m.body,m.created_at,m.wa_status,coalesce(a.kind,'text') AS type";
const messageFrom='public.knj_runtime_messages m JOIN public.knj_managed_bots b ON b.id=m.bot_id JOIN public.knj_companies c ON c.id=b.company_id LEFT JOIN public.knj_runtime_attachments a ON a.message_id=m.id';
const messageResult=(instanceId,r)=>r&&({id:r.id,instance_id:String(instanceId),contact:jidToPhone(r.contact),direction:r.direction,body:r.body,type:r.type!=='text'?r.type:({'[image]':'image','[document]':'document','[audio]':'audio'})[r.body]||'text',status:messageStatus(r.wa_status,r.direction),created_at:r.created_at});
const webhookResult=(instanceId,r)=>({instance_id:String(instanceId),url:r?.url??null,events:r?.events??[],enabled:!!r?.enabled,secret_set:!!r?.secret_set});
export function createManagementStore(pool){
 let webhookTable=null;
 const ensureWebhooks=()=>webhookTable??=pool.query("CREATE TABLE IF NOT EXISTS public.knj_bot_webhooks (bot_id bigint PRIMARY KEY REFERENCES public.knj_managed_bots(id) ON DELETE CASCADE,url text NOT NULL,secret text NOT NULL,events text[] NOT NULL DEFAULT '{}',enabled boolean NOT NULL DEFAULT true,created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now())").catch(e=>{webhookTable=null;throw e});
 return {
  async listCompanies(scope,after,limit){return (await pool.query('SELECT '+companySelect+' FROM public.knj_companies c WHERE c.deleted_at IS NULL AND c.id>$1 AND ($2::bigint IS NULL OR c.id=$2) ORDER BY c.id LIMIT $3',[after,scope,limit])).rows.map(companyResult)},
  company:(id,scope)=>company(pool,id,scope),
  async createCompany(v,actor){return transaction(pool,async q=>{
    const {id}=await row(q,'INSERT INTO public.knj_companies(name,slug,plan,status,currency,fee_cents,email) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id::text AS id',companyColumns.map(k=>v[k]));
    await audit(q,actor,'company.create','company:'+id);return company(q,id,null);
  })},
  async patchCompany(id,scope,v,actor){return transaction(pool,async q=>{
    if(!await company(q,id,scope,true))throw missing();
    await update(q,'knj_companies',id,v,companyColumns);
    await audit(q,actor,'company.update','company:'+id);return company(q,id,scope);
  })},
  async listBots(scope,filter,after,limit,localOnly=false){
    return (await pool.query('SELECT '+botSelect+' FROM '+botFrom+' WHERE b.id>$1 AND '+botWhere+' AND ($3::bigint IS NULL OR b.company_id=$3) AND (NOT $4::boolean OR b.local_runtime) ORDER BY b.id LIMIT $5',[after,scope,filter,localOnly,limit])).rows;
  },
  bot:(id,scope)=>bot(pool,id,scope),
  async createBot(v,scope,actor){return transaction(pool,async q=>{
    if(!await company(q,v.company_id,scope,true))throw missing();
    const {id}=await row(q,'INSERT INTO public.knj_managed_bots(company_id,name,token_hash,reply_limit,user_limit,expires,enabled,local_runtime) VALUES($1,$2,$3,$4,$5,$6,$7,true) RETURNING id::text AS id',[v.company_id,v.name,tokenHash(newBotToken()),v.reply_limit,v.user_limit,v.expires,v.enabled]);
    await audit(q,actor,'bot.create','bot:'+id);return bot(q,id,scope);
  })},
  async patchBot(id,scope,v,actor){return transaction(pool,async q=>{
    if(!await bot(q,id,scope,true))throw missing();
    await update(q,'knj_managed_bots',id,v,botColumns);
    await audit(q,actor,'bot.update','bot:'+id);return bot(q,id,scope);
  })},
  async settings(id,scope){return row(pool,'SELECT b.id::text AS id,b.prompt,b.ai_enabled,b.prompt_updated_at,b.conversation_settings FROM '+botFrom+' WHERE b.id=$1 AND '+botWhere+' AND b.local_runtime',[id,scope])},
  async patchSettings(id,scope,v,actor,aiAvailable){return transaction(pool,async q=>{
    const b=await bot(q,id,scope,true);if(!b?.local_runtime)throw missing();
    if(v.ai_enabled===true&&!aiAvailable)throw conflict('La IA central no tiene una clave configurada.');
    const before=await row(q,'SELECT prompt,ai_enabled,conversation_settings FROM public.knj_managed_bots WHERE id=$1',[id]);
    const prompt=v.prompt??before.prompt,enabled=v.ai_enabled??before.ai_enabled;
    if(Object.hasOwn(v,'prompt')||Object.hasOwn(v,'ai_enabled'))await q.query('UPDATE public.knj_managed_bots SET prompt=$2,ai_enabled=$3,ai_secret=NULL,prompt_updated_at=now() WHERE id=$1',[id,prompt,enabled]);
    if(v.conversation_settings){const merged=enhancementSettings({...before.conversation_settings,...v.conversation_settings});await q.query('UPDATE public.knj_managed_bots SET conversation_settings=$2 WHERE id=$1',[id,JSON.stringify(merged)])}
    await audit(q,actor,'bot.settings.update','bot:'+id);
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
    await audit(q,actor,'account.create','bot:'+id);return a;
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
    await audit(q,actor,'account.update','bot:'+id);return a;
  })},
  async getMessage(id,scope,messageId){
    return messageResult(id,await row(pool,'SELECT '+messageSelect+' FROM '+messageFrom+' WHERE m.bot_id=$1 AND '+botWhere+' AND m.external_id=$3 ORDER BY m.id DESC LIMIT 1',[id,scope,messageId]));
  },
  async listConversations(id,scope,after,limit){
    if(!await bot(pool,id,scope))throw missing();
    const rows=(await pool.query("SELECT latest.contact,latest.body AS last_body,latest.direction AS last_direction,latest.created_at AS last_at,latest.id::text AS cursor FROM (SELECT DISTINCT ON(contact) contact,body,direction,created_at,id FROM public.knj_runtime_messages WHERE bot_id=$1 AND (contact LIKE '%@s.whatsapp.net' OR contact LIKE '%@lid') ORDER BY contact,id DESC) latest JOIN public.knj_managed_bots b ON b.id=$1 JOIN public.knj_companies c ON c.id=b.company_id WHERE "+botWhere+" AND ($3::bigint IS NULL OR latest.id<$3) ORDER BY latest.id DESC LIMIT $4",[id,scope,after,limit])).rows;
    return rows.map(r=>({contact:jidToPhone(r.contact),last_body:r.last_body,last_direction:r.last_direction,last_at:r.last_at,cursor:r.cursor}));
  },
  async listConversationMessages(id,scope,contact,after,limit){
    if(!await bot(pool,id,scope))throw missing();
    const rows=(await pool.query('SELECT '+messageSelect+',m.id::text AS cursor FROM '+messageFrom+' WHERE m.bot_id=$1 AND '+botWhere+' AND m.contact=$3 AND ($4::bigint IS NULL OR m.id<$4) ORDER BY m.id DESC LIMIT $5',[id,scope,contact,after,limit])).rows;
    return rows.map(r=>({...messageResult(id,r),cursor:r.cursor}));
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
      await audit(q,actor,'webhook.update','bot:'+id);
      return webhookResult(id,saved);
    });
  },
  async deleteWebhook(id,scope,actor){
    await ensureWebhooks();
    return transaction(pool,async q=>{
      const b=await bot(q,id,scope,true);if(!b?.local_runtime)throw missing();
      await q.query('DELETE FROM public.knj_bot_webhooks WHERE bot_id=$1',[id]);
      await audit(q,actor,'webhook.delete','bot:'+id);
      return webhookResult(id,null);
    });
  },
  // Internal only (webhook dispatch): includes the secret, never expose via API.
  async webhookConfigForDispatch(botId){
    await ensureWebhooks();
    return row(pool,'SELECT w.url,w.secret,w.events,w.enabled,b.company_id::text AS company_id FROM public.knj_bot_webhooks w JOIN public.knj_managed_bots b ON b.id=w.bot_id JOIN public.knj_companies c ON c.id=b.company_id WHERE w.bot_id=$1 AND b.deleted_at IS NULL AND c.deleted_at IS NULL',[botId]);
  },
  async messageForDispatch(botId,messageId){
    const r=await row(pool,'SELECT '+messageSelect+' FROM '+messageFrom+' WHERE m.bot_id=$1 AND b.deleted_at IS NULL AND c.deleted_at IS NULL AND m.external_id=$2 ORDER BY m.id DESC LIMIT 1',[botId,messageId]);
    if(!r)return null;
    const {instance_id,...message}=messageResult(botId,r);
    return message;
  },
  audit:(actor,action,target)=>audit(pool,actor,action,target)
 };
}

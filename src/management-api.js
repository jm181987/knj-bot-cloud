import {createHash,timingSafeEqual,randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {hashPassword} from './access.js';
import {ManagementError,invalid,missing,conflict,identifier,object,companyFields,botFields,settingsFields,accountFields,email,crmAppointmentFields,crmAppointmentExternalId} from './management-api-validation.js';
import {messageFields,messageActionFields,webhookFields,baileysPayload,normalizePhone,phoneToJid,conversationAiFields,conversationAiResumeFields,senderIdentityFields} from './messaging-webhook.js';
import {safeAttachmentName,inlineAttachmentMime,attachmentRange} from './chat-attachments.js';

const prefix='/api/v1/admin';
export const managementScopes=Object.freeze(['companies:read','companies:write','bots:read','bots:write','settings:read','settings:write','instances:read','instances:write','instances:qr','accounts:read','accounts:write','messages:read','messages:write','webhooks:read','webhooks:write']);
const sha=value=>createHash('sha256').update(value).digest();
const hex64=/^[a-f0-9]{64}$/;
const limitBytes=131072;
const unauthorized=()=>new ManagementError(401,'unauthorized','Se requiere un token Bearer válido.');
const forbidden=()=>new ManagementError(403,'forbidden','La clave no tiene permiso para esta operación.');
const unavailable=()=>new ManagementError(503,'unavailable','Servicio temporalmente no disponible.');
// Runtime parity failures with a stable, CRM-actionable code. Anything
// else stays a generic 503 (no internal detail leaks).
const runtimeMessageError=e=>{
  const map={
    disconnected:[409,'conflict','La instancia no está conectada o no está permitida.'],
    inactive:[409,'conflict','La instancia no está conectada o no está permitida.'],
    quoted_message_not_found:[404,'quoted_message_not_found','El mensaje citado no existe en esta instancia y conversación.'],
    quote_unavailable:[409,'quote_unavailable','El mensaje citado ya no está disponible para citar (media no cacheada o eliminada); envía sin quoted_message_id.'],
    target_message_not_found:[404,'target_message_not_found','El mensaje destino no existe en esta instancia y conversación.'],
    message_not_found:[404,'message_not_found','El mensaje no existe en esta instancia.'],
    edit_expired:[409,'edit_expired','El mensaje ya no se puede editar (solo texto propio, dentro de los 15 minutos).'],
    revoke_expired:[409,'revoke_expired','El mensaje ya no se puede eliminar para todos (solo propio, dentro de las 48 horas).'],
    forward_unavailable:[409,'forward_unavailable','El mensaje no se puede reenviar (tipo no soportado, eliminado o media no disponible).'],
    invalid_destination:[409,'invalid_destination','La conversación destino no existe en esta instancia; escribe primero a ese número.'],
    invalid_action_target:[409,'invalid_action_target','La acción no aplica a este mensaje (dirección o estado).']
  };
  const hit=map[e?.message];
  return hit?new ManagementError(hit[0],hit[1],hit[2]):null;
};
// Official WhatsApp (Graph API) failures from the channel runtime:
// stable, CRM-actionable codes, Meta layer named, no credential or
// internal detail. WA_OFFICIAL_WINDOW keeps its exact code so a CRM
// can tell "outside 24 h, needs template" from every other failure.
const officialMessageError=e=>{
  const code=e?.code;
  if(code==='WA_OFFICIAL_WINDOW'||code==='CHANNEL_WA_WINDOW')
    return new ManagementError(409,'WA_OFFICIAL_WINDOW',e.message);
  if(code==='CHANNEL_WA_RATE')return limited(60);
  const map={
    CHANNEL_WA_TOKEN:[409,'whatsapp_token','El token de Meta venció o no es válido; el dueño debe renovarlo en Canales.'],
    CHANNEL_WA_CONFIG:[409,'whatsapp_not_configured','La API oficial de WhatsApp no está configurada en este bot.'],
    CHANNEL_WA_PHONE_ID:[409,'whatsapp_phone_id','Meta no reconoce el phone_number_id configurado en este bot.'],
    CHANNEL_WA_PERMISSION:[409,'whatsapp_permission','Falta el permiso whatsapp_business_messaging para esta cuenta de Meta.'],
    CHANNEL_WA_TEMPLATE:[409,'whatsapp_template','La plantilla por defecto no existe, no está aprobada o sus variables no coinciden en Meta.'],
    CHANNEL_WA_REGISTRATION:[409,'whatsapp_registration','El número todavía no está registrado en la API oficial de Meta.'],
    CHANNEL_WA_BLOCKED:[409,'whatsapp_blocked','Meta bloqueó temporalmente la cuenta por políticas.'],
    CHANNEL_WA_UNDELIVERABLE:[422,'whatsapp_undeliverable','El número destinatario no puede recibir mensajes de WhatsApp.'],
    CHANNEL_WA_UNSUPPORTED:[422,'whatsapp_unsupported',e.message],
    CHANNEL_INACTIVE:[409,'conflict','El canal oficial o la suscripción están inactivos.'],
    target_message_not_found:[404,'target_message_not_found','El mensaje destino no existe en esta instancia y conversación.'],
    quoted_message_not_found:[404,'quoted_message_not_found','El mensaje citado no existe en esta instancia y conversación.'],
    invalid_message:[400,'invalid_message','Mensaje inválido.']
  };
  const hit=map[code];
  if(hit)return new ManagementError(hit[0],hit[1],hit[2]);
  if(typeof code==='string'&&code.startsWith('CHANNEL_WA'))
    return new ManagementError(502,'whatsapp_official_error','Meta rechazó el envío por la API oficial de WhatsApp.');
  return null;
};
// Official-channel configuration from a CRM (Zarko): same sealed
// credentials and Meta test as the panel, exposed under the management
// API so the client configures where they already work. Credential or
// Meta rejections are 422 with a stable whatsapp_* code and the same
// actionable message the panel shows (never a secret); a missing
// platform key/domain is a 503, an unconfigured bot a 409.
const channelConfigError=e=>{
  if(e?.code==='CHANNEL_WA_RATE')return limited(60);
  if(e?.code==='CHANNEL_WA_CONFIG'&&/^Falta (MASTER_ENCRYPTION_KEY|el dominio|configurar la plataforma)/.test(e.message||''))
    return new ManagementError(503,'whatsapp_platform_not_configured',e.message);
  const map={
    CHANNEL_WA_TOKEN:[422,'whatsapp_token'],
    CHANNEL_WA_PHONE_ID:[422,'whatsapp_phone_id'],
    CHANNEL_WA_WABA_ID:[422,'whatsapp_waba_id'],
    CHANNEL_WA_APP_SECRET:[422,'whatsapp_app_secret'],
    CHANNEL_WA_PERMISSION:[422,'whatsapp_permission'],
    CHANNEL_WA_TEMPLATE:[422,'whatsapp_template'],
    CHANNEL_WA_REGISTRATION:[422,'whatsapp_registration'],
    CHANNEL_WA_BLOCKED:[422,'whatsapp_blocked'],
    CHANNEL_WA_CONFIG:[409,'whatsapp_not_configured']
  };
  const hit=map[e?.code];
  if(hit)return new ManagementError(hit[0],hit[1],e.message);
  if(typeof e?.code==='string'&&e.code.startsWith('CHANNEL_WA'))
    return new ManagementError(502,'whatsapp_official_error','Meta rechazó la operación de WhatsApp oficial.');
  return null;
};
// Contract shape for GET/POST whatsapp-channel. webhook_url and
// verify_token are returned on purpose (they are pasted into Meta);
// access token and app secret never leave the server. connected is
// honest state: official provider, credentials present and the last
// real operation (test or send) OK, not merely "saved".
function whatsappChannelState(view){
  const provider=view?.provider==='official'?'official':'baileys';
  const hasCredentials=!!view?.hasCredentials;
  return {provider,
    connected:provider==='official'&&!!view?.configured&&view?.state==='ok',
    verified_number:view?.displayPhone||view?.username||null,
    verified_name:view?.verifiedName||null,
    last_test_at:view?.lastTestAt||null,
    last_error:view?.lastError||null,
    webhook_url:hasCredentials?view?.webhookUrl||null:null,
    verify_token:hasCredentials?view?.verifyToken||null:null,
    has_credentials:hasCredentials};
}
// Snake-case contract fields -> panel input. Blank/absent secret
// fields keep the saved ones (panel rule), so a CRM can re-test or
// switch provider without re-pasting; paste_all is the panel's
// "Pegá todo junto" text and explicit fields win over it.
function whatsappChannelFields(v){
  object(v,['access_token','phone_number_id','waba_id','app_secret','paste_all'],{empty:true});
  const text=(key,max)=>{
    if(!Object.hasOwn(v,key)||v[key]===null||v[key]==='')return '';
    if(typeof v[key]!=='string'||v[key].length>max||v[key].includes('\0'))
      throw invalid('Campo inválido: '+key+'.');
    return v[key];
  };
  const idField=key=>{
    const raw=v[key];
    if(raw===undefined||raw===null||raw==='')return '';
    if(typeof raw==='number'&&Number.isSafeInteger(raw))return String(raw);
    return text(key,32).trim();
  };
  return {accessToken:text('access_token',1024).trim(),
    phoneNumberId:idField('phone_number_id'),wabaId:idField('waba_id'),
    appSecret:text('app_secret',256).trim(),pasteAll:text('paste_all',20000)};
}
// Rate limits per API key, by tier. A CRM syncing history (up to 50
// conversations plus instance state/settings and sends) legitimately bursts
// far past the admin limits, so keys holding a messages:* scope get a higher
// but still bounded quota; keys without it (admin/auth only) stay strict.
// Concurrency is capped per key and per process either way, and scopes and
// authentication are unchanged: a messaging key gains throughput, not access.
//
// Multi-company fairness: a company-scoped key also shares its tier's
// per-minute quota and a company concurrency cap with every other key of
// the same company, so issuing more keys cannot multiply one company's
// throughput or starve other companies out of the process-wide slots.
// Single-key behavior is unchanged (the company bucket equals the key
// bucket).
//
// Destination-company fairness for global keys (company_id null, platform
// admin): once the handler knows which company a request targets, it calls
// acquireDestination(), which charges the same shared company bucket the
// target company's own scoped keys use. A global key (e.g. a multi-company
// CRM) therefore cannot push one company past its tier quota or fill the
// process slots on its behalf, and exhausting one company's destination
// bucket leaves other companies' buckets untouched for other keys. The
// per-key quota above still bounds each global key in aggregate.
export const managementRateLimits=Object.freeze({
  standard:Object.freeze({perMinute:120,concurrent:2}),
  messaging:Object.freeze({perMinute:600,concurrent:8}),
  companyConcurrent:8,
  globalConcurrent:16,
  // Process-wide ceiling counted BEFORE authentication (see acquireAuth):
  // every request that reaches this API, authenticated or not, accepted or
  // 429-rejected, consumes one global slot. Without it a client retrying a
  // concurrency/quota 429 in a tight loop never consumed its per-key quota
  // (rejections were free) while each retry still cost a panel-key DB
  // lookup during authentication: an unbounded request storm against the
  // DB bounded only by the 16-slot auth concurrency. 2400/min = four
  // companies syncing at their full messaging quota at once; beyond that
  // the process sheds load with a real Retry-After instead of melting.
  globalPerMinute:2400,
  // Authentication runs before the key (and its tier) is known, so its gate
  // must not pre-empt the per-key concurrency above; it stays bounded to
  // limit unauthenticated lookup load.
  authConcurrent:16
});
const limited=(retryAfter=60,rateLimit=null)=>{
  const error=new ManagementError(429,'rate_limited','Demasiadas solicitudes; vuelve a intentar.');
  error.retryAfter=Math.max(1,Math.ceil(retryAfter));
  if(rateLimit)error.rateLimit=rateLimit;
  return error;
};
// Sliding 60-second window (not fixed buckets): a fixed window lets a
// client burst 2x quota across the boundary (600 at :59.9 + 600 at :00.1).
// Here at most perMinute requests pass in ANY rolling 60s, and Retry-After
// is the real time until the oldest counted request leaves the window.
export function createManagementRateLimiter(now=Date.now,random=Math.random){
  const usage=new Map(),companies=new Map();
  const globalWindow=[];let active=0,authActive=0;
  const tierNameFor=key=>key.scopes.has('messages:read')||key.scopes.has('messages:write')?'messaging':'standard';
  const prune=(times,time)=>{while(times.length&&times[0]<=time-60000)times.shift();return times};
  // Concurrency rejections: a slot frees when an in-flight request ends,
  // so a short retry is right, but a fixed Retry-After: 1 synchronizes
  // every retrying CRM into the same second. Jitter 1-3s spreads them.
  const concurrencyRetry=()=>1+Math.floor(random()*3);
  const windowRetry=(times,time)=>Math.max(1,Math.ceil((times[0]+60000-time)/1000));
  const chargeGlobal=time=>{
    prune(globalWindow,time);
    if(globalWindow.length>=managementRateLimits.globalPerMinute)
      throw limited(windowRetry(globalWindow,time),
        {limit:managementRateLimits.globalPerMinute,remaining:0,reset:Math.ceil((globalWindow[0]+60000)/1000)});
    globalWindow.push(time);
  };
  return {
    // Counted once per HTTP request, before the auth DB lookup, so 401s
    // and 429 retries are not free (see globalPerMinute above).
    acquireAuth(){
      chargeGlobal(now());
      if(authActive>=managementRateLimits.authConcurrent)throw limited(concurrencyRetry());
      authActive++;
      return ()=>{authActive--};
    },
    acquire(key,{countGlobal=true}={}){
      const time=now(),id=key.source+':'+key.id,tierName=tierNameFor(key),tier=managementRateLimits[tierName];
      if(countGlobal)chargeGlobal(time);
      if(usage.size>128)for(const [k,v] of usage)if(v.active===0&&!prune(v.times,time).length)usage.delete(k);
      if(companies.size>128)for(const [k,v] of companies)if(v.active===0&&!prune(v.messaging,time).length&&!prune(v.standard,time).length)companies.delete(k);
      const current=usage.get(id)||{times:[],active:0};prune(current.times,time);
      // Company bucket: shared per-minute quota per tier plus a shared
      // concurrency cap across all of the company's keys (see above).
      let company=null,companyTimes=null;
      if(key.company_id!=null){
        company=companies.get(String(key.company_id))||{active:0,messaging:[],standard:[]};
        companyTimes=prune(company[tierName],time);
      }
      const binding=companyTimes&&companyTimes.length>current.times.length?companyTimes:current.times;
      const rateLimit={limit:tier.perMinute,remaining:Math.max(0,tier.perMinute-binding.length),
        reset:Math.ceil(((binding[0]??time)+60000)/1000)};
      if(current.times.length>=tier.perMinute)throw limited(windowRetry(current.times,time),rateLimit);
      if(companyTimes&&companyTimes.length>=tier.perMinute)throw limited(windowRetry(companyTimes,time),rateLimit);
      if(current.active>=tier.concurrent||(company&&company.active>=managementRateLimits.companyConcurrent)||active>=managementRateLimits.globalConcurrent)throw limited(concurrencyRetry(),rateLimit);
      current.times.push(time);current.active++;active++;usage.set(id,current);
      if(company){companyTimes.push(time);company.active++;companies.set(String(key.company_id),company)}
      rateLimit.remaining=tier.perMinute-Math.max(current.times.length,companyTimes?.length??0);
      let released=false;
      return {rateLimit,release:()=>{if(released)return;released=true;current.active--;active--;if(company)company.active--}};
    },
    // Charge a global key's request against the destination company's
    // shared bucket (see fairness note above). Company-scoped keys were
    // already charged in acquire(); the handler enforces that their
    // destination is their own company (404 otherwise) before calling, so
    // for them this is a no-op and never double-counts.
    acquireDestination(key,companyId){
      if(key.company_id!=null||companyId==null)return {rateLimit:null,release:()=>{}};
      const time=now(),tierName=tierNameFor(key),tier=managementRateLimits[tierName];
      if(companies.size>128)for(const [k,v] of companies)if(v.active===0&&!prune(v.messaging,time).length&&!prune(v.standard,time).length)companies.delete(k);
      const company=companies.get(String(companyId))||{active:0,messaging:[],standard:[]};
      const times=prune(company[tierName],time);
      const rateLimit={limit:tier.perMinute,remaining:Math.max(0,tier.perMinute-times.length),
        reset:Math.ceil(((times[0]??time)+60000)/1000)};
      if(times.length>=tier.perMinute)throw limited(windowRetry(times,time),rateLimit);
      if(company.active>=managementRateLimits.companyConcurrent)throw limited(concurrencyRetry(),rateLimit);
      times.push(time);company.active++;companies.set(String(companyId),company);
      rateLimit.remaining=tier.perMinute-times.length;
      let released=false;
      return {rateLimit,release:()=>{if(released)return;released=true;company.active--}};
    }
  };
}
export function parseManagementKeys(raw){
  if(!raw)return [];
  const list=JSON.parse(raw);
  if(!Array.isArray(list)||list.length>32)throw Error('Invalid API key configuration');
  const ids=new Set(),hashes=new Set();
  return list.map(k=>{
    object(k,['id','token_hash','scopes','company_id']);
    if(typeof k.id!=='string'||!/^[a-zA-Z0-9_-]{1,40}$/.test(k.id)||ids.has(k.id)||typeof k.token_hash!=='string'||!hex64.test(k.token_hash)||hashes.has(k.token_hash)||!Array.isArray(k.scopes)||!k.scopes.length||k.scopes.some(s=>!managementScopes.includes(s)))throw Error('Invalid API key configuration');
    const scope=k.company_id==null?null:identifier(k.company_id);
    ids.add(k.id);hashes.add(k.token_hash);
    return {id:k.id,hash:Buffer.from(k.token_hash,'hex'),scopes:new Set(k.scopes),company_id:scope};
  });
}
async function authenticate(header,keys,keyStore){
  if(typeof header!=='string'||!/^Bearer [a-f0-9]{64}$/.test(header))throw unauthorized();
  const digest=sha(header.slice(7));
  let match=null;
  for(const key of keys)if(timingSafeEqual(digest,key.hash))match=key;
  if(match){if(keyStore&&await keyStore.envRevoked(digest.toString('hex')))throw unauthorized();return {...match,source:'environment'}}
  if(keyStore){
    const stored=await keyStore.lookup(digest.toString('hex'));
    if(stored&&Array.isArray(stored.scopes)&&stored.scopes.length&&stored.scopes.every(scope=>managementScopes.includes(scope)))return {...stored,source:'panel',scopes:new Set(stored.scopes)};
  }
  throw unauthorized();
}
function requireScope(key,scope){if(!key.scopes.has(scope))throw forbidden()}
// Conversation AI pause accepts either settings or messages scopes, so a CRM
// key with only messages:read/write can take over a conversation.
function requireAnyScope(key,scopes){if(!scopes.some(scope=>key.scopes.has(scope)))throw forbidden()}
function method(req,res,allowed){
  if(!allowed.includes(req.method)){
    res.setHeader('Allow',allowed.join(', '));
    throw new ManagementError(405,'method_not_allowed','Método no permitido.');
  }
}
function query(url,allowed=[]){
  for(const [k] of url.searchParams)if(!allowed.includes(k)||url.searchParams.getAll(k).length!==1)throw invalid('Parámetro de consulta inválido: '+k+'.');
  return url.searchParams;
}
function pagination(params,{account=false}={}){
  const raw=params.get('limit')??'50';
  if(!/^\d{1,3}$/.test(raw)||Number(raw)<1||Number(raw)>100)throw invalid('limit debe estar entre 1 y 100.');
  const cursor=params.get('after');
  return {limit:Number(raw),after:account?(cursor===null?'':email(cursor)):(cursor===null?'0':identifier(cursor,{zero:true}))};
}
function page(rows,limit,key='id'){
  const data=rows.slice(0,limit);
  return {data,pagination:{next_after:rows.length>limit?data.at(-1)[key]:null}};
}
function cursorPagination(params){
  const raw=params.get('limit')??'50';
  if(!/^\d{1,3}$/.test(raw)||Number(raw)<1||Number(raw)>100)throw invalid('limit debe estar entre 1 y 100.');
  const cursor=params.get('after');
  return {limit:Number(raw),after:cursor===null?null:identifier(cursor)};
}
function cursorPage(rows,limit){
  const data=rows.slice(0,limit).map(({cursor,...rest})=>rest);
  return {data,pagination:{next_after:rows.length>limit?rows[limit-1].cursor:null}};
}
function decodePart(value){try{return decodeURIComponent(value)}catch{throw invalid('Ruta inválida.')}}
function readJson(req){
  if(!/^application\/json(?:\s*;[^\r\n]*)?$/i.test(req.headers['content-type']||'')||(req.headers['content-encoding']&&req.headers['content-encoding']!=='identity'))throw new ManagementError(415,'unsupported_media_type','Usa Content-Type: application/json sin compresión.');
  if(Number(req.headers['content-length']||0)>limitBytes)throw new ManagementError(413,'payload_too_large','Máximo 32 KiB por solicitud.');
  return new Promise((resolve,reject)=>{
    let size=0;const chunks=[];
    const cleanup=()=>{clearTimeout(timer);req.off('data',data);req.off('end',end);req.off('error',error);req.off('aborted',error)};
    const finish=(e,v)=>{cleanup();if(e){req.resume();reject(e)}else resolve(v)};
    const data=chunk=>{size+=chunk.length;if(size>limitBytes)return finish(new ManagementError(413,'payload_too_large','Máximo 32 KiB por solicitud.'));chunks.push(chunk)};
    const end=()=>{try{finish(null,JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks))))}catch{finish(invalid('JSON inválido.'))}};
    const error=()=>finish(invalid('Solicitud incompleta.'));
    const timer=setTimeout(()=>finish(new ManagementError(408,'request_timeout','Tiempo de solicitud agotado.')),10000);
    timer.unref();
    req.on('data',data);req.once('end',end);req.once('error',error);req.once('aborted',error);
  });
}
const headers={'Cache-Control':'no-store, max-age=0','Pragma':'no-cache','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'};
async function defaultQr(qr){const mod=await import('qrcode');const lib=mod.default||mod;return lib.toBuffer(qr,{type:'png',width:360,margin:4,errorCorrectionLevel:'M'})}
function instanceState(b,v){return {id:b.id,company_id:b.company_id,name:b.name,enabled:b.enabled,allowed:b.allowed,desired_running:b.desired_running,status:v.status,qr_available:!!(b.allowed&&b.desired_running&&v.qr),ai_configured:!!v.configured,document_analysis_enabled:!!v.documentAnalysisEnabled,document_platform_enabled:!!v.documentPlatformEnabled}}
function safeError(error){
  if(error instanceof ManagementError)return error;
  if(error?.code==='23505')return conflict('El identificador o correo ya existe.');
  if(error?.code==='23503')return conflict('El recurso relacionado no está disponible.');
  console.error('Management API request failed',typeof error?.code==='string'&&/^[A-Z0-9_]{1,30}$/.test(error.code)?error.code:'internal');
  return new ManagementError(500,'internal_error','No se pudo completar la operación.');
}
// Never persist the caller's raw URL, query, e-mail, token or payload.
export function managementRoute(path){
  if(path===prefix||path===prefix+'/')return '/';
  if(path===prefix+'/openapi.json')return '/openapi.json';
  const tail=path.slice(prefix.length);
  if(/^\/(companies|bots|instances)$/.test(tail))return tail;
  if(/^\/(companies|bots|instances)\/\d{1,18}$/.test(tail))return '/'+tail.split('/')[1]+'/{id}';
  if(/^\/bots\/\d{1,18}\/(settings|accounts)$/.test(tail))return '/bots/{id}/'+tail.split('/')[3];
  if(/^\/bots\/\d{1,18}\/accounts\/[^/]+$/.test(tail))return '/bots/{id}/accounts/{email}';
  if(/^\/instances\/\d{1,18}\/(actions|qr|messages|conversations|webhook|appointments|whatsapp-channel)$/.test(tail))return '/instances/{id}/'+tail.split('/')[3];
  if(/^\/instances\/\d{1,18}\/whatsapp-channel\/(official|test|disconnect)$/.test(tail))return '/instances/{id}/whatsapp-channel/'+tail.split('/')[4];
  if(/^\/instances\/\d{1,18}\/appointments\/[^/]+$/.test(tail))return '/instances/{id}/appointments/{external_id}';
  if(/^\/instances\/\d{1,18}\/messages\/[^/]+\/actions$/.test(tail))return '/instances/{id}/messages/{message_id}/actions';
  if(/^\/instances\/\d{1,18}\/messages\/[^/]+$/.test(tail))return '/instances/{id}/messages/{message_id}';
  if(/^\/instances\/\d{1,18}\/conversations\/[^/]+\/messages$/.test(tail))return '/instances/{id}/conversations/{phone}/messages';
  if(/^\/instances\/\d{1,18}\/conversations\/[^/]+\/profile-photo$/.test(tail))return '/instances/{id}/conversations/{phone}/profile-photo';
  if(/^\/instances\/\d{1,18}\/conversations\/[^/]+\/messages\/[^/]+\/attachment$/.test(tail))return '/instances/{id}/conversations/{phone}/messages/{message_id}/attachment';
  if(/^\/instances\/\d{1,18}\/conversations\/[^/]+\/ai$/.test(tail))return '/instances/{id}/conversations/{phone}/ai';
  if(/^\/instances\/\d{1,18}\/conversations\/[^/]+\/ai\/resume$/.test(tail))return '/instances/{id}/conversations/{phone}/ai/resume';
  return '/unknown';
}
export function createManagementApi({env=process.env,ready,getStore,getKeyStore,runtime,aiAvailable=()=>false,renderQr=defaultQr,now=Date.now,log=console.log,statsIntervalMs=60000}={}){
  let keys=[];
  try{keys=parseManagementKeys(env.SAAS_MANAGEMENT_API_KEYS)}catch{console.error('Management API environment keys invalid; environment keys disabled')}
  const limiter=createManagementRateLimiter(now);
  // In-flight settings-reactivation scans, deduped per bot: a CRM that
  // re-syncs areas/settings (PATCH with ai_enabled:true) must not launch a
  // fresh pending-reply scan (candidate query + up to 20 resume attempts)
  // on every sync. Only the false->true transition scans, once.
  const pendingScans=new Map();
  // Per-key/route/status request counts, flushed to the log every minute.
  // In-memory on purpose: the DB activity log only records requests that
  // acquired a rate-limit slot, so quota/concurrency 429s and 401s were
  // invisible there, and inserting a row per rejected request would add DB
  // load exactly during a retry storm. Route is the normalized template
  // (managementRoute), never the raw URL/query/token.
  const counts=new Map();
  const stats=()=>Object.fromEntries(counts);
  if(statsIntervalMs>0){
    const timer=setInterval(()=>{if(counts.size){log('Management API summary',JSON.stringify(stats()));counts.clear()}},statsIntervalMs);
    timer.unref();
  }
  const getInstance=async(store,id,scope,knownBot=null)=>{
    const b=knownBot||await store.bot(id,scope);
    if(!b?.local_runtime)throw missing();
    if(!runtime?.ready())throw unavailable();
    const v=await runtime.view(id);
    if(!v)throw missing();
    return {b,v};
  };
  return {stats,async handle(req,res,path){
    if(path!==prefix&&!path.startsWith(prefix+'/'))return false;
    const requestId=randomUUID();
    for(const [k,v] of Object.entries(headers))res.setHeader(k,v);
    res.setHeader('X-Request-Id',requestId);
    const json=(status,value)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(value));return true};
    const result=(status,data)=>json(status,{data});
    let release,releaseDestination,authenticated,keyStore,destinationCompanyId=null;
    const started=Date.now();
    try{
      if(env.SAAS_ADMIN_ENABLED!=='true'||!keys.length&&!getKeyStore)throw missing();
      // Coolify terminates TLS. Only trust the forwarded scheme on the private proxy network;
      // never publish the application port directly. Loopback supports local health/testing.
      const forwarded=req.headers['x-forwarded-proto'];
      const loopback=['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress);
      if(forwarded!==undefined?forwarded!=='https':!req.socket.encrypted&&!loopback)throw new ManagementError(403,'https_required','Usa HTTPS para la API administrativa.');
      keyStore=getKeyStore?.();
      if(getKeyStore&&!keyStore)throw unavailable();
      const releaseAuth=limiter.acquireAuth();
      let key;try{key=await authenticate(req.headers.authorization,keys,keyStore)}finally{releaseAuth()}
      authenticated=key;
      const acquired=limiter.acquire(key,{countGlobal:false});release=acquired.release;
      res.setHeader('X-RateLimit-Limit',String(acquired.rateLimit.limit));
      res.setHeader('X-RateLimit-Remaining',String(acquired.rateLimit.remaining));
      res.setHeader('X-RateLimit-Reset',String(acquired.rateLimit.reset));
      const scope=key.company_id,url=new URL(req.url,'http://localhost');
      // Audit actor: key id, marked when the key is global (platform-wide),
      // so a global key's actions are distinguishable in the audit trail.
      // Never the token or its hash.
      const actor=key.id+(scope===null?':global':'');
      const parts=path===prefix||path===prefix+'/'?[]:path.slice(prefix.length+1).split('/');
      if(!parts.length){
        method(req,res,['GET']);query(url);
        return result(200,{version:'v1',key_id:key.id,company_id:scope,scopes:[...key.scopes],documentation:prefix+'/openapi.json'});
      }
      if(parts.length===1&&parts[0]==='openapi.json'){
        method(req,res,['GET']);query(url);
        return json(200,JSON.parse(readFileSync(new URL('./management-openapi.json',import.meta.url),'utf8')));
      }
      if(!ready?.())throw unavailable();
      const store=getStore?.();if(!store)throw unavailable();
      // Destination-company rate limit + activity-log attribution. Called
      // once per request, after scope checks and isolation lookups and
      // before any mutation/send, as soon as the target company is known.
      // Scoped keys were already charged to their company bucket in
      // acquire(); a scoped request aimed at another company is never
      // charged to that company's bucket (it 404s in the store instead).
      const limitDestination=companyId=>{
        if(companyId==null||destinationCompanyId!==null)return;
        destinationCompanyId=String(companyId);
        if(scope!==null)return;
        const slot=limiter.acquireDestination(key,destinationCompanyId);
        releaseDestination=slot.release;
        if(slot.rateLimit&&slot.rateLimit.remaining<acquired.rateLimit.remaining){
          res.setHeader('X-RateLimit-Remaining',String(slot.rateLimit.remaining));
          res.setHeader('X-RateLimit-Reset',String(slot.rateLimit.reset));
        }
      };
      let destinationBot=null;
      const limitBotDestination=async id=>{
        if(!destinationBot){
          destinationBot=await store.bot(id,scope);
          if(!destinationBot)throw missing();
          limitDestination(destinationBot.company_id);
        }
        return destinationBot;
      };
      // After a reactivation write, queue the pending-reply answer and
      // report its claim outcome additively as pending_reply. The flag
      // write already succeeded, so a disconnected/unavailable runtime is
      // reported in-band (the engine tick answers it once reconnected /
      // after the 10-minute rule), never as a failed reactivation.
      const withPendingReply=async(id,phone,fields,data)=>{
        if(!fields.ai_enabled||fields.answer_pending===false)return data;
        if(typeof runtime?.resumeConversation!=='function')
          return {...data,pending_reply:{status:'unavailable',answered:false,reason:fields.reason||'manual'}};
        const pending=await runtime.resumeConversation(id,phoneToJid(phone),
          {reason:fields.reason||'manual',wait:false})
          .catch(()=>({status:'error',answered:false,reason:fields.reason||'manual'}));
        return {...data,pending_reply:pending};
      };
      const [resource,rawId,sub,extra]=parts;
      if(!['companies','bots','instances'].includes(resource))throw missing();
      if(parts.length===1){
        const allowed=resource==='instances'?['GET']:['GET','POST'];
        method(req,res,allowed);
        const suffix=req.method==='GET'?'read':'write';requireScope(key,resource+':'+suffix);
        if(req.method==='GET'){
          const params=query(url,resource==='companies'?['after','limit']:['after','limit','company_id']);
          const {after,limit}=pagination(params);
          const filter=params.has('company_id')?identifier(params.get('company_id')):null;
          if(filter!==null)limitDestination(filter);
          const rows=resource==='companies'?await store.listCompanies(scope,after,limit+1):await store.listBots(scope,filter,after,limit+1,resource==='instances');
          return json(200,page(rows,limit));
        }
        query(url);
        if(resource==='companies'){
          if(scope!==null)throw forbidden();
          const data=await store.createCompany(companyFields(await readJson(req),{create:true}),actor);
          destinationCompanyId=data.id;
          res.setHeader('Location',prefix+'/companies/'+data.id);return result(201,data);
        }
        const fields=botFields(await readJson(req),{create:true});
        if(scope!==null&&fields.company_id!==scope)throw missing();
        limitDestination(fields.company_id);
        const data=await store.createBot(fields,scope,actor);
        res.setHeader('Location',prefix+'/bots/'+data.id);return result(201,data);
      }
      const id=identifier(rawId);
      if(parts.length===2&&['companies','bots'].includes(resource)){
        method(req,res,['GET','PATCH']);query(url);
        requireScope(key,resource+':'+(req.method==='GET'?'read':'write'));
        if(resource==='companies')limitDestination(id);else await limitBotDestination(id);
        if(req.method==='GET'){
          const data=resource==='companies'?await store.company(id,scope):destinationBot;if(!data)throw missing();
          return result(200,data);
        }
        const raw=await readJson(req);
        const data=resource==='companies'?await store.patchCompany(id,scope,companyFields(raw),actor):await store.patchBot(id,scope,botFields(raw),actor);
        return result(200,data);
      }
      if(resource==='bots'&&sub==='settings'&&parts.length===3){
        method(req,res,['GET','PATCH']);query(url);
        requireScope(key,'settings:'+(req.method==='GET'?'read':'write'));
        await limitBotDestination(id);
        if(req.method==='GET'){
          const data=await store.settings(id,scope);
          if(!data)throw missing();return result(200,data);
        }
        const fields=settingsFields(await readJson(req));
        // Read the previous state only when this PATCH could reactivate:
        // re-syncing settings/areas with ai_enabled:true while the AI is
        // already on is not a reactivation and must not rescan pending
        // conversations (or clear an agent's manual pause) on every sync.
        const before=fields.ai_enabled===true?await Promise.resolve().then(()=>store.settings(id,scope)).catch(()=>null):null;
        const wasEnabled=!!before?.ai_enabled;
        const data=await store.patchSettings(id,scope,fields,actor,!!aiAvailable());
        if(!data)throw missing();
        // Settings reactivation (false->true transition only): answers
        // recent pending conversations (bounded, idempotent claim) instead
        // of waiting for each customer to write again. Additive field;
        // generation is queued, message.sent webhooks confirm each answer.
        // Concurrent transitions for the same bot share one scan.
        if(fields.ai_enabled===true&&before&&!wasEnabled&&typeof runtime?.resumePendingForBot==='function'){
          let scan=pendingScans.get(String(id));
          if(!scan){
            scan=Promise.resolve().then(()=>runtime.resumePendingForBot(id,{reason:'settings',limit:20,minAgeMs:0}))
              .catch(()=>({status:'unavailable',scanned:0,queued:0}))
              .finally(()=>{if(pendingScans.get(String(id))===scan)pendingScans.delete(String(id))});
            pendingScans.set(String(id),scan);
          }
          const pending=await scan;
          return result(200,{...data,pending_replies:{status:pending.status,scanned:pending.scanned,queued:pending.queued}});
        }
        return result(200,data);
      }
      if(resource==='bots'&&sub==='accounts'&&parts.length===3){
        method(req,res,['GET','POST']);requireScope(key,'accounts:'+(req.method==='GET'?'read':'write'));
        if(req.method==='GET'){
          const {after,limit}=pagination(query(url,['after','limit']),{account:true});
          await limitBotDestination(id);
          return json(200,page(await store.listAccounts(id,scope,after,limit+1),limit,'email'));
        }
        query(url);await limitBotDestination(id);
        const {password,...fields}=accountFields(await readJson(req),{create:true});
        const data=await store.createAccount(id,scope,fields,await hashPassword(password),actor);
        res.setHeader('Location',prefix+'/bots/'+id+'/accounts/'+encodeURIComponent(data.email));return result(201,data);
      }
      if(resource==='bots'&&sub==='accounts'&&parts.length===4){
        method(req,res,['GET','PATCH']);query(url);requireScope(key,'accounts:'+(req.method==='GET'?'read':'write'));
        const previous=email(decodePart(extra));
        await limitBotDestination(id);
        if(req.method==='GET'){const data=await store.account(id,scope,previous);if(!data)throw missing();return result(200,data)}
        const {password,...fields}=accountFields(await readJson(req));
        return result(200,await store.patchAccount(id,scope,previous,fields,password===undefined?null:await hashPassword(password),actor));
      }
      if(resource==='instances'&&parts.length===2){
        method(req,res,['GET']);query(url);requireScope(key,'instances:read');
        const {b,v}=await getInstance(store,id,scope,await limitBotDestination(id));return result(200,instanceState(b,v));
      }
      if(resource==='instances'&&sub==='qr'&&parts.length===3){
        method(req,res,['GET']);requireScope(key,'instances:qr');
        const format=query(url,['format']).get('format')??'json';if(!['json','png'].includes(format))throw invalid('Formato QR inválido.');
        const {b,v}=await getInstance(store,id,scope,await limitBotDestination(id));
        const qr=b.allowed&&b.desired_running&&v.qr?v.qr:null;
        if(qr)await store.audit(actor,'instance.qr.read','company:'+b.company_id+'/bot:'+id);
        if(format==='png'){
          if(!qr)throw conflict('El QR todavía no está disponible.');
          const png=await renderQr(qr);res.writeHead(200,{'Content-Type':'image/png'});res.end(png);return true;
        }
        return result(200,{id,status:v.status,qr,poll_after_seconds:3});
      }
      if(resource==='instances'&&sub==='actions'&&parts.length===3){
        method(req,res,['POST']);query(url);requireScope(key,'instances:write');
        const raw=object(await readJson(req),['action','confirm']);
        if(!['start','stop','restart','relink'].includes(raw.action)||(Object.hasOwn(raw,'confirm')&&typeof raw.confirm!=='boolean'))throw invalid('Acción de instancia inválida.');
        if(raw.action==='relink'&&raw.confirm!==true)throw invalid('Para revincular, envía confirm: true.');
        const {b,v}=await getInstance(store,id,scope,await limitBotDestination(id));
        if(raw.action!=='stop'&&!b.allowed)throw conflict('El bot está suspendido, vencido o su empresa no está activa.');
        if(raw.action==='relink'&&v.status==='connected')throw conflict('Desvincula primero desde WhatsApp en el teléfono.');
        await store.audit(actor,'instance.'+raw.action+'.requested','company:'+b.company_id+'/bot:'+id);
        try{await runtime.action(id,raw.action)}catch(e){
          if(['Connection operation in progress','Disconnect WhatsApp from your phone first'].includes(e?.message))throw conflict('La instancia está ocupada o sigue conectada.');
          throw unavailable();
        }
        // Request was accepted; the socket state is asynchronous, so do not claim a connection.
        return result(202,{id,action:raw.action,accepted:true,status_url:prefix+'/instances/'+id});
      }
      if(resource==='instances'&&sub==='whatsapp-channel'&&parts.length===3){
        // Official WhatsApp channel state for a CRM (Zarko): same
        // Bearer key and company isolation as the send route (another
        // company's bot is the generic 404), config scopes because
        // verify_token is disclosed. No access token/app secret, ever.
        method(req,res,['GET']);query(url);
        requireAnyScope(key,['instances:read','settings:read']);
        const bot=await limitBotDestination(id);
        if(!bot.local_runtime)throw missing();
        if(typeof runtime.whatsappOfficialView!=='function')throw unavailable();
        const view=await runtime.whatsappOfficialView(id);
        if(!view)throw unavailable();
        return result(200,whatsappChannelState(view));
      }
      if(resource==='instances'&&sub==='whatsapp-channel'&&parts.length===4
        &&['official','test','disconnect'].includes(extra)){
        // Configure/test/disconnect the official provider from the
        // CRM, reusing the panel logic exactly: Meta is tested before
        // anything persists, WABA is autodetected, paste_all is
        // parsed, credentials stay sealed in the vault. Disconnect is
        // idempotent (already Baileys = same shape, 200) so a CRM
        // retry after a timeout is safe.
        method(req,res,['POST']);query(url);
        requireAnyScope(key,['instances:write','settings:write']);
        const bot=await limitBotDestination(id);
        if(!bot.local_runtime)throw missing();
        const fn={official:'saveWhatsappOfficial',test:'testWhatsappOfficial',
          disconnect:'disconnectWhatsappOfficial'}[extra];
        if(typeof runtime[fn]!=='function'||typeof runtime.whatsappOfficialView!=='function')
          throw unavailable();
        let fields=null;
        if(extra==='official')fields=whatsappChannelFields(await readJson(req));
        else{
          const raw=Number(req.headers['content-length']||0)>0?await readJson(req):{};
          object(raw,[],{empty:true});
        }
        await store.audit(actor,'whatsapp_channel.'+extra+'.requested',
          'company:'+bot.company_id+'/bot:'+id);
        try{
          if(extra==='official')
            await runtime.saveWhatsappOfficial(id,{provider:'official',...fields},actor);
          else if(extra==='test')await runtime.testWhatsappOfficial(id);
          else try{await runtime.disconnectWhatsappOfficial(id,actor)}
          catch(e){if(e?.code!=='CHANNEL_WA_CONFIG')throw e}
        }catch(e){
          const mapped=channelConfigError(e);if(mapped)throw mapped;throw e;
        }
        const view=await runtime.whatsappOfficialView(id);
        if(!view)throw unavailable();
        return result(200,whatsappChannelState(view));
      }
      if(resource==='instances'&&sub==='messages'&&parts.length===3){
        method(req,res,['POST']);query(url);requireScope(key,'messages:write');
        const fields=messageFields(await readJson(req));
        const {b,v}=await getInstance(store,id,scope,await limitBotDestination(id));
        if(!b.allowed)throw conflict('El bot está suspendido, vencido o su empresa no está activa.');
        // Route by the bot's WhatsApp provider: official bots have no
        // Baileys socket to be "connected", they send through Graph
        // API with their sealed credentials. Baileys bots keep the
        // exact previous gate and path.
        const provider=typeof runtime.whatsappProvider==='function'
          ?await runtime.whatsappProvider(id).catch(()=>'baileys'):'baileys';
        const official=provider==='official';
        if(!official&&v.status!=='connected')throw conflict('La instancia no está conectada a WhatsApp.');
        if(official?typeof runtime.sendApiOfficial!=='function':typeof runtime.sendApi!=='function')throw unavailable();
        // Human takeover in one call: pause first so an in-flight AI reply
        // aborts at its pre-send manual check instead of double-answering.
        // Official pause happens on the channel thread inside the send.
        if(fields.pause_ai&&!official)await store.setConversationAi(id,scope,fields.to,{ai_enabled:false,paused_until:fields.paused_until??null},actor);
        await store.audit(actor,'message.send.requested','company:'+b.company_id+'/bot:'+id);
        let sent;
        try{sent=official?await runtime.sendApiOfficial(id,fields)
          :await runtime.sendApi(id,phoneToJid(fields.to),baileysPayload(fields),fields)}catch(e){
          const mapped=official?officialMessageError(e):runtimeMessageError(e);if(mapped)throw mapped;
          // Per-instance WhatsApp send queue full: shed with a real
          // Retry-After instead of queueing unboundedly or hammering
          // WhatsApp. The message was NOT sent; retrying is safe.
          if(e?.message==='busy')throw limited(e.retryAfterSeconds??5);
          throw unavailable();
        }
        return result(201,{id:sent.id,instance_id:id,to:fields.to,phone:fields.to,type:fields.type,...senderIdentityFields({direction:'out',origin:'human'}),status:'sent',created_at:sent.created_at||new Date().toISOString(),
          ...(official?{provider:'official'}:{}),
          ...(sent.template?{template:sent.template}:{}),
          ...(fields.quoted_message_id?{quoted_message_id:fields.quoted_message_id}:{}),
          ...(fields.type==='reaction'?{target_message_id:fields.target_message_id,reaction:{emoji:fields.reaction,target_message_id:fields.target_message_id,from_me:true}}:{}),
          ...(fields.type==='location'?{location:fields.location}:{}),
          ...(fields.type==='contact'?{contact_card:{name:fields.contact_card.name,phone:fields.contact_card.phone}}:{}),
          ...(fields.ptt?{ptt:true}:{}),
          ...(fields.pause_ai?{ai_enabled:false,paused_until:fields.paused_until??null}:{})});
      }
      if(resource==='instances'&&sub==='messages'&&parts.length===5&&parts[4]==='actions'){
        method(req,res,['POST']);query(url);requireScope(key,'messages:write');
        const messageId=decodePart(extra);
        if(!/^[A-Za-z0-9._-]{1,128}$/.test(messageId))throw invalid('Identificador de mensaje inválido.');
        const fields=messageActionFields(await readJson(req));
        const {b,v}=await getInstance(store,id,scope,await limitBotDestination(id));
        if(!b.allowed)throw conflict('El bot está suspendido, vencido o su empresa no está activa.');
        if(v.status!=='connected')throw conflict('La instancia no está conectada a WhatsApp.');
        if(typeof runtime.messageAction!=='function')throw unavailable();
        // Forward takeover pauses the destination conversation first,
        // same ordering as pause_ai on send.
        if(fields.action==='forward'&&fields.pause_ai)
          await store.setConversationAi(id,scope,fields.to,{ai_enabled:false,paused_until:fields.paused_until??null},actor);
        await store.audit(actor,'message.action.'+fields.action,'company:'+b.company_id+'/bot:'+id);
        let done;
        try{done=await runtime.messageAction(id,messageId,fields)}catch(e){
          const mapped=runtimeMessageError(e);if(mapped)throw mapped;
          if(e?.message==='busy')throw limited(e.retryAfterSeconds??5);
          throw unavailable();
        }
        return result(200,{id:messageId,instance_id:id,action:fields.action,status:'ok',
          ...(done?.forwarded_message_id?{forwarded_message_id:done.forwarded_message_id,to:fields.to,phone:fields.to}:{}),
          ...(fields.action==='edit'?{body:fields.text,edited:true}:{}),
          ...(fields.action==='delete'?{deleted:true}:{}),
          ...(fields.action==='typing'?{state:fields.state}:{}),
          ...(fields.action==='forward'&&fields.pause_ai?{ai_enabled:false,paused_until:fields.paused_until??null}:{})});
      }
      if(resource==='instances'&&sub==='messages'&&parts.length===4){
        method(req,res,['GET']);query(url);requireScope(key,'messages:read');
        const messageId=decodePart(extra);
        if(!/^[A-Za-z0-9._-]{1,128}$/.test(messageId))throw invalid('Identificador de mensaje inválido.');
        await limitBotDestination(id);
        const data=await store.getMessage(id,scope,messageId);if(!data)throw missing();
        return result(200,data);
      }
      if(resource==='instances'&&sub==='conversations'&&parts.length===3){
        method(req,res,['GET']);requireScope(key,'messages:read');
        const {after,limit}=cursorPagination(query(url,['after','limit']));
        await limitBotDestination(id);
        return json(200,cursorPage(await store.listConversations(id,scope,after,limit+1),limit));
      }
      if(resource==='instances'&&sub==='conversations'&&parts.length===5&&parts[4]==='messages'){
        method(req,res,['GET']);requireScope(key,'messages:read');
        const phone=normalizePhone(decodePart(extra));
        const {after,limit}=cursorPagination(query(url,['after','limit']));
        await limitBotDestination(id);
        return json(200,cursorPage(await store.listConversationMessages(id,scope,phoneToJid(phone),after,limit+1),limit));
      }
      if(resource==='instances'&&sub==='conversations'&&parts.length===5&&parts[4]==='profile-photo'){
        // WhatsApp profile photo (preview) for CRM avatars. Bytes only,
        // never the expiring WhatsApp CDN URL. Baileys returns no photo
        // when the contact hides it (privacy) or has none: that is a 404,
        // and the CRM falls back to initials. The runtime caches per
        // session+contact (5 min positive / 90 s negative, bounded queue),
        // so a CRM that also caches does not hammer WhatsApp.
        method(req,res,['GET']);query(url);requireScope(key,'messages:read');
        const segment=decodePart(extra);
        const contactJid=/^\d{5,20}@lid$/.test(segment)?segment:phoneToJid(normalizePhone(segment));
        await limitBotDestination(id);
        if(typeof runtime.profilePhoto!=='function')throw unavailable();
        let photo=null;
        try{photo=await runtime.profilePhoto(id,contactJid,'preview')}catch{photo=null}
        if(!photo||!Buffer.isBuffer(photo.content)||!['image/jpeg','image/png','image/webp'].includes(photo.mime))throw missing();
        res.writeHead(200,{'Content-Type':photo.mime,'Content-Length':photo.content.length,'Content-Disposition':'inline','Content-Security-Policy':"default-src 'none'; sandbox",'Cross-Origin-Resource-Policy':'same-origin'});
        res.end(photo.content);return true;
      }
      if(resource==='instances'&&sub==='conversations'&&parts.length===7&&parts[4]==='messages'&&parts[6]==='attachment'){
        // Archived attachment bytes for one message, addressed by the
        // external WhatsApp message id the CRM already knows from the
        // webhook/history (media:{kind,mimetype,filename} carries no URL,
        // so without this a CRM chat cannot play received audio/video or
        // show images). Same authorization shape as profile-photo:
        // messages:read plus the company scope enforced by
        // limitBotDestination (another company's instance is the generic
        // 404, indistinguishable from nonexistent) and repeated as a
        // predicate in the store query. Bytes are served inline only
        // under a MIME re-validated against the actual content
        // (inlineAttachmentMime); anything unrecognized degrades to
        // application/octet-stream with nosniff + sandbox CSP, never to a
        // caller- or sender-declared type. Single-range requests are
        // honored so native audio/video players can seek; each Range is
        // a normal rate-limited API request, so consumers should proxy
        // and cache server-side instead of exposing the Bearer token to
        // a browser player.
        method(req,res,['GET','HEAD']);query(url);requireScope(key,'messages:read');
        const segment=decodePart(extra);
        const contactJid=/^\d{5,20}@lid$/.test(segment)?segment:phoneToJid(normalizePhone(segment));
        const messageId=decodePart(parts[5]);
        if(!/^[A-Za-z0-9._-]{1,128}$/.test(messageId))throw invalid('Identificador de mensaje inválido.');
        await limitBotDestination(id);
        if(typeof store.getMessageAttachment!=='function')throw unavailable();
        const file=await store.getMessageAttachment(id,scope,contactJid,messageId);
        if(!file)throw new ManagementError(404,'attachment_not_found','El mensaje no existe en esta conversación o no tiene un adjunto archivado.');
        if(file.expired)throw new ManagementError(404,'attachment_expired','El adjunto archivado expiró y ya no está disponible.');
        if(file.unavailable||!Buffer.isBuffer(file.content)||!file.content.length)
          throw new ManagementError(404,'attachment_unavailable','El adjunto no quedó archivado y no está disponible.');
        const length=file.content.length,range=attachmentRange(req.headers.range,length);
        res.setHeader('Cache-Control','private, no-store');
        if(range===false){
          res.setHeader('Content-Range','bytes */'+length);
          throw new ManagementError(416,'range_not_satisfiable','El rango solicitado no es válido para este adjunto.');
        }
        const filename=encodeURIComponent(safeAttachmentName(file.filename)).replace(/['()*]/g,c=>'%'+c.charCodeAt(0).toString(16).toUpperCase());
        const payload=range?file.content.subarray(range.start,range.end+1):file.content;
        res.writeHead(range?206:200,{
          'Content-Type':inlineAttachmentMime(file.content,file.kind,file.mime)||'application/octet-stream',
          'Content-Length':payload.length,
          'Content-Disposition':"inline; filename=archivo; filename*=UTF-8''"+filename,
          'Accept-Ranges':'bytes',
          ...(range?{'Content-Range':'bytes '+range.start+'-'+range.end+'/'+length}:{}),
          'Content-Security-Policy':"default-src 'none'; sandbox",
          'Cross-Origin-Resource-Policy':'same-origin'
        });
        res.end(req.method==='HEAD'?undefined:payload);return true;
      }
      if(resource==='instances'&&sub==='conversations'&&parts.length===5&&parts[4]==='ai'){
        method(req,res,['GET','PATCH']);query(url);
        requireAnyScope(key,req.method==='GET'?['settings:read','messages:read']:['settings:write','messages:write']);
        const phone=normalizePhone(decodePart(extra));
        await limitBotDestination(id);
        if(req.method==='GET')return result(200,await store.getConversationAi(id,scope,phone));
        const fields=conversationAiFields(await readJson(req));
        const data=await store.setConversationAi(id,scope,phone,fields,actor);
        return result(200,await withPendingReply(id,phone,fields,data));
      }
      if(resource==='instances'&&sub==='conversations'&&parts.length===6&&parts[4]==='ai'&&parts[5]==='resume'){
        // Idempotent reactivate+answer-pending action for the CRM 10-minute
        // timer (and agents): same state write as PATCH ai_enabled:true,
        // safe to retry — the pending batch is claimed atomically, so a
        // retry (or racing the engine tick) never answers twice.
        method(req,res,['POST']);query(url);
        requireAnyScope(key,['settings:write','messages:write']);
        const phone=normalizePhone(decodePart(extra));
        await limitBotDestination(id);
        const raw=Number(req.headers['content-length']||0)>0?await readJson(req):{};
        const fields=conversationAiResumeFields(raw);
        const data=await store.setConversationAi(id,scope,phone,fields,actor);
        return result(200,await withPendingReply(id,phone,fields,data));
      }
      if(resource==='instances'&&sub==='appointments'&&parts.length===3){
        // Reconciliation read for the CRM: future, non-cancelled agenda
        // rows (KNJ- and CRM-originated) so a lost webhook cannot leave a
        // double booking. Existing settings scopes; no new scope to issue.
        method(req,res,['GET']);query(url);requireScope(key,'settings:read');
        await limitBotDestination(id);
        if(typeof store.listAppointments!=='function')throw unavailable();
        return result(200,await store.listAppointments(id,scope));
      }
      if(resource==='instances'&&sub==='appointments'&&parts.length===4){
        // CRM -> KNJ upsert/delete, idempotent by external_id: the row is
        // stored with source:'crm' (never echoed back by webhook) and
        // blocks KNJ availability like any confirmed appointment.
        method(req,res,['PUT','DELETE']);query(url);requireScope(key,'settings:write');
        const externalId=crmAppointmentExternalId(decodePart(extra));
        await limitBotDestination(id);
        if(req.method==='DELETE'){
          if(typeof store.deleteAppointment!=='function')throw unavailable();
          return result(200,await store.deleteAppointment(id,scope,externalId,actor));
        }
        const fields=crmAppointmentFields(await readJson(req));
        if(typeof store.putAppointment!=='function')throw unavailable();
        return result(200,await store.putAppointment(id,scope,externalId,fields,actor));
      }
      if(resource==='instances'&&sub==='webhook'&&parts.length===3){
        method(req,res,['GET','PUT','DELETE']);
        requireScope(key,'webhooks:'+(req.method==='GET'?'read':'write'));
        query(url);await limitBotDestination(id);
        if(req.method==='GET')return result(200,await store.getWebhook(id,scope));
        if(req.method==='DELETE')return result(200,await store.deleteWebhook(id,scope,actor));
        return result(200,await store.putWebhook(id,scope,webhookFields(await readJson(req)),actor));
      }
      throw missing();
    }catch(e){
      const err=safeError(e);if(err.status===401)res.setHeader('WWW-Authenticate','Bearer');
      if(err.status===429){res.setHeader('Retry-After',String(err.retryAfter??60));if(err.rateLimit){res.setHeader('X-RateLimit-Limit',String(err.rateLimit.limit));res.setHeader('X-RateLimit-Remaining',String(err.rateLimit.remaining));res.setHeader('X-RateLimit-Reset',String(err.rateLimit.reset))}}
      return json(err.status,{error:{code:err.code,message:err.message},request_id:requestId});
    }finally{
      // Release the rate-limit slot before the activity-log insert: the
      // response is already sent, and holding one of the key's few
      // concurrent slots during a DB round-trip manufactures concurrency
      // 429s (Retry-After: 1), which a syncing CRM retries immediately.
      const acquiredSlot=!!release;releaseDestination?.();releaseDestination=undefined;release?.();release=undefined;
      const methodLabel=['GET','HEAD','POST','PATCH','PUT','DELETE'].includes(req.method)?req.method:'OTHER';
      let countKey=(authenticated?.id??'unauthenticated')+'|'+methodLabel+'|'+managementRoute(path)+'|'+res.statusCode;
      // Bounded cardinality with many companies/keys: combinations past the
      // cap aggregate under 'other' (method/route/status stay exact) instead
      // of being silently uncounted.
      if(counts.size>=512&&!counts.has(countKey))countKey='other|'+methodLabel+'|'+managementRoute(path)+'|'+res.statusCode;
      counts.set(countKey,(counts.get(countKey)||0)+1);
      try{
        if(authenticated&&keyStore&&acquiredSlot)await keyStore.logRequest({key_id:authenticated.id,source:authenticated.source,company_id:destinationCompanyId??authenticated.company_id??null,method:['GET','HEAD','POST','PATCH','PUT','DELETE'].includes(req.method)?req.method:'OTHER',route:managementRoute(path),status:res.statusCode,duration_ms:Math.min(2147483647,Math.max(0,Date.now()-started)),request_id:requestId});
      }catch{console.warn('Management API activity logging failed')}
    }
  }};
}

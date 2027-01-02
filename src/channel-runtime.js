import {labeledReply,visitorMessage} from './reply-label.js';
import {randomBytes,createHash,createHmac,timingSafeEqual} from 'node:crypto';
import {vault} from './multibot.js';
import {tenantTextReply} from './tenant-reply.js';
import {flowStages} from './visual-flow.js';
import {sleep} from './rate-guard.js';
import {createInstagramClient,instagramAuthorizeUrl,instagramEvents,instagramScopes,instagramWindowOpen,metaConfig,parseSignedRequest,verifyMetaSignature} from './instagram-client.js';
import {createWhatsAppOfficialClient,normalizeWhatsappPhone,parseWhatsappPaste,whatsappCredentialsInput,whatsappOfficialEvents,whatsappWindowOpen} from './whatsapp-official.js';
import {sendOwnerAlert} from './owner-alerts.js';
import {interpret} from './media.js';

const error=(code,message)=>Object.assign(Error(message),{code});
export const channelKinds=['telegram','webchat','instagram','whatsapp_official'];
export const channelKey=v=>typeof v==='string'&&/^[a-f0-9]{48}$/.test(v);
export const visitorToken=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
export const channelId=v=>typeof v==='string'&&/^[1-9]\d{0,17}$/.test(v);
export const digest=v=>createHash('sha256').update(String(v)).digest('hex');
const random=bytes=>randomBytes(bytes).toString('hex');
const equal=(a,b)=>typeof a==='string'&&typeof b==='string'&&a.length===b.length&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
export function verifyWebhook(row,header){return typeof header==='string'&&/^[a-f0-9]{64}$/.test(header)&&equal(row?.webhook_hash,digest(header))}
export function channelBaseUrl(raw){
 try{const u=new URL(raw);if(u.protocol!=='https:'||u.username||u.password||u.search||u.hash||u.pathname!=='/'||u.port&&u.port!=='443'||!u.hostname.includes('.')||u.hostname==='localhost')return '';return u.origin}catch{return ''}
}
export function channelMessage(value){
 if(typeof value!=='string'||!value.trim()||value.length>4000||value.includes('\0'))throw error('CHANNEL_MESSAGE','Escribe un mensaje de hasta 4000 caracteres.');
 return value.trim();
}
const telegramToken=v=>typeof v==='string'&&/^\d{1,18}:[A-Za-z0-9_-]{20,150}$/.test(v);
const safeName=v=>String(v??'').replace(/[\x00-\x1f\x7f]/g,' ').trim().slice(0,120);
export function telegramIncoming(update){
 const m=update?.message;
 if(!m||m.chat?.type!=='private'||m.from?.is_bot||!Number.isSafeInteger(m.chat.id)||m.chat.id<1||!Number.isSafeInteger(update.update_id)||update.update_id<0||!Number.isSafeInteger(m.message_id)||m.message_id<1||typeof m.text!=='string')return null;
 try{return {peer:String(m.chat.id),name:safeName([m.from?.first_name,m.from?.last_name].filter(Boolean).join(' '))||safeName(m.from?.username)||'Contacto de Telegram',external:'update:'+update.update_id,body:channelMessage(m.text)}}catch{return null}
}
export function createTelegramClient({request=fetch,now=Date.now,wait=sleep,minIntervalMs=1100}={}){
 // sendMessage pacing per bot-token+chat (Telegram: ~1 msg/s to the same
 // chat). Jobs are claimed up to 4 at a time across bots/threads, so the
 // same thread could otherwise receive bursts and collect 429s. A 429 is
 // retried once after parameters.retry_after (rejected = not delivered,
 // so no duplicate); network failures are never retried.
 const lanes=new Map();
 const call=async(token,method,body)=>{
  let result;
  try{
   const response=await request('https://api.telegram.org/bot'+token+'/'+method,{method:'POST',redirect:'error',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(12000)});
   result=await response.json().catch(()=>null);
   if(!response.ok){
     const retryAfter=Number(result?.parameters?.retry_after);
     throw Object.assign(error('CHANNEL_TELEGRAM_HTTP','Telegram rechazó la solicitud. Verifica el token, los permisos y la conexión.'),
       {status:response.status,retryAfterMs:response.status===429&&Number.isFinite(retryAfter)&&retryAfter>0?Math.min(retryAfter*1000,65000):null});
   }
  }catch(e){if(e.code==='CHANNEL_TELEGRAM_HTTP')throw e;throw error('CHANNEL_TELEGRAM_HTTP','No se pudo confirmar la conexión con Telegram.')}
  if(result?.ok!==true)throw error('CHANNEL_TELEGRAM_HTTP','Telegram rechazó la solicitud. Verifica el token y la conexión.');
  return result.result;
 };
 return async(token,method,body={})=>{
  if(!telegramToken(token)||!['getMe','getWebhookInfo','setWebhook','sendMessage'].includes(method))throw error('CHANNEL_TELEGRAM_TOKEN','Token de Telegram inválido.');
  if(method!=='sendMessage')return call(token,method,body);
  const laneKey=digest(token)+'|'+String(body.chat_id??'');
  let lane=lanes.get(laneKey);
  if(!lane){lane={tail:Promise.resolve(),lastAt:0,cooldownUntil:0,queued:0};lanes.set(laneKey,lane)}
  if(lane.queued>=50)throw error('CHANNEL_TELEGRAM_HTTP','Demasiados mensajes en cola para este chat.');
  lane.queued++;
  const run=async()=>{
   try{
    for(let attempt=0;;attempt++){
      const spacing=Math.max(lane.lastAt+minIntervalMs,lane.cooldownUntil)-now();
      if(spacing>0)await wait(spacing);
      lane.lastAt=now();
      try{return await call(token,method,body)}
      catch(e){
        if(e.status===429&&e.retryAfterMs){lane.cooldownUntil=now()+e.retryAfterMs;if(attempt===0)continue}
        throw e;
      }
    }
   }finally{lane.queued--;if(!lane.queued&&lanes.get(laneKey)===lane)lanes.delete(laneKey)}
  };
  const task=lane.tail.then(run,run);
  lane.tail=task.catch(()=>{});
  return task;
 };
}
export function createChannels({db,store=db.channels,studio,key,baseUrl='',telegram=createTelegramClient(),meta=metaConfig(process.env),instagram=null,whatsapp=null,warn=console.warn}){
 const origin=channelBaseUrl(baseUrl),keyReady=/^[a-f0-9]{64}$/i.test(key||''),configuring=new Set();let active=0,ticking=false,lastTokenSweep=0,lastResumeScan=0;
 const ig=instagram||createInstagramClient(meta);
 const wa=whatsapp||createWhatsAppOfficialClient({graphVersion:meta.graphVersion});
 // Official WhatsApp credentials live sealed as one JSON blob; the
 // verify token is generated here and shown to the owner to paste in
 // Meta, access token and app secret never leave the server.
 const waCreds=(bot,cfg)=>{
  if(!keyReady||!cfg?.secret_cipher||!cfg.provider_id)
   throw error('CHANNEL_WA_CONFIG','Falta configurar la API oficial de WhatsApp en Canales.');
  try{return {...vault(key,bot).open(cfg.secret_cipher,'channel:whatsapp_official:credentials'),phoneNumberId:cfg.provider_id}}
  catch{throw error('CHANNEL_WA_TOKEN','No se pudo recuperar la credencial de WhatsApp. Vuelve a cargarla en Canales.')}
 };
 const waStatus=(bot,patch)=>store.whatsappOfficialStatus?.(bot,patch).catch(()=>{});
 const instagramReady=()=>keyReady&&!!origin&&meta.ready===true;
 const instagramRedirect=()=>origin+'/channels/instagram/callback';
 const genericIgName=name=>!String(name||'').trim()||String(name).trim()==='Contacto de Instagram';
 const profileAttempts=new Map();
 async function instagramProfileName(cfg,peer){
  if(!cfg||!keyReady||!cfg.secret_cipher||!instagramReady())return '';
  try{
   const token=vault(key,String(cfg.bot_id)).open(cfg.secret_cipher,'channel:instagram:token');
   return await ig.senderProfile(token,peer);
  }catch{return ''}
 }
 async function enrichInstagramNames(bot,rows){
  const candidates=(rows||[]).filter(t=>t.kind==='instagram'&&genericIgName(t.name)&&t.peer).slice(0,10);
  if(candidates.length&&store.updateThreadName){
   const cfg=await store.config(bot,'instagram').catch(()=>null);
   for(const thread of candidates){
    const cacheKey=String(bot)+':'+thread.peer,last=profileAttempts.get(cacheKey)||0;
    if(Date.now()-last<10*60*1000)continue;
    profileAttempts.set(cacheKey,Date.now());
    const name=await instagramProfileName(cfg,thread.peer);
    if(name&&!genericIgName(name)){
     thread.name=name;
     await store.updateThreadName(bot,thread.id,name).catch(()=>null);
    }
   }
  }
  for(const thread of rows||[])delete thread.peer;
  return rows;
 }
 // OAuth state binds the bot and actor that started the connection; it is
 // signed, expires in 10 minutes and is consumed on first use, so a caller
 // cannot substitute another bot in the callback.
 const consumedStates=new Set();
 const signState=payload=>{
  const body=Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature=createHmac('sha256',Buffer.from(key,'hex')).update('instagram-oauth:'+body).digest('base64url');
  return body+'.'+signature;
 };
 const readState=value=>{
  if(typeof value!=='string'||value.length>1024)return null;
  const [body,signature,extra]=value.split('.');
  if(!body||!signature||extra!==undefined)return null;
  const expected=createHmac('sha256',Buffer.from(key,'hex')).update('instagram-oauth:'+body).digest('base64url');
  if(signature.length!==expected.length||!timingSafeEqual(Buffer.from(signature),Buffer.from(expected)))return null;
  try{
   const payload=JSON.parse(Buffer.from(body,'base64url').toString('utf8'));
   if(!channelId(String(payload?.bot))||typeof payload.actor!=='string'||!payload.actor
    ||typeof payload.nonce!=='string'||payload.nonce.length<16
    ||!Number.isFinite(payload.exp)||payload.exp<Date.now())return null;
   return payload;
  }catch{return null}
 };
 const webhookUrl=k=>origin+'/channels/telegram/'+k;
 const validThread=async(bot,id)=>{if(!channelId(String(id)))throw error('CHANNEL_THREAD','Conversación inválida.');const thread=await store.thread(bot,id);if(!thread)throw error('CHANNEL_THREAD','Conversación no disponible.');return thread};
 async function deliver(bot,thread,body,source){
  const cfg=await store.config(bot,thread.kind);if(!cfg?.enabled||!cfg.allowed)throw error('CHANNEL_INACTIVE','Canal o suscripción inactivos.');
  if(thread.kind==='webchat')return 'web:'+random(16);
  if(thread.kind==='instagram'){
   if(!instagramReady()||!cfg.secret_cipher||!cfg.provider_id)throw error('CHANNEL_INSTAGRAM_CONFIG','Instagram no está configurado en la plataforma o falta reconectar la cuenta.');
   if(cfg.token_expires_at&&Date.parse(cfg.token_expires_at)<=Date.now())throw error('CHANNEL_INSTAGRAM_TOKEN','La conexión de Instagram venció. Reconecta la cuenta desde Canales.');
   // Meta only allows replies within 24 hours of the customer's last
   // message; there is no cold outreach and no human-agent tag yet.
   if(!instagramWindowOpen(thread.last_inbound_at))throw error('CHANNEL_INSTAGRAM_WINDOW','Fuera de la ventana de 24 horas de Instagram: solo se puede responder hasta 24 horas después del último mensaje del cliente.');
   let igToken;try{igToken=vault(key,bot).open(cfg.secret_cipher,'channel:instagram:token')}catch{throw error('CHANNEL_INSTAGRAM_TOKEN','No se pudo recuperar la credencial. Vuelve a conectar Instagram.')}
   const ids=await ig.sendText(igToken,cfg.provider_id,thread.peer,labeledReply(body,source));
   return 'instagram:'+ids.join(',');
  }
  if(thread.kind==='whatsapp_official'){
   const creds=waCreds(bot,cfg);
   // Outside the 24 h window Meta only accepts approved templates;
   // free text fails here with a clear, visible reason.
   if(!whatsappWindowOpen(thread.last_inbound_at))
    throw error('CHANNEL_WA_WINDOW','Fuera de la ventana de 24 horas de WhatsApp: solo se puede enviar una plantilla aprobada. Usa el formulario de plantilla de esta conversación.');
   try{
    const id=await wa.sendText(creds,thread.peer,labeledReply(body,source));
    void waStatus(bot,{lastOkAt:new Date().toISOString(),lastError:null});
    return 'whatsapp:'+id;
   }catch(e){
    void waStatus(bot,{lastErrorAt:new Date().toISOString(),lastError:String(e?.code||'CHANNEL_WA_HTTP')});
    throw e;
   }
  }
  if(!keyReady||!cfg.secret_cipher)throw error('CHANNEL_KEY','Falta configurar la credencial de Telegram.');
  let token;try{token=vault(key,bot).open(cfg.secret_cipher,'channel:telegram:token')}catch{throw error('CHANNEL_KEY','No se pudo recuperar la credencial. Vuelve a conectar Telegram.')}
  const sent=await telegram(token,'sendMessage',{chat_id:thread.peer,text:labeledReply(body,source)});
  if(!Number.isSafeInteger(sent?.message_id)||sent.message_id<1)throw error('CHANNEL_TELEGRAM_HTTP','Telegram no confirmó el envío.');
  return 'telegram:'+sent.message_id;
 }
 // Aviso al dueño (#89) for the official provider: same claim/cooldown
 // and scheduled queue as Baileys, so delivery routes by provider and
 // the 24 h window/template rule applies in sendScheduledOfficial.
 async function notifyOwnerOfficial(bot,cfg,thread,message,rule){
  if(!db.ownerAlertClaim||typeof db.scheduledCreate!=='function')return;
  const link=(origin||'')+'/channel-inbox?bot='+encodeURIComponent(bot)+'&kind=whatsapp_official&thread='+encodeURIComponent(thread.id);
  await sendOwnerAlert({settings:cfg?.conversation_settings,contact:thread.peer,
   contactName:thread.name||'',botName:cfg?.name||'',message,link,queued:true,
   claim:({contact:c,rule:r,cooldownHours})=>db.ownerAlertClaim(bot,c,r,cooldownHours),
   send:async(ownerJid,text)=>{
    const phone=normalizeWhatsappPhone(String(ownerJid).split('@')[0]);
    if(!phone)throw error('CHANNEL_WA_UNDELIVERABLE','Número del dueño inválido.');
    const row=await db.scheduledCreate({botId:bot,phone:'+'+phone,jid:phone+'@s.whatsapp.net',body:text,sendAt:new Date(),createdBy:'owner-alert'});
    if(!row)throw error('CHANNEL_WA_HTTP','Cola de avisos llena.');
   },
   record:(claimId,status,reason)=>db.ownerAlertResult(bot,claimId,status,reason)});
 }
 async function processClaim(job){
  try{
   const cfg=await db.runtimeConfig(job.bot_id),thread=await store.thread(job.bot_id,job.thread_id);
   if(!thread?.enabled||!thread.allowed||!cfg?.ai_enabled)return await store.finish(job.id,!cfg?.ai_enabled?'bot_disabled':'inactive');
   if(thread.manual)return await store.finish(job.id,'manual');
   if(job.kind==='instagram'&&!instagramWindowOpen(thread.last_inbound_at))return await store.finish(job.id,'inactive');
   if(job.kind==='whatsapp_official'&&!whatsappWindowOpen(thread.last_inbound_at))return await store.finish(job.id,'window');
   const history=await store.history(job.bot_id,job.thread_id,job.id);
   const adapter={tenantRules:id=>db.tenantRules(id),tenantKnowledge:id=>db.tenantKnowledge(id),runtimeReserve:id=>store.reserve(id,job.kind),visualFlowContactStage:async()=>thread.stage,dataSourceContext:(botId,body,history)=>db.dataSourceContext?db.dataSourceContext(botId,body,history):''};
   const result=await db.bookingReply?.(job.bot_id,job.kind+':'+job.thread_id,job.body)??await tenantTextReply({db:adapter,id:job.bot_id,cfg:{...cfg,channel:job.kind},body:job.body,history,studio,kind:job.kind,contact:job.thread_id});
   if(!result.answer)return await store.finish(job.id,result.status,result.source);
   const fresh=await store.thread(job.bot_id,job.thread_id),latest=await db.runtimeConfig(job.bot_id);
   if(!fresh?.enabled||!fresh.allowed||fresh.manual||!latest?.ai_enabled||latest.prompt!==cfg.prompt||JSON.stringify(latest.visual_flow)!==JSON.stringify(cfg.visual_flow)||fresh.stage!==thread.stage)return await store.finish(job.id,'skipped',result.source);
   const text=channelMessage(result.answer),external=await deliver(job.bot_id,fresh,text,'bot');
   await store.finish(job.id,'sent',result.source,text,external);
   if(result.alert&&job.kind==='whatsapp_official')
    await notifyOwnerOfficial(job.bot_id,cfg,fresh,job.body,result.alert.rule).catch(()=>warn('WhatsApp official owner alert failed',String(job.bot_id)));
  }catch(e){
   warn('Channel reply failed',job.kind,String(job.bot_id),String(e?.code||e?.name||'error').slice(0,80));
   await store.finish(job.id,'error').catch(()=>{});
  }
 }
 return {
  ready:()=>true,telegramReady:()=>keyReady&&!!origin,instagramReady,origin,
  settings:bot=>store.settings(bot),config:(bot,kind)=>store.config(bot,kind),publicConfig:(publicKey,kind)=>store.publicConfig(publicKey,kind),
  widgetConfig:(key,site)=>store.widgetConfig(key,site),
  async saveWidget(bot,settings,actor){
   if(!await store.saveWidget(bot,settings,random(24),actor))throw error('CHANNEL_WIDGET','Activa el chat web y revisa la suscripción del bot.');
  },
  async enableWeb(bot,actor){const cfg=await store.webConfigure(bot,random(24),actor);if(!cfg)throw error('CHANNEL_INACTIVE','Bot no disponible.');return cfg},
  async connectTelegram(bot,token,actor){
   if(!keyReady||!origin)throw error('CHANNEL_CONFIG','Configura CHANNEL_PUBLIC_BASE_URL y MASTER_ENCRYPTION_KEY.');
   token=String(token||'').trim();if(!telegramToken(token))throw error('CHANNEL_TELEGRAM_TOKEN','Introduce un token válido de BotFather.');
   if(configuring.has(bot))throw error('CHANNEL_BUSY','Ya hay una configuración en curso.');
   configuring.add(bot);
   try{
    const me=await telegram(token,'getMe');
    if(me?.is_bot!==true||!Number.isSafeInteger(me.id)||me.id<1||typeof me.username!=='string'||!/^[A-Za-z0-9_]{5,64}$/.test(me.username))throw error('CHANNEL_TELEGRAM_TOKEN','Telegram no confirmó la identidad del bot.');
    const previous=await store.config(bot,'telegram'),providerId=String(me.id),publicKey=previous?.public_key||random(24);
    if(previous&&previous.provider_id!==providerId)throw error('CHANNEL_TELEGRAM_ID','Esta instancia ya está asociada a otro bot de Telegram. Utiliza el mismo bot para no mezclar conversaciones.');
    const info=await telegram(token,'getWebhookInfo');
    if(info?.url&&info.url!==webhookUrl(publicKey))throw error('CHANNEL_TELEGRAM_WEBHOOK','Este bot de Telegram tiene un webhook de otra integración. Usa un bot dedicado o retira la integración anterior.');
    const secret=random(32),hash=digest(secret),cipher=vault(key,bot).seal(token,'channel:telegram:token');
    let prepared;try{prepared=await store.telegramPrepare(bot,{key:publicKey,providerId,username:me.username,cipher,hash},actor)}catch(e){if(e.code==='23505')throw error('CHANNEL_TELEGRAM_ID','Este bot de Telegram ya está conectado a otra instancia.');throw e}
    if(!prepared)throw error('CHANNEL_INACTIVE','No se pudo preparar el canal.');
    if(await telegram(token,'setWebhook',{url:webhookUrl(publicKey),secret_token:secret,allowed_updates:['message'],max_connections:5})!==true)throw error('CHANNEL_TELEGRAM_HTTP','Telegram no confirmó el webhook.');
    if(!await store.enableTelegram(bot,hash,actor))throw error('CHANNEL_CONFIG','La configuración cambió durante la conexión. Intenta nuevamente.');
    return {username:me.username};
   }finally{configuring.delete(bot)}
  },
  instagramConnectUrl(bot,actor){
   if(!instagramReady())throw error('CHANNEL_INSTAGRAM_CONFIG','Configura META_APP_ID, META_APP_SECRET, META_OAUTH_CONFIG_ID, META_WEBHOOK_VERIFY_TOKEN y el dominio HTTPS público para conectar Instagram.');
   const state=signState({bot:String(bot),actor:String(actor),nonce:random(16),exp:Date.now()+10*60*1000});
   return instagramAuthorizeUrl(meta,{redirectUri:instagramRedirect(),state});
  },
  async instagramCallback({code,state,error:oauthError}={}){
   const payload=keyReady?readState(state):null;
   if(!payload)throw error('CHANNEL_INSTAGRAM_STATE','La conexión de Instagram venció o no es válida. Inténtalo de nuevo desde Canales.');
   if(consumedStates.has(payload.nonce))throw error('CHANNEL_INSTAGRAM_STATE','La conexión de Instagram ya fue utilizada. Inténtalo de nuevo desde Canales.');
   consumedStates.add(payload.nonce);
   if(consumedStates.size>500)consumedStates.clear();
   if(oauthError||typeof code!=='string'||!code||code.length>2048)
    throw Object.assign(error('CHANNEL_INSTAGRAM_CANCELLED','La conexión de Instagram fue cancelada o Meta no la autorizó.'),{bot:payload.bot});
   if(!instagramReady())throw error('CHANNEL_INSTAGRAM_CONFIG','Instagram no está configurado en la plataforma.');
   const bot=payload.bot;
   if(configuring.has(bot))throw error('CHANNEL_BUSY','Ya hay una configuración en curso.');
   configuring.add(bot);
   try{
    const {token,expiresAt}=await ig.exchangeCode(code,instagramRedirect());
    const [accounts,scopes,clientBusinessId]=await Promise.all([
     ig.assignedAccounts(token),ig.grantedScopes(token),ig.identity(token)]);
    if(scopes&&!instagramScopes.every(scope=>scopes.includes(scope)))
     throw error('CHANNEL_INSTAGRAM_SCOPE','Faltan permisos de Instagram (instagram_basic e instagram_manage_messages). Reconecta aceptando ambos permisos.');
    if(!accounts.length)
     throw error('CHANNEL_INSTAGRAM_ACCOUNT','Meta no compartió ninguna cuenta profesional de Instagram. Verifica que la cuenta sea profesional y que la hayas seleccionado en la autorización.');
    const previous=await store.config(bot,'instagram');
    let account=accounts.find(row=>row.id===previous?.provider_id);
    if(!account&&accounts.length===1)account=accounts[0];
    if(!account)
     throw error('CHANNEL_INSTAGRAM_ACCOUNT','Se compartieron varias cuentas de Instagram. Comparte solo la cuenta de este bot o desconecta la cuenta actual antes de cambiarla.');
    if(previous?.provider_id&&previous.provider_id!==account.id)
     throw error('CHANNEL_INSTAGRAM_ID','Esta instancia ya está asociada a otra cuenta de Instagram. Desconecta la actual antes de conectar una distinta.');
    const cipher=vault(key,bot).seal(token,'channel:instagram:token');
    let prepared;
    try{
     prepared=await store.instagramPrepare(bot,{key:previous?.public_key||random(24),providerId:account.id,
      username:account.username||'',cipher,scopes:(scopes||instagramScopes).join(','),
      expiresAt,clientBusinessId},payload.actor);
    }catch(e){
     if(e.code==='23505')throw error('CHANNEL_INSTAGRAM_ID','Esta cuenta de Instagram ya está conectada a otra instancia.');
     throw e;
    }
    if(!prepared)throw error('CHANNEL_INSTAGRAM_ID','Esta instancia ya está asociada a otra cuenta de Instagram. Desconecta la actual antes de conectar una distinta.');
    await ig.subscribe(token,account.id);
    if(!await store.enableInstagram(bot,payload.actor))throw error('CHANNEL_INSTAGRAM_CONFIG','La configuración cambió durante la conexión. Intenta nuevamente.');
    return {bot,username:account.username||''};
   }catch(e){
    if(!e.bot)e.bot=bot;
    throw e;
   }finally{configuring.delete(bot)}
  },
  async enableInstagram(bot,actor){
   if(!instagramReady())throw error('CHANNEL_INSTAGRAM_CONFIG','Instagram no está configurado en la plataforma.');
   const cfg=await store.config(bot,'instagram');
   if(!cfg?.provider_id||!cfg.secret_cipher)throw error('CHANNEL_INSTAGRAM_TOKEN','Conecta primero la cuenta de Instagram.');
   if(cfg.token_expires_at&&Date.parse(cfg.token_expires_at)<=Date.now())throw error('CHANNEL_INSTAGRAM_TOKEN','La conexión de Instagram venció. Reconecta la cuenta.');
   let token;try{token=vault(key,bot).open(cfg.secret_cipher,'channel:instagram:token')}catch{throw error('CHANNEL_INSTAGRAM_TOKEN','No se pudo recuperar la credencial. Vuelve a conectar Instagram.')}
   await ig.subscribe(token,cfg.provider_id);
   if(!await store.enableInstagram(bot,actor))throw error('CHANNEL_INACTIVE','Canal no disponible.');
  },
  async disconnectInstagram(bot,actor){
   const cfg=await store.config(bot,'instagram');
   if(cfg?.provider_id&&cfg.secret_cipher&&instagramReady()){
    // Best effort: local erasure must not depend on Meta answering.
    try{
     const token=vault(key,bot).open(cfg.secret_cipher,'channel:instagram:token');
     await ig.unsubscribe(token,cfg.provider_id);
    }catch{warn('Instagram unsubscribe failed',String(bot))}
   }
   if(!await store.disconnectInstagram(bot,actor))throw error('CHANNEL_INACTIVE','Canal no disponible.');
  },
  verifyInstagramWebhook(params){
   const mode=params.get('hub.mode'),token=params.get('hub.verify_token'),challenge=params.get('hub.challenge');
   if(!meta.ready||mode!=='subscribe'||typeof challenge!=='string'||!challenge||challenge.length>512)return null;
   if(typeof token!=='string'||token.length!==meta.verifyToken.length
    ||!timingSafeEqual(Buffer.from(token),Buffer.from(meta.verifyToken)))return null;
   return challenge;
  },
  async receiveInstagramWebhook(rawBody,signature){
   if(!meta.ready||!verifyMetaSignature(rawBody,signature,meta.appSecret))
    throw error('CHANNEL_FORBIDDEN','Webhook no autorizado.');
   let payload;try{payload=JSON.parse(rawBody.toString('utf8'))}catch{throw error('CHANNEL_MESSAGE','Solicitud inválida.')}
   let queued=0,accepted=0;
   const events=instagramEvents(payload);
   // No body/peer/token in logs: only shape and outcome, so a silent
   // discard (wrong account, paused channel, unparsed payload) is visible.
   if(!events.length)warn('Instagram webhook ignored','object='+String(payload?.object||'').slice(0,32),'entries='+(Array.isArray(payload?.entry)?payload.entry.length:0));
   for(const event of events){
    try{
     if(event.type==='echo'){
      const cfg=await store.configByProvider?.('instagram',event.account).catch(()=>null);
      const known=cfg?await store.threadByPeer(String(cfg.bot_id),'instagram',event.peer).catch(()=>null):null;
      const name=!known||genericIgName(known.name)?await instagramProfileName(cfg,event.peer):'';
      const result=await store.receiveEcho({providerId:event.account,peer:event.peer,external:event.external,body:event.body,name});
      if(result.status==='inactive')warn('Instagram webhook echo discarded','inactive');
      if(result.status!=='inactive')accepted++;
      continue;
     }
     // Display name only on first contact, to keep Graph calls budgeted.
     const cfg=await store.configByProvider?.('instagram',event.account).catch(()=>null);
     const known=cfg?await store.threadByPeer(String(cfg.bot_id),'instagram',event.peer).catch(()=>null):null;
     // Retry until a real name/@username is stored: threads created by an
     // echo or a failed first profile lookup must not stay anonymous.
     const name=!known||genericIgName(known.name)?await instagramProfileName(cfg,event.peer):known.name;
     const result=await store.receive({bot:cfg?String(cfg.bot_id):null,kind:'instagram',key:null,
      providerId:event.account,peer:event.peer,name:name||'Contacto de Instagram',
      external:event.external,body:event.body,inboundAt:event.at?event.at.toISOString():null,
      status:event.attachment?'manual':'queued'});
     if(result.status==='queued')queued++;
     if(result.status==='inactive'||result.status==='rate')warn('Instagram webhook message discarded',result.status,'bot='+(cfg?String(cfg.bot_id):'none'),'enabled='+(cfg?String(!!cfg.enabled):'none'));
     if(result.status!=='inactive')accepted++;
    }catch(e){
     // One bad event must not make Meta retry the whole batch forever.
     warn('Instagram webhook event failed',String(e?.code||e?.name||'error').slice(0,80));
    }
   }
   return {queued,accepted};
  },
  async instagramDeauthorize(signedRequest){
   const payload=meta.ready?parseSignedRequest(signedRequest,meta.appSecret):null;
   if(!payload)return false;
   const providerId=String(payload.instagram_account_id||payload.user_id||'');
   if(/^[1-9]\d{0,24}$/.test(providerId))
    await store.disconnectInstagramByProvider(providerId,'meta:deauthorize').catch(()=>null);
   return true;
  },
  whatsappProvider:bot=>store.whatsappProvider?store.whatsappProvider(bot):Promise.resolve('baileys'),
  // Safe panel view: what is configured, what is missing, the webhook
  // URL + verify token to paste in Meta, and the last real operation.
  // Access token and app secret are never returned.
  async whatsappOfficialView(bot){
   const cfg=await store.config(bot,'whatsapp_official').catch(()=>null);
   const provider=await this.whatsappProvider(bot);
   let creds=null;
   if(cfg?.secret_cipher&&keyReady){try{creds=vault(key,bot).open(cfg.secret_cipher,'channel:whatsapp_official:credentials')}catch{}}
   const status=cfg?.widget&&typeof cfg.widget==='object'?cfg.widget:{};
   const missing=[];
   if(!cfg?.provider_id)missing.push('ID del número');
   if(!creds?.accessToken)missing.push('token de Meta');
   if(!origin)missing.push('dominio HTTPS público (CHANNEL_PUBLIC_BASE_URL)');
   if(!keyReady)missing.push('MASTER_ENCRYPTION_KEY');
   return {provider,configured:!missing.length,missing,
    hasCredentials:!!(cfg?.provider_id&&creds?.accessToken),
    enabled:!!cfg?.enabled,phoneNumberId:cfg?.provider_id||'',wabaId:cfg?.client_business_id||'',
    username:cfg?.username||'',templateName:creds?.templateName||'',templateLang:creds?.templateLang||'es',
    verifyToken:creds?.verifyToken||'',
    webhookUrl:cfg?.public_key&&origin?origin+'/channels/whatsapp/'+cfg.public_key+'/webhook':'',
    state:!cfg?.provider_id?'sin_configurar':status.lastError&&(!status.lastOkAt||status.lastErrorAt>status.lastOkAt)?'error':status.lastOkAt?'ok':'sin_probar',
    lastOkAt:status.lastOkAt||null,lastTestAt:status.lastTestAt||null,
    lastError:status.lastError||null,lastErrorAt:status.lastErrorAt||null,
    displayPhone:status.displayPhone||'',verifiedName:status.verifiedName||'',quality:status.quality||null,
    signatureVerified:!!creds?.appSecret,wabaDetected:status.wabaSource==='token'};
  },
  // One visible step: paste credentials, choose provider, test against
  // Meta and only then persist as official. A failed test saves
  // nothing as official and says which layer rejected it.
  async saveWhatsappOfficial(bot,input,actor){
   if(!keyReady)throw error('CHANNEL_WA_CONFIG','Falta MASTER_ENCRYPTION_KEY en la plataforma.');
   if(!origin)throw error('CHANNEL_WA_CONFIG','Falta el dominio HTTPS público (CHANNEL_PUBLIC_BASE_URL) para el webhook de Meta.');
   const provider=input?.provider==='official'?'official':'baileys';
   const previous=await store.config(bot,'whatsapp_official').catch(()=>null);
   let old=null;
   if(previous?.secret_cipher){try{old=vault(key,bot).open(previous.secret_cipher,'channel:whatsapp_official:credentials')}catch{}}
   // Blank secret fields keep the saved ones, so switching provider or
   // fixing the template never forces re-pasting tokens.
   const pasted=parseWhatsappPaste(input?.pasteAll||'');
   const merged={phoneNumberId:input?.phoneNumberId||pasted.phoneNumberId||previous?.provider_id||'',
    wabaId:input?.wabaId||pasted.wabaId||previous?.client_business_id||'',
    accessToken:String(input?.accessToken||'').trim()||pasted.accessToken||old?.accessToken||'',
    appSecret:String(input?.appSecret||'').trim()||pasted.appSecret||old?.appSecret||'',
    templateName:input?.templateName??old?.templateName??'',
    templateLang:input?.templateLang||old?.templateLang||'es'};
   const creds=whatsappCredentialsInput(merged);
   if(previous?.provider_id&&previous.provider_id!==creds.phoneNumberId)
    throw error('CHANNEL_WA_PHONE_ID','Este bot ya está asociado a otro phone_number_id. Desconecta la API oficial actual antes de cambiar de número, para no mezclar conversaciones.');
   const verifyToken=old?.verifyToken||('knj-'+random(16));
   let tested=null,wabaSource=creds.wabaId?'form':null;
   if(provider==='official'||input?.test){
    if(!creds.wabaId&&wa.detectWabaId){
     const detected=await wa.detectWabaId(creds).catch(()=>null);
     if(detected){creds.wabaId=detected;wabaSource='token'}
    }
    try{tested=await wa.testConnection(creds)}
    catch(e){
     await waStatus(bot,{lastTestAt:new Date().toISOString(),lastErrorAt:new Date().toISOString(),lastError:String(e?.code||'CHANNEL_WA_HTTP')});
     throw e;
    }
   }
   const cipher=vault(key,bot).seal({accessToken:creds.accessToken,appSecret:creds.appSecret,
    verifyToken,templateName:creds.templateName,templateLang:creds.templateLang},
    'channel:whatsapp_official:credentials');
   const status={...(previous?.widget&&typeof previous.widget==='object'?previous.widget:{}),
    ...(tested?{lastTestAt:tested.at,lastOkAt:tested.at,lastError:null,
     displayPhone:tested.displayPhone,verifiedName:tested.verifiedName,quality:tested.quality,wabaSource}:{})};
   let saved;
   try{saved=await store.whatsappOfficialSave(bot,{key:previous?.public_key||random(24),
    providerId:creds.phoneNumberId,username:tested?.displayPhone||previous?.username||'',
    cipher,wabaId:creds.wabaId,status,provider},actor)}
   catch(e){
    if(e.code==='23505')throw error('CHANNEL_WA_PHONE_ID','Ese phone_number_id ya está conectado a otro bot.');
    throw e;
   }
   if(!saved)throw error('CHANNEL_WA_PHONE_ID','Este bot ya está asociado a otro phone_number_id. Desconecta la API oficial actual antes de cambiar de número.');
   return {provider,tested};
  },
  async testWhatsappOfficial(bot){
   const cfg=await store.config(bot,'whatsapp_official');
   const creds=waCreds(bot,cfg);
   try{
    const tested=await wa.testConnection(creds);
    await waStatus(bot,{lastTestAt:tested.at,lastOkAt:tested.at,lastError:null,
     displayPhone:tested.displayPhone,verifiedName:tested.verifiedName,quality:tested.quality});
    return tested;
   }catch(e){
    await waStatus(bot,{lastTestAt:new Date().toISOString(),lastErrorAt:new Date().toISOString(),lastError:String(e?.code||'CHANNEL_WA_HTTP')});
    throw e;
   }
  },
  async setWhatsappProvider(bot,provider,actor){
   if(!['baileys','official'].includes(provider))throw error('CHANNEL_WA_CONFIG','Proveedor de WhatsApp inválido.');
   if(provider==='official')await this.testWhatsappOfficial(bot);
   if(!await store.setWhatsappProvider(bot,provider,actor))
    throw error('CHANNEL_WA_CONFIG',provider==='official'
     ?'Carga primero las credenciales de la API oficial y prueba la conexión.'
     :'Bot no disponible.');
   return {provider};
  },
  async disconnectWhatsappOfficial(bot,actor){
   if(!await store.whatsappOfficialDisconnect(bot,actor))
    throw error('CHANNEL_WA_CONFIG','La API oficial no está configurada en este bot.');
  },
  verifyWhatsappWebhook(cfg,params){
   if(!cfg?.secret_cipher||!keyReady)return null;
   let creds;try{creds=vault(key,String(cfg.bot_id)).open(cfg.secret_cipher,'channel:whatsapp_official:credentials')}catch{return null}
   const mode=params.get('hub.mode'),token=params.get('hub.verify_token'),challenge=params.get('hub.challenge');
   if(mode!=='subscribe'||typeof challenge!=='string'||!challenge||challenge.length>512)return null;
   if(typeof token!=='string'||!creds.verifyToken||token.length!==creds.verifyToken.length
    ||!timingSafeEqual(Buffer.from(token),Buffer.from(creds.verifyToken)))return null;
   return challenge;
  },
  async receiveWhatsappWebhook(cfg,rawBody,signature){
   if(!cfg?.enabled||!cfg.allowed)return {queued:0,accepted:0,inactive:true};
   const creds=waCreds(String(cfg.bot_id),cfg);
   // Signature is verified whenever the app secret is loaded; without
   // it the unguessable per-bot webhook URL is the gate and the panel
   // warns the owner to add the secret.
   if(creds.appSecret&&!verifyMetaSignature(rawBody,signature,creds.appSecret))
    throw error('CHANNEL_FORBIDDEN','Webhook no autorizado.');
   let payload;try{payload=JSON.parse(rawBody.toString('utf8'))}catch{throw error('CHANNEL_MESSAGE','Solicitud inválida.')}
   let queued=0,accepted=0;
   for(const event of whatsappOfficialEvents(payload)){
    try{
     // Routed by public key AND phone_number_id: a payload for another
     // number on the same app never lands in this bot.
     if(event.phoneNumberId!==cfg.provider_id){warn('WhatsApp official webhook ignored','phone_mismatch');continue}
     if(event.type==='status'){
      await store.updateDelivery?.(String(cfg.bot_id),'whatsapp_official',event.external,event.status,event.errorCode);
      accepted++;continue;
     }
     const isMedia=!!event.media;
     const result=await store.receive({bot:String(cfg.bot_id),kind:'whatsapp_official',key:null,
      providerId:event.phoneNumberId,peer:event.peer,
      name:event.name||('+'+event.peer),external:event.external,body:event.body,
      inboundAt:event.at?event.at.toISOString():null,
      status:isMedia?'manual':'queued'});
     if(result.status==='queued')queued++;
     if(result.status!=='inactive')accepted++;
     if(isMedia&&result.status!=='inactive'&&result.status!=='duplicate')
      void this.processWhatsappMedia(cfg,creds,event).catch(()=>warn('WhatsApp official media failed',String(cfg.bot_id)));
     // Read receipt + typing while the AI works; best effort only.
     if(result.status==='queued')void wa.markRead(creds,event.wamid,true).catch(()=>{});
    }catch(e){
     warn('WhatsApp official webhook event failed',String(e?.code||e?.name||'error').slice(0,80));
    }
   }
   return {queued,accepted};
  },
  // Download + archive + interpret inbound media after the webhook has
  // answered. Audio becomes its transcript, image/document their
  // interpretation, then the AI is queued once with that text. If media
  // AI is off, the message stays visible for a human with its caption.
  async processWhatsappMedia(cfg,creds,event){
   const bot=String(cfg.bot_id);
   const {bytes,mime}=await wa.downloadMedia(creds,event.media.id);
   await store.saveChannelAttachment?.(bot,'whatsapp_official',event.external,
    {bytes,kind:event.media.kind,mime:mime||event.media.mime,name:event.media.name||event.media.kind});
   if(!studio?.view().enabled||!studio.view().hasKey)return;
   const info={kind:event.media.kind,mime:mime||event.media.mime||'application/octet-stream',
    name:event.media.name||event.media.kind,size:bytes.length};
   const text=await interpret(info,bytes,studio,event.media.caption||'');
   const body=(event.media.caption?event.media.caption+'\n':'')
    +(event.media.kind==='audio'?'[Audio transcripto] ':'['+event.media.kind+'] ')+String(text||'').slice(0,3500);
   if(await store.enrichInbound?.(bot,'whatsapp_official',event.external,body.trim()))
    void this.tick().catch(()=>{});
  },
  async sendWhatsappTemplate(bot,id,{name,lang='es',params=[]}={},actor){
   const thread=await validThread(bot,id);
   if(thread.kind!=='whatsapp_official')throw error('CHANNEL_WA_TEMPLATE','Las plantillas son solo para la API oficial de WhatsApp.');
   if(!thread.enabled||!thread.allowed)throw error('CHANNEL_INACTIVE','Canal o suscripción inactivos.');
   const cfg=await store.config(bot,'whatsapp_official'),creds=waCreds(bot,cfg);
   if(!await store.setThread(bot,id,{manual:true},actor))throw error('CHANNEL_INACTIVE','No se pudo activar la atención humana.');
   const wamid=await wa.sendTemplate(creds,thread.peer,{name,lang,params});
   await store.manualMessage(bot,id,'whatsapp:'+wamid,'[Plantilla '+name+']'+(params.length?' '+params.join(' · '):''));
   void waStatus(bot,{lastOkAt:new Date().toISOString(),lastError:null});
   return true;
  },
  async sendWhatsappMedia(bot,id,{type,link,caption=''}={},actor){
   const thread=await validThread(bot,id);
   if(thread.kind!=='whatsapp_official')throw error('CHANNEL_WA_UNSUPPORTED','El envío de adjuntos por link es solo para la API oficial de WhatsApp.');
   if(!thread.enabled||!thread.allowed)throw error('CHANNEL_INACTIVE','Canal o suscripción inactivos.');
   if(!whatsappWindowOpen(thread.last_inbound_at))
    throw error('CHANNEL_WA_WINDOW','Fuera de la ventana de 24 horas de WhatsApp: solo se puede enviar una plantilla aprobada.');
   let url;try{url=new URL(link)}catch{throw error('CHANNEL_WA_UNSUPPORTED','Pega un enlace HTTPS público del adjunto.')}
   if(url.protocol!=='https:')throw error('CHANNEL_WA_UNSUPPORTED','Pega un enlace HTTPS público del adjunto.');
   const cfg=await store.config(bot,'whatsapp_official'),creds=waCreds(bot,cfg);
   if(!await store.setThread(bot,id,{manual:true},actor))throw error('CHANNEL_INACTIVE','No se pudo activar la atención humana.');
   const wamid=await wa.sendMedia(creds,thread.peer,{type,link:url.toString(),caption});
   await store.manualMessage(bot,id,'whatsapp:'+wamid,'['+type+']'+(caption?' '+caption:''));
   void waStatus(bot,{lastOkAt:new Date().toISOString(),lastError:null});
   return true;
  },
  // Scheduled sends (#88) and owner alerts (#89, same queue) for an
  // official bot. Inside the window: free text. Outside: the default
  // template with the text as {{1}}, or a visible WA_OFFICIAL_WINDOW
  // failure on the scheduled row, never a silent drop.
  async sendScheduledOfficial(row){
   const bot=String(row.bot_id);
   const cfg=await store.config(bot,'whatsapp_official');
   if(!cfg?.enabled||!cfg.allowed)throw error('inactive','Canal o suscripción inactivos.');
   const creds=waCreds(bot,cfg);
   const peer=normalizeWhatsappPhone(row.phone||String(row.contact||'').split('@')[0]);
   if(!peer)throw error('invalid_message','Número destinatario inválido.');
   const thread=await store.threadByPeer?.(bot,'whatsapp_official',peer).catch(()=>null);
   try{
    let wamid,body=row.body;
    if(whatsappWindowOpen(thread?.last_inbound_at)){
     wamid=await wa.sendText(creds,peer,row.body);
    }else if(creds.templateName){
     wamid=await wa.sendTemplate(creds,peer,{name:creds.templateName,
      lang:creds.templateLang||'es',params:[String(row.body).slice(0,1024)]});
     body='[Plantilla '+creds.templateName+'] '+row.body;
    }else{
     throw error('WA_OFFICIAL_WINDOW','Fuera de la ventana de 24 horas y sin plantilla por defecto configurada en Canales.');
    }
    void waStatus(bot,{lastOkAt:new Date().toISOString(),lastError:null});
    // Keep the conversation visible in the multichannel inbox.
    const ensured=await store.ensureThread?.(bot,'whatsapp_official',peer,'+'+peer).catch(()=>null);
    if(ensured?.id)await store.manualMessage(bot,ensured.id,'whatsapp:'+wamid,body,'rule').catch(()=>{});
    return wamid;
   }catch(e){
    void waStatus(bot,{lastErrorAt:new Date().toISOString(),lastError:String(e?.code||'CHANNEL_WA_HTTP')});
    throw e;
   }
  },
  // CRM/management API send (Zarko) for an official bot: same payload
  // contract as Baileys sendApi, routed through Graph API with this
  // bot's sealed credentials. Inside the 24 h window free send;
  // outside, text goes through the default template or fails with
  // WA_OFFICIAL_WINDOW, other types fail with that same explicit
  // error. Never claims sent without a wamid from Meta. The outgoing
  // row lands in the multichannel inbox (source 'api') so webhook
  // statuses update it and no duplicate contact is created.
  async sendApiOfficial(bot,fields={}){
   bot=String(bot);
   const cfg=await store.config(bot,'whatsapp_official');
   if(!cfg?.enabled||!cfg.allowed)throw error('CHANNEL_INACTIVE','Canal o suscripción inactivos.');
   const creds=waCreds(bot,cfg);
   const peer=normalizeWhatsappPhone(fields.to);
   if(!peer)throw error('CHANNEL_WA_UNDELIVERABLE','Número destinatario inválido: debe llevar código de país.');
   const type=fields.type||'text';
   const thread=await store.threadByPeer?.(bot,'whatsapp_official',peer).catch(()=>null);
   const inWindow=whatsappWindowOpen(thread?.last_inbound_at);
   const findTarget=async externalId=>{
    const raw=String(externalId||'').replace(/^whatsapp:/,'');
    if(!raw||!store.messageByExternal)return null;
    const found=await store.messageByExternal(bot,'whatsapp_official',peer,'whatsapp:'+raw).catch(()=>null);
    return found?raw:null;
   };
   try{
    if(type==='reaction'){
     const target=await findTarget(fields.target_message_id);
     if(!target)throw error('target_message_not_found','El mensaje destino no existe en esta instancia y conversación.');
     const wamid=await wa.sendReaction(creds,peer,target,fields.reaction||'');
     void waStatus(bot,{lastOkAt:new Date().toISOString(),lastError:null});
     return {id:target,created_at:new Date().toISOString(),reaction_wamid:wamid};
    }
    let contextId=null;
    if(fields.quoted_message_id){
     contextId=await findTarget(fields.quoted_message_id);
     if(!contextId)throw error('quoted_message_not_found','El mensaje citado no existe en esta instancia y conversación.');
    }
    if(fields.pause_ai){
     const ensured=await store.ensureThread?.(bot,'whatsapp_official',peer,'+'+peer).catch(()=>null);
     if(ensured?.id)await store.setThread(bot,ensured.id,{manual:true},'api:pause_ai').catch(()=>{});
    }
    let wamid,body,templateUsed=null;
    if(type==='text'){
     const text=String(fields.text||'');
     if(!text.trim())throw error('invalid_message','Mensaje de texto vacío.');
     if(inWindow){wamid=await wa.sendText(creds,peer,text.slice(0,4096),contextId);body=text.slice(0,4000)}
     else if(creds.templateName&&!contextId){
      wamid=await wa.sendTemplate(creds,peer,{name:creds.templateName,
       lang:creds.templateLang||'es',params:[text.slice(0,1024)]});
      templateUsed=creds.templateName;body='[Plantilla '+templateUsed+'] '+text.slice(0,3500);
     }else throw error('WA_OFFICIAL_WINDOW','Fuera de la ventana de 24 horas y sin plantilla por defecto configurada en Canales: Meta solo acepta una plantilla aprobada.');
    }else if(['image','video','document','audio','sticker'].includes(type)){
     if(!inWindow)throw error('WA_OFFICIAL_WINDOW','Fuera de la ventana de 24 horas: Meta solo acepta una plantilla aprobada, no adjuntos libres.');
     wamid=await wa.sendMedia(creds,peer,{type,link:fields.media_url,
      caption:fields.caption||'',filename:fields.filename||null,contextId});
     body=fields.caption||'['+type+']';
    }else if(type==='location'){
     if(!inWindow)throw error('WA_OFFICIAL_WINDOW','Fuera de la ventana de 24 horas: Meta solo acepta una plantilla aprobada, no ubicaciones libres.');
     wamid=await wa.sendLocation(creds,peer,fields.location||{},contextId);
     body='[Ubicación]'+(fields.location?.name?' '+fields.location.name:'')
      +' ('+fields.location?.latitude+','+fields.location?.longitude+')';
    }else if(type==='contact'){
     if(!inWindow)throw error('WA_OFFICIAL_WINDOW','Fuera de la ventana de 24 horas: Meta solo acepta una plantilla aprobada, no contactos libres.');
     const card=fields.contact_card||{};
     wamid=await wa.sendContact(creds,peer,{name:card.name||'',phone:card.phone||''},contextId);
     body='[Contacto] '+(card.name||card.phone||'');
    }else throw error('CHANNEL_WA_UNSUPPORTED','Tipo de mensaje no admitido por la API oficial: '+type+'.');
    void waStatus(bot,{lastOkAt:new Date().toISOString(),lastError:null});
    const ensured=await store.ensureThread?.(bot,'whatsapp_official',peer,'+'+peer).catch(()=>null);
    if(ensured?.id)await store.manualMessage(bot,ensured.id,'whatsapp:'+wamid,String(body).slice(0,4000),'api').catch(()=>{});
    return {id:wamid,created_at:new Date().toISOString(),
     ...(templateUsed?{template:templateUsed}:{})};
   }catch(e){
    if(e?.code&&String(e.code).startsWith('CHANNEL_WA'))
     void waStatus(bot,{lastErrorAt:new Date().toISOString(),lastError:String(e.code)});
    throw e;
   }
  },
  async pause(bot,kind,actor){if(!channelKinds.includes(kind)||!await store.disable(bot,kind,actor))throw error('CHANNEL_INACTIVE','Canal no disponible.')},
  async receiveWeb(cfg,token,external,body){
   if(!visitorToken(token)||typeof external!=='string'||!/^[a-zA-Z0-9_-]{12,80}$/.test(external))throw error('CHANNEL_MESSAGE','Sesión o identificador inválidos.');
   return store.receive({bot:String(cfg.bot_id),kind:'webchat',key:cfg.public_key,peer:digest(token),name:'Visitante web',external,body:channelMessage(body)});
  },
  visitorMessages:(cfg,token)=>visitorToken(token)?store.visitorMessages(String(cfg.bot_id),digest(token)).then(rows=>rows.map(visitorMessage)):Promise.resolve([]),
  async receiveTelegram(cfg,header,update){
   if(!verifyWebhook(cfg,header))throw error('CHANNEL_FORBIDDEN','Webhook no autorizado.');
   const message=telegramIncoming(update);if(!message)return {status:'ignored'};
   return store.receive({bot:String(cfg.bot_id),kind:'telegram',key:cfg.public_key,webhookHash:cfg.webhook_hash,...message});
  },
  operatorThreads:async(bot,actor,kind)=>enrichInstagramNames(bot,await store.operatorThreads(bot,actor,kind)),
  operatorRead:(bot,id,actor,through,kind)=>store.operatorRead(bot,id,actor,through,kind),
  threads:async(bot,kind)=>enrichInstagramNames(bot,await store.threads(bot,kind)),thread:(bot,id)=>validThread(bot,id),history:(bot,id)=>store.history(bot,id),
  async mode(bot,id,manual,actor){await validThread(bot,id);if(!await store.setThread(bot,id,{manual:!!manual},actor))throw error('CHANNEL_INACTIVE','No se pudo cambiar el modo de atención.')},
  async stage(bot,id,stage,actor){await validThread(bot,id);if(!flowStages.includes(stage)||!await store.setThread(bot,id,{stage},actor))throw error('CHANNEL_MESSAGE','Etapa comercial inválida.')},
  async send(bot,id,body,actor){const text=channelMessage(body),thread=await validThread(bot,id);if(!thread.enabled||!thread.allowed)throw error('CHANNEL_INACTIVE','Canal o suscripción inactivos.');if(!await store.setThread(bot,id,{manual:true},actor))throw error('CHANNEL_INACTIVE','No se pudo activar la atención humana.');const external=await deliver(bot,thread,text,'manual');await store.manualMessage(bot,id,external,text);return true},
  async notifyBooking(bot,id,text){
   const thread=await validThread(bot,id);
   const external=await deliver(bot,thread,text,'bot');
   await store.manualMessage(bot,id,external,text,'rule');
  },
  async tick(){
   if(Date.now()-lastTokenSweep>10*60*1000){
    lastTokenSweep=Date.now();
    // Unified Login has no refresh grant: an expired token disables the
    // channel visibly instead of failing silently on the next reply.
    await store.expireInstagramTokens?.().catch(()=>{});
   }
   if(ticking||active>=4)return;ticking=true;
   try{await store.expireClaims();if(Date.now()-lastResumeScan>55000){lastResumeScan=Date.now();await store.whatsappResumeCandidates?.(5).catch(()=>null)}const jobs=await store.claim(4-active);for(const j of jobs){active++;void processClaim(j).finally(()=>active--).catch(()=>{})}}finally{ticking=false}
  }
 };
}

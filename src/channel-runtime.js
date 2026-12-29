import {labeledReply,visitorMessage} from './reply-label.js';
import {randomBytes,createHash,createHmac,timingSafeEqual} from 'node:crypto';
import {vault} from './multibot.js';
import {tenantTextReply} from './tenant-reply.js';
import {flowStages} from './visual-flow.js';
import {sleep} from './rate-guard.js';
import {createInstagramClient,instagramAuthorizeUrl,instagramEvents,instagramScopes,instagramWindowOpen,metaConfig,parseSignedRequest,verifyMetaSignature} from './instagram-client.js';

const error=(code,message)=>Object.assign(Error(message),{code});
export const channelKinds=['telegram','webchat','instagram'];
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
export function createChannels({db,store=db.channels,studio,key,baseUrl='',telegram=createTelegramClient(),meta=metaConfig(process.env),instagram=null,warn=console.warn}){
 const origin=channelBaseUrl(baseUrl),keyReady=/^[a-f0-9]{64}$/i.test(key||''),configuring=new Set();let active=0,ticking=false,lastTokenSweep=0;
 const ig=instagram||createInstagramClient(meta);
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
  if(!keyReady||!cfg.secret_cipher)throw error('CHANNEL_KEY','Falta configurar la credencial de Telegram.');
  let token;try{token=vault(key,bot).open(cfg.secret_cipher,'channel:telegram:token')}catch{throw error('CHANNEL_KEY','No se pudo recuperar la credencial. Vuelve a conectar Telegram.')}
  const sent=await telegram(token,'sendMessage',{chat_id:thread.peer,text:labeledReply(body,source)});
  if(!Number.isSafeInteger(sent?.message_id)||sent.message_id<1)throw error('CHANNEL_TELEGRAM_HTTP','Telegram no confirmó el envío.');
  return 'telegram:'+sent.message_id;
 }
 async function processClaim(job){
  try{
   const cfg=await db.runtimeConfig(job.bot_id),thread=await store.thread(job.bot_id,job.thread_id);
   if(!thread?.enabled||!thread.allowed||!cfg?.ai_enabled)return await store.finish(job.id,!cfg?.ai_enabled?'bot_disabled':'inactive');
   if(thread.manual)return await store.finish(job.id,'manual');
   if(job.kind==='instagram'&&!instagramWindowOpen(thread.last_inbound_at))return await store.finish(job.id,'inactive');
   const history=await store.history(job.bot_id,job.thread_id,job.id);
   const adapter={tenantRules:id=>db.tenantRules(id),tenantKnowledge:id=>db.tenantKnowledge(id),runtimeReserve:id=>store.reserve(id,job.kind),visualFlowContactStage:async()=>thread.stage,dataSourceContext:(botId,body,history)=>db.dataSourceContext?db.dataSourceContext(botId,body,history):''};
   const result=await db.bookingReply?.(job.bot_id,job.kind+':'+job.thread_id,job.body)??await tenantTextReply({db:adapter,id:job.bot_id,cfg:{...cfg,channel:job.kind},body:job.body,history,studio,kind:job.kind,contact:job.thread_id});
   if(!result.answer)return await store.finish(job.id,result.status,result.source);
   const fresh=await store.thread(job.bot_id,job.thread_id),latest=await db.runtimeConfig(job.bot_id);
   if(!fresh?.enabled||!fresh.allowed||fresh.manual||!latest?.ai_enabled||latest.prompt!==cfg.prompt||JSON.stringify(latest.visual_flow)!==JSON.stringify(cfg.visual_flow)||fresh.stage!==thread.stage)return await store.finish(job.id,'skipped',result.source);
   const text=channelMessage(result.answer),external=await deliver(job.bot_id,fresh,text,'bot');
   await store.finish(job.id,'sent',result.source,text,external);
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
   try{await store.expireClaims();const jobs=await store.claim(4-active);for(const j of jobs){active++;void processClaim(j).finally(()=>active--).catch(()=>{})}}finally{ticking=false}
  }
 };
}

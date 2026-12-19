import {labeledReply,visitorMessage} from './reply-label.js';
import {randomBytes,createHash,timingSafeEqual} from 'node:crypto';
import {vault} from './multibot.js';
import {tenantTextReply} from './tenant-reply.js';
import {flowStages} from './visual-flow.js';
import {sleep} from './rate-guard.js';

const error=(code,message)=>Object.assign(Error(message),{code});
export const channelKinds=['telegram','webchat'];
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
export function createChannels({db,store=db.channels,studio,key,baseUrl='',telegram=createTelegramClient(),warn=console.warn}){
 const origin=channelBaseUrl(baseUrl),keyReady=/^[a-f0-9]{64}$/i.test(key||''),configuring=new Set();let active=0,ticking=false;
 const webhookUrl=k=>origin+'/channels/telegram/'+k;
 const validThread=async(bot,id)=>{if(!channelId(String(id)))throw error('CHANNEL_THREAD','Conversación inválida.');const thread=await store.thread(bot,id);if(!thread)throw error('CHANNEL_THREAD','Conversación no disponible.');return thread};
 async function deliver(bot,thread,body,source){
  const cfg=await store.config(bot,thread.kind);if(!cfg?.enabled||!cfg.allowed)throw error('CHANNEL_INACTIVE','Canal o suscripción inactivos.');
  if(thread.kind==='webchat')return 'web:'+random(16);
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
   const history=await store.history(job.bot_id,job.thread_id,job.id);
   const adapter={tenantRules:id=>db.tenantRules(id),tenantKnowledge:id=>db.tenantKnowledge(id),runtimeReserve:id=>store.reserve(id,job.kind),visualFlowContactStage:async()=>thread.stage};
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
  ready:()=>true,telegramReady:()=>keyReady&&!!origin,origin,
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
  operatorThreads:(bot,actor,kind)=>store.operatorThreads(bot,actor,kind),
  operatorRead:(bot,id,actor,through,kind)=>store.operatorRead(bot,id,actor,through,kind),
  threads:(bot,kind)=>store.threads(bot,kind),thread:(bot,id)=>validThread(bot,id),history:(bot,id)=>store.history(bot,id),
  async mode(bot,id,manual,actor){await validThread(bot,id);if(!await store.setThread(bot,id,{manual:!!manual},actor))throw error('CHANNEL_INACTIVE','No se pudo cambiar el modo de atención.')},
  async stage(bot,id,stage,actor){await validThread(bot,id);if(!flowStages.includes(stage)||!await store.setThread(bot,id,{stage},actor))throw error('CHANNEL_MESSAGE','Etapa comercial inválida.')},
  async send(bot,id,body,actor){const text=channelMessage(body),thread=await validThread(bot,id);if(!thread.enabled||!thread.allowed)throw error('CHANNEL_INACTIVE','Canal o suscripción inactivos.');if(!await store.setThread(bot,id,{manual:true},actor))throw error('CHANNEL_INACTIVE','No se pudo activar la atención humana.');const external=await deliver(bot,thread,text,'manual');await store.manualMessage(bot,id,external,text);return true},
  async notifyBooking(bot,id,text){
   const thread=await validThread(bot,id);
   const external=await deliver(bot,thread,text,'bot');
   await store.manualMessage(bot,id,external,text,'rule');
  },
  async tick(){
   if(ticking||active>=4)return;ticking=true;
   try{await store.expireClaims();const jobs=await store.claim(4-active);for(const j of jobs){active++;void processClaim(j).finally(()=>active--).catch(()=>{})}}finally{ticking=false}
  }
 };
}

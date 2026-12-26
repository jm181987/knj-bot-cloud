import {connectedLink,revokeLink} from './pair-link.js';
import {labeledReply} from './reply-label.js';
import {documentAnalysisAllowed,documentFailureMessage} from './document-analysis.js';
import {createProfilePhotos} from './profile-photos.js';
import {prepareChatAttachment,archiveMediaInfo,attachmentLimit,verifySentAudio} from './chat-attachments.js';
import {runtimeCapacity} from './runtime-capacity.js';
import {createBatcher,enhancementSettings,historyMessagesSetting,optedOut,memoryReference,voiceReplyPayload} from './conversation-enhancements.js';
import {startTyping} from './typing-presence.js';
import {mediaInfo,analyzeTenantMedia,createMediaLimiter} from './tenant-media.js';
import {hasMedia,downloadBounded} from './media.js';
import {tenantTextReply} from './tenant-reply.js';
import {sendOwnerAlert,interestedRuleMet,stripInterestedMarker,isOwnerAlertContact,ownerAlertConfig,ownerAlertTestText} from './owner-alerts.js';
import {tenantPrompt} from './tenant-identity.js';
import {PROMPT_MAX_LENGTH} from './prompt-limit.js';
import {aiInput,matchRule} from './tenant-workspace.js';
import {contactNames,incomingNames,incomingContactName} from './tenant-names.js';
import {messageIdentity,contactIdentityFields,pairFrom,canonicalJid} from './identity.js';
import {senderIdentityFields} from './messaging-webhook.js';
import {activeRoutingAreas,detectAreaRouting,ensureAreaTransferReply,matchActiveArea,resolveReplyRouting} from './area-routing.js';
import {messageText,validContact} from './customer-inbox.js';
import {AI_REACTIVATION_REASONS,pendingBody,selectPendingBatch} from './ai-reactivation.js';
import {reactionChange,reactionTimestamp} from './wa-reactions.js';
import {extractQuotedReply} from './wa-quotes.js';
import {extractWaContent} from './wa-content.js';
import {waTimestamp,plainText,canEditText,editFromUpdate,editFromUpsert} from './wa-edits.js';
import {canRevoke,revokeFromUpdate,revokeFromUpsert} from './wa-revocations.js';
import {forwardDescriptor,forwardCaption,kindOfPayload} from './wa-forward.js';
import {createCipheriv,createDecipheriv,randomBytes,randomUUID,hkdfSync} from 'node:crypto';
import {outboundRetryDelayMs} from './outbound-queue.js';
export function vault(raw,id){if(!/^[a-f0-9]{64}$/i.test(raw||''))throw Error('MASTER_ENCRYPTION_KEY required');const key=Buffer.from(hkdfSync('sha256',Buffer.from(raw,'hex'),Buffer.from('knj-multibot-v1'),Buffer.from(String(id)),32));return {seal(value,label){const iv=randomBytes(12),c=createCipheriv('aes-256-gcm',key,iv);c.setAAD(Buffer.from(label));return [iv,Buffer.concat([c.update(JSON.stringify(value)),c.final()]),c.getAuthTag()].map(x=>x.toString('base64')).join('.')},open(value,label){const [iv,body,tag]=value.split('.').map(x=>Buffer.from(x,'base64'));const d=createDecipheriv('aes-256-gcm',key,iv);d.setAAD(Buffer.from(label));d.setAuthTag(tag);return JSON.parse(Buffer.concat([d.update(body),d.final()]).toString())}}}
export function createAuthStore(db,id,lib,crypto){const {BufferJSON,initAuthCreds,proto}={...lib.default,...lib};if(!BufferJSON||!initAuthCreds)throw Error('Baileys auth exports unavailable');const encode=(v,label)=>crypto.seal(JSON.stringify(v,BufferJSON.replacer),label),decode=(v,label)=>JSON.parse(crypto.open(v,label),BufferJSON.reviver);return async()=>{const saved=await db.runtimeSecret(id,'creds'),creds=saved?decode(saved,'creds'):initAuthCreds();return {state:{creds,keys:{async get(type,ids){const result={};for(const key of ids){const label='key:'+JSON.stringify([type,key]),v=await db.runtimeSecret(id,label);if(v){let value=decode(v,label);if(type==='app-state-sync-key')value=(proto.Message.AppStateSyncKeyData.create||proto.Message.AppStateSyncKeyData.fromObject).call(proto.Message.AppStateSyncKeyData,value);result[key]=value}}return result},async set(data){const changes=[];for(const [type,entries] of Object.entries(data))for(const [key,value] of Object.entries(entries)){const label='key:'+JSON.stringify([type,key]);changes.push({label,value:value==null?null:encode(value,label)})}await db.runtimeSecrets(id,changes)}}},saveCreds:()=>db.runtimeSecrets(id,[{label:'creds',value:encode(creds,'creds')}])}}}
// Both text and media replies use the same tenant-scoped history and native WhatsApp quote.
function quotedMessage(runtime,contact,messages,quoteId){
 if(quoteId===null||quoteId===undefined||quoteId==='')return undefined;
 const target=messages.find(m=>String(m.id)===String(quoteId));
 if(!target||!target.external_id||target.wa_revoked_at)throw Error('invalid_chat');
 const cached=runtime.quoteCache?.get(contact+'|'+target.external_id);
 if(cached)return cached;
 if(target.attachment_name||/^\[/.test(target.body)||typeof target.body!=='string')throw Error('quote_unavailable');
 return {key:{remoteJid:contact,id:target.external_id,fromMe:target.direction==='out'},message:{conversation:target.body}};
}
// API variant: quoted/target addressed by external (WhatsApp) id, as the
// CRM knows it. Same quotability rule as the inbox: cached original, or
// plain text we can reconstruct; media without cache -> quote_unavailable.
function quotedByExternal(runtime,contacts,messages,external){
 const target=messages.find(m=>String(m.external_id)===String(external));
 if(!target||target.wa_revoked_at)throw Error('quoted_message_not_found');
 for(const contact of contacts){
  const cached=runtime.quoteCache?.get(contact+'|'+target.external_id);
  if(cached)return {quoted:cached,target};
 }
 if(target.attachment_name||target.wa_type&&target.wa_type!=='text'||/^\[/.test(target.body||'')||typeof target.body!=='string')
  throw Error('quote_unavailable');
 return {quoted:{key:{remoteJid:contacts[0],id:target.external_id,fromMe:target.direction==='out'},
   message:{conversation:target.body}},target};
}
export const whatsappSendLimits=Object.freeze({minIntervalMs:1000,maxQueuePerInstance:20});
export function createMultiBot({db,key,sharedAI,load=()=>import('@whiskeysockets/baileys'),max=10,notifyConnection,now=Date.now,random=Math.random,onMessage,sendIntervalMs=whatsappSendLimits.minIntervalMs}){max=runtimeCapacity(max);const live=new Map(),closing=new Map(),actions=new Set(),mediaLimit=createMediaLimiter(),archiveLimit=createMediaLimiter(2,12),profilePhotos=createProfilePhotos();let ticking=false;const notify=(row,status,code)=>{if(notifyConnection)void Promise.resolve().then(()=>notifyConnection({...row,status,code})).catch(()=>console.warn('Runtime connection notification failed',String(row.id)))};const ready=()=>/^[a-f0-9]{64}$/i.test(key||'');
// Messaging API webhook hook: fire-and-forget, never blocks the bot flow.
const emitMessage=(id,event,message)=>{try{void Promise.resolve(onMessage?.(String(id),event,message)).catch(()=>{})}catch{}};
// Per-instance WhatsApp send pacer. Bot replies were already serialized
// per bot (r.tail), but API/panel/attachment sends bypassed that queue:
// a CRM at its 600/min company quota could push 10 msg/s through ONE
// WhatsApp number, exactly the pattern that gets numbers rate-limited or
// banned. Every message send (bot, booking, human panel/API, forward,
// attachment, followup) now starts at most once per sendIntervalMs per
// instance (60/min), through a bounded priority queue (bot replies jump
// queued human sends, followups go last). A full queue rejects with
// 'busy' + retryAfterSeconds (management API maps it to 429) instead of
// queueing unboundedly. Sends are never retried here: a failed
// sendMessage may or may not have been delivered.
const paceSend=(r,priority,fn)=>{
 if(!r.sendQueue){r.sendQueue=[];r.sendActive=false;r.sendLastAt=0;r.sendSeq=0}
 if(r.sendQueue.length>=whatsappSendLimits.maxQueuePerInstance)
  return Promise.reject(Object.assign(Error('busy'),
   {retryAfterSeconds:Math.max(1,Math.ceil((r.sendQueue.length+1)*sendIntervalMs/1000))}));
 return new Promise((resolve,reject)=>{
  r.sendQueue.push({priority,seq:r.sendSeq++,fn,resolve,reject});
  const pump=async()=>{
   if(r.sendActive)return;r.sendActive=true;
   try{
    while(r.sendQueue.length){
     r.sendQueue.sort((a,b)=>a.priority-b.priority||a.seq-b.seq);
     const job=r.sendQueue.shift();
     const waitMs=r.sendLastAt+sendIntervalMs-now();
     if(waitMs>0)await new Promise(done=>setTimeout(done,waitMs));
     r.sendLastAt=now();
     try{job.resolve(await job.fn())}catch(e){job.reject(e)}
    }
   }finally{r.sendActive=false}
  };
  void pump();
 });
};
// Outgoing webhook (message.sent, opt-in per webhook config): lets an external
// CRM see bot/human replies live and store them idempotently by message id.
// Fire-and-forget like message.received; history GETs reconcile any loss.
const emitSent=async(id,contact,{external,body,type='text',origin,media=null,identity=null,name=null,routing=null,extra=null})=>{
 try{
  let lid=identity?.lid||null,jid=identity?.jid||null;
  if((!lid||!jid)&&db.runtimeContactAlias){const alias=await db.runtimeContactAlias(id,contact).catch(()=>null);lid=lid||alias?.lid||null;jid=jid||alias?.pn||null}
  if(!name&&db.tenantContactName)name=await db.tenantContactName(id,contact).catch(()=> '');
  emitMessage(id,'message.sent',{id:external,...contactIdentityFields(contact,jid,lid),contact_name:name||null,...senderIdentityFields({direction:'out',origin,contact_name:name||null}),body,routing:routing||null,type,media,...(extra||{}),status:'sent',created_at:new Date().toISOString()});
 }catch{}
};

// --- Persistent outbound queue: manual panel + API plain text only ---
// The intent (with a pre-generated WhatsApp message id) is recorded in
// Postgres before the first attempt; see outbound-queue.js for the
// exact guarantee. Once the intent is recorded the caller is acked with
// that stable id even if the attempt outcome is uncertain, so a caller
// retry cannot create a second, differently-keyed message: the queue
// owns delivery from there (tick/reconnect retries, same WhatsApp id).
// DB doubles without the queue methods keep the direct-send path.
const outboundInFlight=new Set();
const outboundReady=()=>typeof db.outboundEnqueue==='function'
 &&typeof db.outboundClaim==='function'&&typeof db.outboundConfirm==='function'
 &&typeof db.outboundUnknown==='function';
const attemptOutbound=async(id,r,row)=>{
 if(outboundInFlight.has(String(row.id)))return 'in_flight';
 outboundInFlight.add(String(row.id));
 try{
  return await paceSend(r,1,async()=>{
   const claimed=await db.outboundClaim(id,row.id);
   if(!claimed)return 'skipped';
   let sent;
   try{
    sent=await r.socket.sendMessage(claimed.contact,{text:claimed.body},
     {messageId:claimed.wa_message_id});
    if(!sent?.key?.id)throw Object.assign(Error('send_unconfirmed'),{code:'send_unconfirmed'});
   }catch(e){
    await db.outboundUnknown(id,claimed.id,e?.code||e?.name||'send_failed',
     outboundRetryDelayMs(claimed.attempts)).catch(()=>{});
    console.warn('Outbound queued send uncertain; retry keeps same WhatsApp id',String(id),String(claimed.id));
    return 'unknown';
   }
   const external=sent.key.id;
   try{await db.outboundConfirm(id,claimed.id,external)}
   catch(e){
    // Delivered, but the confirmation write was lost: park as unknown.
    // The retry reuses the same WhatsApp id instead of a fresh message.
    await db.outboundUnknown(id,claimed.id,'confirm_failed',
     outboundRetryDelayMs(claimed.attempts)).catch(()=>{});
    console.error('Outbound confirm failed after send',String(id),String(claimed.id));
    return 'unknown';
   }
   try{
    await db.runtimeMessage(id,claimed.contact,external,'out',claimed.history_body,false,'human');
    void emitSent(id,claimed.contact,{external,body:claimed.history_body,origin:'human'});
    await stampText(id,claimed.contact,external,waTimestamp(sent?.messageTimestamp)??Date.now());
    await stampSentForward(id,claimed.contact,sent,'text');
   }catch(e){
    // Already confirmed in the queue: never throw (a caller retry would
    // duplicate) and never resend. The outgoing echo can refill history.
    console.error('Outbound history write failed after confirmed send',String(id),e?.code||e?.name);
   }
   return 'confirmed';
  });
 }catch(e){
  // Pace queue full or claim DB error: the row stays pending/unknown
  // and the tick retries it; the intent is already durable.
  console.warn('Outbound attempt deferred',String(id),String(row.id),
   e?.message==='busy'?'busy':(e?.code||e?.name||'unknown'));
  return 'deferred';
 }finally{outboundInFlight.delete(String(row.id))}
};
const enqueueOutbound=async(id,r,{contact,body,historyBody,source})=>{
 const row=await db.outboundEnqueue(id,{key:randomUUID(),
  waId:'3EB0'+randomBytes(18).toString('hex').toUpperCase(),
  contact,body,historyBody,source});
 if(!row)throw Object.assign(Error('busy'),{retryAfterSeconds:30});
 if(row.status!=='confirmed')await attemptOutbound(id,r,row);
 return row;
};
// Retry due rows on tick/reconnect (a fresh runtime scans on its first
// tick, <=10s after connecting). The due query is indexed and bounded;
// runs even when the bot AI is disabled.
const drainOutbound=async(id,r)=>{
 if(!outboundReady()||typeof db.outboundDue!=='function')return;
 for(const row of await db.outboundDue(id,3)){
  if(r.stopped||r.status!=='connected'||live.get(String(id))!==r)return;
  if(!await db.runtimeAllowed(id))return;
  await attemptOutbound(id,r,row);
 }
};

// AI pause is checked under both identities: pausing by phone must stop a
// chat addressed by LID (and vice versa) even before the alias row exists.
 // Aviso al dueño por WhatsApp (regla de interesado): sale desde el propio
 // número del bot, una vez por conversación y regla en el enfriamiento,
 // registrado en knj_owner_alerts. El chat del dueño queda en manual para
 // que su respuesta al aviso no la atienda la IA ni dispare la regla.
 const notifyOwnerInterested=async(id,r,cfg,contact,message,contactName='')=>{
  if(!db.ownerAlertClaim)return;
  const link='https://bots.knjpro.site/customer-inbox?bot='+encodeURIComponent(id)+'&contact='+encodeURIComponent(contact);
  // Entrega confiable: el aviso entra como envío programado inmediato
  // en la cola persistente (reintentos acotados si el bot está
  // desconectado, estado visible en «Envíos programados»). Sin esa
  // cola (dobles de test) cae al envío directo de antes.
  const queued=typeof db.scheduledCreate==='function';
  const result=await sendOwnerAlert({settings:cfg?.conversation_settings,contact,contactName,botName:cfg?.name||'',message,link,queued,
   claim:({contact:c,rule,cooldownHours})=>db.ownerAlertClaim(id,c,rule,cooldownHours),
   send:async(ownerJid,text)=>{
    await db.runtimeSetManual?.(id,ownerJid,true).catch(()=>{});
    if(queued){
     const row=await db.scheduledCreate({botId:id,phone:'+'+ownerJid.split('@')[0],jid:ownerJid,body:text,sendAt:new Date(),createdBy:'owner-alert'});
     if(!row)throw Object.assign(Error('owner_alert_queue_full'),{code:'owner_alert_queue_full'});
     return;
    }
    const sent=await paceSend(r,2,()=>r.socket.sendMessage(ownerJid,{text}));
    await db.runtimeMessage(id,ownerJid,sent?.key?.id||randomBytes(16).toString('hex'),'out',text,false,'bot').catch(()=>{});
   },
   record:(claimId,status,reason)=>db.ownerAlertResult(id,claimId,status,reason)});
  if(result.status==='failed')console.error('Owner alert failed',String(id),result.reason||'unknown');
  else if(result.status==='sent'||result.status==='queued')console.log('Owner alert',result.status,String(id));
 };
const isManual=async(id,contact,identity)=>{
 if(await db.runtimeManual(id,contact))return true;
 for(const alt of [identity?.jid,identity?.lid])if(alt&&alt!==contact&&await db.runtimeManual(id,alt))return true;
 return false;
};
// Followup candidates carry only the stored contact key; resolve its alias
// counterpart so a pause taken by phone also blocks an LID-addressed chat.
const isManualByAlias=async(id,contact)=>{
 if(await db.runtimeManual(id,contact))return true;
 const alias=db.runtimeContactAlias?await db.runtimeContactAlias(id,contact).catch(()=>null):null;
 for(const alt of [alias?.pn,alias?.lid])if(alt&&alt!==contact&&await db.runtimeManual(id,alt))return true;
 return false;
};
 // --- AI reactivation (global rule) -------------------------------------
 // Reactivating a conversation answers the customer's pending message, not
 // only the next one, and may then transfer to the same or another ACTIVE
 // area created for this bot/company (>=65%, naming the CRM-informed agent;
 // area validity/agent naming are enforced by area-routing via
 // tenantTextReply + the pre-send re-check below). The pending batch is
 // claimed atomically in the DB (reply_status -> 'queued'), so an agent
 // reactivating in the CRM, the CRM 10-minute timer calling the resume
 // endpoint, the operator panel and this engine's own 10-minute tick scan
 // can race each other and still answer exactly once. No pending batch
 // (already answered by human/bot, or nothing waiting) sends nothing.
 const resumeLocks=new Map();
 const resumeIdentity=async(id,contact)=>{
  const alias=db.runtimeContactAlias?await db.runtimeContactAlias(id,contact).catch(()=>null):null;
  const jid=contact.endsWith('@s.whatsapp.net')?contact:(alias?.pn||null);
  const lid=contact.endsWith('@lid')?contact:(alias?.lid||null);
  return {jid,lid,contacts:[...new Set([contact,jid,lid].filter(Boolean))]};
 };
 const claimPending=async(id,contacts,includeErrors)=>{
  if(db.runtimeClaimPendingReply)return db.runtimeClaimPendingReply(id,contacts,{includeErrors});
  // Fallback for DB doubles without the atomic claim: select the same
  // pending batch from merged history and mark it queued. The in-process
  // resume lock still serializes callers in this process.
  const rows=[];
  for(const contact of contacts)rows.push(...await db.runtimeChat(id,contact));
  const batch=selectPendingBatch(rows,{includeErrors});
  for(const row of batch)await db.runtimeReplyResult?.(id,row.external_id,'queued');
  return batch;
 };
 const answerClaimed=async(id,r,{destination,identity,contacts,batch,reason})=>{
  const markAll=async(status,source=null,promptAt=null)=>{
   for(const row of batch)await db.runtimeReplyResult?.(id,row.external_id,status,source,promptAt).catch(()=>{});
  };
  let stopTyping=()=>{};
  try{
   if(r.stopped||live.get(String(id))!==r){await markAll('disconnected');return {status:'disconnected',answered:false,reason}}
   if(!await db.runtimeAllowed(id)){await markAll('subscription');return {status:'inactive',answered:false,reason}}
   if(await isManual(id,destination,identity)){await markAll('manual');return {status:'still_paused',answered:false,reason}}
   const cfg=await db.runtimeConfig(id);
   if(!cfg?.ai_enabled){await markAll('bot_disabled');return {status:'bot_disabled',answered:false,reason}}
   if(isOwnerAlertContact(cfg.conversation_settings,destination)){await markAll('manual');return {status:'still_paused',answered:false,reason}}
   const body=batch.map(row=>pendingBody(row)).filter(Boolean).join('\n');
   if(!body){await markAll('skipped');return {status:'no_pending',answered:false,reason}}
   if(optedOut(body)){await markAll('opted_out');return {status:'opted_out',answered:false,reason}}
   const firstId=Math.min(...batch.map(row=>Number(row.id)||Infinity));
   const seen=new Set(),history=[];
   for(const contact of contacts){
    for(const row of await db.runtimeChat(id,contact)){
     const key=row.direction+'|'+row.external_id;
     if(seen.has(key)||row.wa_revoked_at)continue;
     seen.add(key);
     if(Number.isFinite(firstId)?(Number(row.id)||0)<firstId:!batch.some(b=>b.external_id===row.external_id))history.push(row);
    }
   }
   history.sort((a,b)=>(Number(a.id)||0)-(Number(b.id)||0));
   await markAll('processing',null,cfg.prompt_updated_at);
   stopTyping=startTyping(r.socket,destination,{isActive:()=>!r.stopped});
   const result=await db.bookingReply?.(id,'whatsapp:'+destination,body)
     ??await tenantTextReply({db,id,cfg,body,history,studio:sharedAI,contact:destination,external:batch.at(-1).external_id});
   if(!result.answer){await markAll(result.status||'skipped');return {status:result.status||'skipped',answered:false,reason}}
   // Re-check pause/global/prompt after generation: a human who took over
   // (or an admin who disabled the bot) while the AI was writing must not
   // be double-answered. The batch goes back to a claimable status.
   if(r.stopped||live.get(String(id))!==r){await markAll('disconnected');return {status:'disconnected',answered:false,reason}}
   if(await isManual(id,destination,identity)){await markAll('manual');return {status:'still_paused',answered:false,reason}}
   const latest=await db.runtimeConfig(id);
   if(!latest?.ai_enabled){await markAll('bot_disabled');return {status:'bot_disabled',answered:false,reason}}
   if(latest.prompt!==cfg.prompt){await markAll('skipped');return {status:'changed',answered:false,reason}}
   if(!await db.runtimeAllowed(id)){await markAll('subscription');return {status:'inactive',answered:false,reason}}
   const agents=cfg.conversation_settings?.routing_agents;
   const areas=activeRoutingAreas(cfg.conversation_settings,agents);
   let routing=(result.routing?.human===true&&!result.routing?.area?{human:true,confidence:result.routing.confidence}:null)
     ||(result.routing?.area&&matchActiveArea(result.routing.area,areas)
     ?{...result.routing,area:matchActiveArea(result.routing.area,areas)}:null)
     ||resolveReplyRouting(result.answer,body,agents,cfg.conversation_settings);
   if(routing&&!(Number(routing.confidence)>=0.65))routing=null;
   const answer=ensureAreaTransferReply(result.answer,routing,areas);
   const pendingKind=batch.some(row=>row.attachment_kind==='audio'||row.body==='[Audio]')?'audio':'text';const payload=await voiceReplyPayload({settings:cfg.conversation_settings,kind:pendingKind,text:labeledReply(answer,'bot'),speak:sharedAI?.speak?.bind(sharedAI),bot:id,onError:e=>console.error('Speech fallback to text',id,String(e?.code||e?.name||'unknown').slice(0,80),String(e?.message||'').slice(0,200))});const sent=await paceSend(r,0,()=>r.socket.sendMessage(destination,payload));
   const sentId=sent?.key?.id||randomBytes(16).toString('hex');
   await db.runtimeMessage(id,destination,sentId,'out',answer,false,'bot');
   if(payload.audio)await stampSent(id,destination,sent?.key?.id,waTimestamp(sent?.messageTimestamp)??Date.now());else await stampText(id,destination,sent?.key?.id,waTimestamp(sent?.messageTimestamp)??Date.now());
   await stampSentForward(id,destination,sent,payload.audio?'audio':'text');
   void emitSent(id,destination,{external:sentId,body:answer,type:payload.audio?'audio':'text',media:payload.audio?{kind:'audio',mimetype:'audio/ogg',filename:null}:null,origin:'bot',identity,routing});
   await markAll('sent',result.source||'ai',cfg.prompt_updated_at);
   if(result.alert)await notifyOwnerInterested(id,r,cfg,destination,body).catch(()=>{});
   return {status:'answered',answered:true,reason,message_id:sentId,
    pending_message_ids:batch.map(row=>row.external_id),routing:routing||null};
  }catch(e){
   console.error('AI reactivation reply failed',String(id),String(e?.code||e?.name||'unknown').replace(/[^a-zA-Z0-9_]/g,'').slice(0,80));
   await markAll('error:RESUME_FAILED');
   return {status:'error',answered:false,reason};
  }finally{stopTyping()}
 };
 const resumeConversation=async(id,contact,{reason='manual',wait=true}={})=>{
  id=String(id);
  if(!AI_REACTIVATION_REASONS.includes(reason))reason='manual';
  if(!validContact(contact))return {status:'invalid_contact',answered:false,reason};
  const r=live.get(id);
  if(!r||r.stopped||r.status!=='connected'||live.get(id)!==r)
   return {status:'disconnected',answered:false,reason};
  if(!await db.runtimeAllowed(id))return {status:'inactive',answered:false,reason};
  const cfg=await db.runtimeConfig(id);
  if(!cfg?.ai_enabled)return {status:'bot_disabled',answered:false,reason};
  const identity=await resumeIdentity(id,contact);
  const lockKey=id+'|'+(identity.jid||identity.lid||contact);
  const existing=resumeLocks.get(lockKey);
  if(existing){
   // Same person (phone or LID) already reactivating: idempotent duplicate,
   // never a second answer.
   if(wait)return {...await existing,duplicate:true};
   return {status:'queued',answered:false,reason,duplicate:true};
  }
  const run=(async()=>{
   // Reactivation is the signal itself (agent, CRM timer, panel, settings):
   // clear the pause under both identities before claiming, so the
   // pre-send manual check sees the reactivated state.
   await db.runtimeSetManual(id,contact,false,null,'ai-reactivation:'+reason);
   const batch=await claimPending(id,identity.contacts,reason==='manual'||reason==='settings');
   if(!batch.length)return {result:{status:'no_pending',answered:false,reason},task:null};
   if((r.pending||0)>=20){
    for(const row of batch)await db.runtimeReplyResult?.(id,row.external_id,'busy').catch(()=>{});
    return {result:{status:'busy',answered:false,reason},task:null};
   }
   const destination=batch.at(-1).contact||contact;
   r.pending=(r.pending||0)+1;
   const task=r.tail.then(()=>answerClaimed(id,r,{destination,identity,contacts:identity.contacts,batch,reason}))
     .catch(()=>({status:'error',answered:false,reason}))
     .finally(()=>{r.pending--});
   r.tail=task.catch(()=>{});
   return {result:{status:'queued',answered:false,reason,
     pending_message_ids:batch.map(row=>row.external_id)},task};
  })().catch(e=>{
   console.error('AI reactivation failed',id,String(e?.code||e?.name||'unknown').replace(/[^a-zA-Z0-9_]/g,'').slice(0,80));
   return {result:{status:'error',answered:false,reason},task:null};
  });
  const lock=run.then(({result,task})=>task||result);
  resumeLocks.set(lockKey,lock);
  lock.finally(()=>{if(resumeLocks.get(lockKey)===lock)resumeLocks.delete(lockKey)});
  const {result,task}=await run;
  return wait&&task?await task:result;
 };
 const resumePendingForBot=async(id,{reason='settings',limit=20,minAgeMs=0}={})=>{
  if(!db.runtimeResumeCandidates)return {status:'unavailable',scanned:0,queued:0,results:[]};
  const candidates=await db.runtimeResumeCandidates(id,{limit,minAgeMs});
  const seen=new Set(),results=[];
  for(const candidate of candidates){
   if(seen.has(candidate.contact))continue;
   seen.add(candidate.contact);
   results.push({contact:candidate.contact,
     ...(await resumeConversation(id,candidate.contact,{reason,wait:false}))});
  }
  return {status:'ok',scanned:results.length,
   queued:results.filter(x=>x.status==='queued').length,results};
 };
const phoneOf=contact=>String(contact||'').split('@')[0].split(':')[0];
const apiStatus=status=>({0:'error',1:'pending',2:'sent',3:'delivered',4:'read',5:'played'})[status]||'sent';const retries = new Map();
function recordDisconnect(id, code, r) {
 const at = now();
 const uptime = r.openedAt == null ? 0 : Math.max(0, at - r.openedAt);
 let attempt = 0, delay = 0;
 if (code === 428 && !r.authFailed) {
  // A short-lived open must not reset a loop of repeated disconnects.
  attempt = uptime >= 300000 ? 1 : (retries.get(id)?.attempt ?? 0) + 1;
  if (attempt > 1) delay = 15000 * 2 ** Math.min(3, attempt - 2);
  // Jitter de hasta 10 s (un tick de reconciliacion): si WhatsApp o la red
  // cortan varios bots a la vez, no reconectan todos en el mismo instante.
  delay += Math.min(9999, Math.max(0, Math.floor(random() * 10000)));
  retries.set(id, {attempt, until: at + delay});
 } else {
  retries.delete(id);
 }
 console.log('Multibot connection closed', id, code, {
  phase: r.status, connectedSeconds: Math.floor(uptime / 1000),
  consecutive428: attempt, cooldownMs: delay, authFailed: !!r.authFailed
 });
}
async function stop(id){const r=live.get(String(id));if(!r)return;r.stopped=true;profilePhotos.invalidate(r.photoSession);r.batcher?.close();r.qr=null;try{r.socket?.end(undefined)}catch{}await r.authTail;await db.runtimeStatus(id,'stopped',null);if(live.get(String(id))===r)live.delete(String(id))}
async function stampForward(id,contact,external,direction,kind,forwarded=false){if(!external)return;try{await db.runtimeStampForward?.(id,contact,external,direction,kind,forwarded)}catch{console.warn('Multibot forward metadata persistence failed',String(id))}}
 async function stampSentForward(id,contact,sent,kind,forwarded=false){const descriptor=sent?.message&&Object.keys(sent.message).length?forwardDescriptor(sent.message):null;await stampForward(id,contact,sent?.key?.id,'out',descriptor?.kind||kind,forwarded||!!descriptor?.forwarded)}
 async function stampSent(id,contact,external,timestamp){if(!external||!timestamp)return;try{await db.runtimeStampSent?.(id,contact,external,timestamp)}catch{console.warn('Multibot timestamp persistence failed',String(id))}}
 function rememberRevoke(r,change){for(const contact of change.contacts){const k=change.direction+'|'+contact+'|'+change.external;r.revoked.add(k);if(r.revoked.size>2000)r.revoked.delete(r.revoked.values().next().value);const cacheKey=contact+'|'+change.external,cached=r.quoteCache?.get(cacheKey);if(cached&&!!cached.key?.fromMe===(change.direction==='out'))r.quoteCache.delete(cacheKey)}}
 async function persistRevoke(id,r,change){if(r.stopped||!change)return false;rememberRevoke(r,change);const changed=await db.runtimeRevoke?.(id,change);if(changed){console.log('Multibot revoke synchronized',String(id),change.direction);emitMessage(id,'message.deleted',{id:change.external,...contactIdentityFields(change.contacts[0]),...senderIdentityFields({direction:change.direction,origin:change.direction==='out'?'unknown':'contact'}),type:null,media:null,deleted:true,status:change.direction==='out'?'sent':'received',created_at:new Date(change.timestamp||Date.now()).toISOString()})}return !!changed}
 async function stampText(id,contact,external,timestamp){if(!external||!timestamp)return;try{await db.runtimeStampText?.(id,contact,external,timestamp)}catch{console.warn('Multibot text timestamp persistence failed',String(id))}}async function persistEdit(id,r,change){if(r.stopped||!change)return false;const changed=await db.runtimeEditText?.(id,change);if(changed){emitMessage(id,'message.edited',{id:change.external,...contactIdentityFields(change.contacts[0]),...senderIdentityFields({direction:change.direction,origin:change.direction==='out'?'unknown':'contact'}),type:'text',media:null,edited:true,status:change.direction==='out'?'sent':'received',created_at:new Date(change.timestamp||Date.now()).toISOString()});for(const contact of change.contacts){const cacheKey=contact+'|'+change.external,cached=r.quoteCache?.get(cacheKey);if(cached&&!!cached.key?.fromMe===(change.direction==='out')){r.quoteCache.set(cacheKey,{...cached,message:{conversation:change.body}})}}console.log('Multibot edit synchronized',String(id),change.direction)}return !!changed}
 async function start(row){const id=String(row.id);if(live.has(id)||closing.has(id)||actions.has(id)||!ready()||retries.get(id)?.until>now())return;if(live.size>=max){await db.runtimeStatus(id,'capacity_wait',null);return;}const r={photoSession:randomBytes(16).toString('hex'),stopped:false,qr:null,revoked:new Set(),tail:Promise.resolve(),ingestTail:Promise.resolve(),authTail:Promise.resolve(),eventTail:Promise.resolve(),status:'starting',qrExpires:0};live.set(id,r);try{const lib=await load(),crypto=vault(key,id),auth=await createAuthStore(db,id,lib,crypto)();if(r.stopped)return;const make=[lib.makeWASocket,lib.default?.makeWASocket,lib.default?.default,lib.default].find(v=>typeof v==='function');if(!make)throw Error('Baileys socket export missing');const logger={level:'silent',trace(){},debug(){},info(){},warn(){},error(){},fatal(){},child(){return this}};const api={...lib.default,...lib};r.downloadMediaMessage=api.downloadMediaMessage;r.generateWAMessage=api.generateWAMessage;r.getAudioWaveform=api.getAudioWaveform;r.logger=logger;if(r.stopped)return;const saving=Promise.resolve(auth.saveCreds());r.authTail=saving.catch(()=>{});await saving;
if(r.stopped||live.get(id)!==r)return;
await db.runtimeStatus(id,'starting',null);
if(r.stopped||live.get(id)!==r)return;
const socket=make({auth:auth.state,logger,printQRInTerminal:false,syncFullHistory:false,markOnlineOnConnect:false,keepAliveIntervalMs:20000,connectTimeoutMs:60000,qrTimeout:60000,browser:api.Browsers?.ubuntu?.('Chrome')||['Ubuntu','Chrome','22.04']});r.socket=socket;r.quoteCache=new Map();const rememberQuote=m=>{if(!m?.key?.id||!validContact(m.key.remoteJid)||!m.message||m.message.viewOnceMessage||m.message.viewOnceMessageV2||m.message.ephemeralMessage)return;r.quoteCache.set(m.key.remoteJid+'|'+m.key.id,m);if(r.quoteCache.size>500)r.quoteCache.delete(r.quoteCache.keys().next().value)};socket.ev.on('messages.upsert',({messages})=>{for(const m of messages||[])rememberQuote(m)});const persistReaction=async(target,reaction,author)=>{if(r.stopped)return;const change=reactionChange(target,reaction,author);if(!change)return;if(await db.runtimeReaction?.(id,change)){console.log('Multibot reaction synchronized',id,change.own?'own':'contact');emitMessage(id,'message.reaction',{id:change.external,...contactIdentityFields(change.contacts[0]),...senderIdentityFields({direction:change.own?'out':'in',origin:change.own?'human':'contact'}),type:'reaction',media:null,reaction:{emoji:change.emoji,target_message_id:change.external,from_me:change.own},status:change.own?'sent':'received',created_at:new Date(change.timestamp||Date.now()).toISOString()})}};const queueReaction=(target,reaction,author)=>{if(r.stopped)return;r.ingestTail=r.ingestTail.then(()=>persistReaction(target,reaction,author)).catch(()=>console.warn('Multibot reaction persistence failed',id))};socket.ev.on('messages.reaction',updates=>{for(const {key,reaction} of updates||[])queueReaction(key,reaction)});const queueRevoke=change=>{if(!change||r.stopped)return;rememberRevoke(r,change);r.ingestTail=r.ingestTail.then(()=>persistRevoke(id,r,change)).catch(()=>console.warn('Multibot revoke persistence failed',id))};const queueEdit=change=>{if(r.stopped||!change)return;r.ingestTail=r.ingestTail.then(()=>persistEdit(id,r,change)).catch(()=>console.warn('Multibot edit persistence failed',id))};// Ack dedupe BEFORE the DB: Baileys double-reports every ack
 // (messages.update + message-receipt.update) and can regress, so without
 // this each status cost two DB updates plus a webhook emit (the
 // dispatcher coalesced only the webhook). Only a strictly higher status
 // is persisted/emitted; a DB failure forgets the rank so the duplicate
 // report can still land. Serialized per instance so a burst of acks
 // cannot fan out into parallel DB writes.
 if(!r.ackSeen){r.ackSeen=new Map();r.ackTail=Promise.resolve()}
 const ack=(key,status)=>{
  if(r.stopped||!key?.fromMe||!validContact(key.remoteJid)||!key.id||!Number.isInteger(status)||status<0||status>5)return Promise.resolve();
  const ackKey=key.remoteJid+'|'+key.id,seen=r.ackSeen.get(ackKey);
  if(seen!==undefined&&(status===0?seen>=2:seen>=status))return Promise.resolve();
  r.ackSeen.set(ackKey,status);
  if(r.ackSeen.size>5000)r.ackSeen.delete(r.ackSeen.keys().next().value);
  r.ackTail=r.ackTail.then(async()=>{
   try{
    await db.runtimeWaStatus?.(id,key.remoteJid,key.id,status);
    const identity=messageIdentity(key);
    emitMessage(id,'message.status',{id:key.id,...contactIdentityFields(key.remoteJid,identity.jid,identity.lid),direction:'out',from_me:true,status:apiStatus(status)});
   }catch(e){
    if(r.ackSeen.get(ackKey)===status)r.ackSeen.delete(ackKey);
    throw e;
   }
  }).catch(e=>console.warn('WhatsApp status persistence failed',id,e?.code||e?.name));
  return r.ackTail;
 };socket.ev.on('messages.update',updates=>{for(const {key,update} of updates||[]){void ack(key,update?.status).catch(()=>console.warn('WhatsApp status persistence failed',id));for(const reaction of update?.reactions||[])queueReaction(key,reaction);queueRevoke(revokeFromUpdate(key,update,api.WAMessageStubType?.REVOKE??1));queueEdit(editFromUpdate(key,update))}});socket.ev.on('message-receipt.update',updates=>{for(const {key,receipt} of updates||[]){const status=receipt?.playedTimestamp?5:receipt?.readTimestamp?4:receipt?.receiptTimestamp?3:null;if(status!==null)void ack(key,status).catch(()=>console.warn('WhatsApp receipt persistence failed',id))}});r.batcher=createBatcher({emit:items=>items[0].run(items)});r.deadline=Date.now()+90000;socket.ev.on('creds.update',()=>{if(r.stopped)return;r.authTail=r.authTail.then(()=>auth.saveCreds()).catch(e=>{console.error('Multibot auth persistence failed',id,String(e?.code||e?.name||'unknown'));r.authFailed=true;try{socket.end(undefined)}catch{}})});socket.ev.on('connection.update',u=>{r.eventTail=r.eventTail.then(async()=>{if(r.stopped||live.get(id)!==r)return;if(u.qr){r.qr=u.qr;r.status='pairing';r.qrExpires=Date.now()+55000;r.deadline=Date.now()+90000;await db.runtimeStatus(id,'pairing',crypto.seal(u.qr,'qr'))}if(u.connection==='open'){r.qr=null;r.openedAt??=now();r.status='connected';connectedLink(id);r.deadline=Infinity;await db.runtimeStatus(id,'connected',null);console.log('Multibot connected',id);notify(row,'connected')}if(u.connection==='close'){r.qr=null;r.qrExpires=0;r.stopped=true;profilePhotos.invalidate(r.photoSession);r.batcher?.close();closing.set(id,r);try{await r.authTail;const code=Number(u.lastDisconnect?.error?.output?.statusCode)||0;recordDisconnect(id,code,r);if(code!==515&&(r.status==='connected'||auth.state.creds?.registered===true||row.runtime_status==='connected'))notify(row,code===401?'logged_out':r.authFailed?'error':'disconnected',code);if(code===401){await db.runtimeResetAuth(id);await db.runtimeStatus(id,'logged_out',null)}else if(r.authFailed){await db.runtimeDesired(id,false);await db.runtimeStatus(id,'error',null)}else{await db.runtimeStatus(id,code===515?'pairing_restart':'disconnected',null)}}finally{if(live.get(id)===r)live.delete(id);closing.delete(id)}}}).catch(e=>console.error('Multibot connection state failed',id,String(e?.code||e?.name||'unknown')))});// Contact sync dedupe + serialization: contacts.upsert/update and
// messaging-history.set overlap heavily on (re)connect, and each event
// used to fan out into parallel per-contact DB writes for the same
// names/aliases. Unchanged entries are now skipped (bounded cache) and
// syncs run one at a time per instance.
if(!r.contactSyncSeen){r.contactSyncSeen=new Map();r.contactSyncTail=Promise.resolve()}
const contactSyncOnce=(cacheKey,write)=>{
 if(r.contactSyncSeen.has(cacheKey))return Promise.resolve();
 r.contactSyncSeen.set(cacheKey,true);
 if(r.contactSyncSeen.size>10000)r.contactSyncSeen.delete(r.contactSyncSeen.keys().next().value);
 r.contactSyncTail=r.contactSyncTail.then(async()=>{
  try{await write()}catch(e){r.contactSyncSeen.delete(cacheKey);throw e}
 }).catch(()=>{});
 return r.contactSyncTail;
};
const storeNames=async entries=>{for(const v of entries){if(r.stopped)return;await contactSyncOnce('name|'+v.contact+'|'+v.source+'|'+v.name,()=>db.tenantNameSave(id,v))}};
const storeAliases=async contacts=>{for(const c of contacts||[]){const pair=pairFrom(c?.id,c?.lid,c?.phoneNumber);if(pair)await contactSyncOnce('alias|'+pair.lid+'|'+pair.pn,()=>db.runtimeContactAliasSave?.(id,pair.lid,pair.pn))}};
socket.ev.on('lid-mapping.update',data=>{const pair=pairFrom(data?.lid,data?.pn);if(pair)void Promise.resolve(db.runtimeContactAliasSave?.(id,pair.lid,pair.pn)).catch(()=>console.warn('Multibot identity mapping save failed',id))});for(const event of ['contacts.upsert','contacts.update'])socket.ev.on(event,contacts=>{for(const c of contacts||[])if(validContact(c?.id)&&Object.hasOwn(c,'imgUrl'))profilePhotos.invalidate(r.photoSession,c.id);void storeAliases(contacts).catch(()=>console.warn('Multibot identity mapping save failed',id));void storeNames((contacts||[]).flatMap(contactNames)).catch(()=>console.error('Multibot contact name save failed',id))});socket.ev.on('messaging-history.set',({contacts})=>{void storeAliases(contacts).catch(()=>console.warn('Multibot identity mapping save failed',id));void storeNames((contacts||[]).flatMap(contactNames)).catch(()=>console.error('Multibot contact sync failed',id))});// unsupported_address (grupos/estados/canales) se filtra sin loguear: es ruido esperado.
socket.ev.on('messages.upsert',({type,messages})=>{if(r.stopped)return;console.log('Multibot incoming event',id,type,Array.isArray(messages)?messages.length:0);if(!['notify','append'].includes(type)||!Array.isArray(messages))return;for(const m of messages){const content=api.normalizeMessageContent?.(m.message)||m.message;const revoked=revokeFromUpsert(m,content,api.proto?.Message?.ProtocolMessage?.Type?.REVOKE??0,api.WAMessageStubType?.REVOKE??1);if(revoked){queueRevoke(revoked);continue}const edit=editFromUpsert(m,content,api.proto?.Message?.ProtocolMessage?.Type?.MESSAGE_EDIT??14);if(edit){queueEdit(edit);continue}if(m.message?.editedMessage||content?.protocolMessage?.editedMessage)continue;const rawReaction=content?.reactionMessage;if(rawReaction){queueReaction(rawReaction.key,rawReaction,m.key);continue}const contact=m.key?.remoteJid,external=m.key?.id,info=mediaInfo(m),media=hasMedia(m)||!!info,parity=extractWaContent(content||m.message),body=messageText(m)||parity?.body||(media?'[Archivo no compatible]':''),waType=parity&&parity.type!=='audio'?parity.type:content?.imageMessage?'image':content?.documentMessage?'document':content?.audioMessage?'audio':content?.videoMessage?'video':'text';if(!validContact(contact)||!external||typeof body!=='string'||!body.trim()){const filterReason=!validContact(contact)?'unsupported_address':!external?'missing_id':'empty_or_unsupported_content';if(filterReason!=='unsupported_address')console.log('Multibot message filtered',id,filterReason);continue;}const outgoing=!!m.key.fromMe;const identity=messageIdentity(m.key);const nativeAudio=m.message?.audioMessage;if(nativeAudio?.ptt&&!outgoing){console.log('PTT incoming reference',id,JSON.stringify({mime:nativeAudio.mimetype,seconds:nativeAudio.seconds,waveformLength:nativeAudio.waveform?.length||0,hasStreamingSidecar:!!nativeAudio.streamingSidecar,hasDirectPath:!!nativeAudio.directPath,hasMediaKey:!!nativeAudio.mediaKey,fileLength:Number(nativeAudio.fileLength)||0}));}void storeNames(incomingNames(m)).catch(()=>console.error('Multibot contact name save failed',id));
if(identity.pair)void Promise.resolve(db.runtimeContactAliasSave?.(id,identity.pair.lid,identity.pair.pn)).catch(()=>console.warn('Multibot identity mapping save failed',id));
r.ingestTail=r.ingestTail.then(async()=>{
 // Resolve an unresolved LID to its phone JID for projection/pause checks.
 // The stored chat key stays remoteJid; only alias + fields are enriched.
 if(!outgoing&&identity.lid&&!identity.jid){
  try{const pn=canonicalJid(await socket.signalRepository?.lidMapping?.getPNForLID?.(identity.lid));if(pn?.endsWith('@s.whatsapp.net')){identity.jid=pn;identity.phone=pn.split('@')[0];identity.pair={pn,lid:identity.lid};await db.runtimeContactAliasSave?.(id,identity.lid,pn)}}catch{}
  if(!identity.jid&&db.runtimeContactAlias){const alias=await db.runtimeContactAlias(id,contact).catch(()=>null);if(alias?.pn){identity.jid=alias.pn;identity.phone=alias.pn.split('@')[0]}}
 }
 const direction=outgoing?'out':'in';if(r.revoked.has(direction+'|'+contact+'|'+external))return;const inserted=await db.runtimeMessage(id,contact,external,direction,body,!outgoing&&type==='notify');const forward=forwardDescriptor(m.message);await stampForward(id,contact,external,direction,forward.kind,forward.forwarded);if(outgoing){if(plainText(m.message))await stampText(id,contact,external,waTimestamp(m.messageTimestamp));else await stampSent(id,contact,external,waTimestamp(m.messageTimestamp))}const quote=extractQuotedReply(m);if(quote)try{await db.runtimeSaveQuoteReference?.(id,contact,external,direction,quote)}catch{console.warn('Multibot quote persistence failed',id)}if(parity||quote)try{await db.runtimeMessageMeta?.(id,contact,external,direction,{type:waType!=='text'?waType:null,payload:parity&&(parity.location||parity.contact_card||parity.ptt)?{...(parity.location?{location:parity.location}:{}),...(parity.contact_card?{contact_card:parity.contact_card}:{}),...(parity.ptt?{ptt:true}:{})}:null,quotedExternalId:quote?.external||null})}catch{console.warn('Multibot parity meta persistence failed',id)}for(const reaction of m.reactions||[])await persistReaction(m.key,reaction).catch(()=>console.warn('Multibot reaction persistence failed',id));
 // Live outgoing not sent through KNJ (phone/other linked device): emit
 // message.sent with origin:"unknown" instead of leaving it history-only,
 // so a CRM sees it live and never attributes it to the customer. Only on
 // first insert: the echo of a bot/human/API send already stored with its
 // real origin is not re-emitted; if the echo wins the race, the later
 // bot/human message.sent for the same id supersedes this unknown.
 if(outgoing){if(inserted&&type==='notify')void emitSent(id,contact,{external,body,type:waType,media:info?{kind:info.kind,mimetype:info.mime,filename:info.name}:waType==='sticker'?{kind:'sticker',mimetype:'image/webp',filename:null}:null,origin:'unknown',identity,extra:{...(parity?.location?{location:parity.location}:{}),...(parity?.contact_card?{contact_card:parity.contact_card}:{}),...(parity?.ptt?{ptt:true}:{}),...(quote?{quoted_message_id:quote.external,quoted_preview:quote.preview}:{})}});return}if(type==='notify'&&optedOut(body))await db.followupConsent?.(id,contact,false);if(!inserted&&!(type==='notify'&&await db.runtimeClaimLive?.(id,contact,external)))return;
if(type==='notify'){const contactName=incomingContactName(m)||(db.tenantContactName?await db.tenantContactName(id,contact).catch(()=> ''):'');const inSettings=(await db.runtimeConfig(id).catch(()=>null))?.conversation_settings;emitMessage(id,'message.received',{id:external,...contactIdentityFields(contact,identity.jid,identity.lid),contact_name:contactName||null,...senderIdentityFields({direction:'in',origin:'contact',contact_name:contactName||null}),body,routing:detectAreaRouting(body,inSettings),type:waType,media:info?{kind:info.kind,mimetype:info.mime,filename:info.name}:waType==='sticker'?{kind:'sticker',mimetype:'image/webp',filename:null}:null,...(parity?.location?{location:parity.location}:{}),...(parity?.contact_card?{contact_card:parity.contact_card}:{}),...(parity?.ptt?{ptt:true}:{}),...(quote?{quoted_message_id:quote.external,quoted_preview:quote.preview}:{}),status:'received',created_at:new Date().toISOString()})}if(!outgoing&&type==='notify'&&db.runtimeStoreAttachment){const archive=archiveMediaInfo(m);if(archive)void archiveLimit(async()=>{if(r.stopped||!await db.runtimeAllowed(id))return;const bytes=await downloadBounded(archive,(raw,kind,options)=>api.downloadMediaMessage(raw,kind,options,{logger,reuploadRequest:socket.updateMediaMessage?.bind(socket)}),attachmentLimit);if(!r.stopped)await db.runtimeStoreAttachment(id,contact,external,'in',{...archive,bytes})}).catch(e=>console.warn('Attachment archive unavailable',id,e?.code||e?.name))}const mark=async(status,source=null,promptAt=null)=>{console.log('Multibot reply status',id,status);await db.runtimeReplyResult?.(id,external,status,source,promptAt)};if(type!=='notify'){await mark('history');if(media)await db.runtimeMediaResult(id,external,'history');return}await mark('queued');if(media)await db.runtimeMediaResult(id,external,'queued');const run=items=>{const combined=items.map(x=>x.body).join('\n');const wasRevoked=()=>items.some(x=>r.revoked.has('in|'+contact+'|'+x.external));const markAll=async(...args)=>{for(const x of items)await x.mark(...args)};if((r.pending||0)>=20){void markAll('busy').catch(()=>{});if(media)void db.runtimeMediaResult(id,external,'busy').catch(()=>{});return}r.pending=(r.pending||0)+1;r.tail=r.tail.then(async()=>{let stopTyping=()=>{};try{if(wasRevoked()){await markAll('skipped');return}if(r.stopped||await isManual(id,contact,identity)){await markAll(r.stopped?'disconnected':'manual');if(media)await db.runtimeMediaResult(id,external,'manual');return}const cfg=await db.runtimeConfig(id);if(isOwnerAlertContact(cfg?.conversation_settings,contact)){await markAll('manual');if(media)await db.runtimeMediaResult(id,external,'manual');return}if(!cfg?.ai_enabled||!await db.runtimeAllowed(id)){await markAll(!cfg?.ai_enabled?'bot_disabled':'subscription');if(media)await db.runtimeMediaResult(id,external,'inactive');return}const history=async()=>{const rows=await db.runtimeChat(id,contact),index=rows.findIndex(x=>x.direction==='in'&&x.external_id===external);return (index>=0?rows.slice(0,index):rows.filter(x=>x.external_id!==external).slice(0,-1)).filter(x=>!x.wa_revoked_at)};let answer,source='media',resultRouting=null,resultAlert=null;await markAll('processing',null,cfg.prompt_updated_at);stopTyping=startTyping(socket,contact,{isActive:()=>!r.stopped});if(media){if(!info){await markAll('media_unsupported');await db.runtimeMediaResult(id,external,'unsupported');return}if(!(info.kind==='audio'?sharedAI?.view().audioEnabled!==false:info.kind==='document'?documentAnalysisAllowed(sharedAI?.view(),cfg.conversation_settings):sharedAI?.view().mediaEnabled)||!sharedAI?.view().enabled||!sharedAI.view().hasKey){await markAll('media_disabled');await db.runtimeMediaResult(id,external,'disabled');return}if(typeof api.downloadMediaMessage!=='function'){await db.runtimeMediaResult(id,external,'error');return}await db.runtimeMediaResult(id,external,'processing');let mediaReserved=false;try{answer=await mediaLimit(async()=>{if(r.stopped||!await db.runtimeAllowed(id)||await isManual(id,contact,identity))return null;if(!await db.runtimeReserve(id)){return {quota:true}}mediaReserved=true;let transcript=null;const result=await analyzeTenantMedia({info,bot:id,download:(raw,type,options)=>api.downloadMediaMessage(raw,type,options,{logger,reuploadRequest:socket.updateMediaMessage?.bind(socket)}),studio:sharedAI,prompt:tenantPrompt(cfg),knowledge:await db.tenantKnowledge(id),history:await history(),historyLimit:historyMessagesSetting(cfg.conversation_settings),caption:body,documentEnabled:info.kind==='document'?documentAnalysisAllowed(sharedAI?.view(),cfg.conversation_settings):undefined,canContinue:async()=>{if(wasRevoked()||r.stopped||!await db.runtimeAllowed(id)||await isManual(id,contact,identity))return false;const latest=await db.runtimeConfig(id);return !!latest?.ai_enabled&&latest.prompt===cfg.prompt&&documentAnalysisAllowed(sharedAI?.view(),latest.conversation_settings)},saveDocument:async doc=>{try{await db.runtimeSaveDocumentText?.(id,contact,external,doc)}catch(e){console.warn('Document text persistence failed',id,e?.code||e?.name)}},memory:info.kind==='audio'&&cfg.conversation_settings?.memoryEnabled&&db.contactMemory?memoryReference(await db.contactMemory(id,contact)):'',saveTranscript:async v=>{transcript=v;await db.runtimeMediaResult(id,external,'processing',v)},transcriptReply:async v=>{if(wasRevoked()||r.stopped||!await db.runtimeAllowed(id)||await isManual(id,contact,identity)||!(await db.runtimeConfig(id))?.ai_enabled)return null;return (await db.bookingReply?.(id,'whatsapp:'+contact,v))?.answer||null}});await db.runtimeMediaResult(id,external,'done',transcript||result);return result});if(answer?.quota){await markAll('quota');await db.runtimeMediaResult(id,external,'quota');return}if(!answer){await markAll('skipped');await db.runtimeMediaResult(id,external,'skipped');return}}catch(e){await db.runtimeMediaResult(id,external,'error:'+String(e?.code||e?.name||'unknown').replace(/[^a-zA-Z0-9_]/g,'').slice(0,80));console.error('Multibot media failed',id,info.kind,String(e?.code||e?.name||'unknown').replace(/[^a-zA-Z0-9_]/g,'').slice(0,80));if(e?.code==='DOC_CANCELLED'){await markAll('skipped');await db.runtimeMediaResult(id,external,'skipped');return}if(info.kind==='document'){if(!mediaReserved){await markAll(e?.code==='MEDIA_QUEUE_FULL'?'busy':'error:MEDIA_FAILED');return}answer=documentFailureMessage(e?.code);source='media'}else if(info.kind==='audio'){answer='No pude interpretar bien tu audio. ¿Podrías enviarlo nuevamente o escribirme tu consulta?';source='media'}else{await markAll('error:MEDIA_FAILED');return}}}else{const result=await db.bookingReply?.(id,'whatsapp:'+contact,combined)??await tenantTextReply({db,id,cfg,body:combined,history:await history(),studio:sharedAI,contact,external,quotedExternal:/^\[Documento\]/.test(quote?.preview||'')?quote.external:null});if(!result.answer){await markAll(result.status);return}answer=result.answer;source=result.source;resultRouting=result.routing||null;resultAlert=result.alert||null}if(r.stopped||!await db.runtimeAllowed(id)||await isManual(id,contact,identity)){await markAll('skipped',source,cfg.prompt_updated_at);return}const latest=await db.runtimeConfig(id);if(!latest?.ai_enabled||latest.prompt!==cfg.prompt||!media&&JSON.stringify(latest.visual_flow)!==JSON.stringify(cfg.visual_flow)||info?.kind==='document'&&!documentAnalysisAllowed(sharedAI?.view(),latest.conversation_settings)){await markAll('changed',source,cfg.prompt_updated_at);return}if(!resultAlert&&interestedRuleMet({settings:cfg.conversation_settings,body:combined,answer})){resultAlert={rule:interestedRuleMet({settings:cfg.conversation_settings,body:combined,answer})};answer=stripInterestedMarker(answer,cfg.conversation_settings)||'Gracias por tu mensaje.'}else{answer=stripInterestedMarker(answer,cfg.conversation_settings)||'Gracias por tu mensaje.'}const replyAgents=cfg.conversation_settings?.routing_agents,replyAreas=activeRoutingAreas(cfg.conversation_settings,replyAgents);const routing=(resultRouting?.human===true&&!resultRouting?.area?{human:true,confidence:resultRouting.confidence}:null)||(resultRouting?.area&&matchActiveArea(resultRouting.area,replyAreas)?{...resultRouting,area:matchActiveArea(resultRouting.area,replyAreas)}:null)||resolveReplyRouting(answer,combined,replyAgents,cfg.conversation_settings);answer=ensureAreaTransferReply(answer,routing,replyAreas);const payload=await voiceReplyPayload({settings:cfg.conversation_settings,kind:info?.kind||'text',text:labeledReply(answer,'bot'),speak:sharedAI?.speak?.bind(sharedAI),bot:id,onError:e=>console.error('Speech fallback to text',id,String(e?.code||e?.name||'unknown').slice(0,80),String(e?.message||'').slice(0,200))});if(payload.audio)console.log('Multibot voice generated',id);if(wasRevoked()||r.stopped||!await db.runtimeAllowed(id)||await isManual(id,contact,identity)) {await markAll('skipped',source,cfg.prompt_updated_at);return}const sent=await paceSend(r,0,()=>socket.sendMessage(contact,payload));const sentId=sent?.key?.id||randomBytes(16).toString('hex');await db.runtimeMessage(id,contact,sentId,'out',answer,false,'bot');if(typeof payload.text==='string')await stampText(id,contact,sent?.key?.id,waTimestamp(sent?.messageTimestamp)??Date.now());else await stampSent(id,contact,sent?.key?.id,waTimestamp(sent?.messageTimestamp)??Date.now());await stampSentForward(id,contact,sent,kindOfPayload(payload));void emitSent(id,contact,{external:sentId,body:answer,type:payload.audio?'audio':'text',media:payload.audio?{kind:'audio',mimetype:'audio/ogg',filename:null}:null,origin:'bot',identity,name:incomingContactName(m)||null,routing});await markAll('sent',source,cfg.prompt_updated_at);if(resultAlert)await notifyOwnerInterested(id,r,cfg,contact,combined,incomingContactName(m)||'').catch(()=>{})}finally{stopTyping()}}).catch(async e=>{console.error('Multibot reply failed',id,String(e?.code||e?.name||'unknown').replace(/[^a-zA-Z0-9_]/g,'').slice(0,80));await markAll('error:'+String(e?.code||e?.name||'unknown').replace(/[^a-zA-Z0-9_]/g,'').slice(0,80)).catch(()=>{});if(media)await db.runtimeMediaResult(id,external,'error').catch(()=>{})}).finally(()=>{r.pending--})};const settings=(await db.runtimeConfig(id))?.conversation_settings||{};if(optedOut(body)){r.batcher.flush(contact);await mark('opted_out');return}if(media){r.batcher.flush(contact);run([{body,external,mark,run}])}else r.batcher.push(contact,{body,external,mark,run},(settings.batchSeconds||0)*1000);}).catch(e=>console.error('Multibot ingestion failed',id,String(e?.code||e?.name||'unknown')))}})}catch(e){if(r.stopped||live.get(id)!==r)return;live.delete(id);r.stopped=true;try{r.socket?.end(undefined)}catch{}console.error('Multibot startup failed',id,String(e?.code||e?.name||'unknown'));await db.runtimeStatus(id,'error',null)}}
// --- Management-API parity helpers (quoted/reaction/actions) ---
// A chat may be stored under the phone JID or its LID alias; API calls
// address it by phone, so target lookup checks both identities.
const chatVariants=async(id,contact)=>{
 const variants=[contact];
 try{const alias=await db.runtimeContactAlias?.(id,contact);
  for(const v of [alias?.pn,alias?.lid])if(v&&validContact(v)&&!variants.includes(v))variants.push(v);
 }catch{}
 return variants;
};
// Find a stored message by external id, optionally requiring it to belong
// to one of the given chats. Returns {target,contact} or null.
const findByExternal=async(id,external,contacts=null)=>{
 if(db.runtimeMessageByExternal){
  const row=await db.runtimeMessageByExternal(id,external).catch(()=>null);
  if(row&&(!contacts||contacts.includes(row.contact)))return {target:row,contact:row.contact};
  if(row&&contacts)return null;
 }
 for(const contact of contacts||[]){
  const messages=await db.runtimeChat(id,contact).catch(()=>[]);
  const target=messages.find(m=>String(m.external_id)===String(external));
  if(target)return {target,contact};
 }
 return null;
};
const liveRuntime=(id,contact)=>{
 const r=live.get(String(id));
 if(contact&&!validContact(contact))throw Error('invalid_message');
 if(!r||r.stopped||r.status!=='connected')throw Error('disconnected');
 return r;
};

return {ready,resumeConversation,resumePendingForBot,async setManual(id,contact,manual){await db.runtimeSetManual(id,contact,manual);if(manual)return {status:'paused',answered:false};return resumeConversation(id,contact,{reason:'manual',wait:false})},async notifyBooking(id,contact,text,role='cliente'){
 const r=live.get(String(id));
 if(!await db.runtimeAllowed(id))throw Error('inactive');
 if(!r||r.stopped||r.status!=='connected'||live.get(String(id))!==r)throw Object.assign(Error('disconnected'),{code:'WA_NOT_CONNECTED'});
 const sent=await paceSend(r,0,()=>r.socket.sendMessage(contact,{text:labeledReply(text,'bot')}));
 if(role==='cliente'){await db.runtimeMessage(id,contact,sent.key.id,'out',text,false,'bot');void emitSent(id,contact,{external:sent.key.id,body:text,origin:'bot'})}
},async profilePhoto(id,contact,size='preview'){id=String(id);const r=live.get(id),current=()=>!!r&&!r.stopped&&r.status==='connected'&&live.get(id)===r;if(!validContact(contact)||!['preview','image'].includes(size)||!current()||typeof r.socket?.profilePictureUrl!=='function')return null;if(!await db.runtimeAllowed(id)||!await db.runtimeContactExists(id,contact)||!current())return null;return profilePhotos.get(r.photoSession,contact,size,()=>r.socket.profilePictureUrl(contact,size,6000),current)},async simulate(id,body){const cfg=await db.runtimeConfig(id);if(!cfg||typeof body!=='string'||!body.trim()||body.length>4000||!await db.runtimeAllowed(id))throw Error('Simulation unavailable');if(!cfg.ai_enabled)throw Error('Bot AI disabled');const result=await tenantTextReply({db,id,cfg,body,studio:sharedAI,kind:'simulator'});if(!result.answer)throw Error(result.status);return result.answer},async react(id,contact,messageId,emoji){const r=live.get(String(id));if(!validContact(contact)||!['','👍','❤️','😂','😮','😢','🙏'].includes(emoji))throw Error('invalid_chat');if(!r||r.stopped||r.status!=='connected')throw Error('disconnected');if(!await db.runtimeAllowed(id))throw Error('inactive');const target=(await db.runtimeChat(id,contact)).find(m=>String(m.id)===String(messageId));if(!target||target.wa_revoked_at)throw Error('invalid_chat');const key=r.quoteCache?.get(contact+'|'+target.external_id)?.key||{remoteJid:contact,id:target.external_id,fromMe:target.direction==='out'};let timestamp=Date.now();try{const sent=await r.socket.sendMessage(contact,{react:{text:emoji,key}});if(!sent?.key?.id)throw Error("reaction_unconfirmed");timestamp=reactionTimestamp(sent?.message?.reactionMessage?.senderTimestampMs,timestamp)}catch(e){console.error("WhatsApp reaction failed",String(id),String(e?.message||e).slice(0,180));throw Error("reaction_failed")}await db.runtimeOwnReaction(id,contact,target.external_id,emoji,target.direction,timestamp)},async revoke(id,contact,messageId){const r=live.get(String(id));if(!validContact(contact))throw Error('invalid_chat');if(!r||r.stopped||r.status!=='connected')throw Error('disconnected');if(!await db.runtimeAllowed(id))throw Error('inactive');const target=(await db.runtimeChat(id,contact)).find(m=>String(m.id)===String(messageId));if(!target||target.direction!=='out')throw Error('invalid_chat');if(target.wa_revoked_at)return {saved:true};if(!canRevoke(target))throw Error('revoke_expired');const key=r.quoteCache?.get(contact+'|'+target.external_id)?.key||{remoteJid:contact,id:target.external_id,fromMe:true};if(!key.fromMe)throw Error('invalid_chat');try{const sent=await r.socket.sendMessage(contact,{delete:key});if(!sent?.key?.id)throw Error('revoke_unconfirmed')}catch(e){console.warn('WhatsApp revoke failed',String(id),e?.code||e?.name);throw Error('revoke_failed')}try{await persistRevoke(id,r,{contacts:[contact],external:target.external_id,direction:'out',timestamp:Date.now()});return {saved:true}}catch(e){console.warn('Multibot revoke history persistence failed',String(id),e?.code||e?.name);return {saved:false}}},async edit(id,contact,messageId,body){const r=live.get(String(id));if(!validContact(contact)||typeof body!=='string'||!body.trim()||body.length>4000)throw Error('invalid_message');if(!r||r.stopped||r.status!=='connected')throw Error('disconnected');if(!await db.runtimeAllowed(id))throw Error('inactive');const target=(await db.runtimeChat(id,contact)).find(m=>String(m.id)===String(messageId));if(!target||target.direction!=='out')throw Error('invalid_chat');if(!canEditText(target))throw Error('edit_expired');if(body.trim()===target.body)return {saved:true};const key=r.quoteCache?.get(contact+'|'+target.external_id)?.key||{remoteJid:contact,id:target.external_id,fromMe:true};if(!key.fromMe)throw Error('invalid_chat');const timestamp=Date.now();let sent;try{sent=await r.socket.sendMessage(contact,{text:labeledReply(body.trim(),'manual'),edit:key});if(!sent?.key?.id)throw Error('edit_unconfirmed')}catch(e){console.warn('WhatsApp edit failed',String(id),e?.code||e?.name);throw Error('edit_failed')}try{const change={contacts:[contact],external:target.external_id,direction:'out',body:body.trim(),timestamp:waTimestamp(sent?.message?.protocolMessage?.timestampMs)??timestamp};await persistEdit(id,r,change);return {saved:true}}catch(e){console.warn('Multibot edit history persistence failed',String(id),e?.code||e?.name);return {saved:false}}},async send(id,contact,body,quoteId=null){const r=live.get(String(id));if(!validContact(contact)||typeof body!=='string'||!body.trim()||body.length>4000)throw Error('invalid_message');if(!r||r.stopped||r.status!=='connected')throw Error('disconnected');if(!await db.runtimeAllowed(id))throw Error('inactive');const messages=await db.runtimeChat(id,contact);if(!messages.length)throw Error('Unknown contact');const quoted=quotedMessage(r,contact,messages,quoteId);await db.runtimeSetManual(id,contact,true);if(!quoteId&&outboundReady()){await enqueueOutbound(id,r,{contact,body:labeledReply(body.trim(),'manual'),historyBody:body.trim(),source:'manual'});return}const sent=await paceSend(r,1,()=>r.socket.sendMessage(contact,{text:labeledReply(body.trim(),'manual')},quoted?{quoted}:undefined));const sentId=sent?.key?.id||randomBytes(16).toString('hex');await db.runtimeMessage(id,contact,sentId,'out',body.trim(),false,'human');void emitSent(id,contact,{external:sentId,body:body.trim(),origin:'human'});await stampText(id,contact,sent?.key?.id,waTimestamp(sent?.messageTimestamp)??Date.now());await stampSentForward(id,contact,sent,'text');if(quoteId&&sent?.key?.id)await db.runtimeSaveQuote(id,contact,sent.key.id,quoteId)},async sendScheduled(id,contact,body,waId){const r=live.get(String(id));if(!validContact(contact)||typeof body!=='string'||!body.trim()||body.length>4000)throw Error('invalid_message');if(!r||r.stopped||r.status!=='connected')throw Error('disconnected');if(!await db.runtimeAllowed(id))throw Error('inactive');const sent=await paceSend(r,1,()=>r.socket.sendMessage(contact,{text:body.trim()},{messageId:waId}));if(!sent?.key?.id)throw Error('send_unconfirmed');try{await db.runtimeMessage(id,contact,sent.key.id,'out',body.trim(),false,'human');void emitSent(id,contact,{external:sent.key.id,body:body.trim(),origin:'human'});await stampText(id,contact,sent.key.id,waTimestamp(sent?.messageTimestamp)??Date.now());await stampSentForward(id,contact,sent,'text')}catch(e){console.error('Scheduled history write failed after confirmed send',String(id),e?.code||e?.name)}return sent.key.id},async sendApi(id,contact,payload,fields={}){
 // Messaging API send: new contacts allowed, does NOT switch the chat to manual.
 const r=liveRuntime(id,contact);
 if(!payload||typeof payload!=='object')throw Error('invalid_message');
 if(!await db.runtimeAllowed(id))throw Error('inactive');
 const type=fields.type||(payload.image?'image':payload.document?'document':payload.audio?'audio':'text');
 // Reaction: no new message row; target must exist in this chat.
 if(type==='reaction'){
  const variants=await chatVariants(id,contact);
  const found=await findByExternal(id,fields.target_message_id,variants);
  if(!found||found.target.wa_revoked_at)throw Error('target_message_not_found');
  const key=r.quoteCache?.get(found.contact+'|'+found.target.external_id)?.key
    ||{remoteJid:found.contact,id:found.target.external_id,fromMe:found.target.direction==='out'};
  let timestamp=Date.now();
  const sent=await paceSend(r,1,()=>r.socket.sendMessage(contact,{react:{text:fields.reaction,key}}));
  if(!sent?.key?.id)throw Error('reaction_unconfirmed');
  timestamp=reactionTimestamp(sent?.message?.reactionMessage?.senderTimestampMs,timestamp);
  await db.runtimeOwnReaction?.(id,found.contact,found.target.external_id,fields.reaction,found.target.direction,timestamp);
  emitMessage(id,'message.reaction',{id:found.target.external_id,...contactIdentityFields(contact),
   ...senderIdentityFields({direction:'out',origin:'human'}),type:'reaction',media:null,
   reaction:{emoji:fields.reaction,target_message_id:found.target.external_id,from_me:true},
   status:'sent',created_at:new Date(timestamp).toISOString()});
  return {id:found.target.external_id,created_at:new Date(timestamp).toISOString(),
   ...senderIdentityFields({direction:'out',origin:'human'})};
 }
 // Quoted reply: validate before sending anything.
 let quoteOptions,quotedTarget=null;
 if(fields.quoted_message_id){
  const variants=await chatVariants(id,contact);
  const found=await findByExternal(id,fields.quoted_message_id,variants);
  if(!found)throw Error('quoted_message_not_found');
  const resolved=quotedByExternal(r,variants,[found.target],fields.quoted_message_id);
  quoteOptions={quoted:resolved.quoted};quotedTarget=resolved.target;
 }
 if(type==='text'&&!fields.quoted_message_id&&typeof payload.text==='string'
  &&Object.keys(payload).length===1&&outboundReady()){
  const row=await enqueueOutbound(id,r,{contact,body:payload.text,historyBody:payload.text,source:'api'});
  return {id:row.wa_message_id,
   created_at:(row.created_at instanceof Date?row.created_at:new Date(row.created_at||Date.now())).toISOString(),
   ...senderIdentityFields({direction:'out',origin:'human'})};
 }
 const sent=await paceSend(r,1,()=>r.socket.sendMessage(contact,payload,quoteOptions));
 const external=sent?.key?.id||randomBytes(16).toString('hex');
 const body=typeof payload.text==='string'?payload.text
  :typeof payload.caption==='string'&&payload.caption?payload.caption
  :type==='location'?'[Ubicación]'+(fields.location?.name||fields.location?.address?' '+(fields.location.name||fields.location.address):'')+' ('+fields.location?.latitude+','+fields.location?.longitude+')'
  :type==='contact'?'[Contacto] '+(fields.contact_card?.name||fields.contact_card?.phone||'')
  :type==='sticker'?'[sticker]':type==='video'?'[video]'
  :payload.image?'[image]':payload.document?'[document]':payload.audio?'[audio]':'[media]';
 await db.runtimeMessage(id,contact,external,'out',body,false,'human');
 // Same stamps as an inbox send, so API-sent messages can be edited,
 // revoked and forwarded inside their windows.
 if(sent?.key?.id){const at=waTimestamp(sent?.messageTimestamp)??Date.now();
  if(type==='text')await stampText(id,contact,external,at);else await stampSent(id,contact,external,at);
  await stampSentForward(id,contact,sent,['text','image','video','audio','document'].includes(type)?type:'blocked');}
 const parityPayload={...(fields.location?{location:fields.location}:{}),
  ...(fields.contact_card?{contact_card:{name:fields.contact_card.name,phone:fields.contact_card.phone}}:{}),
  ...(fields.ptt?{ptt:true}:{})};
 if(type!=='text'||quotedTarget)try{await db.runtimeMessageMeta?.(id,contact,external,'out',
  {type:type!=='text'?type:null,payload:Object.keys(parityPayload).length?parityPayload:null,
   quotedExternalId:fields.quoted_message_id||null})}catch{console.warn('Multibot parity meta persistence failed',String(id))}
 if(quotedTarget?.id&&sent?.key?.id)try{await db.runtimeSaveQuote?.(id,contact,external,quotedTarget.id)}catch{}
 void emitSent(id,contact,{external,body,type,
  media:['image','video','audio','document','sticker'].includes(type)
   ?{kind:type,mimetype:payload.mimetype||null,filename:payload.fileName||null}:null,
  origin:'human',extra:{...parityPayload,
   ...(fields.quoted_message_id?{quoted_message_id:fields.quoted_message_id}:{})}});
 return {id:external,created_at:new Date().toISOString(),...senderIdentityFields({direction:'out',origin:'human'})};
},async messageAction(id,externalId,fields){
 // edit/delete/forward/read/typing on a stored message, addressed by its
 // external id (the id the CRM knows). Same windows/rules as the inbox.
 const r=liveRuntime(id);
 if(!await db.runtimeAllowed(id))throw Error('inactive');
 const found=await findByExternal(id,externalId);
 if(!found)throw Error('message_not_found');
 const {target,contact}=found;
 if(fields.action==='typing'){
  if(typeof r.socket.sendPresenceUpdate!=='function')throw Error('presence_unavailable');
  await r.socket.sendPresenceUpdate(fields.state||'composing',contact);
  return {state:fields.state||'composing'};
 }
 if(fields.action==='read'){
  if(target.direction!=='in'||target.wa_revoked_at)throw Error('invalid_action_target');
  if(typeof r.socket.readMessages!=='function')throw Error('read_unavailable');
  const key=r.quoteCache?.get(contact+'|'+target.external_id)?.key
   ||{remoteJid:contact,id:target.external_id,fromMe:false};
  await r.socket.readMessages([key]);
  return {};
 }
 if(fields.action==='forward'){
  const destination=fields.to+'@s.whatsapp.net';
  if(destination===contact)throw Error('invalid_destination');
  try{
   const done=await this.forward(id,contact,target.id,destination,{manual:fields.pause_ai===true});
   return {forwarded_message_id:done?.forwarded_message_id||null,...done};
  }catch(e){
   if(['forward_unavailable','invalid_destination','busy','disconnected','inactive'].includes(e?.message))throw e;
   if(e?.message==='invalid_chat')throw Error('forward_unavailable');
   throw e;
  }
 }
 if(target.direction!=='out')throw Error('invalid_action_target');
 const key=r.quoteCache?.get(contact+'|'+target.external_id)?.key
  ||{remoteJid:contact,id:target.external_id,fromMe:true};
 if(fields.action==='edit'){
  if(!canEditText(target))throw Error('edit_expired');
  if(fields.text===target.body)return {};
  // No "Asesor humano" label: API-sent text carries none, edits keep parity.
  const sent=await paceSend(r,1,()=>r.socket.sendMessage(contact,{text:fields.text,edit:key}));
  if(!sent?.key?.id)throw Error('edit_unconfirmed');
  await persistEdit(id,r,{contacts:[contact],external:target.external_id,direction:'out',
   body:fields.text,timestamp:waTimestamp(sent?.message?.protocolMessage?.timestampMs)??Date.now()});
  return {};
 }
 if(fields.action==='delete'){
  if(target.wa_revoked_at)return {};
  if(!canRevoke(target))throw Error('revoke_expired');
  const sent=await paceSend(r,1,()=>r.socket.sendMessage(contact,{delete:key}));
  if(!sent?.key?.id)throw Error('revoke_unconfirmed');
  await persistRevoke(id,r,{contacts:[contact],external:target.external_id,direction:'out',timestamp:Date.now()});
  return {};
 }
 throw Error('invalid_action_target');
},async forward(id,source,messageId,destination,options={}){
 const r=live.get(String(id));if(!validContact(source)||!validContact(destination)||source===destination)throw Error('invalid_chat');if(!r||r.stopped||r.status!=='connected')throw Error('disconnected');if(!await db.runtimeAllowed(id))throw Error('inactive');
 const target=(await db.runtimeChat(id,source)).find(m=>String(m.id)===String(messageId));
 if(!target||target.wa_revoked_at||!target.external_id)throw Error('invalid_chat');
 if(!(await db.runtimeChat(id,destination)).length)throw Error('invalid_destination');
 const cached=r.quoteCache?.get(source+'|'+target.external_id),descriptor=cached?forwardDescriptor(cached.message):null;
 if(target.wa_forward_kind==='blocked'||descriptor?.kind==='blocked')throw Error('forward_unavailable');
 const kind=descriptor?.kind||target.wa_forward_kind||target.attachment_kind;
 if(!['text','image','video','audio','document'].includes(kind))throw Error('forward_unavailable');
 const originalKey={remoteJid:source,id:target.external_id,fromMe:target.direction==='out'};
 const sourceInfo={contact:source,external:target.external_id,direction:target.direction,id:String(target.id)};
 const revoked=()=>r.revoked.has(target.direction+'|'+source+'|'+target.external_id);
 let file;
 if(kind!=='text'&&target.attachment_available)file=await db.runtimeAttachment?.(id,source,target.id);
 if(kind!=='text'&&!descriptor?.native){
  if(!file||!Buffer.isBuffer(file.content))throw Error('forward_unavailable');
  const caption=file.kind==='audio'?'':forwardCaption(target.body);
  if(caption.length>1000)throw Error('forward_caption');
  if(revoked())throw Error('forward_unavailable');
  const attached=await this.sendAttachment(id,destination,{bytes:file.content,name:file.filename,mime:file.mime,caption,voice:false,audioMode:kind==='document'&&String(file.mime).startsWith('audio/')?'document':descriptor?.voice?'ptt':'mp3',forwarded:true,forwardSource:sourceInfo,manual:options.manual});return {...attached,forwarded_message_id:attached?.sent_message_id||null};
 }
 if(kind==='text'&&(typeof target.body!=='string'||!target.body.trim()||target.body.length>8000||target.attachment_name))throw Error('forward_unavailable');
 const message=kind==='text'?{conversation:target.body}:descriptor.message;
 if(revoked()||r.stopped||r.status!=='connected'||live.get(String(id))!==r||!await db.runtimeAllowed(id))throw Error('forward_unavailable');
 if(options.manual!==false)await db.runtimeSetManual(id,destination,true);
 if(revoked())throw Error('forward_unavailable');
 let sent;try{sent=await paceSend(r,1,()=>r.socket.sendMessage(destination,{forward:{key:originalKey,message},force:true}));if(!sent?.key?.id)throw Error('send_unconfirmed')}catch(e){console.warn('WhatsApp forward failed',String(id),e?.code||e?.name);throw Error('forward_failed')}
 try{
  if(kind==='text'){await db.runtimeMessage(id,destination,sent.key.id,'out',target.body,false,'human');await stampText(id,destination,sent.key.id,waTimestamp(sent?.messageTimestamp)??Date.now())}
  else{await db.runtimeOutgoingAttachment(id,destination,sent.key.id,target.body);await stampSent(id,destination,sent.key.id,waTimestamp(sent?.messageTimestamp)??Date.now())}
  await stampSentForward(id,destination,sent,kind,true);
 }catch(e){console.warn('Multibot forward history persistence failed',String(id),e?.code||e?.name);void emitSent(id,destination,{external:sent.key.id,body:target.body,type:kind,media:kind==='text'?null:{kind,mimetype:null,filename:null},origin:'human'});return {historySaved:false,forwarded_message_id:sent.key.id}}
 void emitSent(id,destination,{external:sent.key.id,body:target.body,type:kind,media:kind==='text'?null:{kind,mimetype:null,filename:null},origin:'human'});
 if(kind==='text')return {historySaved:true,forwarded_message_id:sent.key.id};
 let archiveSaved=false;
 if(file&&Buffer.isBuffer(file.content))try{archiveSaved=await db.runtimeStoreAttachment(id,destination,sent.key.id,'out',{bytes:file.content,name:file.filename,mime:file.mime,kind:file.kind})}catch{console.warn('Forward archive persistence failed',String(id))}
 return {historySaved:true,archiveSaved,forwarded_message_id:sent.key.id};
 },async sendAttachment(id,contact,input){const r=live.get(String(id));if(!validContact(contact))throw Error('invalid_chat');if(!r||r.stopped||r.status!=='connected')throw Error('disconnected');if(!await db.runtimeAllowed(id))throw Error('inactive');const messages=await db.runtimeChat(id,contact);if(!messages.length)throw Error('invalid_chat');const quoteId=input?.quoteId,quoted=quotedMessage(r,contact,messages,quoteId),quoteOptions=quoted?{quoted}:undefined;const {payload,history,archive}=await prepareChatAttachment(input);const forwarded=input?.forwarded===true;
  if(!forwarded&&!payload.audio)payload.caption=labeledReply(payload.caption,'manual');
  if(forwarded)payload.contextInfo={isForwarded:true,forwardingScore:1};const sourceRevoked=()=>input?.forwardSource&&r.revoked.has(input.forwardSource.direction+'|'+input.forwardSource.contact+'|'+input.forwardSource.external);if(forwarded&&(!input.forwardSource||sourceRevoked()||!(await db.runtimeChat(id,input.forwardSource.contact)).some(m=>String(m.id)===input.forwardSource.id&&!m.wa_revoked_at)))throw Error('forward_unavailable');if(r.stopped||r.status!=='connected'||live.get(String(id))!==r)throw Error('disconnected');if(!await db.runtimeAllowed(id))throw Error('inactive');if(input?.manual!==false)await db.runtimeSetManual(id,contact,true);if(sourceRevoked())throw Error('forward_unavailable');let sent,preverified=false;if(payload.ptt===true){if(typeof r.getAudioWaveform==='function'){try{const waveform=await r.getAudioWaveform(payload.audio,r.logger);if(waveform?.length)payload.waveform=waveform}catch{console.warn('PTT waveform unavailable',String(id))}}if(r.stopped||r.status!=='connected'||live.get(String(id))!==r||!await db.runtimeAllowed(id))throw Error('disconnected');if(sourceRevoked())throw Error('forward_unavailable');sent=await paceSend(r,1,()=>r.socket.sendMessage(contact,payload,quoteOptions));const audio=sent?.message?.audioMessage;console.log('PTT native send',String(id),JSON.stringify({ptt:audio?.ptt===true,mime:audio?.mimetype,seconds:audio?.seconds,waveformLength:audio?.waveform?.length||0,hasDirectPath:!!audio?.directPath,hasMediaKey:!!audio?.mediaKey,hasStreamingSidecar:!!audio?.streamingSidecar,fileLength:Number(audio?.fileLength)||0}));}else if(archive.kind==='audio'&&typeof r.generateWAMessage==='function'&&typeof r.socket.waUploadToServer==='function'&&typeof r.socket.relayMessage==='function'){for(let attempt=0;attempt<2;attempt++){sent=await r.generateWAMessage(contact,payload,{userJid:r.socket.user?.id,upload:r.socket.waUploadToServer.bind(r.socket),...quoteOptions});preverified=await verifySentAudio(sent,archive.bytes,r.downloadMediaMessage,{timeoutMs:15000});if(preverified)break;}if(!preverified){console.error('Audio upload verification failed before relay',String(id));throw Error('audio_upload_unverified')}if(r.stopped||r.status!=='connected'||live.get(String(id))!==r||!await db.runtimeAllowed(id))throw Error('disconnected');if(sourceRevoked())throw Error('forward_unavailable');await paceSend(r,1,()=>r.socket.relayMessage(contact,sent.message,{messageId:sent.key.id}));}else{if(sourceRevoked())throw Error('forward_unavailable');sent=await paceSend(r,1,()=>r.socket.sendMessage(contact,payload,quoteOptions))}if(!sent?.key?.id)throw Error('send_unconfirmed');const verification=archive.kind==='audio'?(preverified?Promise.resolve(true):verifySentAudio(sent,archive.bytes,r.downloadMediaMessage)).then(mediaVerified=>{console.log('Audio media verification',String(id),mediaVerified?'confirmed':'unconfirmed');return {mediaVerified}}):Promise.resolve({});void emitSent(id,contact,{external:sent.key.id,body:history,type:archive.kind,media:{kind:archive.kind,mimetype:archive.mime||null,filename:archive.name||null},origin:'human'});try{await db.runtimeOutgoingAttachment(id,contact,sent.key.id,history);await stampSent(id,contact,sent.key.id,waTimestamp(sent?.messageTimestamp)??Date.now());await stampSentForward(id,contact,sent,kindOfPayload(payload),forwarded)}catch(e){console.error('Attachment history write failed',String(id),e?.code||e?.name);return {historySaved:false,sent_message_id:sent.key.id,...await verification}}let quoteSaved;if(quoted){try{await db.runtimeSaveQuote(id,contact,sent.key.id,quoteId);quoteSaved=true}catch(e){quoteSaved=false;console.error('Attachment quote write failed',String(id),e?.code||e?.name)}}const quoteResult=quoted?{quoteSaved}:{};try{const archiveSaved=await db.runtimeStoreAttachment(id,contact,sent.key.id,'out',archive);return {historySaved:true,archiveSaved,sent_message_id:sent.key.id,...quoteResult,...await verification}}catch(e){console.error('Attachment archive write failed',String(id),e?.code||e?.name);return {historySaved:true,archiveSaved:false,sent_message_id:sent.key.id,...quoteResult,...await verification}}},async tick(){if(ticking||!ready())return;ticking=true;try{const rows=await db.runtimeWanted(),wanted=new Set(rows.map(r=>String(r.id)));for(const id of retries.keys())if(!wanted.has(id))retries.delete(id);for(const [id,r] of live)if(!wanted.has(id)||r.deadline&&Date.now()>r.deadline)await stop(id);for(const row of rows)await start(row);for(const [id,r] of live){if(r.stopped||r.status!=='connected')continue;try{await drainOutbound(id,r).catch(e=>console.error('Outbound queue drain failed',id,e?.code||e?.name));const cfg=await db.runtimeConfig(id);if(!cfg?.ai_enabled||!sharedAI?.view().enabled)continue;
 // Automatic AI reactivation: a customer waiting >10 minutes without any
 // reply (or whose timed pause expired) is answered even if the CRM timer
 // never calls the resume endpoint. Bounded per bot/tick; the atomic claim
 // makes CRM-timer vs tick races answer exactly once.
 // Reactivation scan at most ~once a minute per bot (the rule itself is
 // 10 minutes; scanning every 10s tick cost a heavy candidate query per
 // bot per tick: 600/min at 100 bots) and at most 5 answers per scan.
 // The per-bot offset staggers bots so they do not all scan together.
 if(db.runtimeResumeCandidates&&sharedAI.view().hasKey&&now()>=(r.nextResumeScanAt||0)){
  r.nextResumeScanAt=now()+55000+(Number(id)%10)*1000;
  try{for(const candidate of await db.runtimeResumeCandidates(id,{limit:5})){if(r.stopped)break;await resumeConversation(id,candidate.contact,{reason:candidate.reason==='pause_expired'?'pause_expired':'timeout_10min',wait:false})}}catch(e){console.error('AI reactivation scan failed',id,e?.code||e?.name)}
 }
 // Followups are hour-scale: scan at most every ~5 minutes per bot
 // (staggered), not on every 10s tick.
 if(!cfg.conversation_settings?.followupEnabled||!db.followupCandidates||now()<(r.nextFollowupScanAt||0))continue;
 r.nextFollowupScanAt=now()+290000+(Number(id)%10)*1000;
 for(const candidate of await db.followupCandidates(id,cfg.conversation_settings.followupHours||24)){if(r.stopped||await isManualByAlias(id,candidate.contact)||!await db.runtimeAllowed(id))continue;if(!await db.claimFollowup(id,candidate.contact,candidate.id))continue;if(!await db.runtimeReserve(id))continue;const body='Hola, ¿sigues interesado en nuestra propuesta? Si necesitas ayuda, estamos a disposición. Si prefieres no recibir seguimientos, responde BAJA.';if(r.stopped||await isManualByAlias(id,candidate.contact)||!await db.runtimeAllowed(id)||!(await db.runtimeConfig(id))?.conversation_settings?.followupEnabled||!await db.followupConsentStatus(id,candidate.contact))continue;const sent=await paceSend(r,2,()=>r.socket.sendMessage(candidate.contact,{text:labeledReply(body,'bot')}));const sentId=sent?.key?.id||randomBytes(16).toString('hex');await db.runtimeMessage(id,candidate.contact,sentId,'out',body,false,'bot');void emitSent(id,candidate.contact,{external:sentId,body,origin:'bot'});await stampText(id,candidate.contact,sent?.key?.id,waTimestamp(sent?.messageTimestamp)??Date.now());await stampSentForward(id,candidate.contact,sent,'text')}}catch(e){console.error('Followup failed',id,e?.code||e?.name)}}}finally{ticking=false}},async action(id,action){id=String(id);if(!ready())throw Error('Master key unavailable');if(actions.has(id)||closing.has(id))throw Error('Connection operation in progress');actions.add(id);try{if(['stop','relink'].includes(action))revokeLink(id);if(action==='stop'){await db.runtimeDesired(id,false);retries.delete(id);await stop(id)}else if(['start','restart','relink'].includes(action)){const row=await db.runtimeConfig(id);if(action==='relink'&&!row)throw Error('Unknown local bot');if(action==='relink'&&live.get(id)?.status==='connected')throw Error('Disconnect WhatsApp from your phone first');if(action==='relink'||row?.runtime_status==='logged_out'){await stop(id);await db.runtimeResetAuth(id)}else if(action==='restart')await stop(id);await db.runtimeDesired(id,true);retries.delete(id)}else throw Error('Invalid action')}finally{actions.delete(id)}if(action!=='stop')await this.tick()},async view(id){const row=await db.runtimeConfig(id);if(!row)return null;const r=live.get(String(id));return {...row,ai_secret:undefined,qr:r?.qr&&r.qrExpires>Date.now()&&!r.stopped?r.qr:null,status:r?.status||row.runtime_status,configured:!!(sharedAI?.view().enabled&&sharedAI.view().hasKey),mediaEnabled:!!sharedAI?.view().mediaEnabled,documentPlatformEnabled:sharedAI?.view().documentEnabled!==false,documentAnalysisEnabled:documentAnalysisAllowed(sharedAI?.view(),row.conversation_settings),audioEnabled:!!sharedAI?.view().audioEnabled,transcriptionConfigured:!!sharedAI?.view().transcriptionConfigured,owner_alerts_recent:db.ownerAlertRecent?await db.ownerAlertRecent(id).catch(()=>[]):[]}},async saveEnhancements(id,v){const cfg=ready()?await db.runtimeConfig(id):null;if(!cfg)throw Error('Unknown bot');await db.conversationSettingsSave(id,enhancementSettings({...v,documentAnalysisEnabled:v.documentAnalysisEnabled??cfg.conversation_settings?.documentAnalysisEnabled,...(v.routing_agents===undefined&&cfg.conversation_settings?.routing_agents!==undefined?{routing_agents:cfg.conversation_settings.routing_agents}:{}),...(v.owner_alert===undefined&&cfg.conversation_settings?.owner_alert!==undefined?{owner_alert:cfg.conversation_settings.owner_alert}:{}),...(v.historyMessages===undefined&&cfg.conversation_settings?.historyMessages!==undefined?{historyMessages:cfg.conversation_settings.historyMessages}:{})}))},async ownerAlertTest(id){const cfg=await db.runtimeConfig(id);if(!cfg)throw Error('Unknown bot');const alert=ownerAlertConfig(cfg.conversation_settings);if(!alert?.enabled||!alert.phone)return {status:'disabled'};const ownerJid=alert.phone+'@s.whatsapp.net';await db.runtimeSetManual?.(id,ownerJid,true).catch(()=>{});const text=ownerAlertTestText(cfg.conversation_settings,cfg.name||'');if(typeof db.scheduledCreate==='function'){const row=await db.scheduledCreate({botId:id,phone:'+'+alert.phone,jid:ownerJid,body:text,sendAt:new Date(),createdBy:'owner-alert-test'});if(!row)return {status:'failed',reason:'owner_alert_queue_full'};return {status:'queued'}}const r=live.get(String(id));if(!r||r.stopped||r.status!=='connected')return {status:'failed',reason:'disconnected'};const sent=await paceSend(r,2,()=>r.socket.sendMessage(ownerJid,{text}));await db.runtimeMessage(id,ownerJid,sent?.key?.id||randomBytes(16).toString('hex'),'out',text,false,'bot').catch(()=>{});return {status:'sent'}},async save(id,v){
 if(!ready())throw Error('Master key unavailable');
 if(typeof v.prompt!=='string'||v.prompt.includes('\0'))throw Error('Invalid prompt');
 // Browsers serialize textarea line breaks as CRLF, but maxlength counts LF.
 const prompt=v.prompt.replace(/\r\n?/g,'\n').trim();
 if(prompt.length>PROMPT_MAX_LENGTH)throw Error('Invalid prompt');
 const row=await db.runtimeConfig(id);
 if(!row)throw Error('Unknown bot');
 const activationBlocked=!!v.enabled&&!row.ai_enabled&&!sharedAI?.view()?.hasKey;
 const enabled=!!v.enabled&&!activationBlocked;
 const saved=await db.runtimeSave(id,prompt,null,enabled);
 if(saved?.prompt!==prompt||saved.ai_enabled!==enabled)throw Error('Prompt persistence verification failed');
 // Settings reactivation: turning the bot AI back on answers recent
 // pending conversations (bounded scan) instead of waiting for each
 // customer to write again.
 let pendingReplies=null;
 if(enabled&&!row.ai_enabled)pendingReplies=await resumePendingForBot(id,{reason:'settings',limit:20,minAgeMs:0}).catch(()=>null);
 return {activationBlocked,pendingReplies};
}}}

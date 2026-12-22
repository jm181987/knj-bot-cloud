import {createHmac} from 'node:crypto';
import {invalid,object} from './management-api-validation.js';
import {backoffMs,retryAfterMsFromHeaders} from './rate-guard.js';
import {buildVcard,parseVcard} from './wa-content.js';

// Messaging API helpers + outgoing webhook delivery.
// Delivery is fire-and-forget with NO retries in v1: a failed/timed-out
// delivery is logged by the caller and lost. Receivers must reconcile via
// the read endpoints (see docs/messaging-api.md).

// message.reaction/edited/deleted are opt-in like message.sent: a webhook
// created before they existed does not receive them until the CRM adds
// them with PUT (history GETs always carry the reconciled state).
// appointment.created/updated/cancelled are likewise opt-in: agenda changes
// made in KNJ (chat/panel) are pushed to the CRM so it cannot double-book;
// CRM-originated appointments (source:'crm') are never emitted back.
export const webhookEvents=Object.freeze(['message.received','message.sent','message.status','message.reaction','message.edited','message.deleted','appointment.created','appointment.updated','appointment.cancelled']);
export const messageTypes=Object.freeze(['text','image','document','audio','video','sticker','location','contact','reaction']);

// wa_status (Baileys WAMessageStatus) -> API status. null depends on direction.
export function messageStatus(waStatus,direction){
  if(waStatus===null||waStatus===undefined)return direction==='in'?'received':'sent';
  return {0:'error',1:'pending',2:'sent',3:'delivered',4:'read',5:'played'}[waStatus]??(direction==='in'?'received':'sent');
}

// Accepts "+598 94 920 949", "598-9492-0949", "59894920949". Returns digits.
export function normalizePhone(value){
  if(typeof value!=='string')throw invalid('Campo inválido: to.');
  const digits=value.replace(/[\s()-]/g,'').replace(/^\+/,'');
  if(!/^\d{8,15}$/.test(digits))throw invalid('Teléfono inválido: usa 8 a 15 dígitos con código de país.');
  return digits;
}
export const phoneToJid=phone=>phone+'@s.whatsapp.net';
// Sender identity, explicit on every message projection (webhook, history,
// conversations, send response). contact_name is ALWAYS the customer, even
// on outgoing bot/human messages, so a CRM must never use it as the sender
// name: sender_type/sender_name say who actually wrote the message.
// origin keeps its historical values (bot|human|contact|unknown);
// sender_type is the same fact with contact spelled customer.
// sender_name is the customer's name for incoming messages and null for
// bot/human/unknown (no individual operator identity is known), unless an
// emitter explicitly provides one.
export function senderIdentityFields({direction,origin,contact_name,sender_name}={}){
  const dir=direction==='in'||direction==='out'?direction:(origin==='contact'||origin==='customer'?'in':'out');
  const org=['bot','human','contact','unknown'].includes(origin)?origin:(origin==='customer'?'contact':dir==='in'?'contact':'unknown');
  const sender_type=org==='contact'?'customer':org;
  return {direction:dir,origin:org,from_me:dir==='out',sender_type,
    sender_name:sender_type==='customer'?(contact_name||null):(typeof sender_name==='string'&&sender_name?sender_name:null)};
}

// Routing signal at the delivery boundary: {area,confidence,agent_name?,
// agent_id?} for an area transfer, or {human:true,confidence} when the
// customer asked for a person (no area: the CRM assigns a human and
// pauses the AI). Anything else is dropped, never forwarded raw.
function normalizeRouting(routing){
  if(routing===null)return {routing:null};
  if(!routing||typeof routing!=='object')return {};
  const confidence=routing.confidence===null||routing.confidence===undefined?null:Number.isFinite(Number(routing.confidence))?Number(routing.confidence):null;
  const human=routing.human===true?{human:true}:{};
  if(typeof routing.area!=='string'||!routing.area.trim()){
    return routing.human===true?{routing:{human:true,confidence}}:{};
  }
  return {routing:{area:routing.area.slice(0,60),confidence,...human,
    ...(typeof routing.agent_name==='string'&&routing.agent_name.trim()?{agent_name:routing.agent_name.replace(/[\u0000-\u001f\u007f]/g,' ').replace(/\s+/g,' ').trim().slice(0,80)}:{}),
    ...((typeof routing.agent_id==='string'&&routing.agent_id.trim())||Number.isSafeInteger(routing.agent_id)?{agent_id:String(routing.agent_id).trim().slice(0,64)}:{})}};
}

// Parity fields (quoted/reaction/location/contact/ptt/edited/deleted/
// forwarded) travel additively on webhook + history payloads. They are
// re-validated here so no emitter can forward raw Baileys structures.
const cleanText=(value,max=300)=>typeof value==='string'&&value.trim()
  ?value.replace(/[\u0000-\u001f\u007f]/g,' ').replace(/\s+/g,' ').trim().slice(0,max):null;
function parityFields(m){
  const out={};
  if(typeof m.quoted_message_id==='string'&&m.quoted_message_id)out.quoted_message_id=m.quoted_message_id.slice(0,256);
  const preview=cleanText(m.quoted_preview,180);
  if(preview)out.quoted_preview=preview;
  if(m.reaction&&typeof m.reaction==='object'){
    const emoji=typeof m.reaction.emoji==='string'?m.reaction.emoji.slice(0,16):'';
    const target=typeof m.reaction.target_message_id==='string'?m.reaction.target_message_id.slice(0,256):null;
    out.reaction={emoji,target_message_id:target,from_me:m.reaction.from_me===true};
  }
  if(m.location&&typeof m.location==='object'){
    const latitude=Number(m.location.latitude),longitude=Number(m.location.longitude);
    if(Number.isFinite(latitude)&&Number.isFinite(longitude)&&latitude>=-90&&latitude<=90&&longitude>=-180&&longitude<=180)
      out.location={latitude,longitude,name:cleanText(m.location.name,200),address:cleanText(m.location.address,300),
        ...(m.location.live===true?{live:true}:{})};
  }
  if(m.contact_card&&typeof m.contact_card==='object'){
    const name=cleanText(m.contact_card.name,120);
    const phone=typeof m.contact_card.phone==='string'&&/^\d{8,15}$/.test(m.contact_card.phone)?m.contact_card.phone:null;
    if(name||phone)out.contact_card={name,phone};
  }
  if(m.ptt===true)out.ptt=true;
  if(m.edited===true)out.edited=true;
  if(m.deleted===true)out.deleted=true;
  if(m.forwarded===true)out.forwarded=true;
  return out;
}
export {parityFields};
// Guarantee the full documented webhook shape at the delivery boundary, so
// no emitter (or a message.status whose stored row is not found yet) can
// send a payload without direction/origin/sender identity. Unknown values
// are explicit nulls / origin:"unknown", never absent fields.
export function normalizeWebhookMessage(event,message={}){
  const m=message&&typeof message==='object'?message:{};
  const direction=m.direction==='in'||m.direction==='out'?m.direction:(event==='message.received'?'in':'out');
  const identity=senderIdentityFields({...m,direction});
  const {routing:_rawRouting,quoted_message_id:_q,quoted_preview:_qp,reaction:_r,location:_l,contact_card:_c,ptt:_p,edited:_e,deleted:_d,forwarded:_f,...rest}=m;
  return {...rest,
    contact:m.contact??m.phone??null,phone:m.phone??null,jid:m.jid??null,lid:m.lid??null,
    contact_name:m.contact_name??null,...identity,
    body:m.body??null,type:m.type??null,media:m.media??null,...parityFields(m),...normalizeRouting(m.routing),
    status:m.status??(direction==='in'?'received':'sent'),created_at:m.created_at??null};
}

// "59894920949@s.whatsapp.net" / "59894920949:3@s.whatsapp.net" / lid -> digits part.
export const jidToPhone=contact=>String(contact??'').split('@')[0].split(':')[0];

function isPrivateIpv4(host){
  const parts=host.split('.');
  if(parts.length!==4||parts.some(p=>!/^\d{1,3}$/.test(p)||Number(p)>255))return false;
  const [a,b]=parts.map(Number);
  return a===0||a===10||a===127||(a===169&&b===254)||(a===172&&b>=16&&b<=31)||
    (a===192&&b===168)||(a===192&&b===0)||(a===198&&(b===18||b===19))||a>=224;
}
function isPrivateHost(hostname){
  const host=hostname.toLowerCase().replace(/\.$/,'').replace(/^\[|\]$/g,'');
  if(!host||host==='localhost'||host.endsWith('.localhost')||host.endsWith('.local')||host.endsWith('.internal'))return true;
  if(isPrivateIpv4(host))return true;
  if(host.includes(':')){ // IPv6 literal
    if(host==='::'||host==='::1')return true;
    if(/^(fe[89ab]|f[cd])/.test(host))return true; // link-local fe80::/10, unique-local fc00::/7
    const mapped=host.match(/::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if(mapped)return isPrivateIpv4(mapped[1]);
    return false;
  }
  return !host.includes('.'); // bare intranet names are not public endpoints
}
// HTTPS-only public URL. Note: this validates the literal host; it does not
// resolve DNS, so a public name resolving to a private address is not
// detected (documented limitation). Redirects are never followed on delivery.
export function validateHttpsUrl(value,field='url'){
  if(typeof value!=='string'||value.length>2048||value.includes('\0'))throw invalid('Campo inválido: '+field+'.');
  let url;
  try{url=new URL(value)}catch{throw invalid('URL inválida: '+field+'.')}
  if(url.protocol!=='https:'||url.username||url.password||isPrivateHost(url.hostname))
    throw invalid('La URL debe ser HTTPS pública (sin localhost ni IP privadas): '+field+'.');
  return url.toString();
}

function optionalString(v,key,max){
  if(!Object.hasOwn(v,key)||v[key]===undefined)return undefined;
  if(typeof v[key]!=='string'||v[key].length>max||v[key].includes('\0'))throw invalid('Campo inválido: '+key+'.');
  return v[key];
}

// paused_until: null/absent = indefinite pause; otherwise a future ISO
// date-time at most 30 days ahead. Returns normalized ISO string or null.
export function pausedUntil(value,now=Date.now()){
  if(value===null||value===undefined)return null;
  if(typeof value!=='string')throw invalid('Campo inválido: paused_until.');
  const time=Date.parse(value);
  if(!Number.isFinite(time)||time<=now||time>now+30*24*60*60*1000)
    throw invalid('paused_until debe ser una fecha futura (máx. 30 días) o null.');
  return new Date(time).toISOString();
}

// PATCH .../conversations/{phone}/ai body: {ai_enabled:boolean,paused_until?,
// reason?,answer_pending?}. Reactivating (ai_enabled:true) answers the
// customer's pending message by default (global reactivation rule); reason
// records who reactivated ('manual' agent, 'timeout_10min' CRM timer,
// 'pause_expired', 'settings') and answer_pending:false opts out of the
// immediate pending reply (flag only, next incoming still gets the AI).
export const aiResumeReasons=Object.freeze(['manual','timeout_10min','pause_expired','settings']);
export function conversationAiFields(v,now=Date.now()){
  object(v,['ai_enabled','paused_until','reason','answer_pending']);
  if(typeof v.ai_enabled!=='boolean')throw invalid('Campo inválido: ai_enabled.');
  if(v.ai_enabled&&Object.hasOwn(v,'paused_until')&&v.paused_until!==null)
    throw invalid('paused_until solo aplica con ai_enabled: false.');
  if(Object.hasOwn(v,'reason')&&(!v.ai_enabled||!aiResumeReasons.includes(v.reason)))
    throw invalid('Campo inválido: reason.');
  if(Object.hasOwn(v,'answer_pending')&&(!v.ai_enabled||typeof v.answer_pending!=='boolean'))
    throw invalid('Campo inválido: answer_pending.');
  return {ai_enabled:v.ai_enabled,paused_until:v.ai_enabled?null:pausedUntil(v.paused_until,now),
    ...(Object.hasOwn(v,'reason')?{reason:v.reason}:{}),
    ...(Object.hasOwn(v,'answer_pending')?{answer_pending:v.answer_pending}:{})};
}
// POST .../conversations/{phone}/ai/resume body: {reason?,answer_pending?}
// (both optional; empty body = manual reactivation answering the pending).
export function conversationAiResumeFields(v){
  if(v===undefined||v===null)v={};
  object(v,['reason','answer_pending'],{empty:true});
  if(Object.hasOwn(v,'reason')&&!aiResumeReasons.includes(v.reason))
    throw invalid('Campo inválido: reason.');
  if(Object.hasOwn(v,'answer_pending')&&typeof v.answer_pending!=='boolean')
    throw invalid('Campo inválido: answer_pending.');
  return {ai_enabled:true,paused_until:null,
    ...(Object.hasOwn(v,'reason')?{reason:v.reason}:{}),
    ...(Object.hasOwn(v,'answer_pending')?{answer_pending:v.answer_pending}:{})};
}

const messageIdField=(v,key)=>{
  const value=v[key];
  if(typeof value!=='string'||!value.trim()||value.length>256||/[\u0000-\u001f\u007f]/.test(value))
    throw invalid('Campo inválido: '+key+'.');
  return value.trim();
};
// One emoji (grapheme-ish: ZWJ sequences and skin tones allowed), or ''
// to remove our reaction. ASCII text is not an emoji.
function reactionEmoji(value){
  if(value==='')return '';
  if(typeof value!=='string'||value.length>16||/[\u0000-\u001f\u007fA-Za-z0-9\s]/.test(value)
    ||!/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2764}\u{2B50}\u{203C}\u{2049}]/u.test(value))
    throw invalid('Campo inválido: reaction (un emoji, o "" para quitarla).');
  return value;
}
function locationFields(value){
  object(value,['latitude','longitude','name','address']);
  const {latitude,longitude}=value;
  if(typeof latitude!=='number'||!Number.isFinite(latitude)||latitude<-90||latitude>90
    ||typeof longitude!=='number'||!Number.isFinite(longitude)||longitude<-180||longitude>180)
    throw invalid('Campo inválido: location (latitude -90..90, longitude -180..180).');
  const out={latitude,longitude};
  for(const key of ['name','address']){
    const text=optionalString(value,key,key==='name'?200:300);
    if(text!==undefined){if(!text.trim())throw invalid('Campo inválido: location.'+key+'.');out[key]=text.trim()}
  }
  return out;
}
function contactCardFields(v){
  // {contact:{name,phone}} | {contact:{vcard}} | {vcard:"BEGIN:VCARD..."}
  const source=Object.hasOwn(v,'contact')?v.contact:{vcard:v.vcard};
  object(source,['name','phone','vcard']);
  if(Object.hasOwn(source,'vcard')){
    if(Object.hasOwn(source,'name')||Object.hasOwn(source,'phone'))
      throw invalid('contact: usa name+phone o vcard, no ambos.');
    if(typeof source.vcard!=='string'||source.vcard.length>4000||!/^BEGIN:VCARD/i.test(source.vcard.trim())
      ||!/END:VCARD/i.test(source.vcard))throw invalid('Campo inválido: vcard.');
    const parsed=parseVcard(source.vcard);
    if(!parsed.name&&!parsed.phone)throw invalid('vcard sin FN ni TEL utilizable.');
    return {vcard:source.vcard.trim(),name:parsed.name,phone:parsed.phone};
  }
  const name=optionalString(source,'name',120);
  if(!name||!name.trim())throw invalid('Campo inválido: contact.name.');
  const phone=normalizePhone(source.phone);
  return {name:name.trim(),phone,vcard:buildVcard({name:name.trim(),phone})};
}

export function messageFields(v){
  object(v,['to','type','text','media_url','caption','filename','mimetype','pause_ai','paused_until',
    'quoted_message_id','reaction','target_message_id','location','contact','vcard','ptt','voice']);
  const to=normalizePhone(v.to);
  if(!messageTypes.includes(v.type))throw invalid('Campo inválido: type.');
  const out={to,type:v.type};
  // Optional human takeover: pause_ai pauses the AI for this conversation
  // before sending (same state as PATCH .../conversations/{phone}/ai).
  // Omitted/false keeps the historical behavior: sending does not pause.
  if(Object.hasOwn(v,'pause_ai')){
    if(typeof v.pause_ai!=='boolean')throw invalid('Campo inválido: pause_ai.');
    out.pause_ai=v.pause_ai;
  }
  if(Object.hasOwn(v,'paused_until')){
    if(!out.pause_ai)throw invalid('paused_until requiere pause_ai: true.');
    out.paused_until=pausedUntil(v.paused_until);
  }
  // Reply/quote: the runtime validates the quoted message exists in this
  // instance+chat (404 quoted_message_not_found) and that its content is
  // still quotable (409 quote_unavailable for media no longer cached).
  if(Object.hasOwn(v,'quoted_message_id')){
    if(v.type==='reaction')throw invalid('Una reacción no admite quoted_message_id; usa target_message_id.');
    out.quoted_message_id=messageIdField(v,'quoted_message_id');
  }
  const reject=(keys,what)=>{if(keys.some(k=>Object.hasOwn(v,k)))throw invalid(what)};
  if(v.type==='reaction'){
    reject(['text','media_url','caption','filename','mimetype','location','contact','vcard','ptt','voice'],
      'Una reacción solo admite to, target_message_id y reaction.');
    out.target_message_id=messageIdField(v,'target_message_id');
    if(!Object.hasOwn(v,'reaction'))throw invalid('Campo inválido: reaction.');
    out.reaction=reactionEmoji(v.reaction);
    return out;
  }
  reject(['reaction','target_message_id'],'reaction/target_message_id solo aplican a type: reaction.');
  if(v.type==='location'){
    reject(['text','media_url','caption','filename','mimetype','contact','vcard','ptt','voice'],
      'Una ubicación solo admite to, location y quoted_message_id.');
    out.location=locationFields(v.location);
    return out;
  }
  reject(['location'],'location solo aplica a type: location.');
  if(v.type==='contact'){
    reject(['text','media_url','caption','filename','mimetype','ptt','voice'],
      'Un contacto solo admite to, contact/vcard y quoted_message_id.');
    out.contact_card=contactCardFields(v);
    return out;
  }
  reject(['contact','vcard'],'contact/vcard solo aplican a type: contact.');
  if(Object.hasOwn(v,'ptt')||Object.hasOwn(v,'voice')){
    if(v.type!=='audio')throw invalid('ptt/voice solo aplican a type: audio.');
    for(const key of ['ptt','voice'])
      if(Object.hasOwn(v,key)&&typeof v[key]!=='boolean')throw invalid('Campo inválido: '+key+'.');
    if(Object.hasOwn(v,'ptt')&&Object.hasOwn(v,'voice')&&v.ptt!==v.voice)
      throw invalid('ptt y voice se contradicen.');
    out.ptt=v.ptt??v.voice;
  }
  if(v.type==='text'){
    reject(['media_url','caption','filename','mimetype'],
      'Un mensaje de texto no admite media_url, caption, filename ni mimetype.');
    const text=optionalString(v,'text',8000);
    if(!text||!text.trim())throw invalid('Campo inválido: text.');
    out.text=text;
    return out;
  }
  // Media by URL: image | video | document | audio | sticker (webp).
  if(Object.hasOwn(v,'text'))throw invalid('Para media usa caption, no text.');
  out.media_url=validateHttpsUrl(v.media_url,'media_url');
  const caption=optionalString(v,'caption',1024);
  if(caption!==undefined){
    if(!['image','video','document'].includes(v.type))
      throw invalid('caption solo aplica a image, video y document.');
    out.caption=caption;
  }
  const filename=optionalString(v,'filename',255);
  if(filename!==undefined){
    if(v.type!=='document'||!filename.trim()||/[/\\]/.test(filename))throw invalid('Campo inválido: filename.');
    out.filename=filename.trim();
  }
  const mimetype=optionalString(v,'mimetype',100);
  if(mimetype!==undefined){
    if(!/^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/i.test(mimetype))throw invalid('Campo inválido: mimetype.');
    out.mimetype=mimetype.toLowerCase();
  }
  if(v.type==='sticker'){
    if(out.mimetype&&out.mimetype!=='image/webp')
      throw invalid('Un sticker debe ser image/webp.');
    out.mimetype='image/webp';
  }
  if(v.type==='audio'&&out.ptt&&!out.mimetype)out.mimetype='audio/ogg';
  return out;
}

// Baileys sendMessage payload for validated fields. Media is by URL only;
// Baileys downloads it, so the URL must stay reachable until WhatsApp
// accepts it. Reaction key.fromMe/remoteJid are resolved by the runtime
// against the stored target; the payload here carries the target id.
export function baileysPayload(fields){
  if(fields.type==='text')return {text:fields.text};
  if(fields.type==='reaction')
    return {react:{text:fields.reaction,key:{id:fields.target_message_id,remoteJid:phoneToJid(fields.to),fromMe:false}}};
  if(fields.type==='location')return {location:{
    degreesLatitude:fields.location.latitude,degreesLongitude:fields.location.longitude,
    ...(fields.location.name?{name:fields.location.name}:{}),
    ...(fields.location.address?{address:fields.location.address}:{})}};
  if(fields.type==='contact')return {contacts:{
    displayName:fields.contact_card.name||fields.contact_card.phone||'Contacto',
    contacts:[{displayName:fields.contact_card.name||'',vcard:fields.contact_card.vcard}]}};
  const media={url:fields.media_url};
  if(fields.type==='image')return {image:media,...(fields.caption!==undefined?{caption:fields.caption}:{}),...(fields.mimetype?{mimetype:fields.mimetype}:{})};
  if(fields.type==='video')return {video:media,...(fields.caption!==undefined?{caption:fields.caption}:{}),...(fields.mimetype?{mimetype:fields.mimetype}:{})};
  if(fields.type==='sticker')return {sticker:media,mimetype:'image/webp'};
  if(fields.type==='audio')return {audio:media,...(fields.ptt?{ptt:true,mimetype:'audio/ogg; codecs=opus'}
    :fields.mimetype?{mimetype:fields.mimetype}:{})};
  return {document:media,fileName:fields.filename||'documento',...(fields.caption!==undefined?{caption:fields.caption}:{}),...(fields.mimetype?{mimetype:fields.mimetype}:{})};
}

// POST .../messages/{message_id}/actions body. edit/delete/forward/read
// act on that message; typing acts on its chat (presence). pause_ai only
// applies to forward (destination conversation takeover).
export const messageActions=Object.freeze(['edit','delete','forward','read','typing']);
export function messageActionFields(v){
  object(v,['action','text','to','state','pause_ai','paused_until']);
  if(!messageActions.includes(v.action))throw invalid('Campo inválido: action.');
  const out={action:v.action};
  const reject=(keys,what)=>{if(keys.some(k=>Object.hasOwn(v,k)))throw invalid(what)};
  if(v.action==='edit'){
    reject(['to','state','pause_ai','paused_until'],'edit solo admite text.');
    const text=optionalString(v,'text',4000);
    if(!text||!text.trim())throw invalid('Campo inválido: text.');
    out.text=text.trim();
  }else if(v.action==='forward'){
    reject(['text','state'],'forward solo admite to y pause_ai.');
    out.to=normalizePhone(v.to);
    if(Object.hasOwn(v,'pause_ai')){
      if(typeof v.pause_ai!=='boolean')throw invalid('Campo inválido: pause_ai.');
      out.pause_ai=v.pause_ai;
    }
    if(Object.hasOwn(v,'paused_until')){
      if(!out.pause_ai)throw invalid('paused_until requiere pause_ai: true.');
      out.paused_until=pausedUntil(v.paused_until);
    }
  }else if(v.action==='typing'){
    reject(['text','to','pause_ai','paused_until'],'typing solo admite state.');
    const state=v.state??'composing';
    if(!['composing','recording','paused'].includes(state))throw invalid('Campo inválido: state.');
    out.state=state;
  }else{
    reject(['text','to','state','pause_ai','paused_until'],v.action+' no admite campos extra.');
  }
  return out;
}

export function webhookFields(v){
  object(v,['url','secret','events','enabled']);
  const out={url:validateHttpsUrl(v.url,'url'),events:[],enabled:true};
  if(!Array.isArray(v.events)||v.events.length>webhookEvents.length||new Set(v.events).size!==v.events.length||v.events.some(e=>!webhookEvents.includes(e)))
    throw invalid('Campo inválido: events.');
  out.events=[...v.events];
  if(Object.hasOwn(v,'enabled')){
    if(typeof v.enabled!=='boolean')throw invalid('Campo inválido: enabled.');
    out.enabled=v.enabled;
  }
  if(Object.hasOwn(v,'secret')&&v.secret!==undefined){
    if(typeof v.secret!=='string'||v.secret.length<16||v.secret.length>200||v.secret.includes('\0'))
      throw invalid('El secreto del webhook debe tener entre 16 y 200 caracteres.');
    out.secret=v.secret;
  }
  return out;
}

export const signWebhook=(secret,rawBody)=>'sha256='+createHmac('sha256',secret).update(rawBody).digest('hex');

// One delivery attempt. Never follows redirects (a 3xx is a failure), so a
// public URL cannot bounce the payload to a private host.
export async function deliverWebhook({config,event,instance_id,company_id,message,appointment,fetchImpl=globalThis.fetch,timeoutMs=10000}){
  if(!config?.enabled||!config.url||!config.secret||!config.events?.includes(event))return false;
  // Appointment events carry {appointment} instead of {message}; the
  // envelope (event/instance_id/company_id) and HMAC signing are identical.
  const rawBody=JSON.stringify(appointment!=null
    ?{event,instance_id:String(instance_id),company_id:company_id==null?null:String(company_id),appointment}
    :{event,instance_id:String(instance_id),company_id:company_id==null?null:String(company_id),message:normalizeWebhookMessage(event,message)});
  const response=await fetchImpl(config.url,{
    method:'POST',
    redirect:'manual',
    signal:AbortSignal.timeout(timeoutMs),
    headers:{'Content-Type':'application/json','X-KNJ-Event':event,'X-KNJ-Signature':signWebhook(config.secret,rawBody)},
    body:rawBody
  });
  // Free the keep-alive socket promptly; the body carries nothing we use.
  await response.body?.cancel?.().catch(()=>{});
  if(response.status>=300&&response.status<400)throw Object.assign(Error('webhook_redirect_not_followed'),{status:response.status});
  if(!response.ok)throw Object.assign(Error('webhook_http_'+response.status),
    {status:response.status,retryAfterMs:retryAfterMsFromHeaders(response.headers)});
  return true;
}

// Fire-and-forget dispatcher: resolves false instead of throwing so webhook
// problems can never block or break the bot flow. getMessage optionally
// enriches partial messages (status events) with body/type/created_at.
//
// Burst hardening (a slow CRM must not pile work onto this process):
// - Baileys reports the same ack twice (messages.update and
//   message-receipt.update), so message.status is coalesced per message:
//   only a strictly higher status than the last dispatched one is sent.
//   A failed delivery forgets its rank, so a later duplicate can still go.
// - Deliveries run with bounded concurrency and a bounded queue; overflow
//   drops message.status first (receivers reconcile via the read endpoints,
//   as documented for lost deliveries), never message.received/sent if a
//   queued status can be evicted instead.
// - Multi-company fairness/isolation: config cache, status coalescing,
//   concurrency and queue caps are all keyed per instance, and each
//   instance may hold only part of the global delivery slots/queue, so one
//   company's slow or noisy webhook cannot starve or evict another
//   company's events. The scheduler skips instances at their cap instead
//   of blocking behind them (no head-of-line blocking).
// - The webhook config is cached per instance for configTtlMs (default 2s),
//   so a burst does not cost one DB lookup per event; a config change
//   (URL/secret/enabled/events) applies to events within that window.
// - Per-event outcome counts flush to the log every statsIntervalMs so an
//   excess can be attributed (delivered/failed/coalesced/dropped/skipped)
//   without logging every delivery.
const statusRank=Object.freeze({error:0,pending:1,sent:2,delivered:3,read:4,played:5});
export function createWebhookDispatcher({getConfig,getMessage,fetchImpl,timeoutMs=10000,log=console.warn,now=Date.now,random=Math.random,configTtlMs=2000,maxConcurrent=8,maxQueue=200,maxConcurrentPerInstance=2,maxQueuePerInstance=50,statsIntervalMs=60000,backoffBaseMs=1000,backoffCapMs=60000}={}){
  const counts=new Map(),configCache=new Map(),statusSeen=new Map(),queue=[];
  const activeByInstance=new Map(),queuedByInstance=new Map();
  // Per-instance failure cooldown: instanceId -> {failures,until}. A CRM
  // answering 429/5xx (or timing out) fast would otherwise be hit at full
  // concurrency rate (2 in flight per instance, ~40/s at 50ms responses)
  // for every new event. After a failure the instance pauses with
  // exponential backoff + jitter (Retry-After honored as a floor); queued
  // events wait in the bounded queue instead of hammering, other
  // instances are unaffected, and a success resets the backoff.
  const cooldowns=new Map();let cooldownTimer=null;
  let active=0;
  const bump=(map,key,delta)=>{const value=(map.get(key)||0)+delta;if(value<=0)map.delete(key);else map.set(key,value)};
  const count=(event,outcome)=>counts.set(event+':'+outcome,(counts.get(event+':'+outcome)||0)+1);
  const stats=()=>Object.fromEntries(counts);
  if(statsIntervalMs>0){
    const timer=setInterval(()=>{if(counts.size){log('Messaging webhook summary',JSON.stringify(stats()));counts.clear()}},statsIntervalMs);
    timer.unref();
  }
  const configFor=instanceId=>{
    const hit=configCache.get(String(instanceId));
    if(hit&&now()-hit.at<configTtlMs)return hit.promise;
    const promise=Promise.resolve().then(()=>getConfig(instanceId));
    configCache.set(String(instanceId),{at:now(),promise});
    promise.catch(()=>{if(configCache.get(String(instanceId))?.promise===promise)configCache.delete(String(instanceId))});
    return promise;
  };
  async function run(job){
    const {instanceId,event,message,appointment,statusKey,rank}=job;
    try{
      const config=await configFor(instanceId);
      if(!config?.enabled||!config.events?.includes(event)){count(event,'skipped');return false}
      let full=message;
      if(!appointment&&getMessage&&message?.body===undefined){
        const stored=await getMessage(instanceId,message.id).catch(()=>null);
        // Stored row enriches body/name/phone/origin; the event wins,
        // except nulls (e.g. unresolved LID) never erase known values, and
        // an origin:"unknown" event never downgrades a known bot/human/
        // contact origin (same for its derived sender_type/sender_name).
        if(stored){const eventFields=Object.fromEntries(Object.entries(message).filter(([,v])=>v!==null&&v!==undefined));
          if(eventFields.origin==='unknown'&&stored.origin&&stored.origin!=='unknown'){delete eventFields.origin;delete eventFields.sender_type;delete eventFields.sender_name}
          full={...stored,...eventFields}}
      }
      const delivered=await deliverWebhook({config,event,instance_id:instanceId,company_id:config.company_id,message:full,appointment,fetchImpl,timeoutMs});
      if(delivered)cooldowns.delete(String(instanceId));
      count(event,delivered?'delivered':'skipped');
      return delivered;
    }catch(e){
      count(event,'failed');
      const prior=cooldowns.get(String(instanceId))?.failures||0;
      const failures=prior+1;
      const waitMs=backoffMs(failures,{baseMs:backoffBaseMs,capMs:backoffCapMs,retryAfterMs:e?.retryAfterMs??null,random});
      cooldowns.set(String(instanceId),{failures,until:now()+waitMs});
      count(event,'backoff');
      // Forget the coalescing rank so a duplicate ack can retry delivery.
      if(statusKey&&statusSeen.get(statusKey)?.rank===rank)statusSeen.delete(statusKey);
      log('Messaging webhook delivery failed',String(instanceId),event,e?.code||e?.name||'error');
      return false;
    }
  }
  const pump=()=>{
    while(active<maxConcurrent&&queue.length){
      // First queued job whose instance is under its own cap and not in
      // failure cooldown; instances at their cap or cooling down are
      // skipped, never blocking other companies behind them.
      const time=now();
      const index=queue.findIndex(job=>(activeByInstance.get(String(job.instanceId))||0)<maxConcurrentPerInstance
        &&(cooldowns.get(String(job.instanceId))?.until??0)<=time);
      if(index<0){
        // Everything queued is cooling down: wake up when the first
        // cooldown expires instead of polling.
        const next=Math.min(...queue.map(job=>cooldowns.get(String(job.instanceId))?.until??Infinity));
        if(Number.isFinite(next)&&!cooldownTimer){
          cooldownTimer=setTimeout(()=>{cooldownTimer=null;pump()},Math.max(1,next-time));
        }
        return;
      }
      const [job]=queue.splice(index,1);
      bump(queuedByInstance,String(job.instanceId),-1);
      active++;bump(activeByInstance,String(job.instanceId),1);
      run(job).then(job.resolve,job.resolve).finally(()=>{active--;bump(activeByInstance,String(job.instanceId),-1);pump()});
    }
  };
  return {
    stats,
    dispatch(instanceId,event,message,appointment){
      let statusKey=null,rank=null;
      if(event==='message.status'&&message?.id&&Object.hasOwn(statusRank,message.status)){
        rank=statusRank[message.status];
        statusKey=String(instanceId)+'|'+message.id;
        const seen=statusSeen.get(statusKey);
        if(seen&&seen.rank>=rank){count(event,'coalesced');return Promise.resolve(false)}
        statusSeen.set(statusKey,{rank,at:now()});
        if(statusSeen.size>5000)for(const [k,v] of statusSeen){if(now()-v.at>600000||statusSeen.size>5000)statusSeen.delete(k);else break}
      }
      return new Promise(resolve=>{
        const job={instanceId,event,message,appointment,statusKey,rank,resolve};
        const instanceQueued=queuedByInstance.get(String(instanceId))||0;
        const instanceFull=instanceQueued>=maxQueuePerInstance;
        const globalFull=queue.length>=maxQueue;
        if(instanceFull||globalFull){
          // Overflow: status events are the expendable ones. Prefer
          // evicting this instance's own queued status; another instance's
          // status is evicted only when the global queue is full, and a
          // received/sent event is dropped rather than evicting another
          // company's received/sent.
          let evict=-1;
          if(event!=='message.status'){
            evict=queue.findIndex(j=>j.event==='message.status'&&String(j.instanceId)===String(instanceId));
            if(evict<0&&globalFull)evict=queue.findIndex(j=>j.event==='message.status');
          }
          if(evict<0){
            count(event,'dropped');
            if(statusKey&&statusSeen.get(statusKey)?.rank===rank)statusSeen.delete(statusKey);
            resolve(false);return;
          }
          const [dropped]=queue.splice(evict,1);
          bump(queuedByInstance,String(dropped.instanceId),-1);
          count(dropped.event,'dropped');
          if(dropped.statusKey&&statusSeen.get(dropped.statusKey)?.rank===dropped.rank)statusSeen.delete(dropped.statusKey);
          dropped.resolve(false);
        }
        queue.push(job);bump(queuedByInstance,String(instanceId),1);pump();
      });
    }
  };
}

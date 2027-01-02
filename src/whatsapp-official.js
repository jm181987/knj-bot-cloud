// WhatsApp Business Platform (Cloud API) adapter: the official Meta
// provider, selectable per bot as an alternative to Baileys. One place
// owns the Graph payload shapes, webhook parsing and Meta error mapping
// so a Graph version change never spreads through the channel runtime.
// Access tokens and the app secret are only handled server-side here and
// in channel-runtime; nothing in this module logs them.
import {verifyMetaSignature} from './instagram-client.js';

const error=(code,message,extra={})=>Object.assign(Error(message),{code,...extra});
export const whatsappWindowMs=24*60*60*1000;
export const whatsappMediaMaxBytes=16*1024*1024;

const safeText=v=>String(v??'').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g,' ').trim();
const metaId=v=>typeof v==='string'&&/^[1-9]\d{4,24}$/.test(v)?v:null;

// One canonical peer per person: digits only, country code included.
// +598 94 920 949, 59894920949 and 0059894920949 are the same contact.
export function normalizeWhatsappPhone(value){
 let digits=String(value??'').replace(/\D/g,'');
 if(digits.startsWith('00'))digits=digits.slice(2);
 return /^[1-9]\d{7,14}$/.test(digits)?digits:null;
}

export function whatsappWindowOpen(lastInboundAt,now=Date.now()){
 const at=lastInboundAt?Date.parse(lastInboundAt):NaN;
 return Number.isFinite(at)&&now-at<whatsappWindowMs&&at-now<5*60*1000;
}

// Validates the panel form. Returns normalized credentials or throws an
// actionable CHANNEL_WA_* error naming the exact field at fault.
export function whatsappCredentialsInput(input={}){
 const phoneNumberId=metaId(String(input.phoneNumberId??'').trim());
 if(!phoneNumberId)throw error('CHANNEL_WA_PHONE_ID','Falta el ID del número: es el número largo que Meta muestra junto a tu número en WhatsApp → Configuración de la API. También puedes pegar toda la pantalla en la caja «Pegá todo junto».');
 // WABA is optional in the form: KNJ detects it from the token
 // (debug_token granular scopes) and only asks when detection fails.
 const wabaRaw=String(input.wabaId??'').trim();
 const wabaId=wabaRaw?metaId(wabaRaw):null;
 if(wabaRaw&&!wabaId)throw error('CHANNEL_WA_WABA_ID','La cuenta de WhatsApp Business (WABA) debe ser el número largo que muestra Meta, o déjala vacía y KNJ la detecta desde el token.');
 const accessToken=String(input.accessToken??'').trim();
 if(accessToken.length<20||accessToken.length>1024||/\s/.test(accessToken))
  throw error('CHANNEL_WA_TOKEN','Falta el token completo, sin espacios. Si venció, generá uno nuevo en Meta y pegalo acá.');
 // App secret is optional: with it the webhook signature is verified;
 // without it the panel warns clearly and recommends adding it.
 const appSecret=String(input.appSecret??'').trim();
 if(appSecret&&(appSecret.length<16||appSecret.length>256||/\s/.test(appSecret)))
  throw error('CHANNEL_WA_APP_SECRET','El app secret debe pegarse completo y sin espacios, o déjalo vacío. Está en Meta → tu app → Configuración → Básica.');
 const templateName=String(input.templateName??'').trim();
 if(templateName&&!/^[a-z0-9_]{1,512}$/.test(templateName))
  throw error('CHANNEL_WA_TEMPLATE','El nombre de la plantilla por defecto va en minúsculas, números y guiones bajos, tal cual está aprobada en Meta.');
 const templateLang=String(input.templateLang??'').trim()||'es';
 if(!/^[a-z]{2,3}(_[A-Z]{2})?$/.test(templateLang))
  throw error('CHANNEL_WA_TEMPLATE','El idioma de la plantilla debe ser un código de Meta, por ejemplo es, es_UY o pt_BR.');
 return {phoneNumberId,wabaId,accessToken,appSecret,templateName,templateLang};
}


// "Pegá todo junto": the owner pastes the whole Meta API-setup screen
// (or a note with the values) and KNJ extracts what it recognizes.
// Labeled values win; a bare EAA… token is recognized by shape.
export function parseWhatsappPaste(text){
 const raw=String(text??'').slice(0,20000);
 const out={};
 const labeled=(patterns)=>{for(const re of patterns){const m=raw.match(re);if(m)return m[1]}return null};
 const phone=labeled([/phone[_ ]?number[_ ]?id["'\s:=]+([1-9]\d{4,24})/i,
  /id del (?:número|numero|teléfono|telefono)["'\s:=]+([1-9]\d{4,24})/i]);
 if(phone)out.phoneNumberId=phone;
 const waba=labeled([/(?:waba[_ ]?id|whatsapp[_ ]?business[_ ]?account[_ ]?id)["'\s:=]+([1-9]\d{4,24})/i,
  /id de la cuenta de whatsapp business["'\s:=]+([1-9]\d{4,24})/i,
  /cuenta de whatsapp business["'\s:=]+([1-9]\d{4,24})/i]);
 if(waba&&waba!==out.phoneNumberId)out.wabaId=waba;
 const token=labeled([/(?:access[_ ]?token|token de acceso|token permanente|token)["'\s:=]+([A-Za-z0-9_\-]{20,1024})/i])
  ||(raw.match(/\b(EAA[A-Za-z0-9_\-]{20,1000})\b/)||[])[1];
 if(token&&!/^\d+$/.test(token))out.accessToken=token;
 const secret=labeled([/(?:app[_ ]?secret|clave secreta de la app|secreto de la app)["'\s:=]+([A-Za-z0-9_\-]{16,256})/i]);
 if(secret&&secret!==out.accessToken)out.appSecret=secret;
 return out;
}

// debug_token granular_scopes carry the WABA ids the token can act on;
// that is how the form avoids asking for the WABA at all.
export function wabaIdFromDebugToken(result){
 const scopes=result?.data?.granular_scopes;
 if(!Array.isArray(scopes))return null;
 for(const name of ['whatsapp_business_messaging','whatsapp_business_management']){
  const scope=scopes.find(s=>s?.scope===name);
  for(const id of Array.isArray(scope?.target_ids)?scope.target_ids:[]){
   const found=metaId(String(id));if(found)return found;
  }
 }
 return null;
}

const mediaKinds={image:'image',audio:'audio',voice:'audio',video:'video',document:'document',sticker:'image'};
const mediaLabels={image:'[Imagen]',audio:'[Audio]',video:'[Video]',document:'[Documento]',sticker:'[Sticker]'};

// Normalizes one webhook payload into channel events. Unknown fields are
// ignored on purpose; statuses and messages are the subscribed contract.
export function whatsappOfficialEvents(payload){
 if(payload?.object!=='whatsapp_business_account'||!Array.isArray(payload.entry))return [];
 const events=[];
 for(const entry of payload.entry.slice(0,50)){
  const wabaId=metaId(String(entry?.id??''));
  if(!Array.isArray(entry.changes))continue;
  for(const change of entry.changes.slice(0,50)){
   if(change?.field!=='messages')continue;
   const value=change.value||{};
   const phoneNumberId=metaId(String(value.metadata?.phone_number_id??''));
   if(!phoneNumberId)continue;
   const names=new Map();
   for(const contact of Array.isArray(value.contacts)?value.contacts.slice(0,100):[]){
    const peer=normalizeWhatsappPhone(contact?.wa_id);
    if(peer)names.set(peer,safeText(contact?.profile?.name).slice(0,120));
   }
   for(const item of Array.isArray(value.messages)?value.messages.slice(0,100):[]){
    const peer=normalizeWhatsappPhone(item?.from);
    const external=typeof item?.id==='string'&&item.id.length<=255?item.id:null;
    if(!peer||!external)continue;
    const seconds=Number(item.timestamp);
    const at=Number.isFinite(seconds)&&seconds>0
     ?new Date(Math.min(seconds*1000,Date.now()+5*60*1000)):null;
    const type=String(item.type||'');
    let body='',media=null;
    if(type==='text')body=safeText(item.text?.body).slice(0,4000);
    else if(mediaKinds[type]){
     const raw=item[type]||{};
     const caption=safeText(raw.caption).slice(0,1000);
     body=caption||mediaLabels[type]||'[Adjunto]';
     if(typeof raw.id==='string'&&raw.id.length<=255)
      media={id:raw.id,kind:mediaKinds[type],mime:safeText(raw.mime_type).slice(0,120)||null,
       name:safeText(raw.filename).slice(0,160)||null,caption};
    }else if(type==='location'){
     const loc=item.location||{};
     body=safeText(['[Ubicación]',loc.name,loc.address,
      Number.isFinite(Number(loc.latitude))&&Number.isFinite(Number(loc.longitude))
       ?Number(loc.latitude)+','+Number(loc.longitude):''].filter(Boolean).join(' ')).slice(0,1000);
    }else if(type==='interactive'){
     body=safeText(item.interactive?.button_reply?.title
      ||item.interactive?.list_reply?.title
      ||item.interactive?.button_reply?.id
      ||item.interactive?.list_reply?.id).slice(0,1000);
    }else if(type==='button'){
     body=safeText(item.button?.text||item.button?.payload).slice(0,1000);
    }else if(type==='reaction'){
     body=safeText('[Reacción] '+(item.reaction?.emoji||'')).slice(0,200);
    }else if(type==='contacts'){
     const names2=(Array.isArray(item.contacts)?item.contacts:[])
      .map(c=>safeText(c?.name?.formatted_name)).filter(Boolean).slice(0,5);
     body=('[Contacto] '+names2.join(', ')).slice(0,1000);
    }else if(type==='order'){
     body='[Pedido de catálogo]';
    }else{
     body='[Mensaje de WhatsApp no compatible: '+safeText(type).slice(0,40)+']';
    }
    if(!body)continue;
    events.push({type:'message',wabaId,phoneNumberId,peer,
     name:names.get(peer)||'',external:'whatsapp:'+external,wamid:external,
     body,media,at,contextId:typeof item.context?.id==='string'?item.context.id:null});
   }
   for(const item of Array.isArray(value.statuses)?value.statuses.slice(0,100):[]){
    const peer=normalizeWhatsappPhone(item?.recipient_id);
    const external=typeof item?.id==='string'&&item.id.length<=255?item.id:null;
    const status=['sent','delivered','read','failed'].includes(item?.status)?item.status:null;
    if(!peer||!external||!status)continue;
    const failure=Array.isArray(item.errors)?item.errors[0]:null;
    events.push({type:'status',wabaId,phoneNumberId,peer,external:'whatsapp:'+external,
     wamid:external,status,
     errorCode:failure?Number(failure.code)||null:null,
     errorTitle:failure?safeText(failure.title||failure.message).slice(0,200):null});
   }
  }
 }
 return events;
}

export {verifyMetaSignature};

// Meta error code -> actionable Spanish message + stable KNJ code. The
// panel and the scheduled list show these, never a generic failure.
export function whatsappErrorInfo(metaCode,status){
 const code=Number(metaCode)||null;
 const table={
  190:['CHANNEL_WA_TOKEN','El token venció o no es válido. Generá uno nuevo en Meta (enlace en el paso 1) y pegalo en el paso 2.'],
  100:['CHANNEL_WA_PHONE_ID','Meta no reconoce ese phone_number_id o falta un parámetro. Verifica el ID en WhatsApp → Configuración de la API.'],
  10:['CHANNEL_WA_PERMISSION','Falta el permiso whatsapp_business_messaging para esta cuenta. Revisa los permisos del system user y el acceso avanzado de la app.'],
  200:['CHANNEL_WA_PERMISSION','Falta el permiso whatsapp_business_messaging para esta cuenta. Revisa los permisos del system user y el acceso avanzado de la app.'],
  131047:['CHANNEL_WA_WINDOW','Fuera de la ventana de 24 horas: Meta solo acepta una plantilla aprobada.'],
  131051:['CHANNEL_WA_UNSUPPORTED','Meta no admite ese tipo de mensaje para este destinatario.'],
  131026:['CHANNEL_WA_UNDELIVERABLE','El número destinatario no puede recibir mensajes de WhatsApp (no existe, no tiene WhatsApp o bloqueó al negocio).'],
  131056:['CHANNEL_WA_RATE','Meta limitó la velocidad de envío a este destinatario. Espera unos minutos antes de reintentar.'],
  130429:['CHANNEL_WA_RATE','Meta limitó la velocidad de envío de la cuenta (throughput). Espera y reintenta.'],
  132000:['CHANNEL_WA_TEMPLATE','La cantidad de variables no coincide con la plantilla aprobada en Meta.'],
  132001:['CHANNEL_WA_TEMPLATE','Esa plantilla no existe o no está aprobada en ese idioma en Meta.'],
  132005:['CHANNEL_WA_TEMPLATE','El texto de una variable de la plantilla es demasiado largo.'],
  133010:['CHANNEL_WA_REGISTRATION','El número todavía no está registrado en la API. Completa el registro del número en Meta.'],
  368:['CHANNEL_WA_BLOCKED','Meta bloqueó temporalmente la cuenta por políticas. Revisa la calidad del número en el Business Manager.']
 };
 if(code&&table[code])return {code:table[code][0],message:table[code][1],metaCode:code,status};
 if(status===429)return {code:'CHANNEL_WA_RATE',message:'Meta limitó la velocidad de envío. Espera y reintenta.',metaCode:code,status};
 return {code:'CHANNEL_WA_HTTP',message:'Meta rechazó la solicitud de WhatsApp'+(code?' (código '+code+')':'')+'. Verifica token, phone_number_id y permisos.',metaCode:code,status};
}

export function createWhatsAppOfficialClient({request=fetch,graphVersion='v27.0',now=Date.now}={}){
 const graph='https://graph.facebook.com/'+graphVersion;
 async function call(path,{method='GET',token,body,form,raw=false}={}){
  let response,result=null;
  try{
   response=await request(graph+path,{
    method,redirect:'error',signal:AbortSignal.timeout(20000),
    headers:{Authorization:'Bearer '+token,
     ...(body?{'Content-Type':'application/json'}:{})},
    body:body?JSON.stringify(body):form||undefined
   });
  }catch{throw error('CHANNEL_WA_HTTP','No se pudo confirmar la conexión con Meta. El envío no se reintenta solo para no duplicar.')}
  if(raw){
   if(!response.ok){
    result=await response.json().catch(()=>null);
    const info=whatsappErrorInfo(result?.error?.code,response.status);
    throw error(info.code,info.message,{metaCode:info.metaCode,status:response.status});
   }
   return response;
  }
  result=await response.json().catch(()=>null);
  if(!response.ok||result?.error){
   const info=whatsappErrorInfo(result?.error?.code,response.status);
   throw error(info.code,info.message,{metaCode:info.metaCode,status:response.status});
  }
  return result;
 }
 const send=async(creds,payload)=>{
  const result=await call('/'+creds.phoneNumberId+'/messages',
   {method:'POST',token:creds.accessToken,body:{messaging_product:'whatsapp',recipient_type:'individual',...payload}});
  const id=result?.messages?.[0]?.id;
  if(typeof id!=='string'||!id)
   throw error('CHANNEL_WA_HTTP','Meta no confirmó el envío de WhatsApp.');
  return id;
 };
 const to=value=>{
  const peer=normalizeWhatsappPhone(value);
  if(!peer)throw error('CHANNEL_WA_UNDELIVERABLE','Número destinatario inválido: debe llevar código de país.');
  return peer;
 };
 return {
  // Probar conexión: the phone number node answers with the verified
  // display number/name only when token + phone_number_id match.
  async testConnection(creds){
   const result=await call('/'+creds.phoneNumberId
    +'?fields=display_phone_number,verified_name,quality_rating,name_status',
    {token:creds.accessToken});
   if(!result?.display_phone_number&&!result?.verified_name)
    throw error('CHANNEL_WA_PHONE_ID','Meta no devolvió el número verificado para ese phone_number_id.');
   return {displayPhone:safeText(result.display_phone_number).slice(0,32),
    verifiedName:safeText(result.verified_name).slice(0,120),
    quality:safeText(result.quality_rating).slice(0,32)||null,
    nameStatus:safeText(result.name_status).slice(0,32)||null,at:new Date(now()).toISOString()};
  },
  // Best-effort WABA autodetection so the owner only pastes token +
  // phone id. Any failure returns null and the panel asks for it.
  async detectWabaId(creds){
   try{
    const result=await call('/debug_token?input_token='+encodeURIComponent(creds.accessToken),
     {token:creds.accessToken});
    return wabaIdFromDebugToken(result);
   }catch{return null}
  },
  sendText(creds,peer,text,contextId=null){
   return send(creds,{to:to(peer),type:'text',
    text:{body:String(text).slice(0,4096),preview_url:false},
    ...(contextId?{context:{message_id:contextId}}:{})});
  },
  sendMedia(creds,peer,{type,link=null,mediaId=null,caption='',filename=null,contextId=null}={}){
   if(!['image','audio','document','video','sticker'].includes(type))
    throw error('CHANNEL_WA_UNSUPPORTED','Tipo de adjunto no admitido por la API oficial.');
   if(!link&&!mediaId)throw error('CHANNEL_WA_UNSUPPORTED','Falta el enlace o el media_id del adjunto.');
   const media={...(mediaId?{id:mediaId}:{link}),
    ...(caption&&!['audio','sticker'].includes(type)?{caption:String(caption).slice(0,1024)}:{}),
    ...(filename&&type==='document'?{filename:String(filename).slice(0,160)}:{})};
   return send(creds,{to:to(peer),type,[type]:media,
    ...(contextId?{context:{message_id:contextId}}:{})});
  },
  sendLocation(creds,peer,{latitude,longitude,name='',address=''}={},contextId=null){
   const lat=Number(latitude),lng=Number(longitude);
   if(!Number.isFinite(lat)||lat<-90||lat>90||!Number.isFinite(lng)||lng<-180||lng>180)
    throw error('CHANNEL_WA_UNSUPPORTED','Ubicación inválida para la API oficial.');
   return send(creds,{to:to(peer),type:'location',
    location:{latitude:lat,longitude:lng,
     ...(name?{name:String(name).slice(0,160)}:{}),
     ...(address?{address:String(address).slice(0,300)}:{})},
    ...(contextId?{context:{message_id:contextId}}:{})});
  },
  sendContact(creds,peer,{name='',phone=''}={},contextId=null){
   const number=normalizeWhatsappPhone(phone);
   if(!number)throw error('CHANNEL_WA_UNSUPPORTED','El contacto no tiene un teléfono válido con código de país.');
   const formatted=String(name||'').trim().slice(0,160)||('+'+number);
   return send(creds,{to:to(peer),type:'contacts',
    contacts:[{name:{formatted_name:formatted,first_name:formatted.split(/\s+/)[0]},
     phones:[{phone:'+'+number,type:'CELL',wa_id:number}]}],
    ...(contextId?{context:{message_id:contextId}}:{})});
  },
  async uploadMedia(creds,bytes,mime,filename='archivo'){
   if(!Buffer.isBuffer(bytes)||!bytes.length||bytes.length>whatsappMediaMaxBytes)
    throw error('CHANNEL_WA_UNSUPPORTED','El adjunto supera el tamaño admitido por la API oficial (16 MB).');
   const form=new FormData();
   form.set('messaging_product','whatsapp');
   form.set('type',mime);
   form.set('file',new Blob([bytes],{type:mime}),filename);
   const result=await call('/'+creds.phoneNumberId+'/media',
    {method:'POST',token:creds.accessToken,form});
   if(typeof result?.id!=='string'||!result.id)
    throw error('CHANNEL_WA_HTTP','Meta no confirmó la subida del adjunto.');
   return result.id;
  },
  // Media download is two hops: metadata (short-lived URL) then the
  // bytes, both authenticated with the bot token, bounded in size.
  async downloadMedia(creds,mediaId){
   const meta=await call('/'+encodeURIComponent(mediaId),{token:creds.accessToken});
   if(typeof meta?.url!=='string'||!meta.url.startsWith('https://'))
    throw error('CHANNEL_WA_HTTP','Meta no devolvió la URL del adjunto.');
   const declared=Number(meta.file_size);
   if(Number.isFinite(declared)&&declared>whatsappMediaMaxBytes)
    throw error('CHANNEL_WA_UNSUPPORTED','El adjunto supera el tamaño admitido (16 MB) y no se descargó.');
   let response;
   try{
    response=await request(meta.url,{redirect:'error',signal:AbortSignal.timeout(30000),
     headers:{Authorization:'Bearer '+creds.accessToken}});
   }catch{throw error('CHANNEL_WA_HTTP','No se pudo descargar el adjunto desde Meta.')}
   if(!response.ok)throw error('CHANNEL_WA_HTTP','Meta no entregó el adjunto (HTTP '+response.status+').');
   const bytes=Buffer.from(await response.arrayBuffer());
   if(!bytes.length||bytes.length>whatsappMediaMaxBytes)
    throw error('CHANNEL_WA_UNSUPPORTED','El adjunto está vacío o supera el tamaño admitido (16 MB).');
   return {bytes,mime:safeText(meta.mime_type).slice(0,120)||null};
  },
  sendTemplate(creds,peer,{name,lang='es',params=[]}={}){
   if(!/^[a-z0-9_]{1,512}$/.test(String(name||'')))
    throw error('CHANNEL_WA_TEMPLATE','Nombre de plantilla inválido.');
   const values=(Array.isArray(params)?params:[]).slice(0,20)
    .map(v=>({type:'text',text:String(v).slice(0,1024)}));
   return send(creds,{to:to(peer),type:'template',template:{
    name,language:{code:lang},
    ...(values.length?{components:[{type:'body',parameters:values}]}:{})}});
  },
  sendInteractiveButtons(creds,peer,{body,buttons}={}){
   const list=(Array.isArray(buttons)?buttons:[]).slice(0,3)
    .map((b,i)=>({type:'reply',reply:{id:String(b.id||('btn'+(i+1))).slice(0,256),
     title:String(b.title||'').slice(0,20)}})).filter(b=>b.reply.title);
   if(!list.length)throw error('CHANNEL_WA_UNSUPPORTED','Faltan los botones del mensaje interactivo.');
   return send(creds,{to:to(peer),type:'interactive',interactive:{
    type:'button',body:{text:String(body||'').slice(0,1024)},
    action:{buttons:list}}});
  },
  sendReaction(creds,peer,wamid,emoji){
   return send(creds,{to:to(peer),type:'reaction',
    reaction:{message_id:wamid,emoji:String(emoji||'').slice(0,16)}});
  },
  // Read receipt + typing indicator in one call, as Meta documents it.
  async markRead(creds,wamid,typing=true){
   await call('/'+creds.phoneNumberId+'/messages',{method:'POST',token:creds.accessToken,
    body:{messaging_product:'whatsapp',status:'read',message_id:wamid,
     ...(typing?{typing_indicator:{type:'text'}}:{})}});
   return true;
  }
 };
}

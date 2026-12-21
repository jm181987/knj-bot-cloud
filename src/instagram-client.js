// Instagram Direct adapter: Instagram API with Unified Login (Meta).
// One place owns the Meta hosts, permissions and payload shapes so a Graph
// version or login-flow change never spreads through the channel runtime.
// Tokens and the app secret are only ever handled server-side here and in
// channel-runtime; nothing in this module logs them.
import {createHmac,timingSafeEqual} from 'node:crypto';
import {sleep} from './rate-guard.js';

const error=(code,message)=>Object.assign(Error(message),{code});
export const instagramScopes=['instagram_basic','instagram_manage_messages'];
export const instagramWebhookFields=['messages','messaging_postbacks','messaging_seen','message_reactions'];
export const instagramWindowMs=24*60*60*1000;
// Meta caps a Direct text at 1000 bytes (not characters).
export const instagramTextBytes=1000;

export function metaConfig(env={}){
 const appId=String(env.META_APP_ID||'').trim();
 const appSecret=String(env.META_APP_SECRET||'').trim();
 const verifyToken=String(env.META_WEBHOOK_VERIFY_TOKEN||'').trim();
 const configId=String(env.META_OAUTH_CONFIG_ID||'').trim();
 const graphVersion=String(env.META_GRAPH_VERSION||'v27.0').trim();
 const valid=/^\d{5,25}$/.test(appId)&&appSecret.length>=16&&appSecret.length<=256&&!/\s/.test(appSecret)
  &&verifyToken.length>=16&&verifyToken.length<=256&&!/\s/.test(verifyToken)
  &&/^\d{5,25}$/.test(configId)&&/^v\d{1,3}\.\d{1,3}$/.test(graphVersion);
 return {appId,appSecret,verifyToken,configId,graphVersion,ready:valid};
}

export function instagramAuthorizeUrl(meta,{redirectUri,state}){
 const url=new URL('https://www.facebook.com/dialog/oauth');
 url.search=new URLSearchParams({
  client_id:meta.appId,
  // Unified Login selects assets/permissions from the saved Facebook Login
  // for Business configuration; sending scope here would not change it.
  config_id:meta.configId,
  redirect_uri:redirectUri,
  response_type:'code',
  // Shows both Instagram and Facebook sign-in choices.
  prompt:'login',
  state
 }).toString();
 return url.toString();
}

// X-Hub-Signature-256: sha256=<HMAC-SHA256(raw body, app secret)>.
export function verifyMetaSignature(rawBody,header,appSecret){
 if(!Buffer.isBuffer(rawBody)||typeof header!=='string'||!appSecret)return false;
 const match=header.match(/^sha256=([a-f0-9]{64})$/i);
 if(!match)return false;
 const expected=createHmac('sha256',appSecret).update(rawBody).digest('hex');
 return timingSafeEqual(Buffer.from(match[1].toLowerCase()),Buffer.from(expected));
}

// Deauthorize / data-deletion callbacks carry a signed_request:
// base64url(HMAC).base64url(JSON payload), signed with the app secret.
export function parseSignedRequest(value,appSecret){
 if(typeof value!=='string'||value.length>8192||!appSecret)return null;
 const [signature,payload,extra]=value.split('.');
 if(!signature||!payload||extra!==undefined)return null;
 let given;
 try{given=Buffer.from(signature,'base64url')}catch{return null}
 const expected=createHmac('sha256',appSecret).update(payload).digest();
 if(given.length!==expected.length||!timingSafeEqual(given,expected))return null;
 try{
  const data=JSON.parse(Buffer.from(payload,'base64url').toString('utf8'));
  return data&&typeof data==='object'&&!Array.isArray(data)?data:null;
 }catch{return null}
}

const safeText=v=>String(v??'').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g,' ').trim();
const igId=v=>typeof v==='string'&&/^[1-9]\d{0,24}$/.test(v)?v:null;

// Normalizes one webhook payload into channel events. Unknown fields
// (seen, reactions, delivery, optins) are ignored on purpose: they are
// subscribed so Meta keeps the fields available, not to drive the AI.
export function instagramEvents(payload){
 if(payload?.object!=='instagram'||!Array.isArray(payload.entry))return [];
 const events=[];
 for(const entry of payload.entry.slice(0,50)){
  const account=igId(String(entry?.id??''));
  if(!account||!Array.isArray(entry.messaging))continue;
  for(const item of entry.messaging.slice(0,100)){
   const sender=igId(String(item?.sender?.id??'')),recipient=igId(String(item?.recipient?.id??''));
   const timestamp=Number(item?.timestamp);
   const at=Number.isFinite(timestamp)&&timestamp>0?new Date(Math.min(timestamp,Date.now()+5*60*1000)):null;
   const message=item?.message;
   if(message&&typeof message.mid==='string'&&message.mid.length<=255){
    const text=safeText(message.text).slice(0,4000);
    if(message.is_echo===true){
     // Our own account wrote: either this platform sent it (dedupe by mid /
     // recent body in the store) or a human replied from the Instagram app,
     // which must pause the AI for that thread.
     if(sender===account&&recipient&&recipient!==account&&text)
      events.push({type:'echo',account,peer:recipient,external:'instagram:'+message.mid,body:text,at});
    }else if(sender&&sender!==account&&recipient===account){
     events.push({type:'message',account,peer:sender,external:'instagram:'+message.mid,
      body:text||'[Adjunto de Instagram]',attachment:!text,at});
    }
    continue;
   }
   const postback=item?.postback;
   if(postback&&sender&&sender!==account&&recipient===account&&typeof postback.mid==='string'&&postback.mid.length<=255){
    const text=safeText(postback.title||postback.payload).slice(0,4000);
    if(text)events.push({type:'message',account,peer:sender,external:'instagram:'+postback.mid,body:text,attachment:false,at});
   }
  }
 }
 return events;
}

export function instagramWindowOpen(lastInboundAt,now=Date.now()){
 const at=lastInboundAt?Date.parse(lastInboundAt):NaN;
 return Number.isFinite(at)&&now-at<instagramWindowMs&&at-now<5*60*1000;
}

// Splits a reply into <=1000-byte chunks on word boundaries when possible.
export function splitInstagramText(text){
 const chunks=[];let rest=String(text);
 while(Buffer.byteLength(rest,'utf8')>instagramTextBytes){
  let cut=rest.length;
  while(cut>0&&Buffer.byteLength(rest.slice(0,cut),'utf8')>instagramTextBytes)cut--;
  const space=rest.lastIndexOf(' ',cut),newline=rest.lastIndexOf('\n',cut);
  const boundary=Math.max(space,newline);
  if(boundary>cut*0.5)cut=boundary;
  const chunk=rest.slice(0,cut).trim();
  if(chunk)chunks.push(chunk);
  rest=rest.slice(cut).trim();
  if(chunks.length>=10)break;
 }
 if(rest)chunks.push(rest);
 return chunks.slice(0,10);
}

export function createInstagramClient(meta,{request=fetch,now=Date.now,wait=sleep,minIntervalMs=1100}={}){
 const graph='https://graph.facebook.com/'+meta.graphVersion;
 const lanes=new Map();
 async function call(path,{method='GET',token,body,form}={}){
  let response,result=null;
  try{
   response=await request(graph+path,{
    method,redirect:'error',signal:AbortSignal.timeout(15000),
    headers:{...(token?{Authorization:'Bearer '+token}:{}),
     ...(body?{'Content-Type':'application/json'}:form?{'Content-Type':'application/x-www-form-urlencoded'}:{})},
    body:body?JSON.stringify(body):form?new URLSearchParams(form).toString():undefined
   });
   result=await response.json().catch(()=>null);
  }catch{throw error('CHANNEL_INSTAGRAM_HTTP','No se pudo confirmar la conexión con Meta.')}
  if(!response.ok||result?.error){
   const retryAfter=Number(response.headers?.get?.('retry-after'));
   throw Object.assign(
    error('CHANNEL_INSTAGRAM_HTTP','Meta rechazó la solicitud de Instagram. Verifica la conexión, los permisos y la ventana de 24 horas.'),
    {status:response.status,metaCode:Number(result?.error?.code)||null,
     retryAfterMs:response.status===429&&Number.isFinite(retryAfter)&&retryAfter>0?Math.min(retryAfter*1000,65000):null});
  }
  return result;
 }
 return {
  // Code -> Business Integration System User token. There is no second
  // ig_exchange_token/fb_exchange_token hop and no OAuth refresh grant in
  // Unified Login; lifetime comes from the saved login configuration.
  async exchangeCode(code,redirectUri){
   const result=await call('/oauth/access_token?'+new URLSearchParams({
    client_id:meta.appId,client_secret:meta.appSecret,redirect_uri:redirectUri,code
   }).toString());
   if(typeof result?.access_token!=='string'||result.access_token.length<10)
    throw error('CHANNEL_INSTAGRAM_HTTP','Meta no confirmó la conexión de Instagram.');
   const expiresIn=Number(result.expires_in);
   return {token:result.access_token,
    expiresAt:Number.isFinite(expiresIn)&&expiresIn>0?new Date(now()+expiresIn*1000).toISOString():null};
  },
  async assignedAccounts(token){
   const accounts=new Map();let after=null;
   for(let page=0;page<20;page++){
    const query=new URLSearchParams({fields:'id,username',limit:'100'});
    if(after)query.set('after',after);
    const result=await call('/me/assigned_instagram_accounts?'+query.toString(),{token});
    if(!Array.isArray(result?.data))throw error('CHANNEL_INSTAGRAM_HTTP','Meta no devolvió las cuentas de Instagram compartidas.');
    for(const row of result.data){
     const id=igId(String(row?.id??''));
     if(id)accounts.set(id,{id,username:typeof row.username==='string'?row.username.slice(0,64):''});
    }
    const next=result.paging?.cursors?.after;
    if(!result.data.length||!next||next===after)return [...accounts.values()];
    after=next;
   }
   throw error('CHANNEL_INSTAGRAM_HTTP','Meta devolvió demasiadas cuentas de Instagram compartidas.');
  },
  async identity(token){
   // Best effort: client_business_id identifies the customer's portfolio,
   // never the Instagram account itself.
   try{
    const me=await call('/me?fields=client_business_id',{token});
    return typeof me?.client_business_id==='string'||typeof me?.client_business_id==='number'
     ?String(me.client_business_id).slice(0,64):null;
   }catch{return null}
  },
  async grantedScopes(token){
   // Observed grants only; null means Meta did not answer, which is not the
   // same as "permission missing" and must not block a valid connection.
   try{
    const result=await call('/me/permissions',{token});
    if(!Array.isArray(result?.data))return null;
    return result.data.filter(r=>r?.status==='granted'&&typeof r.permission==='string')
     .map(r=>r.permission).slice(0,50);
   }catch{return null}
  },
  async subscribe(token,account){
   const result=await call('/'+account+'/subscribed_apps',{
    method:'POST',token,form:{subscribed_fields:instagramWebhookFields.join(',')}});
   if(result?.success!==true)throw error('CHANNEL_INSTAGRAM_HTTP','Meta no confirmó la suscripción de mensajes de Instagram.');
   return true;
  },
  async unsubscribe(token,account){
   const result=await call('/'+account+'/subscribed_apps',{method:'DELETE',token});
   return result?.success===true;
  },
  async senderProfile(token,peer){
   // Called once per new thread; failure only costs the display name.
   try{
    const result=await call('/'+peer+'?fields=name,username',{token});
    const username=typeof result?.username==='string'&&/^[A-Za-z0-9._]{1,64}$/.test(result.username)?result.username:'';
    const name=safeText(result?.name).slice(0,120);
    // Jorge must know who wrote: keep both display name and @username.
    return name&&username?name+' (@'+username+')':name||(username?'@'+username:'');
   }catch{return ''}
  },
  async sendText(token,account,peer,text){
   // Per account+peer pacing like Telegram: bursts collect 429s. A 429 was
   // rejected without delivery, so one retry is safe; network failures and
   // other rejections are never retried (delivery would be uncertain).
   const laneKey=account+'|'+peer;
   let lane=lanes.get(laneKey);
   if(!lane){lane={tail:Promise.resolve(),lastAt:0,cooldownUntil:0,queued:0};lanes.set(laneKey,lane)}
   if(lane.queued>=50)throw error('CHANNEL_INSTAGRAM_HTTP','Demasiados mensajes en cola para esta conversación de Instagram.');
   lane.queued++;
   const run=async()=>{
    try{
     const ids=[];
     for(const chunk of splitInstagramText(text)){
      for(let attempt=0;;attempt++){
       const spacing=Math.max(lane.lastAt+minIntervalMs,lane.cooldownUntil)-now();
       if(spacing>0)await wait(spacing);
       lane.lastAt=now();
       try{
        const result=await call('/'+account+'/messages',{
         method:'POST',token,body:{recipient:{id:peer},message:{text:chunk}}});
        if(typeof result?.message_id!=='string'||!result.message_id)
         throw error('CHANNEL_INSTAGRAM_HTTP','Meta no confirmó el envío a Instagram.');
        ids.push(result.message_id);break;
       }catch(e){
        if(e.status===429&&e.retryAfterMs&&attempt===0){lane.cooldownUntil=now()+e.retryAfterMs;continue}
        throw e;
       }
      }
     }
     return ids;
    }finally{lane.queued--;if(!lane.queued&&lanes.get(laneKey)===lane)lanes.delete(laneKey)}
   };
   const task=lane.tail.then(run,run);
   lane.tail=task.catch(()=>{});
   return task;
  }
 };
}

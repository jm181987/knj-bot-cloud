import {widgetRequest} from './widget-public.js';
import {randomBytes,timingSafeEqual} from 'node:crypto';
import {digest,visitorToken,verifyWebhook} from './channel-runtime.js';
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const common={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY'};
const json=(res,status,value)=>{res.writeHead(status,{...common,'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(value));return true};
const html=(res,status,body,cookie)=>{res.writeHead(status,{...common,'Content-Type':'text/html; charset=utf-8','Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",...(cookie?{'Set-Cookie':cookie}:{})});res.end(body);return true};
const shell=(title,body)=>'<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+esc(title)+'</title><link rel="stylesheet" href="/assets/channel.css"><script src="/assets/channel-ui.js" defer></script></head><body class="webchat-body">'+body+'</body></html>';
const visitor=req=>String(req.headers.cookie||'').split(';').map(x=>x.trim()).find(x=>x.startsWith('knj_webchat='))?.slice(12)||'';
const csrf=token=>digest('webchat-csrf:'+token);
const same=(a,b)=>typeof a==='string'&&/^[a-f0-9]{64}$/.test(a)&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
async function readRaw(req,limit=262144){
 const chunks=[];let bytes=0;for await(const chunk of req){bytes+=chunk.length;if(bytes>limit)throw Error('body_limit');chunks.push(chunk)}
 return Buffer.concat(chunks);
}
async function readJson(req,limit=65536){
 if(!String(req.headers['content-type']||'').toLowerCase().startsWith('application/json'))throw Error('content_type');
 const chunks=[];let bytes=0;for await(const chunk of req){bytes+=chunk.length;if(bytes>limit)throw Error('body_limit');chunks.push(chunk)}
 const data=JSON.parse(Buffer.concat(chunks).toString('utf8'));if(!data||typeof data!=='object'||Array.isArray(data))throw Error('invalid_json');return data;
}
function chatPage(cfg,token){
 return shell('Chat · '+cfg.name,'<main class="webchat-app" id="webchat-app" data-csrf="'+csrf(token)+'"><header class="webchat-header"><span class="webchat-avatar" aria-hidden="true">'+esc(String(cfg.name||'K').slice(0,1).toUpperCase())+'</span><div><strong>'+esc(cfg.name)+'</strong><span>'+esc(cfg.company_name)+'</span></div><span class="webchat-online">Chat web</span></header><div id="webchat-log" class="webchat-log" role="log" aria-live="polite"><div class="webchat-welcome"><strong>¿En qué podemos ayudarte?</strong><p>Escribe tu consulta para iniciar la conversación.</p></div></div><form id="webchat-form"><label class="channel-sr" for="webchat-input">Tu mensaje</label><textarea id="webchat-input" required maxlength="4000" rows="1" placeholder="Escribe un mensaje…"></textarea><button type="submit" id="webchat-send" aria-label="Enviar mensaje">Enviar</button></form><div id="webchat-status" role="status" aria-live="polite">Atención automatizada o por un agente de la empresa.</div></main>');
}
// Public but physically separate from operator sessions. Telegram authenticates the webhook,
// and browser visitors can only access the thread identified by their scoped HttpOnly cookie.
export async function publicChannelRequest(req,res,url,runtime){
 const web=url.pathname.match(/^\/chat-web\/([a-f0-9]{48})$/),tg=url.pathname.match(/^\/channels\/telegram\/([a-f0-9]{48})$/);
 const ig=url.pathname.match(/^\/channels\/instagram\/(webhook|callback|deauthorize|data-deletion)$/);
 const wa=url.pathname.match(/^\/channels\/whatsapp\/([a-f0-9]{48})\/webhook$/);
 if(!web&&!tg&&!ig&&!wa)return widgetRequest(req,res,url,runtime,json,readJson);
 if(!runtime)return json(res,503,{message:'Canales temporalmente no disponibles.'});
 if(wa){
  // WhatsApp Cloud API webhook, per bot: the public key routes, the
  // verify token gates the GET handshake and the app-secret signature
  // gates every POST. No operator session is involved.
  const cfg=await runtime.publicConfig(wa[1],'whatsapp_official');
  if(!cfg)return json(res,404,{message:'Webhook no disponible.'});
  if(req.method==='GET'){
   const challenge=runtime.verifyWhatsappWebhook(cfg,url.searchParams);
   if(challenge===null)return json(res,403,{message:'Webhook no autorizado.'});
   res.writeHead(200,{...common,'Content-Type':'text/plain; charset=utf-8'});res.end(challenge);return true;
  }
  if(req.method!=='POST')return json(res,405,{message:'Método no permitido.'});
  let raw;try{raw=await readRaw(req,1048576)}catch{return json(res,400,{message:'Solicitud inválida.'})}
  try{
   const result=await runtime.receiveWhatsappWebhook(cfg,raw,req.headers['x-hub-signature-256']);
   if(result.queued)void runtime.tick().catch(()=>{});
   return json(res,200,{ok:true});
  }catch(e){
   return json(res,e?.code==='CHANNEL_FORBIDDEN'?403:400,{message:'Webhook no autorizado.'});
  }
 }
 if(ig){
  // Instagram Direct (Unified Login): one webhook for every tenant, routed
  // by the receiving account id inside the signed payload.
  if(ig[1]==='webhook'){
   if(req.method==='GET'){
    const challenge=runtime.verifyInstagramWebhook(url.searchParams);
    if(challenge===null)return json(res,403,{message:'Webhook no autorizado.'});
    res.writeHead(200,{...common,'Content-Type':'text/plain; charset=utf-8'});res.end(challenge);return true;
   }
   if(req.method!=='POST')return json(res,405,{message:'Método no permitido.'});
   let raw;try{raw=await readRaw(req)}catch{return json(res,400,{message:'Solicitud inválida.'})}
   try{
    const result=await runtime.receiveInstagramWebhook(raw,req.headers['x-hub-signature-256']);
    if(result.queued)void runtime.tick().catch(()=>{});
    return json(res,200,{ok:true});
   }catch(e){
    return json(res,e?.code==='CHANNEL_FORBIDDEN'?403:400,{message:'Webhook no autorizado.'});
   }
  }
  if(ig[1]==='callback'){
   if(req.method!=='GET')return json(res,405,{message:'Método no permitido.'});
   const back=(bot,params)=>{res.writeHead(303,{...common,Location:'/channels?'+new URLSearchParams({bot,...params}).toString()});res.end();return true};
   try{
    const result=await runtime.instagramCallback({code:url.searchParams.get('code'),
     state:url.searchParams.get('state'),error:url.searchParams.get('error')});
    return back(result.bot,{saved:'instagram'});
   }catch(e){
    // Never reflect Meta error details or the code back into the page.
    if(e?.bot)return back(e.bot,{instagram_error:'1'});
    return html(res,400,shell('Instagram','<main class="webchat-unavailable"><h1>Conexión no válida</h1><p>Vuelve a Canales e inténtalo de nuevo.</p></main>'));
   }
  }
  if(ig[1]==='data-deletion'&&req.method==='GET')
   return html(res,200,shell('Eliminación de datos','<main class="webchat-unavailable"><h1>Eliminación de datos</h1><p>La conexión de Instagram fue retirada y su credencial eliminada de KNJ. Conserva tu código de confirmación como comprobante.</p></main>'));
  // deauthorize / data-deletion: Meta posts a signed_request form field.
  if(req.method!=='POST')return json(res,405,{message:'Método no permitido.'});
  let signed=null;
  try{
   const raw=await readRaw(req,16384);
   signed=new URLSearchParams(raw.toString('utf8')).get('signed_request');
  }catch{return json(res,400,{message:'Solicitud inválida.'})}
  const accepted=await runtime.instagramDeauthorize(signed).catch(()=>false);
  if(!accepted)return json(res,403,{message:'Solicitud no autorizada.'});
  if(ig[1]==='data-deletion'){
   const code=digest('instagram-data-deletion:'+String(signed).slice(0,64)).slice(0,24);
   return json(res,200,{url:(runtime.origin||'')+'/channels/instagram/data-deletion',confirmation_code:code});
  }
  return json(res,200,{ok:true});
 }
 if(tg){
  if(req.method!=='POST')return json(res,405,{message:'Método no permitido.'});
  const cfg=await runtime.publicConfig(tg[1],'telegram'),header=req.headers['x-telegram-bot-api-secret-token'];
  if(!cfg||!verifyWebhook(cfg,header))return json(res,403,{message:'Webhook no autorizado.'});
  if(!cfg.enabled||!cfg.allowed)return json(res,200,{ok:true});
  let update;try{update=await readJson(req)}catch{return json(res,400,{message:'Solicitud inválida.'})}
  const result=await runtime.receiveTelegram(cfg,header,update);
  if(result.status==='rate')return json(res,429,{message:'Intenta nuevamente.'});
  if(result.status==='queued')void runtime.tick().catch(()=>{});
  return json(res,200,{ok:true});
 }
 const cfg=await runtime.publicConfig(web[1],'webchat');
 if(!cfg?.enabled||!cfg.allowed){
  if(req.method==='GET'&&!url.searchParams.has('messages'))return html(res,404,shell('Chat no disponible','<main class="webchat-unavailable"><h1>Chat no disponible</h1><p>Este canal no está activo en este momento.</p></main>'));
  return json(res,404,{message:'Chat no disponible.'});
 }
 let token=visitor(req);
 if(req.method==='GET'){
  if(url.searchParams.has('messages')){if(!visitorToken(token))return json(res,401,{message:'Vuelve a abrir el chat.'});return json(res,200,{messages:await runtime.visitorMessages(cfg,token)})}
  let cookie;if(!visitorToken(token)){token=randomBytes(32).toString('hex');cookie='knj_webchat='+token+'; Path='+url.pathname+'; Secure; HttpOnly; SameSite=Strict; Max-Age=2592000'}
  return html(res,200,chatPage(cfg,token),cookie);
 }
 if(req.method!=='POST')return json(res,405,{message:'Método no permitido.'});
 if(req.headers['sec-fetch-site']==='cross-site'||!visitorToken(token))return json(res,403,{message:'Sesión inválida. Abre el chat nuevamente.'});
 try{
  const form=await readJson(req,24000);if(!same(form.csrf,csrf(token)))return json(res,403,{message:'Sesión inválida.'});
  const result=await runtime.receiveWeb(cfg,token,form.external,form.body);
  if(result.status==='rate')return json(res,429,{message:'Demasiados mensajes. Intenta en un momento.'});
  if(result.status==='inactive')return json(res,404,{message:'Chat no disponible.'});
  if(result.status==='queued')void runtime.tick().catch(()=>{});
  return json(res,202,{accepted:true});
 }catch(e){return json(res,400,{message:e?.code==='CHANNEL_MESSAGE'?e.message:'No se pudo registrar el mensaje.'})}
}

import {appearance} from './widget-settings.js';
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
 if(!web&&!tg)return widgetRequest(req,res,url,runtime,json,readJson);
 if(!runtime)return json(res,503,{message:'Canales temporalmente no disponibles.'});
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
  if(req.method==='GET'&&!url.searchParams.has('messages')&&!url.searchParams.has('extension'))return html(res,404,shell('Chat no disponible','<main class="webchat-unavailable"><h1>Chat no disponible</h1><p>Este canal no está activo en este momento.</p></main>'));
  return json(res,404,{message:'Chat no disponible.'});
 }
 // This client has its own random visitor identity and never authenticates with cookies.
 const panel=url.searchParams.get('extension')==='1';
 let token=visitor(req);
 if(panel){
  const raw=req.headers['x-chat-visitor'];
  if(!visitorToken(raw))return json(res,403,{message:'Visita inválida.'});
  token=digest('panel:'+web[1]+':'+raw);
  if(req.method==='GET'){
   const w=cfg.widget||{};
   return json(res,200,{name:w.title||cfg.name,company:cfg.company_name,
    welcome:w.welcome||'¡Hola! ¿Cómo podemos ayudarte?',placeholder:w.placeholder||'Escribe un mensaje',
    style:appearance(w),messages:await runtime.visitorMessages(cfg,token)});
  }
 }
 if(req.method==='GET'){
  if(url.searchParams.has('messages')){if(!visitorToken(token))return json(res,401,{message:'Vuelve a abrir el chat.'});return json(res,200,{messages:await runtime.visitorMessages(cfg,token)})}
  let cookie;if(!visitorToken(token)){token=randomBytes(32).toString('hex');cookie='knj_webchat='+token+'; Path='+url.pathname+'; Secure; HttpOnly; SameSite=Strict; Max-Age=2592000'}
  return html(res,200,chatPage(cfg,token),cookie);
 }
 if(req.method!=='POST')return json(res,405,{message:'Método no permitido.'});
 if(!panel&&(req.headers['sec-fetch-site']==='cross-site'||!visitorToken(token)))return json(res,403,{message:'Sesión inválida. Abre el chat nuevamente.'});
 try{
  const form=await readJson(req,24000);if(!panel&&!same(form.csrf,csrf(token)))return json(res,403,{message:'Sesión inválida.'});
  const result=await runtime.receiveWeb(cfg,token,form.external,form.body,panel);
  if(result.status==='rate')return json(res,429,{message:'Demasiados mensajes. Intenta en un momento.'});
  if(result.status==='inactive')return json(res,404,{message:'Chat no disponible.'});
  if(result.status==='queued')void runtime.tick().catch(()=>{});
  return json(res,202,{accepted:true});
 }catch(e){return json(res,400,{message:e?.code==='CHANNEL_MESSAGE'?e.message:'No se pudo registrar el mensaje.'})}
}

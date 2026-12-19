import {appearance} from './widget-settings.js';
import {readFileSync} from 'node:fs';
import {esc} from './central-accounts.js';
import {visitorToken,digest} from './channel-runtime.js';
const loader=readFileSync(new URL('./widget-loader.js',import.meta.url));
const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'};
function frame(key,site,w){
 return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(w.title)}</title>
 <link rel="stylesheet" href="/assets/channel.css?v=widget2"><script src="/assets/channel-ui.js?v=widget2" defer></script></head>
 <body class="webchat-body widget-body"><main class="webchat-app" id="webchat-app" data-site="${esc(site)}" data-key="${key}" data-position="${esc(w.position)}" data-style="${esc(JSON.stringify(appearance(w)))}" data-caption="${esc(w.caption||'Chatea con nosotros')}" data-welcome="${esc(w.welcome)}">
 <header class="webchat-header">${w.logo?'<img class="webchat-avatar" alt="" src="'+esc(w.logo)+'">':'<span class="webchat-avatar" aria-hidden="true">'+esc(Array.from(w.title)[0])+'</span>'}
 <div><strong>${esc(w.title)}</strong>${w.subtitle?'<span>'+esc(w.subtitle)+'</span>':''}</div><button type="button" id="widget-minimize" aria-label="Minimizar chat">−</button></header>
 <div id="webchat-log" class="webchat-log" role="log" aria-live="polite"><div class="webchat-welcome">${esc(w.welcome)}</div></div>
 <form id="webchat-form"><label class="channel-sr" for="webchat-input">Tu mensaje</label><textarea id="webchat-input" required maxlength="4000" rows="1" placeholder="${esc(w.placeholder||'Escribe un mensaje…')}"></textarea><button type="submit" id="webchat-send">Enviar</button></form>
 <div id="webchat-status" role="status">Atención automatizada o por un agente.</div></main></body></html>`;
}
export async function widgetRequest(req,res,url,runtime,json,readJson){
 if(url.pathname==='/widget.js'){
  if(!['GET','HEAD'].includes(req.method))return json(res,405,{});
  res.writeHead(200,{...headers,'Content-Type':'application/javascript; charset=utf-8','Cross-Origin-Resource-Policy':'cross-origin','Access-Control-Allow-Origin':'*'});
  res.end(req.method==='HEAD'?undefined:loader);return true;
 }
 const key=url.pathname.match(/^\/chat-widget\/([a-f0-9]{48})$/)?.[1];
 if(!key)return false;
 const site=url.searchParams.get('site');
 if(!runtime||!/^https:\/\/[a-z0-9.-]+$/.test(site||''))return json(res,403,{message:'Sitio no autorizado.'});
 let cfg=await runtime.widgetConfig(key,site),authorizedSite=site;
 if(!cfg){
  // www y apex del mismo dominio son el mismo sitio: si la coincidencia exacta
  // falla, probar solo la variante con/sin el prefijo www. Sin comodines.
  const host=site.slice('https://'.length);
  const variant=host.startsWith('www.')?(host.slice(4).includes('.')?'https://'+host.slice(4):null):(host.includes('.')?'https://www.'+host:null);
  if(variant){cfg=await runtime.widgetConfig(key,variant);if(cfg)authorizedSite=variant;}
 }
 if(!cfg)return json(res,403,{message:'Widget no disponible en este sitio.'});
 if(req.method==='GET'&&!url.searchParams.has('messages')){
  res.writeHead(200,{...headers,'Content-Type':'text/html; charset=utf-8','Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self'; img-src data:; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors "+site});
  res.end(frame(key,site,cfg.widget));return true;
 }
 // Only the iframe makes these requests. Never accept direct-chat or panel cookies.
 const session=req.headers['x-knj-visitor'];
 if(!visitorToken(session)||req.headers['sec-fetch-site']&&req.headers['sec-fetch-site']!=='same-origin')return json(res,403,{message:'Sesión no válida.'});
 // El token se deriva del origen autorizado que coincidió: www y apex comparten conversación.
 const token=digest('widget:'+key+':'+authorizedSite+':'+session);
 if(req.method==='GET')return json(res,200,{messages:await runtime.visitorMessages(cfg,token)});
 if(req.method!=='POST')return json(res,405,{});
 let form;try{form=await readJson(req,24000)}catch{return json(res,400,{message:'Solicitud inválida.'})}
 let result;
 try{result=await runtime.receiveWeb(cfg,token,form.external,form.body)}catch(e){
  if(e.code==='CHANNEL_MESSAGE')return json(res,400,{message:e.message});
  throw e;
 }
 if(result.status==='rate')return json(res,429,{message:'Demasiados mensajes. Intenta en un momento.'});
 if(result.status==='inactive')return json(res,404,{message:'Chat no disponible.'});
 if(result.status==='queued')void runtime.tick().catch(()=>{});
 return json(res,202,{accepted:true});
}

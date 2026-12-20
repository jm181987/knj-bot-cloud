import test from 'node:test';
import assert from 'node:assert/strict';
import {channelPanelRequest,channelSettingsView} from '../src/channel-panel.js';
import {chatExtension} from '../src/channel-extension.js';

const origin='https://chat.example.com',key='a'.repeat(48);
const web={kind:'webchat',public_key:key,enabled:true,allowed:true,widget:{color:'#0f3832',sites:['private.example']}};
const bot={id:'7',name:'Soporte'};
function response(){
 return {writeHead(status,headers){this.status=status;this.headers=headers},end(body){this.body=body}};
}
test('owner download contains a host-scoped operator panel without visitor keys or credentials',async()=>{
 const runtime={origin,settings:async id=>{assert.equal(id,'7');return [web]}};
 const req={method:'GET',url:'/channels?bot=7&extension=1'},res=response();
 await channelPanelRequest({req,res,path:'/channels',bot,role:'owner',allowed:true,runtime});
 assert.equal(res.status,200);
 assert.equal(res.headers['Content-Type'],'application/zip');
 const zip=res.body;
 assert.equal(zip.readUInt32LE(zip.length-22),0x06054b50);
 const files=new Map();
 for(let i=0;zip.readUInt32LE(i)===0x04034b50;){
  const size=zip.readUInt32LE(i+18),start=i+30+zip.readUInt16LE(i+26);
  files.set(zip.toString('utf8',i+30,start),zip.toString('utf8',start,start+size));
  i=start+size;
 }
 const manifest=JSON.parse(files.get('manifest.json'));
 assert.deepEqual(manifest.permissions,['sidePanel','alarms','storage']);
 assert.equal(manifest.version,'3.2.4');
 assert.equal(manifest.action.default_icon,manifest.icons[128]);
 assert.deepEqual(manifest.host_permissions,[origin+'/*']);
 assert.ok(files.has(manifest.side_panel.default_path));
 assert.deepEqual(JSON.parse(files.get('config.json')),{origin,bot:'7',name:'Atención · Soporte'});
 assert.ok(!zip.includes(key));
 assert.match(files.get('panel.js'),/credentials:'omit'/);
 assert.doesNotMatch(files.get('panel.js'),/credentials:'include'/);
 assert.match(files.get('panel.js'),/chrome\?\.storage\?\.local/);
 assert.doesNotMatch(files.get('panel.html'),/login-form|show-user-login|id="retry"|Entrar con usuario|Ya tengo sesión en el navegador/);
 // Acceso principal solo con contraseña del bot, sin usuario ni correo.
 assert.match(files.get('panel.html'),/id="password-form"[\s\S]*id="access-password"/);
 assert.match(files.get('panel.js'),/action:'password'/);
 assert.doesNotMatch(files.get('panel.html'),/login-email|Usuario o correo/);
 assert.doesNotMatch(files.get('panel.html'),/Abrir el portal|href="[^"]*\/login"/);
 assert.doesNotMatch(files.get('panel.js'),/localStorage|chat-web|X-Chat-Visitor/);
 assert.doesNotMatch(files.get('config.json'),/token|password/i);
 assert.ok(!zip.includes('private.example'));
 assert.throws(()=>chatExtension('http://example.com','7',bot.name));
 assert.throws(()=>chatExtension(origin,'invalid',bot.name));
 const view=editable=>channelSettingsView({bot,editable,rows:[web],origin,csrf:'test',extensionPassword:{configured:true,updatedBy:'admin@example.com'}});
 assert.match(view(true),/Contraseña de acceso a la extensión/);
 assert.match(view(true),/Cambiar contraseña/);
 assert.match(view(true),/Desactivar contraseña de acceso/);
 assert.match(view(true),/clave compartida del equipo/);
 assert.match(view(true),/Bot n\.º 7/);
 assert.match(view(true),/espacios al principio ni al final/);
 assert.match(files.get('panel.js'),/n\.º '\+cfg\.bot/);
 assert.match(files.get('panel.js'),/retryAfter/);
 assert.doesNotMatch(view(true),/password_hash|scrypt/i);
 assert.match(view(true),/extension=1/);
 assert.match(channelSettingsView({bot,editable:true,rows:[],origin,csrf:'fixture'}),/Descargar extensión multicanal/);
 assert.doesNotMatch(view(false),/extension=1/);
});

import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {setImmediate as flush} from 'node:timers/promises';
test('lateral inbox opens a customer, sends, hands back to automation and clears on logout',async()=>{
 const nodes={},sent=[];
 function node(key){
  return nodes[key]??={value:'',dataset:{},children:[],scrollHeight:40,clientHeight:50,scrollTop:0,
   attrs:{},setAttribute(k,v){this.attrs[k]=v},querySelector:node,append(...items){this.children.push(...items)},focus(){},
   replaceChildren(...items){this.children=items;this.lastElementChild=items.at(-1)}};
 }
 const document={getElementById:node,querySelector:node,createElement:()=>node(Symbol()),createTextNode:t=>t,addEventListener(){}};
 let active=true,manual=false,tick;
 const fetch=async(url,opts)=>{
  if(url==='config.json')return {json:async()=>({origin,bot:'7',name:'Soporte'})};
  assert.equal(opts.credentials,'omit');
  assert.equal(opts.headers['X-Extension-Session'],'pw-token');
  assert.equal(opts.headers['X-KNJ-Extension'],'1','el panel se identifica sin depender del Origin');
  if(!active)return {ok:false,status:401,headers:{get:()=>'application/json'},json:async()=>({message:'Tu sesión venció.'})};
  const visitor={kind:'webchat',id:'webchat:2',name:'Ana',body:'Hola',manual,enabled:true,unread:1};
  if(opts.body){
   assert.equal(opts.headers['X-Operator-Token'],'token');
   sent.push(Object.fromEntries(opts.body));
   if(opts.body.get('action')!=='read')manual=opts.body.get('action')!=='auto';
  }
  return {ok:true,headers:{get:()=>'application/json'},json:async()=>({
   token:'token',write:true,threads:[visitor,{kind:'telegram',name:'Luis',id:'telegram:1',unread:3,body:'Hola'},{kind:'whatsapp',name:'Paz',id:'whatsapp:2',unread:2,body:'Hola'}],thread:url.endsWith('&thread=webchat%3A2')?visitor:null,
   messages:[{id:'9',direction:'in',body:'Hola'}]})};
 };
 const chrome={runtime:{sendMessage:async()=>{}},storage:{local:{
  get:async key=>({[key]:{token:'pw-token',kind:'password',bot:'7',origin,expiresAt:Date.now()+86400000}}),
  set:async()=>{},remove:async()=>{}}}};
 await runInNewContext(readFileSync(new URL('../src/side-panel/panel.js',import.meta.url),'utf8'),
  {document,fetch,chrome,URLSearchParams,AbortSignal,setInterval:cb=>{tick=cb}});
 await flush();
 assert.equal(nodes.total.textContent,'6 sin leer');
 assert.equal(nodes.list.children.length,3);
 nodes.whatsapp.onclick();assert.equal(nodes.list.children.length,1);
 assert.equal(nodes.whatsapp.textContent,'WhatsApp · 2');
 nodes.telegram.onclick();assert.equal(nodes.telegram.textContent,'Telegram · 3');
 nodes.webchat.onclick();assert.equal(nodes.webchat.textContent,'Chat web · 1');
 nodes.list.children[0].onclick();await flush();
 assert.equal(nodes.title.textContent,'Ana #2');
 assert.deepEqual(sent[0],{action:'read',through:'9'});
 nodes.switch.onclick();await flush();assert.equal(manual,true);
 nodes['reply-text'].value='Buenas tardes';
 nodes['reply-form'].onsubmit({preventDefault(){}});await flush();
 assert.deepEqual(sent.at(-1),{action:'send',body:'Buenas tardes'});
 nodes.switch.onclick();await flush();assert.equal(manual,false);
 active=false;await tick();
 assert.equal(nodes.access.hidden,false);
 assert.equal(nodes.log.children.length,0);
});

test('background unread badge survives a closed panel and clears on read or sign out',async()=>{
 const events={},updates=[];
 const event=name=>({addListener:cb=>{events[name]=cb}});
 const url=path=>'chrome-extension://'+'a'.repeat(32)+'/'+path;
 let alarm,total=4,loggedIn=true;
 const chrome={
  runtime:{getManifest:()=>({action:{default_title:'Equipo'}}),getURL:url,onInstalled:event('install'),onStartup:event('start'),onMessage:event('message')},
  action:{setBadgeText:({text})=>updates.push(text),setBadgeBackgroundColor(){},setBadgeTextColor(){},setTitle(){}},
  sidePanel:{setPanelBehavior(){}},
  alarms:{get:async()=>alarm,create:(name,opts)=>{alarm={name,...opts}},onAlarm:event('alarm')},
  storage:{local:{get:async key=>({[key]:{token:'pw-token',kind:'password',bot:'7',origin,expiresAt:Date.now()+86400000}}),remove:async()=>{}}}
 };
 const fetch=async(path,opts)=>{
  if(path===url('config.json'))return {json:async()=>({origin,bot:'7'})};
  assert.equal(path,origin+'/channel-inbox?operator=2&badge=1&bot=7');
  assert.equal(opts.credentials,'omit');
  assert.equal(opts.headers['X-Extension-Session'],'pw-token');
  assert.equal(opts.headers['X-KNJ-Extension'],'1','el badge se identifica sin depender del Origin');
  return {ok:loggedIn,status:loggedIn?200:401,headers:{get:()=>'application/json'},json:async()=>({unread:total})};
 };
 runInNewContext(readFileSync(new URL('../src/side-panel/worker.js',import.meta.url),'utf8'),
  {chrome,fetch,AbortSignal,navigator:{userAgent:'Chrome/130.0'}});
 await events.install();assert.equal(alarm.periodInMinutes,0.5);assert.equal(updates.at(-1),'4');
 total=1000;await events.alarm(alarm);assert.equal(updates.at(-1),'999+');
 total=0;await events.alarm(alarm);assert.equal(updates.at(-1),'');
 await new Promise(resolve=>events.message({type:'operator-badge',count:6},{url:url('panel.html')},resolve));
 assert.equal(updates.at(-1),'6');
 loggedIn=false;await events.alarm(alarm);assert.equal(updates.at(-1),'');
 alarm=null;await events.start();assert.ok(alarm);
});

test('background badge 401 for an old token does not delete a newer stored session',async()=>{
 const events={};
 const event=name=>({addListener:cb=>{events[name]=cb}});
 const url=path=>'chrome-extension://'+'a'.repeat(32)+'/'+path;
 let saved={token:'old-token',kind:'password',bot:'7',origin,expiresAt:Date.now()+86400000},release;
 const chrome={
  runtime:{getManifest:()=>({action:{default_title:'Equipo'}}),getURL:url,onInstalled:event('install'),onStartup:event('start'),onMessage:event('message')},
  action:{setBadgeText(){},setBadgeBackgroundColor(){},setBadgeTextColor(){},setTitle(){}},
  sidePanel:{setPanelBehavior(){}},
  alarms:{get:async()=>({name:'operator-unread'}),create(){},onAlarm:event('alarm')},
  storage:{local:{get:async key=>({[key]:saved}),remove:async()=>{saved=null}}}
 };
 const fetch=async(path,opts)=>{
  if(path===url('config.json'))return {json:async()=>({origin,bot:'7'})};
  assert.equal(opts.headers['X-Extension-Session'],'old-token');
  await new Promise(resolve=>{release=resolve});
  return {ok:false,status:401,headers:{get:()=>'application/json'},json:async()=>({message:'Tu sesión venció.'})};
 };
 runInNewContext(readFileSync(new URL('../src/side-panel/worker.js',import.meta.url),'utf8'),
  {chrome,fetch,AbortSignal,navigator:{userAgent:'Chrome/130.0'}});
 const inflight=events.alarm({name:'operator-unread'});await flush();
 // Mientras el badge consultaba con el token viejo, Jorge volvió a entrar.
 saved={token:'new-token',kind:'password',bot:'7',origin,expiresAt:Date.now()+86400000};
 release();await inflight;await flush();
 assert.equal(saved?.token,'new-token','el 401 del token viejo no debe borrar la sesión nueva');
});

function panelHarness({stored=null,inbox,login}={}){
 const nodes={},calls=[];
 let saved=stored,tick;
 function node(key){
  return nodes[key]??={value:'',dataset:{},children:[],hidden:false,disabled:false,type:key==='access-password'?'password':'',
   scrollHeight:40,clientHeight:50,scrollTop:0,textContent:'',
   attrs:{},setAttribute(k,v){this.attrs[k]=v},querySelector:node,append(...items){this.children.push(...items)},focus(){},
   replaceChildren(...items){this.children=items;this.lastElementChild=items.at(-1)}};
 }
 const document={getElementById:node,querySelector:node,createElement:()=>node(Symbol()),createTextNode:t=>t,addEventListener(){}};
 const chrome={runtime:{sendMessage:async()=>{}},storage:{local:{
  get:async key=>({[key]:saved}),set:async value=>{saved=value.knjExtensionSession},remove:async()=>{saved=null}}}};
 const fetch=async(url,opts={})=>{
  calls.push({url,opts});
  if(url==='config.json')return {json:async()=>({origin,bot:'7',name:'Soporte'})};
  if(url===origin+'/extension-session')return login(url,opts);
  return inbox(url,opts);
 };
 const ready=runInNewContext(readFileSync(new URL('../src/side-panel/panel.js',import.meta.url),'utf8'),
  {document,fetch,chrome,URLSearchParams,AbortSignal,setInterval:cb=>{tick=cb}});
 return {nodes,node,calls,ready,tick:()=>tick(),get saved(){return saved}};
}
const inboxOk=async()=>({ok:true,headers:{get:()=>'application/json'},json:async()=>({token:'op',write:true,threads:[],thread:null,messages:[]})});

test('panel logs in inside the extension, stores only the session token and logs out',async()=>{
 const h=panelHarness({
  inbox:async(url,opts)=>opts.headers?.['X-Extension-Session']==='ext-token'?inboxOk():{type:'opaqueredirect',headers:{get:()=>null}},
  login:async(url,opts)=>{
   if(opts.body.get('action')==='logout'){
    assert.equal(opts.headers['X-Extension-Session'],'ext-token');
    return {ok:true,headers:{get:()=>'application/json'},json:async()=>({ok:true})};
   }
   assert.equal(opts.credentials,'omit');
   assert.equal(opts.body.get('action'),'password');
   assert.equal(opts.body.get('email'),null);
   assert.equal(opts.body.get('bot'),'7');
   return {ok:true,headers:{get:()=>'application/json'},json:async()=>({token:'ext-token',email:'Equipo · Mathias',role:'agent',expiresAt:Date.now()+86400000})};
  }});
 await h.ready;await flush();
 assert.equal(h.nodes.access.hidden,false);
 h.node('access-password').value='una-clave-larga-123';
 await h.nodes['password-form'].onsubmit({preventDefault(){}});await flush();
 assert.equal(h.saved.token,'ext-token');
 assert.equal(h.saved.kind,'password');
 assert.ok(!JSON.stringify(h.saved).includes('una-clave-larga-123'));
 assert.equal(h.nodes['access-password'].value,'');
 assert.equal(h.nodes.access.hidden,true);
 assert.equal(h.nodes.logout.hidden,false);
 await h.nodes.logout.onclick();await flush();
 assert.equal(h.saved,null);
 assert.equal(h.nodes.access.hidden,false);
 assert.match(h.nodes['login-notice'].textContent,/Sesión cerrada/);
});

test('panel login after logout survives a stale in-flight refresh answering 401',async()=>{
 // Regresión 3.1.1: el refresh periódico (cada 3,5 s) podía seguir en vuelo
 // con el token viejo mientras Jorge cerraba sesión y volvía a entrar; al
 // responder 401, el panel borraba la sesión NUEVA y lo devolvía al formulario
 // como si las credenciales no sirvieran.
 let seq=0,hold=null;
 const valid=new Set();
 const json=(body,status=200)=>({ok:status<300,status,headers:{get:()=>'application/json'},json:async()=>body});
 const h=panelHarness({
  inbox:async(url,opts)=>{
   const token=opts.headers?.['X-Extension-Session'];
   if(hold){const gate=hold;hold=null;await gate}
   if(token&&valid.has(token))return json({token:'op-'+token,write:true,threads:[],thread:null,messages:[]});
   if(token)return json({message:'Tu sesión venció. Inicia sesión de nuevo.'},401);
   return {type:'opaqueredirect',headers:{get:()=>null}};
  },
  login:async(url,opts)=>{
   if(opts.body.get('action')==='logout'){valid.delete(opts.headers['X-Extension-Session']);return json({ok:true})}
   assert.equal(opts.body.get('password'),'una-clave-larga-123');
   const token='ext-token-'+(++seq);valid.add(token);
   return json({token,email:'Equipo · Mathias',role:'agent',expiresAt:Date.now()+86400000});
  }});
 const signIn=async()=>{
  h.node('access-password').value='una-clave-larga-123';
  await h.nodes['password-form'].onsubmit({preventDefault(){}});await flush();await flush();
 };
 await h.ready;await flush();
 await signIn();
 assert.equal(h.saved.token,'ext-token-1');
 assert.equal(h.nodes.access.hidden,true);
 // Refresh en vuelo con el token viejo, todavía sin responder.
 let release;hold=new Promise(resolve=>{release=resolve});
 const inflight=h.tick();await flush();
 await h.nodes.logout.onclick();await flush();
 assert.equal(h.saved,null);
 assert.equal(h.nodes.access.hidden,false);
 await signIn();
 assert.equal(h.saved.token,'ext-token-2');
 // Recién ahora responde el refresh viejo: su token ya fue revocado.
 release();await inflight;await flush();await flush();
 assert.equal(h.saved?.token,'ext-token-2','la respuesta vieja no debe borrar la sesión nueva');
 assert.equal(h.nodes.access.hidden,true,'debe seguir dentro de la bandeja');
 assert.doesNotMatch(h.nodes['login-notice'].textContent,/venció/);
});

test('panel restores a stored session without asking for login again',async()=>{
 const h=panelHarness({
  stored:{token:'saved-token',kind:'password',email:'Equipo · Mathias',bot:'7',origin,expiresAt:Date.now()+86400000},
  inbox:async(url,opts)=>{
   assert.equal(opts.credentials,'omit');
   assert.equal(opts.headers['X-Extension-Session'],'saved-token');
   return inboxOk();
  },
  login:async()=>{throw Error('no debe pedir login')}});
 await h.ready;await flush();
 assert.equal(h.nodes.access.hidden,true);
 assert.equal(h.nodes.account.textContent,'Equipo · Mathias');
});

test('panel drops an expired or revoked stored session and returns to the form once',async()=>{
 const expired=panelHarness({
  stored:{token:'old',kind:'password',email:'Equipo · Mathias',bot:'7',origin,expiresAt:Date.now()-1000},
  inbox:async()=>{throw Error('no debe consultar la bandeja')},
  login:async()=>{throw Error('sin login')}});
 await expired.ready;await flush();
 assert.equal(expired.saved,null);
 assert.match(expired.nodes['login-notice'].textContent,/venció/);

 let inboxCalls=0;
 const revoked=panelHarness({
  stored:{token:'revoked',kind:'password',email:'Equipo · Mathias',bot:'7',origin,expiresAt:Date.now()+86400000},
  inbox:async()=>{inboxCalls++;return {ok:false,status:401,headers:{get:()=>'application/json'},json:async()=>({message:'Tu sesión venció. Inicia sesión de nuevo.'})}},
  login:async()=>{throw Error('sin login')}});
 await revoked.ready;await flush();
 assert.equal(revoked.saved,null);
 assert.equal(revoked.nodes.access.hidden,false);
 assert.match(revoked.nodes['login-notice'].textContent,/venció/);
 assert.equal(inboxCalls,1);
});

test('panel forms are selected by id: login first in the DOM never captures the reply form',()=>{
 const html=readFileSync(new URL('../src/side-panel/panel.html',import.meta.url),'utf8');
 const js=readFileSync(new URL('../src/side-panel/panel.js',import.meta.url),'utf8');
 const forms=[...html.matchAll(/<form id="([^"]+)"[^>]*>([\s\S]*?)<\/form>/g)]
  .map(m=>({id:m[1],body:m[2]}));
 // Regresión 3.1.0: login-form es el primer form; querySelector('form') lo capturaba
 // como formulario de respuesta, field quedaba null y el panel moría en «Conectando…».
 assert.equal(forms[0].id,'password-form');
 assert.doesNotMatch(forms[0].body,/<textarea/);
 assert.equal(forms.length,2);
 assert.ok(!forms.find(f=>f.id==='login-form'));
 assert.doesNotMatch(html,/show-user-login|id="retry"|Entrar con usuario|Ya tengo sesión en el navegador/);
 const reply=forms.find(f=>f.id==='reply-form');
 assert.ok(reply,'falta el formulario de respuesta con id propio');
 assert.match(reply.body,/<textarea id="reply-text"/);
 assert.match(js,/form=el\('reply-form'\),field=el\('reply-text'\)/);
 assert.doesNotMatch(js,/querySelector\('form'\)/);
 assert.match(js,/el\('password-form'\)\.onsubmit/);
});

test('panel signs in with only the bot access password and stores no password',async()=>{
 const h=panelHarness({
  inbox:async(url,opts)=>opts.headers?.['X-Extension-Session']==='pw-token'?inboxOk():{type:'opaqueredirect',headers:{get:()=>null}},
  login:async(url,opts)=>{
   assert.equal(opts.body.get('action'),'password');
   assert.equal(opts.body.get('email'),null);
   assert.equal(opts.body.get('password'),'clave-del-equipo-1');
   assert.equal(opts.body.get('bot'),'7');
   return {ok:true,headers:{get:()=>'application/json'},json:async()=>({token:'pw-token',email:'Equipo · Mathias',role:'agent',expiresAt:Date.now()+86400000})};
  }});
 await h.ready;await flush();
 assert.equal(h.nodes.access.hidden,false);
 h.node('access-password').value='clave-del-equipo-1';
 await h.nodes['password-form'].onsubmit({preventDefault(){}});await flush();
 assert.equal(h.saved.token,'pw-token');
 assert.equal(h.saved.kind,'password');
 assert.ok(!JSON.stringify(h.saved).includes('clave-del-equipo-1'));
 assert.equal(h.nodes['access-password'].value,'');
 assert.equal(h.nodes.access.hidden,true);
});

test('panel Mostrar button toggles the access password in the real DOM ids',async()=>{
 // Regresión 3.2.1: al quitar el login con usuario se borró también la
 // asignación onclick del botón Mostrar de la contraseña de acceso;
 // toggleShow quedó definido pero nunca conectado.
 const html=readFileSync(new URL('../src/side-panel/panel.html',import.meta.url),'utf8');
 assert.match(html,/<button id="toggle-access-password" type="button" aria-pressed="false">Mostrar<\/button>/);
 const h=panelHarness({inbox:inboxOk,login:async()=>{throw Error('sin login')}});
 await h.ready;await flush();
 const input=h.node('access-password'),button=h.node('toggle-access-password');
 assert.equal(typeof button.onclick,'function','Mostrar debe tener handler');
 button.onclick();
 assert.equal(input.type,'text');
 assert.equal(button.textContent,'Ocultar');
 assert.equal(button.attrs['aria-pressed'],'true');
 button.onclick();
 assert.equal(input.type,'password');
 assert.equal(button.textContent,'Mostrar');
 assert.equal(button.attrs['aria-pressed'],'false');
});

test('panel shows the server reason instead of the generic account message',async()=>{
 // Un 403 o una respuesta no-JSON de la bandeja no debe disfrazarse de
 // «Esta cuenta no tiene acceso…»: el panel muestra el motivo del servidor
 // o el HTTP inesperado, para poder diagnosticar sin adivinar.
 const h=panelHarness({
  inbox:async()=>({ok:false,status:403,headers:{get:()=>'application/json'},
   json:async()=>({code:'extension_bot_mismatch',message:'Esta sesión es de otro bot. Descarga la extensión de este bot.'})}),
  login:async()=>({ok:true,headers:{get:()=>'application/json'},
   json:async()=>({token:'ext-token',email:'Equipo · Mathias',role:'agent',expiresAt:Date.now()+86400000})})});
 await h.ready;await flush();
 h.node('access-password').value='clave-del-equipo-1';
 await h.nodes['password-form'].onsubmit({preventDefault(){}});await flush();await flush();
 assert.match(h.nodes['login-notice'].textContent,/otro bot/);
 assert.doesNotMatch(h.nodes['login-notice'].textContent,/Esta cuenta no tiene acceso/);
});

test('panel discards a pre-password stored token and shows non-JSON failures honestly',async()=>{
 // Token guardado por versiones anteriores (sin kind:'password'): no se usa,
 // se borra y el panel pide la contraseña. Y un 500 texto plano del servidor
 // se muestra como error interno con su HTTP, no como falta de acceso.
 const old=panelHarness({
  stored:{token:'old-account-token',email:'admin@example.com',bot:'7',origin,expiresAt:Date.now()+86400000},
  inbox:async()=>{throw Error('no debe usar el token viejo')},
  login:async()=>{throw Error('sin login')}});
 await old.ready;await flush();
 assert.equal(old.saved,null);
 assert.equal(old.nodes.access.hidden,false);

 const h=panelHarness({
  inbox:async()=>({ok:false,status:500,headers:{get:()=>'text/plain'},json:async()=>{throw Error('no json')}}),
  login:async()=>({ok:true,headers:{get:()=>'application/json'},
   json:async()=>({token:'ext-token',email:'Equipo · Mathias',role:'agent',expiresAt:Date.now()+86400000})})});
 await h.ready;await flush();
 h.node('access-password').value='clave-del-equipo-1';
 await h.nodes['password-form'].onsubmit({preventDefault(){}});await flush();await flush();
 assert.match(h.nodes['login-notice'].textContent,/HTTP 500/);
 assert.doesNotMatch(h.nodes['login-notice'].textContent,/Esta cuenta no tiene acceso/);
 assert.equal(h.saved?.token,'ext-token','un 500 no borra la sesión guardada');
});

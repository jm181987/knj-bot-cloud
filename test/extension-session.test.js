import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {createExtensionSessions,extensionSessionTtl} from '../src/extension-session.js';
import {createAdmin} from '../src/admin.js';
import {hashPassword,verifyPassword,normalizeAccessPassword} from '../src/access.js';
import {createExtensionPasswordManager} from '../src/admin.js';
import {readFileSync} from 'node:fs';

test('extension sessions expire, revoke and stay scoped to one bot',()=>{
 let now=1000000;
 const sessions=createExtensionSessions({now:()=>now,ttl:60000});
 const {token,expires}=sessions.issue({email:'a@example.com',bot:'7',role:'agent',revision:'3'});
 assert.match(token,/^[a-f0-9]{64}$/);
 assert.equal(expires,now+60000);
 const record=sessions.get(token);
 assert.equal(record.bot,'7');
 assert.equal(record.role,'agent');
 assert.equal(sessions.get('f'.repeat(64)),null);
 assert.equal(sessions.get('no-es-un-token'),null);
 now+=60001;
 assert.equal(sessions.get(token),null);
 const again=sessions.issue({email:'a@example.com',bot:'7',role:'agent',revision:'3'});
 assert.equal(sessions.revoke(again.token),true);
 assert.equal(sessions.get(again.token),null);
 assert.equal(extensionSessionTtl,30*24*3600000);
});

const extOrigin='chrome-extension://'+'a'.repeat(32);
async function fixture({allowed=true,managedBotsMode='ok',whatsappThrows=false,threadEnabled=true,webchatThrows=false,whatsappThreads=false,localRuntime=true,passwordLookupThrows=false,initialPassword='clave-del-equipo-1'}={}){
 const agentHash=await hashPassword('clave-agente-larga-1');
 let extPassword={hash:await hashPassword(initialPassword,12),revision:1};
 const commercial={
  ready:()=>true,
  portalCandidates:async email=>email==='agente@example.com'
   ?[{bot_id:7,enabled:true,role:'agent',revision:3,password_hash:agentHash}]
   :email.toLowerCase()==='mathias'
   ?[{bot_id:7,enabled:true,role:'owner',revision:5,password_hash:agentHash,email:'Mathias'}]:[],
  portalBots:async(email,ids)=>ids.map(String).includes('7')
   ?[{bot_id:7,role:email.toLowerCase()==='mathias'?'owner':'agent',revision:email.toLowerCase()==='mathias'?5:3,name:'Soporte',company_name:'Empresa',local_runtime:true,allowed:true}]:[],
  managedBots:async()=>{if(managedBotsMode==='throw')throw Error('managed bots query exploded');return managedBotsMode==='empty'?[]:[{id:7,name:'Mathias',company_name:'Empresa',local_runtime:true,enabled:true}]},
  extensionPassword:async bot=>{if(passwordLookupThrows)throw Object.assign(Error('db exploded'),{code:'ECONNRESET'});return String(bot)==='7'&&extPassword
   ?{password_hash:extPassword.hash,revision:extPassword.revision,name:'Mathias',company_name:'Zarko',local_runtime:localRuntime,enabled:false,allowed}:null},
  extensionPasswordStatus:async()=>extPassword?{configured:true}:{configured:false},
  extensionPasswordSave:async(bot,hash)=>{extPassword={hash,revision:(extPassword?.revision||0)+1};return extPassword.revision},
  extensionPasswordDelete:async()=>{const had=!!extPassword;extPassword=null;return had}
 };
 const actions=[];
 const runtime={origin:'https://chat.example.com',
  operatorThreads:async(bot,actor,kind)=>{if(kind==='webchat'&&webchatThrows)throw Error('webchat store exploded');return kind==='webchat'?[{id:'2',kind:'webchat',name:'Ana',body:'Hola',manual:false,enabled:threadEnabled,unread:1,created_at:new Date().toISOString()}]:[]},
  thread:async()=>({id:'2',kind:'webchat',name:'Ana',manual:false,enabled:threadEnabled,allowed}),
  history:async()=>[{id:'9',direction:'in',body:'Hola',created_at:new Date().toISOString()}],
  send:async(bot,id,body,actor)=>{actions.push(['send',bot,id,body,actor])},
  mode:async(bot,id,manual,actor)=>{actions.push(['mode',bot,id,manual,actor])},
  operatorRead:async()=>{}};
 const admin=createAdmin({db:{},aiEnabled:false,commercial,channels:()=>runtime,
  multibot:{tenant:async method=>{if(method==='runtimeOperatorChats'){if(whatsappThrows)throw Error('whatsapp chats exploded');return whatsappThreads?[{id:'11',contact:'59899123456@s.whatsapp.net',name:'Luis',body:'Hola por WhatsApp',manual:false,unread:2,created_at:new Date().toISOString()}]:[]}return null}},
  env:{SAAS_ADMIN_ENABLED:'true',ADMIN_EMAIL:'admin@example.com',ADMIN_PASSWORD:'clave-admin-larga-123'}});
 const server=createServer((req,res)=>admin(req,res));
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 return {base:'http://127.0.0.1:'+server.address().port,close:()=>server.close(),commercial,actions};
}
const login=(base,body,headers={})=>fetch(base+'/extension-session',{method:'POST',
 headers:{'Content-Type':'application/x-www-form-urlencoded',Origin:extOrigin,...headers},
 body:new URLSearchParams(body)});

test('extension login issues a bot-scoped token without opening the portal',async()=>{
 const {base,close}=await fixture();
 try{
  // Contraseña incorrecta y cuenta sin acceso a ese bot: mismo mensaje genérico.
  const wrong=await login(base,{email:'agente@example.com',password:'clave-equivocada-1',bot:'7'});
  assert.equal(wrong.status,401);
  const wrongBody=await wrong.json();
  const noGrant=await login(base,{email:'agente@example.com',password:'clave-agente-larga-1',bot:'8'});
  assert.equal(noGrant.status,401);
  assert.equal((await noGrant.json()).message,wrongBody.message);
  // Sin origen de extensión no hay login.
  const web=await fetch(base+'/extension-session',{method:'POST',
   headers:{'Content-Type':'application/x-www-form-urlencoded'},
   body:new URLSearchParams({email:'agente@example.com',password:'clave-agente-larga-1',bot:'7'})});
  assert.equal(web.status,403);

  const ok=await login(base,{email:'agente@example.com',password:'clave-agente-larga-1',bot:'7'});
  assert.equal(ok.status,200);
  assert.equal(ok.headers.get('set-cookie'),null);
  const {token,expiresAt,email,role}=await ok.json();
  assert.match(token,/^[a-f0-9]{64}$/);
  assert.equal(email,'agente@example.com');
  assert.equal(role,'agent');
  assert.ok(expiresAt>Date.now()+29*24*3600000);

  const inbox=await fetch(base+'/channel-inbox?operator=2&bot=7',
   {headers:{Origin:extOrigin,'X-Extension-Session':token}});
  assert.equal(inbox.status,200);
  assert.equal((await inbox.json()).threads.length,1);
  // El token no sirve para otro bot, sin modo operador, ni como sesión web.
  assert.equal((await fetch(base+'/channel-inbox?operator=2&bot=8',
   {headers:{Origin:extOrigin,'X-Extension-Session':token}})).status,403);
  assert.equal((await fetch(base+'/channel-inbox?bot=7',
   {headers:{Origin:extOrigin,'X-Extension-Session':token}})).status,403);
  const dashboard=await fetch(base+'/dashboard',{redirect:'manual',
   headers:{Origin:extOrigin,'X-Extension-Session':token}});
  assert.equal(dashboard.status,303);
  assert.equal(dashboard.headers.get('location'),'/login');

  // Cerrar sesión revoca el token en el servidor.
  const out=await login(base,{action:'logout'},{'X-Extension-Session':token});
  assert.equal(out.status,200);
  assert.equal((await fetch(base+'/channel-inbox?operator=2&bot=7',
   {headers:{Origin:extOrigin,'X-Extension-Session':token}})).status,401);
  // Y volver a entrar con las mismas credenciales emite un token nuevo válido:
  // el logout no deja la cuenta bloqueada ni cuenta como intento fallido.
  const again=await login(base,{email:'agente@example.com',password:'clave-agente-larga-1',bot:'7'});
  assert.equal(again.status,200);
  const second=(await again.json()).token;
  assert.notEqual(second,token);
  assert.equal((await fetch(base+'/channel-inbox?operator=2&bot=7',
   {headers:{Origin:extOrigin,'X-Extension-Session':second}})).status,200);
 }finally{close()}
});

test('central owner can log in to the extension and failures lock out',async()=>{
 const {base,close}=await fixture();
 try{
  const ok=await login(base,{email:'admin@example.com',password:'clave-admin-larga-123',bot:'7'});
  assert.equal(ok.status,200);
  const {token,role}=await ok.json();
  assert.equal(role,'owner');
  assert.equal((await fetch(base+'/channel-inbox?operator=2&bot=7',
   {headers:{Origin:extOrigin,'X-Extension-Session':token}})).status,200);
  for(let i=0;i<5;i++)
   assert.equal((await login(base,{email:'agente@example.com',password:'clave-equivocada-1',bot:'7'})).status,401);
  assert.equal((await login(base,{email:'agente@example.com',password:'clave-agente-larga-1',bot:'7'})).status,429);
 }finally{close()}
});

test('extension login accepts a client username without @ and any capitalization',async()=>{
 // Regresión Mathias: la cuenta histórica del cliente es un usuario
 // («mathias», guardado «Mathias»), no un correo. El panel lo bloqueaba
 // con type=email y la búsqueda en DB era exacta en capitalización.
 const db=readFileSync(new URL('../src/db.js',import.meta.url),'utf8');
 assert.match(db,/portalCandidates[\s\S]{0,400}lower\(btrim\(a\.email\)\)=lower\(\$1\)/);
 assert.match(db,/portalBots[\s\S]{0,700}lower\(btrim\(a\.email\)\)=lower\(\$1\)/);
 const {base,close}=await fixture();
 try{
  const ok=await login(base,{email:'Mathias',password:'clave-agente-larga-1',bot:'7'});
  assert.equal(ok.status,200);
  const {token,role}=await ok.json();
  assert.equal(role,'owner');
  assert.equal((await fetch(base+'/channel-inbox?operator=2&bot=7',
   {headers:{Origin:extOrigin,'X-Extension-Session':token}})).status,200);
  // Sin grant en otro bot sigue rechazado con el mismo mensaje genérico.
  const noGrant=await login(base,{email:'mathias',password:'clave-agente-larga-1',bot:'8'});
  assert.equal(noGrant.status,401);
 }finally{close()}
});

test('extension signs in with only the bot access password, scoped to that bot',async()=>{
 const {base,close,commercial}=await fixture();
 try{
  // Incorrecta y bot sin contraseña configurada: motivos distintos y
  // accionables (antes todo era el mismo genérico y Jorge no sabía si la
  // contraseña estaba mal, si era otro bot o si nunca se guardó).
  const wrong=await login(base,{action:'password',password:'clave-equivocada-1',bot:'7'});
  assert.equal(wrong.status,401);
  const wrongBody=await wrong.json();
  assert.equal(wrongBody.code,'extension_password_incorrect');
  assert.match(wrongBody.message,/Contraseña incorrecta para este bot \(n\.º 7\)/);
  const unconfigured=await login(base,{action:'password',password:'clave-del-equipo-1',bot:'8'});
  assert.equal(unconfigured.status,401);
  const unconfiguredBody=await unconfigured.json();
  assert.equal(unconfiguredBody.code,'extension_password_not_configured');
  assert.match(unconfiguredBody.message,/Este bot \(n\.º 8\) todavía no tiene contraseña de acceso configurada/);
  assert.notEqual(unconfiguredBody.message,wrongBody.message);
  assert.ok(!JSON.stringify(wrongBody).includes('hash'));

  const ok=await login(base,{action:'password',password:'clave-del-equipo-1',bot:'7'});
  assert.equal(ok.status,200);
  const data=await ok.json();
  assert.match(data.token,/^[a-f0-9]{64}$/);
  assert.equal(data.role,'agent');
  assert.ok(!JSON.stringify(data).includes('clave-del-equipo-1'));
  assert.equal((await fetch(base+'/channel-inbox?operator=2&bot=7',
   {headers:{Origin:extOrigin,'X-Extension-Session':data.token}})).status,200);
  assert.equal((await fetch(base+'/channel-inbox?operator=2&bot=8',
   {headers:{Origin:extOrigin,'X-Extension-Session':data.token}})).status,403);

  // Cambiar la contraseña invalida las sesiones emitidas con la anterior.
  await commercial.extensionPasswordSave('7',await hashPassword('clave-del-equipo-2',12),'admin@example.com');
  assert.equal((await fetch(base+'/channel-inbox?operator=2&bot=7',
   {headers:{Origin:extOrigin,'X-Extension-Session':data.token}})).status,401);
  assert.equal((await login(base,{action:'password',password:'clave-del-equipo-1',bot:'7'})).status,401);
  const second=await login(base,{action:'password',password:'clave-del-equipo-2',bot:'7'});
  assert.equal(second.status,200);
  const secondToken=(await second.json()).token;
  // Desactivarla también cierra la sesión y ya no deja entrar.
  await commercial.extensionPasswordDelete('7','admin@example.com');
  assert.equal((await fetch(base+'/channel-inbox?operator=2&bot=7',
   {headers:{Origin:extOrigin,'X-Extension-Session':secondToken}})).status,401);
  const disabled=await login(base,{action:'password',password:'clave-del-equipo-2',bot:'7'});
  assert.equal(disabled.status,401);
  assert.equal((await disabled.json()).code,'extension_password_not_configured');
 }finally{close()}
});

test('password login normalizes spaces and unicode, and orients re-saving old raw hashes',async()=>{
 // Espacio al pegar: la contraseña guardada sin espacios entra igual.
 let f=await fixture();
 try{
  assert.equal((await login(f.base,{action:'password',password:'  clave-del-equipo-1  ',bot:'7'})).status,200);
 }finally{f.close()}
 // Acento/ñ descompuesto al ingresar contra hash guardado compuesto (NFC).
 f=await fixture({initialPassword:'clave-ñandú-123'.normalize('NFC')});
 try{
  assert.equal((await login(f.base,{action:'password',password:'clave-ñandú-123'.normalize('NFD'),bot:'7'})).status,200);
 }finally{f.close()}
 // Hash viejo de la forma cruda con espacios: entra tal como se guardó y
 // la respuesta orienta a volver a guardarla para normalizarla.
 f=await fixture({initialPassword:'  clave-vieja-123  '});
 try{
  const ok=await login(f.base,{action:'password',password:'  clave-vieja-123  ',bot:'7'});
  assert.equal(ok.status,200);
  assert.match((await ok.json()).passwordNotice,/volver a guardarla/);
 }finally{f.close()}
 // Al guardar se normaliza igual: espacios extremos y forma descompuesta
 // quedan como la forma recortada NFC, y el mínimo se mide ya recortado.
 let savedHash='';
 const manager=createExtensionPasswordManager(
  {extensionPasswordSave:async(bot,hash)=>{savedHash=hash;return 1}},
  {revokePasswordSessions:()=>{}});
 await manager.set('7','  '+'clave-ñandú-123'.normalize('NFD')+'  ','admin@example.com');
 assert.equal(await verifyPassword('clave-ñandú-123'.normalize('NFC'),savedHash),true);
 assert.equal(normalizeAccessPassword('  clave-ñandú-123'.normalize('NFD')+' '),'clave-ñandú-123'.normalize('NFC'));
 await assert.rejects(()=>manager.set('7','   corta   ','admin@example.com'),/al menos 12 caracteres/);
});

test('password login database failure is not disguised as wrong credentials',async()=>{
 const {base,close}=await fixture({passwordLookupThrows:true});
 try{
  const r=await login(base,{action:'password',password:'clave-del-equipo-1',bot:'7'});
  assert.equal(r.status,503);
  const body=await r.json();
  assert.equal(body.code,'extension_password_lookup_failed');
  assert.match(body.message,/error del servidor/);
  assert.doesNotMatch(body.message,/Credenciales incorrectas|Contraseña incorrecta/);
 }finally{close()}
});

test('password session reaches the inbox even when the commercial allowed flag is off',async()=>{
 // Regresión Mathias (empresa cliente): el `allowed` comercial del bot
 // (bot habilitado + empresa active/trial + no vencido) limitaba la sesión
 // por contraseña, mientras la sesión admin del navegador entraba con
 // allowed=true fijo. La contraseña correcta debe dar acceso a la bandeja
 // de ESE bot sin cuenta ni grant de portal.
 const {base,close,actions}=await fixture({allowed:false});
 try{
  const ok=await login(base,{action:'password',password:'clave-del-equipo-1',bot:'7'});
  assert.equal(ok.status,200,'la contraseña correcta no debe depender del allowed comercial');
  const {token,role}=await ok.json();
  assert.equal(role,'agent');
  const headers={Origin:extOrigin,'X-Extension-Session':token};
  const inbox=await fetch(base+'/channel-inbox?operator=2&bot=7',{headers});
  assert.equal(inbox.status,200);
  const data=await inbox.json();
  assert.equal(data.write,true);
  assert.equal(data.threads.length,1);
  const thread=await fetch(base+'/channel-inbox?operator=2&bot=7&thread=webchat%3A2',{headers});
  assert.equal(thread.status,200);
  const threadData=await thread.json();
  assert.equal(threadData.thread.name,'Ana');
  assert.equal(threadData.messages.length,1);
  const post=action=>fetch(base+'/channel-inbox?operator=2&bot=7&thread=webchat%3A2',{
   method:'POST',headers:{...headers,'Content-Type':'application/x-www-form-urlencoded','X-Operator-Token':threadData.token},
   body:new URLSearchParams(action)});
  assert.equal((await post({action:'manual',body:''})).status,200);
  assert.equal((await post({action:'send',body:'Hola, te atiendo'})).status,200);
  assert.deepEqual(actions.map(a=>a[0]),['mode','send']);
  assert.equal((await fetch(base+'/channel-inbox?operator=2&bot=8',{headers})).status,403);
 }finally{close()}
});

test('bot access password failures lock out per bot with exact wait',async()=>{
 const {base,close}=await fixture();
 try{
  for(let i=0;i<5;i++)
   assert.equal((await login(base,{action:'password',password:'clave-equivocada-1',bot:'7'})).status,401);
  const locked=await login(base,{action:'password',password:'clave-del-equipo-1',bot:'7'});
  assert.equal(locked.status,429);
  const body=await locked.json();
  assert.equal(body.code,'extension_login_locked');
  assert.ok(body.retryAfter>=1&&body.retryAfter<=60,body.retryAfter);
  assert.match(body.message,new RegExp('Esperá '+body.retryAfter+' segundos'));
  assert.equal(locked.headers.get('retry-after'),String(body.retryAfter));
  // El bloqueo es por bot: otro bot no queda bloqueado por los fallos de este.
  const other=await login(base,{action:'password',password:'clave-del-equipo-1',bot:'8'});
  assert.equal(other.status,401);
  assert.equal((await other.json()).code,'extension_password_not_configured');
 }finally{close()}
});

test('changing the bot password revokes only password sessions of that bot',()=>{
 const sessions=createExtensionSessions();
 const pw=sessions.issue({email:'Equipo · Mathias',bot:'7',role:'agent',revision:'1',kind:'password'});
 const acct=sessions.issue({email:'a@example.com',bot:'7',role:'agent',revision:'3'});
 const other=sessions.issue({email:'Equipo · Otro',bot:'8',role:'agent',revision:'1',kind:'password'});
 assert.equal(sessions.revokePasswordSessions('7'),1);
 assert.equal(sessions.get(pw.token),null);
 assert.ok(sessions.get(acct.token));
 assert.ok(sessions.get(other.token));
 const db=readFileSync(new URL('../src/db.js',import.meta.url),'utf8');
 assert.match(db,/knj_extension_passwords/);
 assert.match(db,/extension_password:set/);
 assert.match(db,/extension_password:disable/);
});

test('app commercial wrapper exposes extension password methods used by admin',()=>{
 // Regresión #61: el wrapper real de app.js es una lista manual de
 // delegados; sin estos cuatro, guardar la contraseña en Canales
 // reventaba con «not a function» y salía «No se pudo guardar el canal.».
 const app=readFileSync(new URL('../src/app.js',import.meta.url),'utf8');
 for(const method of ['extensionPassword','extensionPasswordStatus','extensionPasswordSave','extensionPasswordDelete'])
  assert.match(app,new RegExp(method+':\\(\\.\\.\\.v\\)=>database\\.'+method+'\\(\\.\\.\\.v\\)'),method);
 const admin=readFileSync(new URL('../src/admin.js',import.meta.url),'utf8');
 assert.match(admin,/No se pudo guardar la contraseña de acceso a la extensión/);
 assert.match(admin,/Extension access password save failed/);
});

test('channel panel saves, changes and disables the extension password with actionable errors',async()=>{
 const {channelPanelRequest}=await import('../src/channel-panel.js');
 const calls=[];
 let failSave=false;
 const extensionPassword={
  status:async()=>({configured:calls.length>0}),
  set:async(bot,password,actor)=>{
   if(password.length<12)throw Object.assign(Error('La contraseña de acceso debe tener al menos 12 caracteres.'),{code:'CHANNEL_EXTENSION_PASSWORD'});
   if(failSave)throw Error('database exploded with secret hash scrypt$xyz');
   calls.push(['set',bot,password,actor]);return calls.length;
  },
  disable:async(bot,actor)=>{calls.push(['disable',bot,actor]);return true}
 };
 const runtime={origin:'https://chat.example.com',settings:async()=>[],telegramReady:()=>false};
 const run=async({role='owner',fields})=>{
  let status,body='',redirected='';
  const res={writeHead(s){status=s},end(b){body=b||''}};
  await channelPanelRequest({req:{url:'/channels?bot=7',method:'POST',headers:{}},res,path:'/channels',
   bot:{id:'7',name:'Mathias'},role,allowed:true,portal:false,csrf:'ok',actor:'admin@example.com',runtime,extensionPassword,
   readForm:async()=>new URLSearchParams({csrf:'ok',...fields}),
   html:(_,s,page)=>{status=s;body=page},page:(_,content)=>content,redirect:(_,url)=>{redirected=url}});
  return {status,body,redirected};
 };
 // Guardar y cambiar: redirige con confirmación y registra cada guardado.
 let r=await run({fields:{action:'extension-password-save',extension_password:'clave-del-equipo-1'}});
 assert.match(r.redirected,/saved=extension-password/);
 r=await run({fields:{action:'extension-password-save',extension_password:'clave-del-equipo-2'}});
 assert.match(r.redirected,/saved=extension-password/);
 assert.deepEqual(calls.map(c=>c[0]),['set','set']);
 // Desactivar también pasa por el manager.
 r=await run({fields:{action:'extension-password-disable'}});
 assert.match(r.redirected,/saved=extension-password-off/);
 assert.equal(calls.at(-1)[0],'disable');
 // Contraseña corta: motivo accionable, no el genérico del canal.
 r=await run({fields:{action:'extension-password-save',extension_password:'corta'}});
 assert.equal(r.status,400);
 assert.match(r.body,/al menos 12 caracteres/);
 assert.doesNotMatch(r.body,/No se pudo guardar el canal/);
 // Fallo inesperado del servidor: aviso específico de la contraseña,
 // sin filtrar el error interno ni hashes.
 failSave=true;
 r=await run({fields:{action:'extension-password-save',extension_password:'clave-del-equipo-3'}});
 assert.equal(r.status,400);
 assert.match(r.body,/No se pudo guardar la contraseña de acceso a la extensión/);
 assert.doesNotMatch(r.body,/No se pudo guardar el canal|scrypt|database exploded/);
 failSave=false;
 // No dueño: no puede guardar ni desactivar.
 const before=calls.length;
 r=await run({role:'agent',fields:{action:'extension-password-save',extension_password:'clave-del-equipo-4'}});
 assert.equal(r.status,403);
 assert.equal(calls.length,before);
});

test('password inbox does not depend on the managed bots list (Mathias completo)',async()=>{
 // Ultra think: con la contraseña correcta el login emite token, pero la
 // bandeja volvía a buscar el bot en managedBots() (lista con LIMIT 500 y
 // sin catch): si esa consulta falla o el bot no está en la lista, la
 // respuesta era 500 texto plano o 401 y el panel lo mostraba como
 // «Esta cuenta no tiene acceso a la bandeja de este bot.». La fila de la
 // contraseña ya trae bot y empresa; la bandeja no debe depender de la lista.
 for(const managedBotsMode of ['throw','empty']){
  const {base,close}=await fixture({allowed:false,managedBotsMode,whatsappThreads:true});
  try{
   const ok=await login(base,{action:'password',password:'clave-del-equipo-1',bot:'7'});
   assert.equal(ok.status,200,managedBotsMode);
   const {token}=await ok.json();
   const inbox=await fetch(base+'/channel-inbox?operator=2&bot=7',
    {headers:{Origin:extOrigin,'X-Extension-Session':token}});
   assert.equal(inbox.status,200,managedBotsMode+': la bandeja debe abrir sin managedBots');
   assert.match(inbox.headers.get('content-type')||'',/application\/json/);
   const data=await inbox.json();
   assert.deepEqual(data.threads.map(t=>t.kind).sort(),['webchat','whatsapp']);
  }finally{close()}
 }
});

test('password inbox survives one channel source failing and a paused channel',async()=>{
 // Si una fuente de canales explota, la bandeja se muestra con las demás;
 // y un canal pausado no echa la sesión: responder devuelve 409 accionable.
 const {base,close}=await fixture({allowed:false,whatsappThrows:true,threadEnabled:false});
 try{
  const ok=await login(base,{action:'password',password:'clave-del-equipo-1',bot:'7'});
  assert.equal(ok.status,200);
  const {token}=await ok.json();
  const headers={Origin:extOrigin,'X-Extension-Session':token};
  const inbox=await fetch(base+'/channel-inbox?operator=2&bot=7',{headers});
  assert.equal(inbox.status,200,'una fuente caída no debe cerrar la bandeja');
  const data=await inbox.json();
  assert.deepEqual(data.threads.map(t=>t.kind),['webchat']);
  const thread=await fetch(base+'/channel-inbox?operator=2&bot=7&thread=webchat%3A2',{headers});
  assert.equal(thread.status,200);
  const threadData=await thread.json();
  assert.equal(threadData.thread.enabled,false);
  const send=await fetch(base+'/channel-inbox?operator=2&bot=7&thread=webchat%3A2',{
   method:'POST',headers:{...headers,'Content-Type':'application/x-www-form-urlencoded','X-Operator-Token':threadData.token},
   body:new URLSearchParams({action:'send',body:'Hola'})});
  assert.equal(send.status,409,'canal pausado no es un 403 de acceso');
  assert.match((await send.json()).message,/pausado|desconectado/i);
  // La sesión sigue viva después del 409.
  assert.equal((await fetch(base+'/channel-inbox?operator=2&bot=7',{headers})).status,200);
 }finally{close()}
});

test('extension inbox rejects carry a code and an actionable message',async()=>{
 const {base,close}=await fixture();
 try{
  const ok=await login(base,{action:'password',password:'clave-del-equipo-1',bot:'7'});
  const {token}=await ok.json();
  const other=await fetch(base+'/channel-inbox?operator=2&bot=8',
   {headers:{Origin:extOrigin,'X-Extension-Session':token}});
  assert.equal(other.status,403);
  const body=await other.json();
  assert.equal(body.code,'extension_bot_mismatch');
  assert.match(body.message,/otro bot|esa bandeja/i);
  const noOperator=await fetch(base+'/channel-inbox?bot=7',
   {headers:{Origin:extOrigin,'X-Extension-Session':token}});
  assert.equal(noOperator.status,403);
  assert.equal((await noOperator.json()).code,'extension_operator_required');
 }finally{close()}
});

test('password inbox ignores bot/company commercial state entirely',async()=>{
 // Empresa suspendida/vencida (allowed=false), bot deshabilitado y sin
 // runtime local: la contraseña correcta igual abre la bandeja de ese bot.
 // Solo la cierran cambiar/desactivar la contraseña o eliminar el bot.
 const {base,close}=await fixture({allowed:false,localRuntime:false,managedBotsMode:'empty'});
 try{
  const ok=await login(base,{action:'password',password:'clave-del-equipo-1',bot:'7'});
  assert.equal(ok.status,200);
  const {token}=await ok.json();
  const inbox=await fetch(base+'/channel-inbox?operator=2&bot=7',
   {headers:{Origin:extOrigin,'X-Extension-Session':token}});
  assert.equal(inbox.status,200);
  assert.equal((await inbox.json()).write,true);
  const badOrigin=await fetch(base+'/channel-inbox?operator=2&bot=7',
   {headers:{Origin:'https://example.com','X-Extension-Session':token}});
  assert.equal(badOrigin.status,403);
  assert.equal((await badOrigin.json()).code,'extension_origin');
 }finally{close()}
});

test('real Chrome side panel headers: POST login has Origin, GET inbox and badge do not',async()=>{
 // Con host_permissions, Chrome manda Origin: chrome-extension://<id> en el
 // POST de login, pero NO manda Origin en los GET de la bandeja y el badge.
 // Exigirlo en el GET dejaba el panel en «Solicitud no autorizada desde
 // esta extensión.» después de entrar con la contraseña correcta.
 const {base,close}=await fixture({allowed:false,managedBotsMode:'empty'});
 try{
  const ok=await login(base,{action:'password',password:'clave-del-equipo-1',bot:'7'});
  assert.equal(ok.status,200,'el POST con Origin de extensión entra');
  const {token}=await ok.json();
  const inbox=await fetch(base+'/channel-inbox?operator=2&bot=7',
   {headers:{'X-Extension-Session':token,'X-KNJ-Extension':'1'}});
  assert.equal(inbox.status,200,'el GET sin Origin de Chrome debe abrir la bandeja');
  assert.equal((await inbox.json()).threads.length,1);
  // La v3.2.3 instalada tampoco manda el header propio en el GET: con el
  // token válido igual entra tras el deploy, sin esperar a redescargar.
  assert.equal((await fetch(base+'/channel-inbox?operator=2&bot=7',
   {headers:{'X-Extension-Session':token}})).status,200);
  const badge=await fetch(base+'/channel-inbox?operator=2&badge=1&bot=7',
   {headers:{'X-Extension-Session':token,'X-KNJ-Extension':'1'}});
  assert.equal(badge.status,200,'el GET del badge sin Origin debe responder');
  // Una página web sí manda su Origin: sigue rechazada aunque tenga el token.
  const web=await fetch(base+'/channel-inbox?operator=2&bot=7',
   {headers:{Origin:'https://example.com','X-Extension-Session':token,'X-KNJ-Extension':'1'}});
  assert.equal(web.status,403);
  assert.equal((await web.json()).code,'extension_origin');
  // Con token inválido no hay bandeja, venga o no el Origin.
  assert.equal((await fetch(base+'/channel-inbox?operator=2&bot=7',
   {headers:{'X-Extension-Session':'f'.repeat(64),'X-KNJ-Extension':'1'}})).status,401);
  // Login: origen web rechazado aunque copie el header propio; sin Origin
  // pero con el header de la extensión entra (la contraseña y el bloqueo
  // por intentos son la autorización, no el Origin).
  const webLogin=await fetch(base+'/extension-session',{method:'POST',
   headers:{'Content-Type':'application/x-www-form-urlencoded',Origin:'https://example.com','X-KNJ-Extension':'1'},
   body:new URLSearchParams({action:'password',password:'clave-del-equipo-1',bot:'7'})});
  assert.equal(webLogin.status,403);
  assert.equal((await webLogin.json()).code,'extension_origin');
  const headerLogin=await fetch(base+'/extension-session',{method:'POST',
   headers:{'Content-Type':'application/x-www-form-urlencoded','X-KNJ-Extension':'1'},
   body:new URLSearchParams({action:'password',password:'clave-del-equipo-1',bot:'7'})});
  assert.equal(headerLogin.status,200);
 }finally{close()}
});

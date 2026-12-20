import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {createExtensionSessions,extensionSessionTtl} from '../src/extension-session.js';
import {createAdmin} from '../src/admin.js';
import {hashPassword} from '../src/access.js';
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
async function fixture(){
 const agentHash=await hashPassword('clave-agente-larga-1');
 const commercial={
  ready:()=>true,
  portalCandidates:async email=>email==='agente@example.com'
   ?[{bot_id:7,enabled:true,role:'agent',revision:3,password_hash:agentHash}]
   :email.toLowerCase()==='mathias'
   ?[{bot_id:7,enabled:true,role:'owner',revision:5,password_hash:agentHash,email:'Mathias'}]:[],
  portalBots:async(email,ids)=>ids.map(String).includes('7')
   ?[{bot_id:7,role:email.toLowerCase()==='mathias'?'owner':'agent',revision:email.toLowerCase()==='mathias'?5:3,name:'Soporte',company_name:'Empresa',local_runtime:true,allowed:true}]:[],
  managedBots:async()=>[{id:7,name:'Soporte',company_name:'Empresa',local_runtime:true}]
 };
 const runtime={origin:'https://chat.example.com',operatorThreads:async()=>[],thread:async()=>null,history:async()=>[]};
 const admin=createAdmin({db:{},aiEnabled:false,commercial,channels:()=>runtime,
  multibot:{tenant:async method=>method==='runtimeOperatorChats'?[]:null},
  env:{SAAS_ADMIN_ENABLED:'true',ADMIN_EMAIL:'admin@example.com',ADMIN_PASSWORD:'clave-admin-larga-123'}});
 const server=createServer((req,res)=>admin(req,res));
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 return {base:'http://127.0.0.1:'+server.address().port,close:()=>server.close()};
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
  assert.deepEqual((await inbox.json()).threads,[]);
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

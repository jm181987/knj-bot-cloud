// WhatsApp official channel configuration from a CRM (Zarko) over the
// management API: same Bearer key + company isolation as the send
// route, panel logic reused end to end (real channel runtime, fake
// Meta client and stores). Secrets must never appear in a response.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {createHash} from 'node:crypto';
import {createManagementApi,managementRoute} from '../src/management-api.js';
import {createChannels} from '../src/channel-runtime.js';
import {defaultFlow} from '../src/visual-flow.js';

const base='/api/v1/admin';
const hash=v=>createHash('sha256').update(v).digest('hex');
const tenant1='a'.repeat(64),tenant2='b'.repeat(64),
 writer='c'.repeat(64),reader='d'.repeat(64),settingsOnly='e'.repeat(64);
const config=[
 {id:'zarko-1',token_hash:hash(tenant1),company_id:'1',
  scopes:['instances:read','instances:write','messages:read','messages:write']},
 {id:'zarko-2',token_hash:hash(tenant2),company_id:'2',
  scopes:['instances:read','instances:write','messages:read','messages:write']},
 {id:'writer',token_hash:hash(writer),company_id:'1',scopes:['messages:write']},
 {id:'reader',token_hash:hash(reader),company_id:'1',scopes:['messages:read']},
 {id:'settings',token_hash:hash(settingsOnly),company_id:'1',
  scopes:['settings:read','settings:write']}
];
const phoneId='123456789012345',wabaId='987654321098765';
const goodToken='EAA'+'x'.repeat(40),appSecret='s'.repeat(32);

function fixture(){
 const bots=new Map([
  ['10',{id:'10',company_id:'1',name:'Bot A',local_runtime:true,allowed:true,enabled:true,desired_running:true}],
  ['20',{id:'20',company_id:'2',name:'Bot B',local_runtime:true,allowed:true,enabled:true,desired_running:true}]
 ]);
 const audit=[],sent=[];
 const store={
  bot:(id,scope)=>{const b=bots.get(id);return b&&(scope===null||b.company_id===scope)?b:null},
  audit:(...v)=>audit.push(v)
 };
 // Channel store with the real semantics that matter here: per-bot
 // provider + sealed credential row, status widget, disconnect keeps
 // the row (public_key) but clears every credential field.
 const channels=new Map();
 const slot=bot=>{
  if(!channels.has(bot))channels.set(bot,{cfg:null,provider:'baileys'});
  return channels.get(bot);
 };
 const channelStore={
  config:async bot=>slot(bot).cfg,
  whatsappProvider:async bot=>slot(bot).provider,
  whatsappOfficialSave:async(bot,value)=>{
   const s=slot(bot);s.provider=value.provider;
   s.cfg={bot_id:bot,kind:'whatsapp_official',public_key:value.key,
    provider_id:value.providerId,username:value.username,
    secret_cipher:value.cipher,client_business_id:value.wabaId,
    widget:value.status,enabled:value.provider==='official',allowed:true};
   return {public_key:value.key};
  },
  whatsappOfficialStatus:async(bot,patch)=>{
   const s=slot(bot);if(s.cfg)s.cfg.widget={...s.cfg.widget,...patch};
  },
  whatsappOfficialDisconnect:async bot=>{
   const s=slot(bot);if(!s.cfg)return null;
   s.cfg={...s.cfg,enabled:false,provider_id:null,username:null,
    secret_cipher:null,client_business_id:null,widget:{}};
   s.provider='baileys';return {bot_id:bot};
  }
 };
 const wa={
  testConnection:async creds=>{
   if(creds.accessToken.includes('invalid'))
    throw Object.assign(Error('El token venció o no es válido. Generá uno nuevo en Meta (enlace en el paso 1) y pegalo en el paso 2.'),
     {code:'CHANNEL_WA_TOKEN',metaCode:190});
   if(creds.accessToken.includes('noperm'))
    throw Object.assign(Error('Falta el permiso whatsapp_business_messaging para esta cuenta.'),
     {code:'CHANNEL_WA_PERMISSION',metaCode:10});
   if(creds.accessToken.includes('ratelimit'))
    throw Object.assign(Error('Meta limitó la velocidad de envío.'),
     {code:'CHANNEL_WA_RATE',metaCode:130429});
   return {displayPhone:'+598 94 000 000',verifiedName:'Negocio Zarko',
    quality:'GREEN',at:new Date().toISOString()};
  },
  detectWabaId:async()=>wabaId
 };
 const channelsRuntime=createChannels({
  db:{runtimeConfig:async()=>({name:'Bot',company_name:'Empresa',ai_enabled:true,
    prompt:'x',visual_flow:defaultFlow(),conversation_settings:{}}),
   tenantRules:async()=>[],tenantKnowledge:async()=>''},
  store:channelStore,key:'a'.repeat(64),baseUrl:'https://bots.example.com',
  whatsapp:wa,studio:{view:()=>({enabled:false,hasKey:false})},warn:()=>{}});
 const runtime={
  ready:()=>true,
  view:()=>({status:'connected',qr:null,configured:true}),
  whatsappProvider:id=>channelsRuntime.whatsappProvider(id),
  whatsappOfficialView:id=>channelsRuntime.whatsappOfficialView(id),
  saveWhatsappOfficial:(...v)=>channelsRuntime.saveWhatsappOfficial(...v),
  testWhatsappOfficial:id=>channelsRuntime.testWhatsappOfficial(id),
  disconnectWhatsappOfficial:(...v)=>channelsRuntime.disconnectWhatsappOfficial(...v),
  sendApi:async(id,contactJid,payload)=>{sent.push([id,contactJid,payload]);return {id:'SENT1'}}
 };
 return {store,runtime,channels,audit,sent};
}

async function system(t){
 const f=fixture();
 const api=createManagementApi({
  env:{SAAS_ADMIN_ENABLED:'true',SAAS_MANAGEMENT_API_KEYS:JSON.stringify(config)},
  ready:()=>true,getStore:()=>f.store,runtime:f.runtime});
 const server=createServer(async(req,res)=>{
  if(!await api.handle(req,res,new URL(req.url,'http://localhost').pathname)){
   res.writeHead(418);res.end();
  }});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections()}));
 const call=async(path,{method='GET',token=tenant1,body}={})=>{
  const r=await fetch('http://127.0.0.1:'+server.address().port+path,{
   method,headers:{...(token?{Authorization:'Bearer '+token}:{}),
    ...(body!==undefined?{'Content-Type':'application/json'}:{})},
   ...(body===undefined?{}:{body:JSON.stringify(body)})});
  return {status:r.status,body:await r.json()};
 };
 return {...f,call};
}
const channel=(id='10')=>base+'/instances/'+id+'/whatsapp-channel';
const shapeKeys=['provider','connected','verified_number','verified_name',
 'last_test_at','last_error','webhook_url','verify_token','has_credentials'];

test('auth, scopes and company isolation: 401/403/404, nothing leaks across companies',async t=>{
 const f=await system(t);
 assert.equal((await f.call(channel(),{token:null})).status,401);
 const bad=await f.call(channel(),{token:'f'.repeat(64)});
 assert.equal(bad.status,401);
 assert.equal(bad.body.error.code,'unauthorized');
 // A send-only / read-only messaging key cannot see or change config.
 assert.equal((await f.call(channel(),{token:writer})).status,403);
 assert.equal((await f.call(channel()+'/official',
  {method:'POST',token:writer,body:{access_token:goodToken,phone_number_id:phoneId}})).status,403);
 assert.equal((await f.call(channel(),{token:reader})).status,403);
 // Settings scopes are the documented alternative (CRM agenda sync).
 assert.equal((await f.call(channel(),{token:settingsOnly})).status,200);
 // Another company's bot is the generic 404 for read and every write.
 assert.equal((await f.call(channel('10'),{token:tenant2})).status,404);
 assert.equal((await f.call(channel('10')+'/official',
  {method:'POST',token:tenant2,body:{access_token:goodToken,phone_number_id:phoneId}})).status,404);
 assert.equal((await f.call(channel('10')+'/disconnect',
  {method:'POST',token:tenant2})).status,404);
 assert.equal(f.channels.get('10')?.cfg??null,null);
 assert.equal((await f.call(channel('99'))).status,404);
 assert.equal(managementRoute(channel()+'/official'),
  '/instances/{id}/whatsapp-channel/official');
});

test('GET initial state is the exact Baileys shape',async t=>{
 const f=await system(t);
 const r=await f.call(channel());
 assert.equal(r.status,200);
 assert.deepEqual(Object.keys(r.body.data),shapeKeys);
 assert.deepEqual(r.body.data,{provider:'baileys',connected:false,
  verified_number:null,verified_name:null,last_test_at:null,last_error:null,
  webhook_url:null,verify_token:null,has_credentials:false});
});

test('POST official tests, seals, switches provider and returns webhook data without secrets',async t=>{
 const f=await system(t);
 const r=await f.call(channel()+'/official',{method:'POST',body:{
  access_token:goodToken,phone_number_id:phoneId,waba_id:wabaId,app_secret:appSecret}});
 assert.equal(r.status,200);
 assert.deepEqual(Object.keys(r.body.data),shapeKeys);
 assert.equal(r.body.data.provider,'official');
 assert.equal(r.body.data.connected,true);
 assert.equal(r.body.data.verified_number,'+598 94 000 000');
 assert.equal(r.body.data.verified_name,'Negocio Zarko');
 assert.ok(r.body.data.last_test_at);
 assert.equal(r.body.data.last_error,null);
 assert.match(r.body.data.webhook_url,
  /^https:\/\/bots\.example\.com\/channels\/whatsapp\/[a-f0-9]{48}\/webhook$/);
 assert.ok(r.body.data.verify_token.startsWith('knj-'));
 assert.equal(r.body.data.has_credentials,true);
 const raw=JSON.stringify(r.body);
 assert.ok(!raw.includes(goodToken)&&!raw.includes(appSecret));
 const saved=f.channels.get('10');
 assert.equal(saved.provider,'official');
 assert.ok(!saved.cfg.secret_cipher.includes(goodToken));
 assert.ok(!JSON.stringify(f.audit).includes(goodToken));
 assert.ok(f.audit.some(a=>a[1]==='whatsapp_channel.official.requested'));
 const again=await f.call(channel());
 assert.deepEqual(again.body.data,r.body.data);
});

test('paste_all extracts credentials and WABA is autodetected when absent',async t=>{
 const f=await system(t);
 const paste=['Configuración de la API','phone_number_id: '+phoneId,
  'Token de acceso temporal: '+goodToken].join('\n');
 const r=await f.call(channel('20')+'/official',
  {method:'POST',token:tenant2,body:{paste_all:paste}});
 assert.equal(r.status,200);
 assert.equal(r.body.data.connected,true);
 assert.equal(f.channels.get('20').cfg.client_business_id,wabaId);
 // Explicit fields win over the pasted text.
 const f2=await system(t);
 const r2=await f2.call(channel()+'/official',{method:'POST',body:{
  paste_all:'phone_number_id: 111111111111111\nToken: '+'EAA'+'y'.repeat(40),
  access_token:goodToken,phone_number_id:phoneId}});
 assert.equal(r2.status,200);
 assert.equal(f2.channels.get('10').cfg.provider_id,phoneId);
});

test('invalid token does not persist; failed re-save keeps old credentials and reports last_error',async t=>{
 const f=await system(t);
 const invalid='EAAinvalid'+'x'.repeat(30);
 const r=await f.call(channel()+'/official',{method:'POST',body:{
  access_token:invalid,phone_number_id:phoneId}});
 assert.equal(r.status,422);
 assert.equal(r.body.error.code,'whatsapp_token');
 assert.match(r.body.error.message,/token venció/);
 assert.ok(!JSON.stringify(r.body).includes(invalid));
 let state=(await f.call(channel())).body.data;
 assert.equal(state.provider,'baileys');
 assert.equal(state.has_credentials,false);
 // Save good credentials, then a bad replacement must not replace them.
 await f.call(channel()+'/official',{method:'POST',body:{
  access_token:goodToken,phone_number_id:phoneId}});
 const bad=await f.call(channel()+'/official',{method:'POST',body:{
  access_token:invalid,phone_number_id:phoneId}});
 assert.equal(bad.status,422);
 state=(await f.call(channel())).body.data;
 assert.equal(state.provider,'official');
 assert.equal(state.has_credentials,true);
 assert.equal(state.connected,false);
 assert.equal(state.last_error,'CHANNEL_WA_TOKEN');
 // Test with the kept (good) credentials recovers the honest state.
 const tested=await f.call(channel()+'/test',{method:'POST'});
 assert.equal(tested.status,200);
 assert.equal(tested.body.data.connected,true);
 assert.equal(tested.body.data.last_error,null);
});

test('validation and Meta errors map to stable codes without secrets',async t=>{
 const f=await system(t);
 const unknown=await f.call(channel()+'/official',
  {method:'POST',body:{access_token:goodToken,phone_number_id:phoneId,extra:1}});
 assert.equal(unknown.status,400);
 assert.equal(unknown.body.error.code,'invalid_input');
 const typed=await f.call(channel()+'/official',
  {method:'POST',body:{access_token:123,phone_number_id:phoneId}});
 assert.equal(typed.status,400);
 const badPhone=await f.call(channel()+'/official',
  {method:'POST',body:{access_token:goodToken,phone_number_id:'abc'}});
 assert.equal(badPhone.status,422);
 assert.equal(badPhone.body.error.code,'whatsapp_phone_id');
 const badSecret=await f.call(channel()+'/official',{method:'POST',body:{
  access_token:goodToken,phone_number_id:phoneId,app_secret:'short'}});
 assert.equal(badSecret.status,422);
 assert.equal(badSecret.body.error.code,'whatsapp_app_secret');
 const noPerm=await f.call(channel()+'/official',{method:'POST',body:{
  access_token:'EAAnoperm'+'x'.repeat(30),phone_number_id:phoneId}});
 assert.equal(noPerm.status,422);
 assert.equal(noPerm.body.error.code,'whatsapp_permission');
 const limited=await f.call(channel()+'/official',{method:'POST',body:{
  access_token:'EAAratelimit'+'x'.repeat(30),phone_number_id:phoneId}});
 assert.equal(limited.status,429);
 assert.equal(limited.body.error.code,'rate_limited');
 assert.equal((await f.call(channel())).body.data.has_credentials,false);
 // Changing the number requires disconnect first (panel rule).
 await f.call(channel()+'/official',{method:'POST',body:{
  access_token:goodToken,phone_number_id:phoneId}});
 const other=await f.call(channel()+'/official',{method:'POST',body:{
  access_token:goodToken,phone_number_id:'111111111111111'}});
 assert.equal(other.status,422);
 assert.equal(other.body.error.code,'whatsapp_phone_id');
});

test('test and disconnect lifecycle; disconnect is idempotent and clears the shape',async t=>{
 const f=await system(t);
 const notConfigured=await f.call(channel()+'/test',{method:'POST'});
 assert.equal(notConfigured.status,409);
 assert.equal(notConfigured.body.error.code,'whatsapp_not_configured');
 const idle=await f.call(channel()+'/disconnect',{method:'POST'});
 assert.equal(idle.status,200);
 assert.equal(idle.body.data.provider,'baileys');
 await f.call(channel()+'/official',{method:'POST',body:{
  access_token:goodToken,phone_number_id:phoneId,app_secret:appSecret}});
 const tested=await f.call(channel()+'/test',{method:'POST',body:{}});
 assert.equal(tested.status,200);
 assert.equal(tested.body.data.connected,true);
 assert.ok(tested.body.data.last_test_at);
 const off=await f.call(channel()+'/disconnect',{method:'POST'});
 assert.equal(off.status,200);
 assert.deepEqual(off.body.data,{provider:'baileys',connected:false,
  verified_number:null,verified_name:null,last_test_at:null,last_error:null,
  webhook_url:null,verify_token:null,has_credentials:false});
 assert.equal(f.channels.get('10').cfg.secret_cipher,null);
 const again=await f.call(channel()+'/disconnect',{method:'POST'});
 assert.equal(again.status,200);
 assert.equal((await f.call(channel()+'/test',{method:'POST'})).status,409);
});

test('Baileys send route is untouched and OpenAPI documents the channel routes',async t=>{
 const f=await system(t);
 const sent=await f.call(base+'/instances/10/messages',
  {method:'POST',token:writer,body:{to:'59894920949',type:'text',text:'Hola'}});
 assert.equal(sent.status,201);
 assert.equal(sent.body.data.provider,undefined);
 assert.deepEqual(f.sent[0][2],{text:'Hola'});
 const spec=await f.call(base+'/openapi.json');
 for(const path of ['/instances/{id}/whatsapp-channel',
  '/instances/{id}/whatsapp-channel/official',
  '/instances/{id}/whatsapp-channel/test',
  '/instances/{id}/whatsapp-channel/disconnect'])
  assert.ok(spec.body.paths[path],path);
 assert.ok(spec.body.components.schemas.WhatsappChannel);
});

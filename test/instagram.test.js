import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {createServer} from 'node:http';
import {createChannels} from '../src/channel-runtime.js';
import {publicChannelRequest} from '../src/channel-public.js';
import {channelInboxView,channelSettingsView} from '../src/channel-panel.js';
import {createChannelStore} from '../src/channel-store.js';
import {
 createInstagramClient,instagramAuthorizeUrl,instagramEvents,instagramWindowOpen,
 metaConfig,parseSignedRequest,splitInstagramText,verifyMetaSignature
} from '../src/instagram-client.js';
import {vault} from '../src/multibot.js';
import {defaultFlow} from '../src/visual-flow.js';

const key='a'.repeat(64),origin='https://bots.example.com';
const meta={appId:'123456789',appSecret:'s'.repeat(32),verifyToken:'v'.repeat(32),
 configId:'987654321',graphVersion:'v27.0',ready:true};
const account='17841400000000001',peer='9988776655443322';
const wait=async check=>{for(let n=0;n<100&&!check();n++)await new Promise(setImmediate);assert.ok(check())};

function mockStore(overrides={}){
 const state={cfg:null,received:[],echoes:[],finished:[],sent:[],prepared:null,enabled:false,disconnected:false};
 const store={
  config:async()=>state.cfg,
  configByProvider:async(kind,providerId)=>state.cfg?.provider_id===providerId?state.cfg:null,
  instagramPrepare:async(bot,value,actor)=>{
   state.prepared={bot,...value,actor};
   state.cfg={bot_id:bot,kind:'instagram',public_key:value.key,provider_id:value.providerId,
    username:value.username,secret_cipher:value.cipher,enabled:false,allowed:true,
    token_expires_at:value.expiresAt,scopes:value.scopes};
   return {public_key:value.key};
  },
  enableInstagram:async()=>{state.enabled=true;if(state.cfg)state.cfg.enabled=true;return {bot_id:'7'}},
  disconnectInstagram:async()=>{state.disconnected=true;state.cfg=null;return {bot_id:'7'}},
  disconnectInstagramByProvider:async()=>({bot_id:'7'}),
  expireInstagramTokens:async()=>0,
  threadByPeer:async()=>null,
  receive:async(value)=>{state.received.push(value);return {status:value.status==='manual'?'stored':'queued',thread:'5'}},
  receiveEcho:async(value)=>{state.echoes.push(value);return {status:'manual',thread:'5'}},
  thread:async()=>state.thread,
  history:async()=>[],
  reserve:async()=>true,
  expireClaims:async()=>{},
  claim:async()=>[],
  finish:async(...args)=>{state.finished.push(args);return {thread_id:'5'}},
  setThread:async()=>true,
  manualMessage:async(...args)=>{state.sent.push(args);return {id:'9'}},
  settings:async()=>state.cfg?[state.cfg]:[],
  ...overrides
 };
 return {store,state};
}
function mockInstagram(overrides={}){
 const calls=[];
 const ig={
  exchangeCode:async(code,redirectUri)=>{calls.push(['exchange',code,redirectUri]);return {token:'ig-token-value',expiresAt:null}},
  assignedAccounts:async()=>[{id:account,username:'negocio'}],
  grantedScopes:async()=>['instagram_basic','instagram_manage_messages'],
  identity:async()=>'555000111',
  subscribe:async(token,id)=>{calls.push(['subscribe',token,id]);return true},
  unsubscribe:async()=>true,
  senderProfile:async()=> 'Ana Cliente (@ana.cliente)',
  sendText:async(token,id,to,text)=>{calls.push(['send',token,id,to,text]);return ['mid-out-1']},
  ...overrides
 };
 return {ig,calls};
}
const runtimeWith=(store,ig)=>createChannels({db:{runtimeConfig:async()=>({name:'Bot',ai_enabled:true,prompt:'x',visual_flow:defaultFlow()}),
 tenantRules:async()=>[],tenantKnowledge:async()=>''},store,key,baseUrl:origin,meta,instagram:ig,warn:()=>{}});

test('Meta config requires every META_* value and the authorize URL uses config_id without scope',()=>{
 assert.equal(metaConfig({}).ready,false);
 assert.equal(metaConfig({META_APP_ID:'12345',META_APP_SECRET:'x'.repeat(20),
  META_OAUTH_CONFIG_ID:'67890',META_WEBHOOK_VERIFY_TOKEN:'y'.repeat(20)}).ready,true);
 assert.equal(metaConfig({META_APP_ID:'12345',META_APP_SECRET:'short',
  META_OAUTH_CONFIG_ID:'67890',META_WEBHOOK_VERIFY_TOKEN:'y'.repeat(20)}).ready,false);
 const url=new URL(instagramAuthorizeUrl(meta,{redirectUri:origin+'/channels/instagram/callback',state:'st'}));
 assert.equal(url.origin+url.pathname,'https://www.facebook.com/dialog/oauth');
 assert.equal(url.searchParams.get('config_id'),meta.configId);
 assert.equal(url.searchParams.get('prompt'),'login');
 assert.equal(url.searchParams.has('scope'),false);
});

test('webhook signature and signed_request are HMAC-verified against the raw body',()=>{
 const raw=Buffer.from('{"object":"instagram"}');
 const signature='sha256='+createHmac('sha256',meta.appSecret).update(raw).digest('hex');
 assert.equal(verifyMetaSignature(raw,signature,meta.appSecret),true);
 assert.equal(verifyMetaSignature(Buffer.from('{}'),signature,meta.appSecret),false);
 assert.equal(verifyMetaSignature(raw,'sha256=zz',meta.appSecret),false);
 const payload=Buffer.from(JSON.stringify({user_id:account})).toString('base64url');
 const signed=createHmac('sha256',meta.appSecret).update(payload).digest('base64url')+'.'+payload;
 assert.deepEqual(parseSignedRequest(signed,meta.appSecret),{user_id:account});
 assert.equal(parseSignedRequest(signed,'wrong-secret-wrong-secret'),null);
});

test('webhook events keep messages, echoes, postbacks and attachments; ignore seen/reactions/foreign accounts',()=>{
 const now=Date.now();
 const events=instagramEvents({object:'instagram',entry:[{id:account,messaging:[
  {sender:{id:peer},recipient:{id:account},timestamp:now,message:{mid:'m1',text:'precio'}},
  {sender:{id:account},recipient:{id:peer},timestamp:now,message:{mid:'m2',text:'respuesta humana',is_echo:true}},
  {sender:{id:peer},recipient:{id:account},timestamp:now,message:{mid:'m3',attachments:[{type:'image'}]}},
  {sender:{id:peer},recipient:{id:account},timestamp:now,postback:{mid:'m4',title:'Quiero info'}},
  {sender:{id:peer},recipient:{id:account},timestamp:now,read:{mid:'m5'}},
  {sender:{id:peer},recipient:{id:account},timestamp:now,reaction:{mid:'m6',reaction:'love'}},
  {sender:{id:peer},recipient:{id:'111'},timestamp:now,message:{mid:'m7',text:'ajeno'}}
 ]}]});
 assert.deepEqual(events.map(e=>[e.type,e.external,e.attachment||false]),[
  ['message','instagram:m1',false],['echo','instagram:m2',false],
  ['message','instagram:m3',true],['message','instagram:m4',false]]);
 assert.equal(events[2].body,'[Adjunto de Instagram]');
 assert.deepEqual(instagramEvents({object:'page',entry:[]}),[]);
});

test('24h window and 1000-byte splitting follow Meta limits',()=>{
 const now=Date.now();
 assert.equal(instagramWindowOpen(new Date(now-3600000).toISOString(),now),true);
 assert.equal(instagramWindowOpen(new Date(now-25*3600000).toISOString(),now),false);
 assert.equal(instagramWindowOpen(null,now),false);
 const chunks=splitInstagramText('á'.repeat(900)+' palabra '.repeat(80));
 assert.ok(chunks.length>1);
 for(const chunk of chunks)assert.ok(Buffer.byteLength(chunk,'utf8')<=1000);
});

test('Graph client exchanges code, discovers accounts, subscribes and sends with bearer auth and one 429 retry',async()=>{
 const calls=[];let sends=0;
 const request=async(url,opts)=>{
  calls.push({url,opts});
  const json=value=>new Response(JSON.stringify(value),{status:200,headers:{'Content-Type':'application/json'}});
  if(url.includes('/oauth/access_token'))return json({access_token:'system-token',expires_in:5184000});
  if(url.includes('/me/assigned_instagram_accounts'))return json({data:[{id:account,username:'negocio'}]});
  if(url.includes('/subscribed_apps'))return json({success:true});
  if(url.includes('/messages')){
   sends++;
   if(sends===1)return new Response(JSON.stringify({error:{code:4}}),
    {status:429,headers:{'Content-Type':'application/json','Retry-After':'1'}});
   return json({message_id:'mid-9',recipient_id:peer});
  }
  throw Error('unexpected '+url);
 };
 const client=createInstagramClient(meta,{request,wait:async()=>{},minIntervalMs:0});
 const exchanged=await client.exchangeCode('code-1',origin+'/channels/instagram/callback');
 assert.equal(exchanged.token,'system-token');assert.ok(exchanged.expiresAt);
 assert.deepEqual(await client.assignedAccounts('system-token'),[{id:account,username:'negocio'}]);
 await client.subscribe('system-token',account);
 assert.deepEqual(await client.sendText('system-token',account,peer,'Hola'),['mid-9']);
 assert.equal(sends,2);
 const send=calls.find(c=>c.url.includes('/messages'));
 assert.equal(send.url,'https://graph.facebook.com/v27.0/'+account+'/messages');
 assert.equal(send.opts.headers.Authorization,'Bearer system-token');
 assert.deepEqual(JSON.parse(send.opts.body),{recipient:{id:peer},message:{text:'Hola'}});
 const subscribe=calls.find(c=>c.url.includes('/subscribed_apps'));
 assert.equal(new URLSearchParams(subscribe.opts.body).get('subscribed_fields'),'messages,messaging_postbacks,messaging_seen,message_reactions');
});

test('OAuth connect binds bot+actor in signed state, stores token encrypted, subscribes and enables once',async()=>{
 const {store,state}=mockStore();const {ig,calls}=mockInstagram();
 const runtime=runtimeWith(store,ig);
 assert.equal(runtime.instagramReady(),true);
 const url=new URL(runtime.instagramConnectUrl('7','owner@example.com'));
 assert.equal(url.searchParams.get('redirect_uri'),origin+'/channels/instagram/callback');
 const stateParam=url.searchParams.get('state');
 const result=await runtime.instagramCallback({code:'code-1',state:stateParam});
 assert.deepEqual(result,{bot:'7',username:'negocio'});
 assert.equal(state.prepared.providerId,account);
 assert.equal(state.prepared.actor,'owner@example.com');
 assert.equal(vault(key,'7').open(state.prepared.cipher,'channel:instagram:token'),'ig-token-value');
 assert.notEqual(state.prepared.cipher,'ig-token-value');
 assert.equal(state.enabled,true);
 assert.deepEqual(calls.map(c=>c[0]),['exchange','subscribe']);
 // Replay and tampering are rejected before any Meta call.
 await assert.rejects(runtime.instagramCallback({code:'code-2',state:stateParam}),{code:'CHANNEL_INSTAGRAM_STATE'});
 const fresh=new URL(runtime.instagramConnectUrl('7','owner@example.com')).searchParams.get('state');
 await assert.rejects(runtime.instagramCallback({code:'x',state:fresh.slice(0,-2)+'zz'}),{code:'CHANNEL_INSTAGRAM_STATE'});
});

test('OAuth refuses missing scopes, no shared account, several accounts and an account owned by another bot',async()=>{
 const attempt=async igOverrides=>{
  const {store}=mockStore();const {ig}=mockInstagram(igOverrides);
  const runtime=runtimeWith(store,ig);
  const state=new URL(runtime.instagramConnectUrl('7','owner')).searchParams.get('state');
  return runtime.instagramCallback({code:'c',state});
 };
 await assert.rejects(attempt({grantedScopes:async()=>['instagram_basic']}),{code:'CHANNEL_INSTAGRAM_SCOPE'});
 await assert.rejects(attempt({assignedAccounts:async()=>[]}),{code:'CHANNEL_INSTAGRAM_ACCOUNT'});
 await assert.rejects(attempt({assignedAccounts:async()=>[{id:account,username:'a'},{id:'17841400000000002',username:'b'}]}),
  {code:'CHANNEL_INSTAGRAM_ACCOUNT'});
 const {store}=mockStore({instagramPrepare:async()=>{throw Object.assign(Error('dup'),{code:'23505'})}});
 const {ig}=mockInstagram();const runtime=runtimeWith(store,ig);
 const state=new URL(runtime.instagramConnectUrl('7','owner')).searchParams.get('state');
 await assert.rejects(runtime.instagramCallback({code:'c',state}),{code:'CHANNEL_INSTAGRAM_ID'});
});

test('signed webhook routes by account, names new peers, holds attachments for humans and records echoes',async()=>{
 const {store,state}=mockStore();const {ig}=mockInstagram();
 state.cfg={bot_id:'7',kind:'instagram',provider_id:account,enabled:true,allowed:true,
  secret_cipher:vault(key,'7').seal('ig-token-value','channel:instagram:token')};
 const runtime=runtimeWith(store,ig);
 const payload=JSON.stringify({object:'instagram',entry:[{id:account,messaging:[
  {sender:{id:peer},recipient:{id:account},timestamp:Date.now(),message:{mid:'m1',text:'precio'}},
  {sender:{id:peer},recipient:{id:account},timestamp:Date.now(),message:{mid:'m2',attachments:[{type:'audio'}]}},
  {sender:{id:account},recipient:{id:peer},timestamp:Date.now(),message:{mid:'m3',text:'desde la app',is_echo:true}}
 ]}]});
 const raw=Buffer.from(payload);
 await assert.rejects(runtime.receiveInstagramWebhook(raw,'sha256='+'0'.repeat(64)),{code:'CHANNEL_FORBIDDEN'});
 const signature='sha256='+createHmac('sha256',meta.appSecret).update(raw).digest('hex');
 const result=await runtime.receiveInstagramWebhook(raw,signature);
 assert.equal(result.queued,1);
 assert.equal(state.received.length,2);
 assert.equal(state.received[0].providerId,account);
 assert.equal(state.received[0].name,'Ana Cliente (@ana.cliente)');
 assert.equal(state.received[0].status,'queued');
 assert.equal(state.received[1].status,'manual');
 assert.deepEqual(state.echoes.map(e=>e.body),['desde la app']);
 assert.equal(runtime.verifyInstagramWebhook(new URLSearchParams(
  {'hub.mode':'subscribe','hub.verify_token':meta.verifyToken,'hub.challenge':'challenge-1'})),'challenge-1');
 assert.equal(runtime.verifyInstagramWebhook(new URLSearchParams(
  {'hub.mode':'subscribe','hub.verify_token':'wrong','hub.challenge':'challenge-1'})),null);
});


test('sender profile keeps display name and @username from Graph',async()=>{
 const calls=[];
 const request=async(url,opts)=>{calls.push({url,opts});return new Response(JSON.stringify({name:'Ana Cliente',username:'ana.cliente'}),{status:200,headers:{'Content-Type':'application/json'}})};
 const client=createInstagramClient(meta,{request});
 assert.equal(await client.senderProfile('token',peer),'Ana Cliente (@ana.cliente)');
 assert.equal(calls[0].url,'https://graph.facebook.com/v27.0/'+peer+'?fields=name,username');
 assert.equal(calls[0].opts.headers.Authorization,'Bearer token');
});

test('anonymous existing Instagram thread retries profile and inbox backfills its name',async()=>{
 let profileCalls=0;const updates=[];
 const {store,state}=mockStore({
  threadByPeer:async()=>({id:'5',name:'Contacto de Instagram'}),
  threads:async()=>[{id:'5',kind:'instagram',peer,name:'Contacto de Instagram',body:'hola'}],
  updateThreadName:async(bot,id,name)=>{updates.push([bot,id,name]);return {id}}
 });
 const {ig}=mockInstagram({senderProfile:async()=>{profileCalls++;return 'Ana Cliente (@ana.cliente)'}});
 state.cfg={bot_id:'7',kind:'instagram',provider_id:account,enabled:true,allowed:true,
  secret_cipher:vault(key,'7').seal('ig-token-value','channel:instagram:token')};
 const runtime=runtimeWith(store,ig);
 const payload=JSON.stringify({object:'instagram',entry:[{id:account,messaging:[
  {sender:{id:peer},recipient:{id:account},timestamp:Date.now(),message:{mid:'m-name',text:'hola'}}
 ]}]});
 const raw=Buffer.from(payload);
 await runtime.receiveInstagramWebhook(raw,'sha256='+createHmac('sha256',meta.appSecret).update(raw).digest('hex'));
 assert.equal(state.received[0].name,'Ana Cliente (@ana.cliente)');
 const threads=await runtime.threads('7','instagram');
 assert.equal(threads[0].name,'Ana Cliente (@ana.cliente)');
 assert.equal('peer' in threads[0],false);
 assert.deepEqual(updates,[['7','5','Ana Cliente (@ana.cliente)']]);
 assert.equal(profileCalls,2);
});

test('manual and AI sends respect the 24h window and label the sender',async()=>{
 const {store,state}=mockStore();const {ig,calls}=mockInstagram();
 state.cfg={bot_id:'7',kind:'instagram',provider_id:account,enabled:true,allowed:true,
  secret_cipher:vault(key,'7').seal('ig-token-value','channel:instagram:token')};
 state.thread={id:'5',kind:'instagram',peer,enabled:true,allowed:true,manual:false,stage:'nuevo',
  last_inbound_at:new Date(Date.now()-25*3600000).toISOString()};
 const runtime=runtimeWith(store,ig);
 await assert.rejects(runtime.send('7','5','Hola','agent'),{code:'CHANNEL_INSTAGRAM_WINDOW'});
 assert.equal(calls.filter(c=>c[0]==='send').length,0);
 state.thread.last_inbound_at=new Date().toISOString();
 await runtime.send('7','5','Hola','agent');
 assert.deepEqual(calls.find(c=>c[0]==='send').slice(1),
  ['ig-token-value',account,peer,'Asesor humano:\nHola']);
 assert.equal(state.sent[0][2],'instagram:mid-out-1');
});

test('AI claim answers Instagram inside the window and skips outside it without spending quota',async()=>{
 const jobs=[
  {id:'21',thread_id:'5',bot_id:'7',kind:'instagram',peer,body:'precio'},
  {id:'22',thread_id:'6',bot_id:'7',kind:'instagram',peer,body:'precio'}
 ];
 const {store,state}=mockStore({claim:async()=>jobs.splice(0),
  thread:async(bot,id)=>({id,kind:'instagram',peer,enabled:true,allowed:true,manual:false,stage:'nuevo',
   last_inbound_at:new Date(Date.now()-(id==='5'?3600000:25*3600000)).toISOString()})});
 const {ig,calls}=mockInstagram();
 state.cfg={bot_id:'7',kind:'instagram',provider_id:account,enabled:true,allowed:true,
  secret_cipher:vault(key,'7').seal('ig-token-value','channel:instagram:token')};
 const runtime=runtimeWith(store,ig);
 await runtime.tick();await wait(()=>state.finished.length===2);
 assert.equal(state.finished.find(f=>f[0]==='21')[1],'sent');
 assert.equal(state.finished.find(f=>f[0]==='22')[1],'inactive');
 assert.equal(calls.filter(c=>c[0]==='send').length,1);
});

test('public routes verify the webhook, accept signed events, finish OAuth and handle deauthorize',async t=>{
 const {store,state}=mockStore();const {ig}=mockInstagram();
 const runtime=runtimeWith(store,ig);
 const server=createServer(async(req,res)=>{
  if(!await publicChannelRequest(req,res,new URL(req.url,'http://localhost'),runtime)){res.writeHead(404);res.end()}
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections()}));
 const base='http://127.0.0.1:'+server.address().port;
 const verify=await fetch(base+'/channels/instagram/webhook?hub.mode=subscribe&hub.verify_token='+
  meta.verifyToken+'&hub.challenge=abc123');
 assert.equal(verify.status,200);assert.equal(await verify.text(),'abc123');
 assert.equal((await fetch(base+'/channels/instagram/webhook?hub.mode=subscribe&hub.verify_token=bad&hub.challenge=x')).status,403);
 const raw=JSON.stringify({object:'instagram',entry:[{id:account,messaging:[
  {sender:{id:peer},recipient:{id:account},timestamp:Date.now(),message:{mid:'m1',text:'hola'}}]}]});
 const signature='sha256='+createHmac('sha256',meta.appSecret).update(raw).digest('hex');
 const hook=await fetch(base+'/channels/instagram/webhook',{method:'POST',
  headers:{'Content-Type':'application/json','X-Hub-Signature-256':signature},body:raw});
 assert.equal(hook.status,200);assert.equal(state.received.length,1);
 const unsigned=await fetch(base+'/channels/instagram/webhook',{method:'POST',
  headers:{'Content-Type':'application/json'},body:raw});
 assert.equal(unsigned.status,403);
 const stateParam=new URL(runtime.instagramConnectUrl('7','owner')).searchParams.get('state');
 const callback=await fetch(base+'/channels/instagram/callback?code=code-1&state='+stateParam,{redirect:'manual'});
 assert.equal(callback.status,303);
 assert.match(callback.headers.get('location'),/\/channels\?bot=7&saved=instagram/);
 const payload=Buffer.from(JSON.stringify({user_id:account})).toString('base64url');
 const signed=createHmac('sha256',meta.appSecret).update(payload).digest('base64url')+'.'+payload;
 const deletion=await fetch(base+'/channels/instagram/data-deletion',{method:'POST',
  headers:{'Content-Type':'application/x-www-form-urlencoded'},
  body:new URLSearchParams({signed_request:signed})});
 assert.equal(deletion.status,200);
 const deletionBody=await deletion.json();
 assert.ok(deletionBody.confirmation_code);assert.match(deletionBody.url,/data-deletion$/);
});

test('panel shows the Instagram card, guide and inbox filter with window state',()=>{
 const bot={id:'7',name:'Bot',company_name:'Empresa'};
 const settings=channelSettingsView({bot,rows:[{kind:'instagram',enabled:true,username:'negocio',provider_id:account}],
  csrf:'c'.repeat(64),editable:true,telegramReady:true,instagramReady:true,origin,portal:true});
 assert.match(settings,/Instagram/);assert.match(settings,/@negocio/);
 assert.match(settings,/instagram-disconnect/);assert.match(settings,/channel-guide-ig/);
 assert.match(settings,/24 horas/);
 const inbox=channelInboxView({bot,threads:[{id:'5',kind:'instagram',name:'Ana',body:'hola',created_at:new Date().toISOString()}],
  thread:{id:'5',kind:'instagram',name:'Ana',manual:false,stage:'nuevo',enabled:true,allowed:true,
   last_inbound_at:new Date().toISOString()},
  messages:[],filter:'instagram',role:'owner',allowed:true,csrf:'c'.repeat(64),portal:true});
 assert.match(inbox,/kind=instagram/);assert.match(inbox,/Ventana 24 h/);
});

test('schema migration widens the kind check and adds token/window columns',async()=>{
 const queries=[];
 const pool={query:async sql=>{queries.push(sql);return {rows:[],rowCount:0}},connect:async()=>{throw Error('unused')}};
 await createChannelStore(pool).init();
 const all=queries.join('\n');
 assert.match(all,/CHECK\(kind IN \('telegram','webchat','instagram','whatsapp_official'\)\)/);
 assert.match(all,/DROP CONSTRAINT IF EXISTS knj_bot_channels_kind_check/);
 assert.match(all,/token_expires_at timestamptz/);
 assert.match(all,/last_inbound_at timestamptz/);
});

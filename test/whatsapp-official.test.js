import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {createChannels,channelKinds} from '../src/channel-runtime.js';
import {publicChannelRequest} from '../src/channel-public.js';
import {channelInboxView,channelSettingsView} from '../src/channel-panel.js';
import {createChannelStore} from '../src/channel-store.js';
import {
 createWhatsAppOfficialClient,normalizeWhatsappPhone,parseWhatsappPaste,wabaIdFromDebugToken,whatsappCredentialsInput,
 whatsappErrorInfo,whatsappOfficialEvents,whatsappWindowOpen
} from '../src/whatsapp-official.js';
import {vault} from '../src/multibot.js';
import {defaultFlow} from '../src/visual-flow.js';

const key='a'.repeat(64),origin='https://bots.example.com';
const phoneId='123456789012345',wabaId='987654321098765';
const creds={phoneNumberId:phoneId,wabaId,accessToken:'EAA'+'x'.repeat(40),
 appSecret:'s'.repeat(32),templateName:'aviso_knj',templateLang:'es'};
const sign=(raw,secret=creds.appSecret)=>
 'sha256='+createHmac('sha256',secret).update(raw).digest('hex');

test('phone normalization, 24h window and credential validation name the faulty field',()=>{
 assert.equal(normalizeWhatsappPhone('+598 94 920 949'),'59894920949');
 assert.equal(normalizeWhatsappPhone('0059894920949'),'59894920949');
 assert.equal(normalizeWhatsappPhone('59894920949'),'59894920949');
 assert.equal(normalizeWhatsappPhone('123'),null);
 const now=Date.now();
 assert.equal(whatsappWindowOpen(new Date(now-3600000).toISOString(),now),true);
 assert.equal(whatsappWindowOpen(new Date(now-25*3600000).toISOString(),now),false);
 assert.equal(whatsappWindowOpen(null,now),false);
 assert.deepEqual(whatsappCredentialsInput(creds),creds);
 assert.throws(()=>whatsappCredentialsInput({...creds,phoneNumberId:'abc'}),
  e=>e.code==='CHANNEL_WA_PHONE_ID');
 assert.throws(()=>whatsappCredentialsInput({...creds,accessToken:'short'}),
  e=>e.code==='CHANNEL_WA_TOKEN');
 assert.throws(()=>whatsappCredentialsInput({...creds,templateName:'Aviso KNJ'}),
  e=>e.code==='CHANNEL_WA_TEMPLATE');
});

test('webhook events parse messages, media, interactive, reaction, location and statuses',()=>{
 const ts=String(Math.floor(Date.now()/1000));
 const events=whatsappOfficialEvents({object:'whatsapp_business_account',entry:[{id:wabaId,changes:[{
  field:'messages',value:{
   metadata:{phone_number_id:phoneId,display_phone_number:'+598 94 000 000'},
   contacts:[{wa_id:'59894920949',profile:{name:'Ana Cliente'}}],
   messages:[
    {from:'59894920949',id:'wamid.1',timestamp:ts,type:'text',text:{body:'precio?'}},
    {from:'59894920949',id:'wamid.2',timestamp:ts,type:'audio',audio:{id:'media1',mime_type:'audio/ogg'}},
    {from:'59894920949',id:'wamid.3',timestamp:ts,type:'image',image:{id:'media2',mime_type:'image/jpeg',caption:'esta'}},
    {from:'59894920949',id:'wamid.4',timestamp:ts,type:'interactive',interactive:{button_reply:{id:'si',title:'Sí, quiero'}}},
    {from:'59894920949',id:'wamid.5',timestamp:ts,type:'reaction',reaction:{message_id:'wamid.1',emoji:'👍'}},
    {from:'59894920949',id:'wamid.6',timestamp:ts,type:'location',location:{latitude:-30.9,longitude:-55.5,name:'Local'}},
    {from:'59894920949',id:'wamid.7',timestamp:ts,type:'document',document:{id:'media3',mime_type:'application/pdf',filename:'lista.pdf'}}
   ],
   statuses:[
    {id:'wamid.out1',status:'delivered',recipient_id:'59894920949',timestamp:ts},
    {id:'wamid.out2',status:'failed',recipient_id:'59894920949',timestamp:ts,
     errors:[{code:131047,title:'Re-engagement message'}]}
   ]}}]}]});
 assert.equal(events.length,9);
 assert.deepEqual(events.slice(0,7).map(e=>e.body),
  ['precio?','[Audio]','esta','Sí, quiero','[Reacción] 👍','[Ubicación] Local -30.9,-55.5','[Documento]']);
 assert.equal(events[0].name,'Ana Cliente');
 assert.equal(events[0].peer,'59894920949');
 assert.equal(events[1].media.kind,'audio');
 assert.equal(events[6].media.name,'lista.pdf');
 assert.deepEqual(events.slice(7).map(e=>[e.type,e.status,e.errorCode]),
  [['status','delivered',null],['status','failed',131047]]);
 assert.deepEqual(whatsappOfficialEvents({object:'page',entry:[]}),[]);
});

test('Meta error codes map to actionable Spanish errors',()=>{
 assert.equal(whatsappErrorInfo(190,401).code,'CHANNEL_WA_TOKEN');
 assert.equal(whatsappErrorInfo(131047,400).code,'CHANNEL_WA_WINDOW');
 assert.equal(whatsappErrorInfo(132001,404).code,'CHANNEL_WA_TEMPLATE');
 assert.equal(whatsappErrorInfo(100,400).code,'CHANNEL_WA_PHONE_ID');
 assert.match(whatsappErrorInfo(190,401).message,/token venció/);
});

function fakeGraph(handler){
 const calls=[];
 const request=async(url,options={})=>{
  calls.push({url:String(url),options});
  const result=handler(String(url),options,calls.length);
  return {ok:result.status<400,status:result.status,
   headers:{get:()=>null},
   json:async()=>result.json,
   arrayBuffer:async()=>new Uint8Array(result.bytes||[]).buffer};
 };
 return {request,calls};
}

test('Graph client: test, text, template, media, upload, download, read receipt',async()=>{
 const {request,calls}=fakeGraph((url,options)=>{
  if(url.includes('/media')&&options.method==='POST')return {status:200,json:{id:'media-up-1'}};
  if(url.endsWith('/media-in-1'))return {status:200,json:{url:'https://lookaside.example/file',mime_type:'audio/ogg',file_size:3}};
  if(url.startsWith('https://lookaside.example'))return {status:200,bytes:[1,2,3]};
  if(options.method==='POST')return {status:200,json:{messages:[{id:'wamid.out'}]}};
  return {status:200,json:{display_phone_number:'+598 94 000 000',verified_name:'Negocio',quality_rating:'GREEN'}};
 });
 const client=createWhatsAppOfficialClient({request,graphVersion:'v27.0'});
 const tested=await client.testConnection(creds);
 assert.equal(tested.displayPhone,'+598 94 000 000');
 assert.equal(tested.verifiedName,'Negocio');
 assert.equal(await client.sendText(creds,'+598 94 920 949','hola'),'wamid.out');
 let body=JSON.parse(calls.at(-1).options.body);
 assert.deepEqual([body.messaging_product,body.to,body.type,body.text.body],
  ['whatsapp','59894920949','text','hola']);
 assert.equal(calls.at(-1).options.headers.Authorization,'Bearer '+creds.accessToken);
 await client.sendTemplate(creds,'59894920949',{name:'aviso_knj',lang:'es',params:['Ana']});
 body=JSON.parse(calls.at(-1).options.body);
 assert.equal(body.template.components[0].parameters[0].text,'Ana');
 await client.sendMedia(creds,'59894920949',{type:'image',link:'https://example.com/a.jpg',caption:'foto'});
 body=JSON.parse(calls.at(-1).options.body);
 assert.deepEqual([body.type,body.image.link,body.image.caption],['image','https://example.com/a.jpg','foto']);
 assert.equal(await client.uploadMedia(creds,Buffer.from('abc'),'image/jpeg','a.jpg'),'media-up-1');
 const downloaded=await client.downloadMedia(creds,'media-in-1');
 assert.deepEqual([...downloaded.bytes],[1,2,3]);
 await client.markRead(creds,'wamid.1',true);
 body=JSON.parse(calls.at(-1).options.body);
 assert.deepEqual([body.status,body.message_id,body.typing_indicator.type],['read','wamid.1','text']);
});

test('Graph client surfaces Meta rejection by layer and never retries sends',async()=>{
 const {request,calls}=fakeGraph(()=>({status:401,json:{error:{code:190,message:'expired'}}}));
 const client=createWhatsAppOfficialClient({request});
 await assert.rejects(()=>client.sendText(creds,'59894920949','hola'),
  e=>e.code==='CHANNEL_WA_TOKEN'&&e.metaCode===190);
 assert.equal(calls.length,1);
});

function fakeRuntime(overrides={}){
 const state={cfg:null,provider:'baileys',received:[],deliveries:[],sent:[],statuses:[],saved:null};
 const store={
  config:async()=>state.cfg,
  publicConfig:async()=>state.cfg,
  settings:async()=>state.cfg?[state.cfg]:[],
  whatsappProvider:async()=>state.provider,
  whatsappOfficialSave:async(bot,value,actor)=>{
   state.saved={bot,...value,actor};state.provider=value.provider;
   state.cfg={bot_id:bot,kind:'whatsapp_official',public_key:value.key,
    provider_id:value.providerId,username:value.username,secret_cipher:value.cipher,
    client_business_id:value.wabaId,widget:value.status,enabled:value.provider==='official',allowed:true};
   return {public_key:value.key};
  },
  whatsappOfficialStatus:async(bot,patch)=>{if(state.cfg)state.cfg.widget={...state.cfg.widget,...patch}},
  whatsappOfficialDisconnect:async()=>{state.cfg=null;state.provider='baileys';return {bot_id:'7'}},
  setWhatsappProvider:async(bot,provider)=>{state.provider=provider;if(state.cfg)state.cfg.enabled=provider==='official';return {id:bot}},
  receive:async(value)=>{state.received.push(value);return {status:value.status==='manual'?'stored':'queued',thread:'5'}},
  updateDelivery:async(...args)=>{state.deliveries.push(args);return {id:'1'}},
  threadByPeer:async()=>state.threadByPeer||null,
  messageByExternal:async(bot,kind,peer,external)=>
   state.knownMessages?.[bot+':'+peer+':'+external]||null,
  ensureThread:async()=>({id:'5'}),
  thread:async()=>state.thread,
  history:async()=>[],reserve:async()=>true,expireClaims:async()=>{},claim:async()=>[],
  finish:async()=>({thread_id:'5'}),setThread:async()=>true,
  manualMessage:async(...args)=>{state.sent.push(args);return {id:'9'}},
  whatsappResumeCandidates:async()=>({count:0}),
  ...overrides.store
 };
 const wa={
  testConnection:async()=>({displayPhone:'+598 94 000 000',verifiedName:'Negocio',
   quality:'GREEN',at:new Date().toISOString()}),
  sendText:async(c,peer,text)=>{state.sent.push(['text',peer,text]);return 'wamid.out'},
  sendTemplate:async(c,peer,t)=>{state.sent.push(['template',peer,t]);return 'wamid.tpl'},
  sendMedia:async(c,peer,m)=>{state.sent.push(['media',peer,m]);return 'wamid.media'},
  sendLocation:async(c,peer,l,ctx)=>{state.sent.push(['location',peer,l,ctx]);return 'wamid.loc'},
  sendContact:async(c,peer,card,ctx)=>{state.sent.push(['contact',peer,card,ctx]);return 'wamid.card'},
  sendReaction:async(c,peer,target,emoji)=>{state.sent.push(['reaction',peer,target,emoji]);return 'wamid.react'},
  markRead:async()=>true,
  downloadMedia:async()=>({bytes:Buffer.from('abc'),mime:'audio/ogg'}),
  ...overrides.wa
 };
 const runtime=createChannels({
  db:{runtimeConfig:async()=>({name:'Bot',company_name:'Empresa',ai_enabled:true,
    prompt:'x',visual_flow:defaultFlow(),conversation_settings:{}}),
   tenantRules:async()=>[],tenantKnowledge:async()=>'',...(overrides.db||{})},
  store,key,baseUrl:origin,whatsapp:wa,
  studio:overrides.studio||{view:()=>({enabled:false,hasKey:false})},
  warn:()=>{}});
 return {runtime,state,store,wa};
}

test('saving official tests against Meta first, seals secrets and switches provider',async()=>{
 const {runtime,state}=fakeRuntime();
 const result=await runtime.saveWhatsappOfficial('7',{provider:'official',...creds},'owner@test');
 assert.equal(result.provider,'official');
 assert.equal(state.provider,'official');
 assert.equal(state.cfg.enabled,true);
 assert.ok(!state.cfg.secret_cipher.includes(creds.accessToken));
 assert.ok(!JSON.stringify(state.saved).includes(creds.appSecret));
 const view=await runtime.whatsappOfficialView('7');
 assert.equal(view.configured,true);
 assert.equal(view.state,'ok');
 assert.equal(view.displayPhone,'+598 94 000 000');
 assert.match(view.webhookUrl,/\/channels\/whatsapp\/[a-f0-9]{48}\/webhook$/);
 assert.ok(view.verifyToken.startsWith('knj-'));
 assert.ok(!JSON.stringify(view).includes(creds.accessToken));
 assert.ok(!JSON.stringify(view).includes(creds.appSecret));
});

test('a failed connection test does not persist the official provider',async()=>{
 const failure=Object.assign(Error('token'),{code:'CHANNEL_WA_TOKEN'});
 const {runtime,state}=fakeRuntime({wa:{testConnection:async()=>{throw failure}}});
 await assert.rejects(()=>runtime.saveWhatsappOfficial('7',{provider:'official',...creds},'owner@test'),
  e=>e.code==='CHANNEL_WA_TOKEN');
 assert.equal(state.saved,null);
 assert.equal(state.provider,'baileys');
 const view=await runtime.whatsappOfficialView('7');
 assert.equal(view.state,'sin_configurar');
 assert.ok(view.missing.includes('ID del número'));
});

test('webhook handshake, signature, routing, statuses and phone mismatch',async()=>{
 const {runtime,state}=fakeRuntime();
 await runtime.saveWhatsappOfficial('7',{provider:'official',...creds},'owner@test');
 const view=await runtime.whatsappOfficialView('7');
 const params=new URLSearchParams({'hub.mode':'subscribe',
  'hub.verify_token':view.verifyToken,'hub.challenge':'challenge-1'});
 assert.equal(runtime.verifyWhatsappWebhook(state.cfg,params),'challenge-1');
 params.set('hub.verify_token','wrong');
 assert.equal(runtime.verifyWhatsappWebhook(state.cfg,params),null);
 const payload={object:'whatsapp_business_account',entry:[{id:wabaId,changes:[{field:'messages',value:{
  metadata:{phone_number_id:phoneId},
  contacts:[{wa_id:'59894920949',profile:{name:'Ana'}}],
  messages:[{from:'59894920949',id:'wamid.1',timestamp:String(Math.floor(Date.now()/1000)),
   type:'text',text:{body:'hola'}}],
  statuses:[{id:'wamid.out',status:'read',recipient_id:'59894920949'}]}}]}]};
 const raw=Buffer.from(JSON.stringify(payload));
 await assert.rejects(()=>runtime.receiveWhatsappWebhook(state.cfg,raw,sign(raw,'otra-clave-otra-clave')),
  e=>e.code==='CHANNEL_FORBIDDEN');
 const result=await runtime.receiveWhatsappWebhook(state.cfg,raw,sign(raw));
 assert.deepEqual([result.queued,result.accepted],[1,2]);
 assert.equal(state.received[0].peer,'59894920949');
 assert.equal(state.received[0].name,'Ana');
 assert.equal(state.deliveries[0][3],'read');
 payload.entry[0].changes[0].value.metadata.phone_number_id='111111111111111';
 const raw2=Buffer.from(JSON.stringify(payload));
 const ignored=await runtime.receiveWhatsappWebhook(state.cfg,raw2,sign(raw2));
 assert.equal(ignored.accepted,0);
 assert.equal(state.received.length,1);
});

test('public webhook route answers the handshake and rejects bad signatures before any session',async()=>{
 const {runtime,state}=fakeRuntime();
 await runtime.saveWhatsappOfficial('7',{provider:'official',...creds},'owner@test');
 const view=await runtime.whatsappOfficialView('7');
 const call=async(method,url,body,headers={})=>{
  const req={method,url,headers,async*[Symbol.asyncIterator](){if(body)yield body}};
  const res={status:null,body:'',writeHead(s){this.status=s},end(b){this.body=b||''}};
  const handled=await publicChannelRequest(req,res,new URL(url,origin),runtime);
  return {handled,res};
 };
 const path=new URL(view.webhookUrl).pathname;
 const ok=await call('GET',path+'?hub.mode=subscribe&hub.verify_token='
  +encodeURIComponent(view.verifyToken)+'&hub.challenge=abc123');
 assert.deepEqual([ok.handled,ok.res.status,ok.res.body],[true,200,'abc123']);
 const raw=Buffer.from('{"object":"whatsapp_business_account","entry":[]}');
 const bad=await call('POST',path,raw,{'x-hub-signature-256':sign(raw,'mala-clave-mala-clave')});
 assert.equal(bad.res.status,403);
 const good=await call('POST',path,raw,{'x-hub-signature-256':sign(raw)});
 assert.equal(good.res.status,200);
});

test('human send outside the window fails visibly; template send works',async()=>{
 const {runtime,state}=fakeRuntime();
 await runtime.saveWhatsappOfficial('7',{provider:'official',...creds},'owner@test');
 state.thread={id:'5',kind:'whatsapp_official',peer:'59894920949',enabled:true,allowed:true,
  manual:false,stage:'nuevo',last_inbound_at:new Date(Date.now()-25*3600000).toISOString()};
 await assert.rejects(()=>runtime.send('7','5','hola','agent@test'),
  e=>e.code==='CHANNEL_WA_WINDOW'&&/plantilla/.test(e.message));
 await runtime.sendWhatsappTemplate('7','5',{name:'aviso_knj',lang:'es',params:['Ana']},'agent@test');
 assert.equal(state.sent.at(-2)[0],'template');
 state.thread.last_inbound_at=new Date().toISOString();
 await runtime.send('7','5','hola','agent@test');
 assert.equal(state.sent.at(-2)[0],'text');
});

test('scheduled sends route by provider window: text inside, template or visible block outside',async()=>{
 const {runtime,state}=fakeRuntime();
 await runtime.saveWhatsappOfficial('7',{provider:'official',...creds},'owner@test');
 state.threadByPeer={id:'5',last_inbound_at:new Date().toISOString()};
 assert.equal(await runtime.sendScheduledOfficial(
  {id:'1',bot_id:'7',phone:'+59894920949',body:'recordatorio'}),'wamid.out');
 state.threadByPeer={id:'5',last_inbound_at:new Date(Date.now()-25*3600000).toISOString()};
 assert.equal(await runtime.sendScheduledOfficial(
  {id:'2',bot_id:'7',phone:'+59894920949',body:'recordatorio'}),'wamid.tpl');
 assert.equal(state.sent.filter(x=>x[0]==='template').length,1);
 const noTemplate=fakeRuntime();
 await noTemplate.runtime.saveWhatsappOfficial('7',
  {provider:'official',...creds,templateName:''},'owner@test');
 noTemplate.state.threadByPeer=null;
 await assert.rejects(()=>noTemplate.runtime.sendScheduledOfficial(
  {id:'3',bot_id:'7',phone:'+59894920949',body:'recordatorio'}),
  e=>e.code==='WA_OFFICIAL_WINDOW');
});

test('panel shows provider selector, missing fields, webhook and never secrets',async()=>{
 const {runtime}=fakeRuntime();
 await runtime.saveWhatsappOfficial('7',{provider:'official',...creds},'owner@test');
 const view=await runtime.whatsappOfficialView('7');
 const html=channelSettingsView({bot:{id:'7',name:'Bot',company_name:'Empresa'},rows:[],
  csrf:'csrf',editable:true,telegramReady:true,instagramReady:false,origin,
  portal:false,whatsappOfficial:view});
 assert.match(html,/API oficial de Meta/);
 assert.match(html,/Baileys \(QR\)/);
 assert.match(html,/Conectar y probar/);
 assert.match(html,/URL de webhook/);
 assert.ok(html.includes(view.verifyToken));
 assert.ok(!html.includes(creds.accessToken));
 assert.ok(!html.includes(creds.appSecret));
 const empty=channelSettingsView({bot:{id:'7',name:'Bot',company_name:'Empresa'},rows:[],
  csrf:'csrf',editable:true,telegramReady:true,origin,portal:false,
  whatsappOfficial:{provider:'official',state:'sin_configurar',missing:['ID del número']}});
 assert.match(empty,/Falta: ID del número/);
 const inbox=channelInboxView({bot:{id:'7',name:'Bot',company_name:'Empresa'},threads:[],
  thread:{id:'5',kind:'whatsapp_official',name:'Ana',manual:false,stage:'nuevo',
   enabled:true,allowed:true,last_inbound_at:new Date().toISOString()},
  messages:[],filter:'whatsapp_official',role:'owner',allowed:true,csrf:'csrf',portal:false});
 assert.match(inbox,/Enviar plantilla/);
 assert.match(inbox,/Enviar adjunto/);
 assert.match(inbox,/WhatsApp oficial/);
});

test('store init widens the kind check, adds provider column and attachments; delivery is monotonic',async()=>{
 const queries=[];
 const pool={query:async(sql)=>{queries.push(sql);return {rows:[{count:0}],rowCount:1}},
  connect:async()=>({query:async(sql)=>{queries.push(sql);return {rows:[],rowCount:1}},release(){}})};
 const store=createChannelStore(pool);
 await store.init();
 const all=queries.join('\n');
 assert.match(all,/whatsapp_official/);
 assert.match(all,/whatsapp_provider text NOT NULL DEFAULT 'baileys'/);
 assert.match(all,/knj_channel_attachments/);
 queries.length=0;
 await store.updateDelivery('7','whatsapp_official','whatsapp:wamid.1','read');
 assert.match(queries[0],/direction='out'/);
 assert.match(queries[0],/WHEN 'read' THEN 3/);
 queries.length=0;
 await store.whatsappResumeCandidates(5);
 assert.match(queries[0],/10 minutes/);
 assert.match(queries[0],/whatsapp_official/);
});

test('Baileys stays the default and its runtime skips official bots; other channels unchanged',()=>{
 assert.deepEqual(channelKinds,['telegram','webchat','instagram','whatsapp_official']);
 const db=readFileSync(new URL('../src/db.js',import.meta.url),'utf8');
 assert.match(db,/whatsapp_provider text NOT NULL DEFAULT 'baileys'/);
 assert.match(db,/coalesce\(b\.whatsapp_provider,'baileys'\)<>'official'/);
 const app=readFileSync(new URL('../src/app.js',import.meta.url),'utf8');
 assert.match(app,/sendScheduledOfficial\(row\)/);
 assert.match(app,/multi\.sendScheduled\(row\.bot_id,row\.contact,row\.body,row\.wa_message_id\)/);
});

test('paste-all extracts token and ids from a copied Meta screen',()=>{
 const token='EAA'+'y'.repeat(60);
 const pasted=parseWhatsappPaste([
  'Configuración de la API','Número de teléfono +598 94 000 000',
  'phone_number_id: '+phoneId,
  'ID de la cuenta de WhatsApp Business: '+wabaId,
  'Token de acceso temporal: '+token].join('\n'));
 assert.deepEqual(pasted,{phoneNumberId:phoneId,wabaId,accessToken:token});
 assert.deepEqual(parseWhatsappPaste('sin datos útiles'),{});
 assert.equal(parseWhatsappPaste('token suelto '+token).accessToken,token);
});

test('waba and app secret are optional; debug_token autodetects the WABA',async()=>{
 const minimal=whatsappCredentialsInput({phoneNumberId:phoneId,accessToken:creds.accessToken});
 assert.equal(minimal.wabaId,null);assert.equal(minimal.appSecret,'');
 assert.throws(()=>whatsappCredentialsInput({phoneNumberId:phoneId,accessToken:creds.accessToken,wabaId:'abc'}),
  e=>e.code==='CHANNEL_WA_WABA_ID');
 const debug={data:{granular_scopes:[
  {scope:'whatsapp_business_management',target_ids:[wabaId]},
  {scope:'whatsapp_business_messaging',target_ids:['111222333444555']}]}};
 assert.equal(wabaIdFromDebugToken(debug),'111222333444555');
 assert.equal(wabaIdFromDebugToken({data:{}}),null);
 const calls=[];
 const client=createWhatsAppOfficialClient({request:async(url,opts)=>{
  calls.push(url);
  return {ok:true,status:200,json:async()=>debug};
 }});
 assert.equal(await client.detectWabaId({accessToken:creds.accessToken}),'111222333444555');
 assert.match(calls[0],/\/debug_token\?input_token=/);
 const failing=createWhatsAppOfficialClient({request:async()=>{throw Error('down')}});
 assert.equal(await failing.detectWabaId({accessToken:creds.accessToken}),null);
});

test('panel is numbered steps with copy buttons and no secret in the HTML',()=>{
 const html=channelSettingsView({bot:{bot_id:7,company_name:'KNJ',name:'Nally'},rows:[],
  csrf:'csrf',editable:true,telegramReady:true,origin,portal:false,
  whatsappOfficial:{provider:'official',state:'ok',missing:[],phoneNumberId:phoneId,
   wabaId,configured:true,signatureVerified:false,wabaDetected:true,
   webhookUrl:origin+'/channels/whatsapp/'+'a'.repeat(48)+'/webhook',
   verifyToken:'knj-verify',displayPhone:'+598 94 000 000',verifiedName:'KNJ'}});
 for(const text of ['En Meta','Pegá acá','Copiá esto en Meta','Probá','Pegá todo junto',
  'Conectar y probar','data-copy-target="wa-webhook-url"','data-copy-target="wa-verify-token"',
  '2494650774402155','Detectada automáticamente','sin app secret'])
  assert.match(html,new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')),text);
 assert.doesNotMatch(html,new RegExp(creds.accessToken));
 const css=readFileSync(new URL('../src/channel.css',import.meta.url),'utf8');
 assert.match(css,/\.wa-steps\{/);
 assert.match(css,/input\[type=radio\][^{]*\{width:1\.15rem/);
 assert.match(css,/@media\(max-width:480px\)\{\.wa-steps\{grid-template-columns:minmax\(0,1fr\)\}/);
 const ui=readFileSync(new URL('../src/channel-ui.js',import.meta.url),'utf8');
 assert.match(ui,/data-copy-target/);
 assert.match(ui,/readText\(\)/);
 assert.match(ui,/Copiado ✓/);
});

test('CRM API send official: inside window text/media/location/contact/reaction/quoted, recorded in inbox',async()=>{
 const {runtime,state}=fakeRuntime();
 await runtime.saveWhatsappOfficial('7',{provider:'official',...creds},'owner@test');
 state.threadByPeer={id:'5',last_inbound_at:new Date(Date.now()-3600000).toISOString()};
 state.knownMessages={'7:59894920949:whatsapp:wamid.in1':{id:'1',direction:'in'}};
 const text=await runtime.sendApiOfficial('7',{to:'+598 94 920 949',type:'text',text:'Hola desde Zarko'});
 assert.equal(text.id,'wamid.out');
 assert.deepEqual(state.sent.at(-2),['text','59894920949','Hola desde Zarko']);
 // Recorded as outgoing in the channel inbox with the wamid, so
 // webhook statuses update this row.
 assert.deepEqual(state.sent.at(-1),['7','5','whatsapp:wamid.out','Hola desde Zarko','api']);
 const media=await runtime.sendApiOfficial('7',{to:'59894920949',type:'image',
  media_url:'https://cdn.example.com/a.jpg',caption:'foto'});
 assert.equal(media.id,'wamid.media');
 assert.equal(state.sent.at(-2)[2].link,'https://cdn.example.com/a.jpg');
 const loc=await runtime.sendApiOfficial('7',{to:'59894920949',type:'location',
  location:{latitude:-30.9,longitude:-55.5,name:'Local'}});
 assert.equal(loc.id,'wamid.loc');
 const card=await runtime.sendApiOfficial('7',{to:'59894920949',type:'contact',
  contact_card:{name:'Ana',phone:'59811111111'}});
 assert.equal(card.id,'wamid.card');
 const reaction=await runtime.sendApiOfficial('7',{to:'59894920949',type:'reaction',
  target_message_id:'wamid.in1',reaction:'👍'});
 assert.equal(reaction.id,'wamid.in1');
 assert.deepEqual(state.sent.at(-1),['reaction','59894920949','wamid.in1','👍']);
 await assert.rejects(()=>runtime.sendApiOfficial('7',{to:'59894920949',type:'reaction',
  target_message_id:'wamid.de-otra-empresa',reaction:'👍'}),
  e=>e.code==='target_message_not_found');
 await assert.rejects(()=>runtime.sendApiOfficial('7',{to:'59894920949',type:'text',
  text:'cita ajena',quoted_message_id:'wamid.de-otra-empresa'}),
  e=>e.code==='quoted_message_not_found');
});

test('CRM API send official outside window: template for text, explicit WA_OFFICIAL_WINDOW otherwise',async()=>{
 const {runtime,state}=fakeRuntime();
 await runtime.saveWhatsappOfficial('7',{provider:'official',...creds},'owner@test');
 state.threadByPeer={id:'5',last_inbound_at:new Date(Date.now()-25*3600000).toISOString()};
 const tpl=await runtime.sendApiOfficial('7',{to:'59894920949',type:'text',text:'Tu pedido salió'});
 assert.equal(tpl.id,'wamid.tpl');
 assert.equal(tpl.template,'aviso_knj');
 assert.deepEqual(state.sent.at(-2),['template','59894920949',
  {name:'aviso_knj',lang:'es',params:['Tu pedido salió']}]);
 await assert.rejects(()=>runtime.sendApiOfficial('7',{to:'59894920949',type:'image',
  media_url:'https://cdn.example.com/a.jpg'}),
  e=>e.code==='WA_OFFICIAL_WINDOW');
 // No default template configured: text also fails explicitly.
 const bare=fakeRuntime();
 await bare.runtime.saveWhatsappOfficial('7',{provider:'official',...creds,templateName:''},'owner@test');
 bare.state.threadByPeer=null;
 await assert.rejects(()=>bare.runtime.sendApiOfficial('7',{to:'59894920949',type:'text',text:'hola'}),
  e=>e.code==='WA_OFFICIAL_WINDOW');
});

test('CRM API send official: Meta error mapped, inactive channel, no credential leak',async()=>{
 const failure=Object.assign(Error('token vencido'),{code:'CHANNEL_WA_TOKEN',metaCode:190});
 const {runtime,state}=fakeRuntime({wa:{sendText:async()=>{throw failure}}});
 await runtime.saveWhatsappOfficial('7',{provider:'official',...creds},'owner@test');
 state.threadByPeer={id:'5',last_inbound_at:new Date().toISOString()};
 await assert.rejects(()=>runtime.sendApiOfficial('7',{to:'59894920949',type:'text',text:'hola'}),
  e=>e.code==='CHANNEL_WA_TOKEN'&&!e.message.includes(creds.accessToken));
 assert.equal(state.cfg.widget.lastError,'CHANNEL_WA_TOKEN');
 const off=fakeRuntime();
 await assert.rejects(()=>off.runtime.sendApiOfficial('7',{to:'59894920949',type:'text',text:'hola'}),
  e=>e.code==='CHANNEL_INACTIVE');
});

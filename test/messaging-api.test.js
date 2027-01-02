import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {createHash,createHmac} from 'node:crypto';
import {createManagementApi,managementScopes} from '../src/management-api.js';
import {missing,invalid} from '../src/management-api-validation.js';
import {messageStatus,normalizePhone,validateHttpsUrl,signWebhook,deliverWebhook,createWebhookDispatcher,baileysPayload,messageFields,conversationAiFields,webhookEvents,senderIdentityFields,normalizeWebhookMessage} from '../src/messaging-webhook.js';
import {messageIdentity,contactIdentityFields} from '../src/identity.js';
import {incomingNames,incomingContactName} from '../src/tenant-names.js';

const base='/api/v1/admin';
const globalToken='a'.repeat(64),readToken='b'.repeat(64),tenantToken='c'.repeat(64),writerToken='d'.repeat(64),tenant2Token='e'.repeat(64);
const hash=v=>createHash('sha256').update(v).digest('hex');
const config=[
 {id:'global',token_hash:hash(globalToken),scopes:managementScopes},
 {id:'reader',token_hash:hash(readToken),scopes:['messages:read','webhooks:read']},
 {id:'tenant',token_hash:hash(tenantToken),company_id:'1',scopes:managementScopes},
 {id:'writer',token_hash:hash(writerToken),scopes:['messages:write']},
 {id:'tenant2',token_hash:hash(tenant2Token),company_id:'2',scopes:managementScopes}
];

function fixture(){
 const bots=new Map([
  ['10',{id:'10',company_id:'1',name:'Bot A',local_runtime:true,allowed:true,enabled:true,desired_running:true}],
  ['20',{id:'20',company_id:'2',name:'Bot B',local_runtime:true,allowed:true,enabled:true,desired_running:true}],
  ['30',{id:'30',company_id:'1',name:'Bot caído',local_runtime:true,allowed:true,enabled:true,desired_running:true}]
 ]);
 const inScope=(id,scope)=>{const b=bots.get(id);return b&&(scope===null||b.company_id===scope)?b:null};
 // internal cursor ids descending = newest first
 const messages=[
  {id:'MSG3',instance_id:'10',contact:'59894920949',phone:'59894920949',jid:'59894920949@s.whatsapp.net',lid:'123456@lid',contact_name:'María',direction:'out',body:'gracias',type:'text',media:null,origin:'bot',status:'read',created_at:'2026-12-18T10:03:00.000Z',cursor:'3'},
  {id:'MSG2',instance_id:'10',contact:'59894920949',phone:'59894920949',jid:'59894920949@s.whatsapp.net',lid:'123456@lid',contact_name:'María',direction:'in',body:'hola',type:'text',media:null,origin:'contact',status:'received',created_at:'2026-12-18T10:02:00.000Z',cursor:'2'},
  {id:'MSG1',instance_id:'10',contact:'59811111111',direction:'in',body:'precio?',type:'text',status:'received',created_at:'2026-12-18T10:01:00.000Z',cursor:'1'}
 ];
 const webhooks=new Map(),sent=[],audit=[],aiStates=new Map();
 const audioBytes=Buffer.concat([Buffer.from('OggS'),Buffer.from([0,2,3,4,5,6,7,8])]);
 const videoBytes=Buffer.concat([Buffer.from([0,0,0,24]),Buffer.from('ftypisom'),Buffer.from([9,10,11,12])]);
 const attachments=new Map([
  ['10:59894920949@s.whatsapp.net:AUD1',{filename:'nota de voz.ogg',mime:'audio/ogg',kind:'audio',content:audioBytes}],
  ['10:59894920949@s.whatsapp.net:VID1',{filename:'video.mp4',mime:'video/mp4',kind:'video',content:videoBytes}],
  ['10:59894920949@s.whatsapp.net:IMG1',{filename:'../../foto "x".jpg',mime:'image/jpeg',kind:'image',content:Buffer.from([0xff,0xd8,0xff,0xe0,1,2])}],
  ['10:59894920949@s.whatsapp.net:DOC1',{filename:'evil.html',mime:'text/html',kind:'document',content:Buffer.from('<html><script>1</script>')}],
  ['10:59894920949@s.whatsapp.net:OLD1',{expired:true}],
  ['10:59894920949@s.whatsapp.net:QUOTA1',{unavailable:true}]
 ]);
 const store={
  bot:(id,scope)=>inScope(id,scope),
  audit:(...v)=>audit.push(v),
  getMessage:(id,scope,mid)=>inScope(id,scope)?messages.find(m=>m.instance_id===id&&m.id===mid)||null:null,
  listConversations:(id,scope,after,limit)=>{
   if(!inScope(id,scope))throw missing();
   const rows=[
    {contact:'59894920949',phone:'59894920949',jid:'59894920949@s.whatsapp.net',lid:'123456@lid',contact_name:'María',last_body:'gracias',last_direction:'out',last_origin:'bot',last_at:'2026-12-18T10:03:00.000Z',ai_enabled:true,manual:false,paused_until:null,global_ai_enabled:true,effective_ai_enabled:true,cursor:'3'},
    {contact:'59811111111',last_body:'precio?',last_direction:'in',last_at:'2026-12-18T10:01:00.000Z',cursor:'1'}
   ].filter(r=>after===null||BigInt(r.cursor)<BigInt(after));
   return rows.slice(0,limit);
  },
  listConversationMessages:(id,scope,contactJid,after,limit)=>{
   if(!inScope(id,scope))throw missing();
   const phone=contactJid.split('@')[0];
   return messages.filter(m=>m.instance_id===id&&m.contact===phone&&(after===null||BigInt(m.cursor)<BigInt(after))).slice(0,limit);
  },
  getMessageAttachment:(id,scope,contactJid,messageId)=>{
   if(!inScope(id,scope))return null;
   // Alias-aware like the real store: the LID thread is the same person.
   const contact=contactJid==='123456@lid'?'59894920949@s.whatsapp.net':contactJid;
   return attachments.get(id+':'+contact+':'+messageId)||null;
  },
  getConversationAi:(id,scope,phone)=>{
   if(!inScope(id,scope)?.local_runtime)throw missing();
   const st=aiStates.get(id+':'+phone)||{ai_enabled:true,paused_until:null};
   return {instance_id:id,contact:phone,phone,jid:phone+'@s.whatsapp.net',lid:phone==='59894920949'?'123456@lid':null,contact_name:phone==='59894920949'?'María':null,ai_enabled:st.ai_enabled,manual:!st.ai_enabled,paused_until:st.ai_enabled?null:st.paused_until,global_ai_enabled:true,effective_ai_enabled:st.ai_enabled,updated_at:st.updated_at||null};
  },
  setConversationAi:(id,scope,phone,fields,actor)=>{
   if(!inScope(id,scope)?.local_runtime)throw missing();
   aiStates.set(id+':'+phone,{...fields,updated_at:'2026-12-18T10:05:00.000Z'});
   audit.push([actor,fields.ai_enabled?'conversation.ai.resume':'conversation.ai.pause','bot:'+id]);
   return store.getConversationAi(id,scope,phone);
  },
  getWebhook:(id,scope)=>{
   if(!inScope(id,scope))throw missing();
   const w=webhooks.get(id);
   return {instance_id:id,url:w?.url??null,events:w?.events??[],enabled:!!w?.enabled,secret_set:!!w?.secret};
  },
  putWebhook:(id,scope,v)=>{
   if(!inScope(id,scope)?.local_runtime)throw missing();
   const secret=v.secret??webhooks.get(id)?.secret;
   if(!secret)throw invalid('El secreto del webhook es obligatorio la primera vez.');
   webhooks.set(id,{url:v.url,secret,events:v.events,enabled:v.enabled});
   return store.getWebhook(id,scope);
  },
  deleteWebhook:(id,scope)=>{
   if(!inScope(id,scope)?.local_runtime)throw missing();
   webhooks.delete(id);
   return store.getWebhook(id,scope);
  }
 };
 const runtime={
  ready:()=>true,
  view:id=>({status:id==='30'?'pairing':id==='20'?'stopped':'connected',qr:null,configured:true}),
  whatsappProvider:async id=>id==='20'?'official':'baileys',
  sendApiOfficial:async(id,fields)=>{
   sent.push(['official',id,fields]);
   if(fields.text==='fuera de ventana')
    throw Object.assign(Error('Fuera de la ventana de 24 horas y sin plantilla por defecto configurada en Canales.'),{code:'WA_OFFICIAL_WINDOW'});
   if(fields.text==='token vencido')
    throw Object.assign(Error('token'),{code:'CHANNEL_WA_TOKEN'});
   return {id:'wamid.official1',created_at:'2026-12-18T10:04:00.000Z',
    ...(fields.text==='con plantilla'?{template:'aviso_knj'}:{})};
  },
  sendApi:async(id,contactJid,payload)=>{sent.push([id,contactJid,payload]);return {id:'SENT1',created_at:'2026-12-18T10:04:00.000Z'}},
  profilePhoto:async(id,contactJid,size)=>{sent.push(['profile-photo',id,contactJid,size]);
   return contactJid==='59894920949@s.whatsapp.net'||contactJid==='123456@lid'
    ?{content:Buffer.from([0xff,0xd8,0xff,0xd9]),mime:'image/jpeg'}:null}
 };
 return {store,runtime,bots,webhooks,sent,audit,aiStates,audioBytes,videoBytes};
}

async function system(t){
 const f=fixture();
 const api=createManagementApi({env:{SAAS_ADMIN_ENABLED:'true',SAAS_MANAGEMENT_API_KEYS:JSON.stringify(config)},ready:()=>true,getStore:()=>f.store,runtime:f.runtime});
 const server=createServer(async(req,res)=>{if(!await api.handle(req,res,new URL(req.url,'http://localhost').pathname)){res.writeHead(418);res.end()}});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections()}));
 const call=async(path,{method='GET',token=globalToken,body}={})=>{
  const r=await fetch('http://127.0.0.1:'+server.address().port+path,{method,headers:{Authorization:'Bearer '+token,...(body!==undefined?{'Content-Type':'application/json'}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});
  return {status:r.status,body:await r.json()};
 };
 const callRaw=async(path,{method='GET',token=globalToken,headers={}}={})=>{
  const r=await fetch('http://127.0.0.1:'+server.address().port+path,{method,headers:{Authorization:'Bearer '+token,...headers}});
  return {status:r.status,headers:r.headers,body:Buffer.from(await r.arrayBuffer())};
 };
 return {...f,call,callRaw};
}

test('status mapping and phone/url validation units',()=>{
 assert.equal(messageStatus(null,'out'),'sent');
 assert.equal(messageStatus(null,'in'),'received');
 assert.deepEqual([0,1,2,3,4,5].map(s=>messageStatus(s,'out')),['error','pending','sent','delivered','read','played']);
 assert.equal(normalizePhone('+598 94-920 949'),'59894920949');
 assert.throws(()=>normalizePhone('123'));
 assert.throws(()=>normalizePhone('5989492094900000'));
 assert.equal(validateHttpsUrl('https://crm.example.com/hook'),'https://crm.example.com/hook');
 for(const bad of ['http://crm.example.com/hook','https://localhost/hook','https://127.0.0.1/hook','https://192.168.1.5/hook','https://10.0.0.2/hook','https://[::1]/hook','https://user:pass@crm.example.com/hook'])
  assert.throws(()=>validateHttpsUrl(bad),bad);
 assert.deepEqual(baileysPayload(messageFields({to:'59894920949',type:'image',media_url:'https://cdn.example.com/a.jpg',caption:'foto'})),
  {image:{url:'https://cdn.example.com/a.jpg'},caption:'foto'});
 assert.deepEqual(baileysPayload(messageFields({to:'59894920949',type:'document',media_url:'https://cdn.example.com/a.pdf',filename:'a.pdf',mimetype:'application/pdf'})),
  {document:{url:'https://cdn.example.com/a.pdf'},fileName:'a.pdf',mimetype:'application/pdf'});
});

test('send text and media, validation, scope and tenant isolation',async t=>{
 const f=await system(t);
 const ok=await f.call(base+'/instances/10/messages',{method:'POST',body:{to:'+598 94 920 949',type:'text',text:'Hola'}});
 assert.equal(ok.status,201);
 assert.deepEqual(ok.body.data,{id:'SENT1',instance_id:'10',to:'59894920949',phone:'59894920949',type:'text',direction:'out',origin:'human',from_me:true,sender_type:'human',sender_name:null,status:'sent',created_at:'2026-12-18T10:04:00.000Z'});
 assert.deepEqual(f.sent[0],['10','59894920949@s.whatsapp.net',{text:'Hola'}]);
 const media=await f.call(base+'/instances/10/messages',{method:'POST',body:{to:'59894920949',type:'audio',media_url:'https://cdn.example.com/a.ogg',mimetype:'audio/ogg'}});
 assert.equal(media.status,201);
 assert.deepEqual(f.sent[1][2],{audio:{url:'https://cdn.example.com/a.ogg'},mimetype:'audio/ogg'});
 // validation 400
 for(const body of [
  {to:'123',type:'text',text:'x'},
  {to:'59894920949',type:'video'},
  {to:'59894920949',type:'text'},
  {to:'59894920949',type:'text',text:'x',media_url:'https://cdn.example.com/a.jpg'},
  {to:'59894920949',type:'image',media_url:'http://cdn.example.com/a.jpg'},
  {to:'59894920949',type:'image',media_url:'https://127.0.0.1/a.jpg'},
  {to:'59894920949',type:'audio',media_url:'https://cdn.example.com/a.ogg',caption:'x'},
  {to:'59894920949',type:'text',text:'x',extra:1}
 ])assert.equal((await f.call(base+'/instances/10/messages',{method:'POST',body})).status,400,JSON.stringify(body));
 // scope 403 (reader has messages:read only)
 assert.equal((await f.call(base+'/instances/10/messages',{method:'POST',token:readToken,body:{to:'59894920949',type:'text',text:'x'}})).status,403);
 // tenant isolation 404, disconnected 409
 assert.equal((await f.call(base+'/instances/20/messages',{method:'POST',token:tenantToken,body:{to:'59894920949',type:'text',text:'x'}})).status,404);
 assert.equal((await f.call(base+'/instances/30/messages',{method:'POST',body:{to:'59894920949',type:'text',text:'x'}})).status,409);
 f.bots.get('10').allowed=false;
 assert.equal((await f.call(base+'/instances/10/messages',{method:'POST',body:{to:'59894920949',type:'text',text:'x'}})).status,409);
});

test('read message, conversations and conversation messages with cursor',async t=>{
 const f=await system(t);
 const m=await f.call(base+'/instances/10/messages/MSG3',{token:readToken});
 assert.equal(m.status,200);assert.equal(m.body.data.status,'read');assert.equal(m.body.data.contact,'59894920949');
 assert.equal((await f.call(base+'/instances/10/messages/NOPE',{token:readToken})).status,404);
 assert.equal((await f.call(base+'/instances/20/messages/MSG3',{token:tenantToken})).status,404);
 const conv=await f.call(base+'/instances/10/conversations?limit=1',{token:readToken});
 assert.equal(conv.body.data.length,1);
 assert.deepEqual(conv.body.data[0],{contact:'59894920949',phone:'59894920949',jid:'59894920949@s.whatsapp.net',lid:'123456@lid',contact_name:'María',last_body:'gracias',last_direction:'out',last_origin:'bot',last_at:'2026-12-18T10:03:00.000Z',ai_enabled:true,manual:false,paused_until:null,global_ai_enabled:true,effective_ai_enabled:true});
 assert.equal(conv.body.pagination.next_after,'3');
 const conv2=await f.call(base+'/instances/10/conversations?limit=1&after=3',{token:readToken});
 assert.equal(conv2.body.data[0].contact,'59811111111');assert.equal(conv2.body.pagination.next_after,null);
 assert.equal((await f.call(base+'/instances/20/conversations',{token:tenantToken})).status,404);
 const msgs=await f.call(base+'/instances/10/conversations/59894920949/messages?limit=1',{token:readToken});
 assert.equal(msgs.body.data[0].id,'MSG3');assert.equal(msgs.body.pagination.next_after,'3');
 assert.ok(!('cursor' in msgs.body.data[0]));
 const msgs2=await f.call(base+'/instances/10/conversations/59894920949/messages?limit=1&after=3',{token:readToken});
 assert.equal(msgs2.body.data[0].id,'MSG2');
 assert.equal((await f.call(base+'/instances/10/conversations/123/messages',{token:readToken})).status,400);
});

test('webhook CRUD never returns the secret',async t=>{
 const f=await system(t);
 const empty=await f.call(base+'/instances/10/webhook',{token:readToken});
 assert.deepEqual(empty.body.data,{instance_id:'10',url:null,events:[],enabled:false,secret_set:false});
 // first PUT requires secret; private/http URLs and bad events rejected
 assert.equal((await f.call(base+'/instances/10/webhook',{method:'PUT',body:{url:'https://crm.example.com/hook',events:['message.received'],enabled:true}})).status,400);
 assert.equal((await f.call(base+'/instances/10/webhook',{method:'PUT',body:{url:'https://localhost/hook',secret:'s'.repeat(20),events:[]}})).status,400);
 assert.equal((await f.call(base+'/instances/10/webhook',{method:'PUT',body:{url:'https://crm.example.com/hook',secret:'short',events:[]}})).status,400);
 assert.equal((await f.call(base+'/instances/10/webhook',{method:'PUT',body:{url:'https://crm.example.com/hook',secret:'s'.repeat(20),events:['message.unknown']}})).status,400);
 const secret='super-secret-value-123';
 const put=await f.call(base+'/instances/10/webhook',{method:'PUT',body:{url:'https://crm.example.com/hook',secret,events:['message.received','message.sent','message.status'],enabled:true}});
 assert.equal(put.status,200);
 assert.deepEqual(put.body.data,{instance_id:'10',url:'https://crm.example.com/hook',events:['message.received','message.sent','message.status'],enabled:true,secret_set:true});
 assert.ok(!JSON.stringify(put.body).includes(secret));
 // update without secret keeps it
 const put2=await f.call(base+'/instances/10/webhook',{method:'PUT',body:{url:'https://crm.example.com/hook2',events:['message.received'],enabled:false}});
 assert.equal(put2.body.data.secret_set,true);assert.equal(f.webhooks.get('10').secret,secret);
 // scope + tenant
 assert.equal((await f.call(base+'/instances/10/webhook',{method:'PUT',token:readToken,body:{url:'https://crm.example.com/h',events:[]}})).status,403);
 assert.equal((await f.call(base+'/instances/20/webhook',{token:tenantToken})).status,404);
 const del=await f.call(base+'/instances/10/webhook',{method:'DELETE'});
 assert.deepEqual(del.body.data,{instance_id:'10',url:null,events:[],enabled:false,secret_set:false});
});

test('webhook delivery signs the raw body and never follows redirects',async()=>{
 const secret='super-secret-value-123';
 const calls=[];
 const fetchImpl=async(url,options)=>{calls.push([url,options]);return {ok:true,status:200}};
 const message={id:'MSG2',contact:'59894920949',direction:'in',body:'hola',type:'text',status:'received',created_at:'2026-12-18T10:02:00.000Z'};
 const delivered=await deliverWebhook({config:{url:'https://crm.example.com/hook',secret,events:['message.received'],enabled:true},event:'message.received',instance_id:'10',company_id:'1',message,fetchImpl});
 assert.equal(delivered,true);
 const [url,options]=calls[0];
 assert.equal(url,'https://crm.example.com/hook');
 assert.equal(options.method,'POST');assert.equal(options.redirect,'manual');
 assert.equal(options.headers['X-KNJ-Event'],'message.received');
 const expected='sha256='+createHmac('sha256',secret).update(options.body).digest('hex');
 assert.equal(options.headers['X-KNJ-Signature'],expected);
 assert.equal(signWebhook(secret,options.body),expected);
 assert.deepEqual(JSON.parse(options.body),{event:'message.received',instance_id:'10',company_id:'1',message:{...message,phone:null,jid:null,lid:null,contact_name:null,origin:'contact',from_me:false,sender_type:'customer',sender_name:null,media:null}});
 // disabled / unsubscribed: no call
 assert.equal(await deliverWebhook({config:{url:'https://crm.example.com/hook',secret,events:[],enabled:true},event:'message.received',instance_id:'10',company_id:'1',message,fetchImpl}),false);
 assert.equal(calls.length,1);
 // redirect is a failure, dispatcher swallows it (fire-and-forget)
 const dispatcher=createWebhookDispatcher({
  getConfig:async()=>({url:'https://crm.example.com/hook',secret,events:['message.status'],enabled:true,company_id:'1'}),
  getMessage:async()=>({...message,direction:'out',status:'sent'}),
  fetchImpl:async()=>({ok:false,status:302}),
  log:()=>{}
 });
 assert.equal(await dispatcher.dispatch('10','message.status',{id:'MSG2',contact:'59894920949',direction:'out',status:'delivered'}),false);
 // enrichment merges stored body with the new status
 let seen;
 const dispatcher2=createWebhookDispatcher({
  getConfig:async()=>({url:'https://crm.example.com/hook',secret,events:['message.status'],enabled:true,company_id:'1'}),
  getMessage:async()=>({...message,direction:'out',status:'sent'}),
  fetchImpl:async(url,options)=>{seen=JSON.parse(options.body);return {ok:true,status:204}}
 });
 assert.equal(await dispatcher2.dispatch('10','message.status',{id:'MSG2',contact:'59894920949',direction:'out',status:'read'}),true);
 assert.equal(seen.message.body,'hola');assert.equal(seen.message.status,'read');assert.equal(seen.company_id,'1');
});

test('webhook dispatcher coalesces duplicate status, caches config and bounds its queue',async()=>{
 const secret='s'.repeat(32);
 let configCalls=0;const sent=[];
 const dispatcher=createWebhookDispatcher({
  getConfig:async()=>{configCalls++;return {url:'https://crm.example.com/hook',secret,events:['message.status'],enabled:true,company_id:'1'}},
  getMessage:async()=>({id:'MSG2',direction:'out',body:'hola',status:'sent'}),
  fetchImpl:async(url,options)=>{sent.push(JSON.parse(options.body).message.status);return {ok:true,status:204}},
  log:()=>{},statsIntervalMs:0
 });
 const status=s=>dispatcher.dispatch('10','message.status',{id:'MSG2',direction:'out',status:s});
 // Baileys double-reports acks (messages.update + message-receipt.update)
 // and can regress: only strictly higher statuses are delivered, once.
 assert.equal(await status('delivered'),true);
 assert.equal(await status('delivered'),false);
 assert.equal(await status('sent'),false);
 assert.equal(await status('read'),true);
 assert.deepEqual(sent,['delivered','read']);
 assert.equal(configCalls,1);
 assert.deepEqual(dispatcher.stats(),{'message.status:delivered':2,'message.status:coalesced':2});
 // A failed delivery forgets its rank: the duplicate ack can still deliver.
 let fail=true;
 const flaky=createWebhookDispatcher({
  getConfig:async()=>({url:'https://crm.example.com/hook',secret,events:['message.status'],enabled:true,company_id:'1'}),
  getMessage:async()=>({id:'MSG9',direction:'out',body:'hola',status:'sent'}),
  fetchImpl:async()=>fail?{ok:false,status:500}:{ok:true,status:204},
  log:()=>{},statsIntervalMs:0
 });
 assert.equal(await flaky.dispatch('10','message.status',{id:'MSG9',direction:'out',status:'delivered'}),false);
 fail=false;
 assert.equal(await flaky.dispatch('10','message.status',{id:'MSG9',direction:'out',status:'delivered'}),true);
 // Bounded queue: overflow drops message.status first, evicting a queued
 // status to keep message.received/sent.
 let release;const gate=new Promise(r=>release=r);const delivered=[];
 const bounded=createWebhookDispatcher({
  getConfig:async()=>({url:'https://crm.example.com/hook',secret,events:['message.received','message.status'],enabled:true,company_id:'1'}),
  getMessage:async(id,messageId)=>({id:messageId,direction:'out',body:'hola',status:'sent'}),
  fetchImpl:async(url,options)=>{await gate;delivered.push(JSON.parse(options.body).message.id);return {ok:true,status:204}},
  log:()=>{},statsIntervalMs:0,maxConcurrent:1,maxQueue:1
 });
 const a=bounded.dispatch('10','message.received',{id:'A',direction:'in',body:'hola',status:'received'});
 const b=bounded.dispatch('10','message.status',{id:'B',direction:'out',status:'delivered'});
 const c=bounded.dispatch('10','message.status',{id:'C',direction:'out',status:'delivered'});
 const d=bounded.dispatch('10','message.received',{id:'D',direction:'in',body:'hola',status:'received'});
 assert.equal(await c,false);
 assert.equal(await b,false);
 release();
 assert.equal(await a,true);assert.equal(await d,true);
 assert.deepEqual(delivered,['A','D']);
 assert.deepEqual(bounded.stats(),{'message.status:dropped':2,'message.received:delivered':2});
});

test('conversation AI pause/resume: scopes, isolation, validation, pause_ai send',async t=>{
 const f=await system(t);
 const url=base+'/instances/10/conversations/59894920949/ai';
 // default state, readable with messages:read alone
 const initial=await f.call(url,{token:readToken});
 assert.equal(initial.status,200);
 assert.deepEqual(initial.body.data,{instance_id:'10',contact:'59894920949',phone:'59894920949',jid:'59894920949@s.whatsapp.net',lid:'123456@lid',contact_name:'María',ai_enabled:true,manual:false,paused_until:null,global_ai_enabled:true,effective_ai_enabled:true,updated_at:null});
 // reader cannot pause; writer (messages:write, no settings) can
 assert.equal((await f.call(url,{method:'PATCH',token:readToken,body:{ai_enabled:false}})).status,403);
 const paused=await f.call(url,{method:'PATCH',token:writerToken,body:{ai_enabled:false}});
 assert.equal(paused.status,200);
 assert.equal(paused.body.data.ai_enabled,false);
 assert.equal(paused.body.data.manual,true);
 assert.equal(paused.body.data.paused_until,null);
 assert.equal(paused.body.data.effective_ai_enabled,false);
 // timed pause
 const until=new Date(Date.now()+60*60*1000).toISOString();
 const timed=await f.call(url,{method:'PATCH',body:{ai_enabled:false,paused_until:until}});
 assert.equal(timed.body.data.paused_until,until);
 // validation
 for(const body of [{},{ai_enabled:'no'},{ai_enabled:true,paused_until:until},{ai_enabled:false,paused_until:'ayer'},{ai_enabled:false,paused_until:new Date(Date.now()-1000).toISOString()},{ai_enabled:false,extra:1}])
  assert.equal((await f.call(url,{method:'PATCH',body})).status,400,JSON.stringify(body));
 assert.equal((await f.call(base+'/instances/10/conversations/123/ai')).status,400);
 // tenant isolation
 assert.equal((await f.call(base+'/instances/20/conversations/59894920949/ai',{token:tenantToken})).status,404);
 assert.equal((await f.call(base+'/instances/20/conversations/59894920949/ai',{method:'PATCH',token:tenantToken,body:{ai_enabled:false}})).status,404);
 // resume
 const resumed=await f.call(url,{method:'PATCH',body:{ai_enabled:true}});
 assert.equal(resumed.body.data.ai_enabled,true);
 assert.equal(resumed.body.data.paused_until,null);
 // pause_ai on send pauses before sending, in one call
 const sent=await f.call(base+'/instances/10/messages',{method:'POST',token:writerToken,body:{to:'59894920949',type:'text',text:'Te atiendo yo',pause_ai:true,paused_until:until}});
 assert.equal(sent.status,201);
 assert.equal(sent.body.data.origin,'human');
 assert.equal(sent.body.data.ai_enabled,false);
 assert.equal(sent.body.data.paused_until,until);
 assert.equal(f.aiStates.get('10:59894920949').ai_enabled,false);
 // paused_until without pause_ai is rejected; plain send does not resume
 assert.equal((await f.call(base+'/instances/10/messages',{method:'POST',body:{to:'59894920949',type:'text',text:'x',paused_until:until}})).status,400);
 await f.call(base+'/instances/10/messages',{method:'POST',body:{to:'59894920949',type:'text',text:'sigo yo'}});
 assert.equal(f.aiStates.get('10:59894920949').ai_enabled,false);
});

test('identity resolution: LID to phone, names, ai fields units',()=>{
 assert.deepEqual(webhookEvents,['message.received','message.sent','message.status','message.reaction','message.edited','message.deleted','appointment.created','appointment.updated','appointment.cancelled']);
 const byAlt=messageIdentity({remoteJid:'123456@lid',remoteJidAlt:'59894920949@s.whatsapp.net'});
 assert.equal(byAlt.phone,'59894920949');assert.equal(byAlt.lid,'123456@lid');assert.equal(byAlt.contact,'123456@lid');
 assert.equal(messageIdentity({remoteJid:'123456@lid',senderPn:'59894920949'}).phone,'59894920949');
 assert.equal(messageIdentity({remoteJid:'123456@lid',participantAlt:'59894920949@s.whatsapp.net'}).phone,'59894920949');
 // own phone is never attributed to the counterpart on outgoing echoes
 assert.equal(messageIdentity({remoteJid:'123456@lid',senderPn:'59894920949',fromMe:true}).phone,null);
 assert.deepEqual(contactIdentityFields('123456@lid'),{contact:'123456',phone:null,jid:null,lid:'123456@lid'});
 assert.deepEqual(contactIdentityFields('123456@lid','59894920949@s.whatsapp.net'),
  {contact:'59894920949',phone:'59894920949',jid:'59894920949@s.whatsapp.net',lid:'123456@lid'});
 const incoming={key:{remoteJid:'123456@lid',remoteJidAlt:'59894920949@s.whatsapp.net'},pushName:'María',verifiedBizName:'María Store'};
 assert.equal(incomingContactName(incoming),'María Store');
 assert.deepEqual(incomingNames(incoming).map(x=>x.contact+':'+x.source).sort(),
  ['123456@lid:push','123456@lid:verified','59894920949@s.whatsapp.net:push','59894920949@s.whatsapp.net:verified']);
 assert.equal(incomingContactName({key:{remoteJid:'123456@lid',fromMe:true},pushName:'Owner'}),'');
 assert.deepEqual(conversationAiFields({ai_enabled:false}),{ai_enabled:false,paused_until:null});
 assert.throws(()=>conversationAiFields({ai_enabled:false,paused_until:new Date(Date.now()+31*24*3600*1000).toISOString()}));
});
test('two companies are isolated across sync, send, AI pause and webhook config',async t=>{
 const f=await system(t);
 // Company 1 (instance 10) vs company 2 (instance 20): every cross-tenant
 // read/write is 404 (indistinguishable from nonexistent), own access works.
 for(const [token,own,other] of [[tenantToken,'10','20'],[tenant2Token,'20','10']]){
  assert.equal((await f.call(base+'/instances/'+own,{token})).status,200);
  assert.equal((await f.call(base+'/instances/'+other,{token})).status,404);
  assert.equal((await f.call(base+'/instances/'+other+'/conversations',{token})).status,404);
  assert.equal((await f.call(base+'/instances/'+other+'/conversations/59894920949/messages',{token})).status,404);
  assert.equal((await f.call(base+'/instances/'+other+'/messages/MSG3',{token})).status,404);
  assert.equal((await f.call(base+'/instances/'+other+'/messages',{method:'POST',token,body:{to:'59894920949',type:'text',text:'x'}})).status,404);
  assert.equal((await f.call(base+'/instances/'+other+'/conversations/59894920949/ai',{token})).status,404);
  assert.equal((await f.call(base+'/instances/'+other+'/conversations/59894920949/ai',{method:'PATCH',token,body:{ai_enabled:false}})).status,404);
  assert.equal((await f.call(base+'/instances/'+other+'/webhook',{token})).status,404);
  assert.equal((await f.call(base+'/instances/'+other+'/webhook',{method:'PUT',token,body:{url:'https://evil.example.com/h',secret:'s'.repeat(32),events:['message.received']}})).status,404);
  assert.equal((await f.call(base+'/instances/'+other+'/webhook',{method:'DELETE',token})).status,404);
 }
 assert.deepEqual(f.sent,[]);
 // Webhook config set by company 1 is invisible/untouchable to company 2.
 assert.equal((await f.call(base+'/instances/10/webhook',{method:'PUT',token:tenantToken,body:{url:'https://crm-a.example.com/h',secret:'a'.repeat(32),events:['message.received']}})).status,200);
 assert.equal((await f.call(base+'/instances/20/webhook',{token:tenant2Token})).body.data.url,null);
 assert.equal((await f.call(base+'/instances/10/webhook',{token:tenantToken})).body.data.url,'https://crm-a.example.com/h');
 // Pausing AI in company 1 does not pause the same phone in company 2.
 assert.equal((await f.call(base+'/instances/10/conversations/59894920949/ai',{method:'PATCH',token:tenantToken,body:{ai_enabled:false}})).status,200);
 assert.equal((await f.call(base+'/instances/20/conversations/59894920949/ai',{token:tenant2Token})).body.data.ai_enabled,true);
});

test('webhook dispatcher isolates instances and one slow company cannot starve another',async()=>{
 const secret='s'.repeat(32);
 // Same message id + status on two instances: coalescing and config cache
 // are per instance, both deliveries go to their own company endpoint.
 const urls=[];let configCalls=0;
 const isolated=createWebhookDispatcher({
  getConfig:async id=>{configCalls++;return {url:'https://crm-'+id+'.example.com/h',secret,events:['message.status'],enabled:true,company_id:id==='10'?'1':'2'}},
  getMessage:async()=>({id:'SAME',direction:'out',body:'hola',status:'sent'}),
  fetchImpl:async url=>{urls.push(url);return {ok:true,status:204}},
  log:()=>{},statsIntervalMs:0
 });
 assert.equal(await isolated.dispatch('10','message.status',{id:'SAME',direction:'out',status:'delivered'}),true);
 assert.equal(await isolated.dispatch('20','message.status',{id:'SAME',direction:'out',status:'delivered'}),true);
 assert.deepEqual(urls.sort(),['https://crm-10.example.com/h','https://crm-20.example.com/h']);
 assert.equal(configCalls,2);
 // Fairness: instance 10's endpoint hangs and fills its per-instance slots
 // and queue; instance 20 still delivers, and 10's overflow drops only 10.
 let release;const gate=new Promise(r=>release=r);const delivered=[];
 const fair=createWebhookDispatcher({
  getConfig:async id=>({url:'https://crm-'+id+'.example.com/h',secret,events:['message.received'],enabled:true,company_id:id==='10'?'1':'2'}),
  fetchImpl:async(url,options)=>{const body=JSON.parse(options.body);if(body.instance_id==='10')await gate;delivered.push(body.instance_id+':'+body.message.id);return {ok:true,status:204}},
  log:()=>{},statsIntervalMs:0,maxConcurrentPerInstance:1,maxQueuePerInstance:1
 });
 const a1=fair.dispatch('10','message.received',{id:'A1',direction:'in',body:'x',status:'received'});
 const a2=fair.dispatch('10','message.received',{id:'A2',direction:'in',body:'x',status:'received'});
 const a3=fair.dispatch('10','message.received',{id:'A3',direction:'in',body:'x',status:'received'});
 assert.equal(await a3,false);
 assert.equal(await fair.dispatch('20','message.received',{id:'B1',direction:'in',body:'x',status:'received'}),true);
 assert.deepEqual(delivered,['20:B1']);
 release();
 assert.equal(await a1,true);assert.equal(await a2,true);
 assert.deepEqual(delivered,['20:B1','10:A1','10:A2']);
});

test('sender identity distinguishes customer, bot, human and unknown on every payload',async()=>{
 // contact_name is always the customer; sender_* says who wrote it.
 assert.deepEqual(senderIdentityFields({direction:'in',origin:'contact',contact_name:'María'}),
  {direction:'in',origin:'contact',from_me:false,sender_type:'customer',sender_name:'María'});
 assert.deepEqual(senderIdentityFields({direction:'out',origin:'bot',contact_name:'María'}),
  {direction:'out',origin:'bot',from_me:true,sender_type:'bot',sender_name:null});
 assert.deepEqual(senderIdentityFields({direction:'out',origin:'human',contact_name:'María'}),
  {direction:'out',origin:'human',from_me:true,sender_type:'human',sender_name:null});
 assert.deepEqual(senderIdentityFields({direction:'out',contact_name:'María'}),
  {direction:'out',origin:'unknown',from_me:true,sender_type:'unknown',sender_name:null});
 assert.deepEqual(senderIdentityFields({direction:'in'}),
  {direction:'in',origin:'contact',from_me:false,sender_type:'customer',sender_name:null});
 // A partial message.status (stored row not found yet) still carries the
 // full documented shape with explicit nulls, never absent identity fields.
 const partial=normalizeWebhookMessage('message.status',{id:'X1',contact:'59894920949',phone:'59894920949',jid:'59894920949@s.whatsapp.net',lid:'123456@lid',direction:'out',from_me:true,status:'delivered'});
 assert.deepEqual(partial,{id:'X1',contact:'59894920949',phone:'59894920949',jid:'59894920949@s.whatsapp.net',lid:'123456@lid',direction:'out',from_me:true,status:'delivered',contact_name:null,origin:'unknown',sender_type:'unknown',sender_name:null,body:null,type:null,media:null,created_at:null});
 // Dispatcher: unenriched status is delivered normalized; an unknown-origin
 // event never downgrades a stored bot origin.
 const secret='s'.repeat(32);const seen=[];
 const dispatcher=createWebhookDispatcher({
  getConfig:async()=>({url:'https://crm.example.com/hook',secret,events:['message.status'],enabled:true,company_id:'1'}),
  getMessage:async(id,mid)=>mid==='BOT1'?{id:mid,contact:'59894920949',phone:'59894920949',jid:null,lid:null,contact_name:'María',direction:'out',body:'hola',type:'text',media:null,origin:'bot',from_me:true,sender_type:'bot',sender_name:null,status:'sent',created_at:'2026-12-18T10:02:00.000Z'}:null,
  fetchImpl:async(url,options)=>{seen.push(JSON.parse(options.body).message);return {ok:true,status:204}},
  log:()=>{},statsIntervalMs:0});
 assert.equal(await dispatcher.dispatch('10','message.status',{id:'GHOST1',contact:'59894920949',direction:'out',status:'delivered'}),true);
 assert.equal(seen[0].origin,'unknown');assert.equal(seen[0].sender_type,'unknown');assert.equal(seen[0].from_me,true);
 assert.equal(seen[0].body,null);assert.equal(seen[0].contact_name,null);
 assert.equal(await dispatcher.dispatch('10','message.status',{id:'BOT1',contact:'59894920949',direction:'out',origin:'unknown',sender_type:'unknown',status:'read'}),true);
 assert.equal(seen[1].origin,'bot');assert.equal(seen[1].sender_type,'bot');assert.equal(seen[1].status,'read');
 assert.equal(seen[1].contact_name,'María');assert.equal(seen[1].sender_name,null);
});

test('profile photo: bytes, LID, scope, tenant isolation and 404 fallback',async t=>{
 const f=await system(t);
 const ok=await f.callRaw(base+'/instances/10/conversations/59894920949/profile-photo',{token:readToken});
 assert.equal(ok.status,200);
 assert.equal(ok.headers.get('content-type'),'image/jpeg');
 assert.deepEqual([...ok.body],[0xff,0xd8,0xff,0xd9]);
 const lid=await f.callRaw(base+'/instances/10/conversations/123456%40lid/profile-photo',{token:tenantToken});
 assert.equal(lid.status,200);
 assert.deepEqual(f.sent.filter(x=>x[0]==='profile-photo').map(x=>x[2]),
  ['59894920949@s.whatsapp.net','123456@lid']);
 // No photo / hidden by privacy: 404, CRM falls back to initials.
 const none=await f.callRaw(base+'/instances/10/conversations/59811111111/profile-photo',{token:readToken});
 assert.equal(none.status,404);
 // Writer-only key has no messages:read.
 const denied=await f.callRaw(base+'/instances/10/conversations/59894920949/profile-photo',{token:writerToken});
 assert.equal(denied.status,403);
 // Tenant key of company 2 cannot read company 1 instance photos.
 const cross=await f.callRaw(base+'/instances/10/conversations/59894920949/profile-photo',{token:tenant2Token});
 assert.equal(cross.status,404);
});

test('message attachment: audio/video/image bytes, Range seeking, HEAD, scope and tenant isolation',async t=>{
 const f=await system(t);
 const url=mid=>base+'/instances/10/conversations/59894920949/messages/'+mid+'/attachment';
 const json=r=>JSON.parse(r.body.toString());
 // Audio inline with safe MIME, private no-store and a safe filename.
 const audio=await f.callRaw(url('AUD1'),{token:readToken});
 assert.equal(audio.status,200);
 assert.equal(audio.headers.get('content-type'),'audio/ogg');
 assert.equal(audio.headers.get('content-length'),String(f.audioBytes.length));
 assert.equal(audio.headers.get('accept-ranges'),'bytes');
 assert.equal(audio.headers.get('cache-control'),'private, no-store');
 assert.equal(audio.headers.get('x-content-type-options'),'nosniff');
 assert.match(audio.headers.get('content-disposition'),/^inline; filename=archivo; filename\*=UTF-8''nota%20de%20voz\.ogg$/);
 assert.deepEqual(audio.body,f.audioBytes);
 // Range: closed, open-ended and suffix forms all seek (206).
 const part=await f.callRaw(url('AUD1'),{token:readToken,headers:{Range:'bytes=2-5'}});
 assert.equal(part.status,206);
 assert.equal(part.headers.get('content-range'),'bytes 2-5/'+f.audioBytes.length);
 assert.equal(part.headers.get('content-length'),'4');
 assert.deepEqual(part.body,f.audioBytes.subarray(2,6));
 const open=await f.callRaw(url('VID1'),{token:tenantToken,headers:{Range:'bytes=8-'}});
 assert.equal(open.status,206);
 assert.equal(open.headers.get('content-type'),'video/mp4');
 assert.deepEqual(open.body,f.videoBytes.subarray(8));
 const suffix=await f.callRaw(url('VID1'),{token:readToken,headers:{Range:'bytes=-3'}});
 assert.equal(suffix.status,206);
 assert.deepEqual(suffix.body,f.videoBytes.subarray(f.videoBytes.length-3));
 // Unsatisfiable and multi-range requests are a JSON 416 with the total.
 for(const range of ['bytes=999-','bytes=0-1,3-4','bytes=5-2']){
  const bad=await f.callRaw(url('AUD1'),{token:readToken,headers:{Range:range}});
  assert.equal(bad.status,416,range);
  assert.equal(bad.headers.get('content-range'),'bytes */'+f.audioBytes.length);
  assert.equal(json(bad).error.code,'range_not_satisfiable');
 }
 // HEAD: same headers, no body.
 const head=await f.callRaw(url('VID1'),{method:'HEAD',token:readToken});
 assert.equal(head.status,200);
 assert.equal(head.headers.get('content-type'),'video/mp4');
 assert.equal(head.headers.get('content-length'),String(f.videoBytes.length));
 assert.equal(head.body.length,0);
 // Image: path traversal / quotes in the archived name never reach the header raw.
 const image=await f.callRaw(url('IMG1'),{token:tenantToken});
 assert.equal(image.status,200);
 assert.equal(image.headers.get('content-type'),'image/jpeg');
 assert.match(image.headers.get('content-disposition'),/filename\*=UTF-8''foto%20%22x%22\.jpg$/);
 assert.doesNotMatch(image.headers.get('content-disposition'),/\.\./);
 // A document whose declared type is not inline-safe degrades to octet-stream.
 const doc=await f.callRaw(url('DOC1'),{token:readToken});
 assert.equal(doc.status,200);
 assert.equal(doc.headers.get('content-type'),'application/octet-stream');
 // The LID segment addresses the same conversation (alias-aware store).
 const lid=await f.callRaw(base+'/instances/10/conversations/123456%40lid/messages/AUD1/attachment',{token:tenantToken});
 assert.equal(lid.status,200);
 assert.deepEqual(lid.body,f.audioBytes);
 // Writer-only key has no messages:read.
 const denied=await f.callRaw(url('AUD1'),{token:writerToken});
 assert.equal(denied.status,403);
 assert.equal(json(denied).error.code,'forbidden');
 // Another company's key gets the generic 404: no existence leak, no bytes.
 const cross=await f.callRaw(url('AUD1'),{token:tenant2Token});
 assert.equal(cross.status,404);
 assert.equal(json(cross).error.code,'not_found');
 assert.doesNotMatch(cross.body.toString(),/nota|OggS/);
 // No attachment / wrong conversation: attachment_not_found.
 for(const path of [url('MSG2'),base+'/instances/10/conversations/59811111111/messages/AUD1/attachment']){
  const none=await f.callRaw(path,{token:readToken});
  assert.equal(none.status,404,path);
  assert.equal(json(none).error.code,'attachment_not_found');
 }
 // Expired archive and never-archived content are distinct clear 404s.
 const expired=await f.callRaw(url('OLD1'),{token:readToken});
 assert.equal(expired.status,404);
 assert.equal(json(expired).error.code,'attachment_expired');
 const unavailable=await f.callRaw(url('QUOTA1'),{token:readToken});
 assert.equal(unavailable.status,404);
 assert.equal(json(unavailable).error.code,'attachment_unavailable');
 // Method and message-id validation.
 const post=await f.callRaw(url('AUD1'),{method:'POST',token:readToken});
 assert.equal(post.status,405);
 assert.equal(post.headers.get('allow'),'GET, HEAD');
 assert.equal((await f.callRaw(url('a%2Fb'),{token:readToken})).status,400);
 // OpenAPI documents both methods.
 const spec=await f.call(base+'/openapi.json');
 const path=spec.body.paths['/instances/{id}/conversations/{phone}/messages/{message_id}/attachment'];
 assert.ok(path?.get&&path?.head);
});

test('official bot sends through Graph API route, Baileys untouched, window/token errors stable',async t=>{
 const f=await system(t);
 // Bot 20 is official with no Baileys socket (status stopped): the
 // send must not demand a Baileys connection.
 const ok=await f.call(base+'/instances/20/messages',{method:'POST',body:{to:'59894920949',type:'text',text:'Hola oficial'}});
 assert.equal(ok.status,201);
 assert.equal(ok.body.data.id,'wamid.official1');
 assert.equal(ok.body.data.provider,'official');
 assert.deepEqual(f.sent.at(-1),['official','20',{to:'59894920949',type:'text',text:'Hola oficial'}]);
 const tpl=await f.call(base+'/instances/20/messages',{method:'POST',body:{to:'59894920949',type:'text',text:'con plantilla'}});
 assert.equal(tpl.body.data.template,'aviso_knj');
 const window=await f.call(base+'/instances/20/messages',{method:'POST',body:{to:'59894920949',type:'text',text:'fuera de ventana'}});
 assert.equal(window.status,409);
 assert.equal(window.body.error.code,'WA_OFFICIAL_WINDOW');
 const token=await f.call(base+'/instances/20/messages',{method:'POST',body:{to:'59894920949',type:'text',text:'token vencido'}});
 assert.equal(token.status,409);
 assert.equal(token.body.error.code,'whatsapp_token');
 // Tenant isolation still first: company 1 key cannot send via
 // company 2's official bot.
 assert.equal((await f.call(base+'/instances/20/messages',{method:'POST',token:tenantToken,body:{to:'59894920949',type:'text',text:'x'}})).status,404);
 // Baileys bot keeps the exact previous path and response shape.
 const baileys=await f.call(base+'/instances/10/messages',{method:'POST',body:{to:'59894920949',type:'text',text:'Hola'}});
 assert.equal(baileys.status,201);
 assert.ok(!('provider' in baileys.body.data));
 assert.deepEqual(f.sent.at(-1),['10','59894920949@s.whatsapp.net',{text:'Hola'}]);
});

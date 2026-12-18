import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {createHash,createHmac} from 'node:crypto';
import {createManagementApi,managementScopes} from '../src/management-api.js';
import {missing,invalid} from '../src/management-api-validation.js';
import {messageStatus,normalizePhone,validateHttpsUrl,signWebhook,deliverWebhook,createWebhookDispatcher,baileysPayload,messageFields} from '../src/messaging-webhook.js';

const base='/api/v1/admin';
const globalToken='a'.repeat(64),readToken='b'.repeat(64),tenantToken='c'.repeat(64);
const hash=v=>createHash('sha256').update(v).digest('hex');
const config=[
 {id:'global',token_hash:hash(globalToken),scopes:managementScopes},
 {id:'reader',token_hash:hash(readToken),scopes:['messages:read','webhooks:read']},
 {id:'tenant',token_hash:hash(tenantToken),company_id:'1',scopes:managementScopes}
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
  {id:'MSG3',instance_id:'10',contact:'59894920949',direction:'out',body:'gracias',type:'text',status:'read',created_at:'2026-12-18T10:03:00.000Z',cursor:'3'},
  {id:'MSG2',instance_id:'10',contact:'59894920949',direction:'in',body:'hola',type:'text',status:'received',created_at:'2026-12-18T10:02:00.000Z',cursor:'2'},
  {id:'MSG1',instance_id:'10',contact:'59811111111',direction:'in',body:'precio?',type:'text',status:'received',created_at:'2026-12-18T10:01:00.000Z',cursor:'1'}
 ];
 const webhooks=new Map(),sent=[],audit=[];
 const store={
  bot:(id,scope)=>inScope(id,scope),
  audit:(...v)=>audit.push(v),
  getMessage:(id,scope,mid)=>inScope(id,scope)?messages.find(m=>m.instance_id===id&&m.id===mid)||null:null,
  listConversations:(id,scope,after,limit)=>{
   if(!inScope(id,scope))throw missing();
   const rows=[
    {contact:'59894920949',last_body:'gracias',last_direction:'out',last_at:'2026-12-18T10:03:00.000Z',cursor:'3'},
    {contact:'59811111111',last_body:'precio?',last_direction:'in',last_at:'2026-12-18T10:01:00.000Z',cursor:'1'}
   ].filter(r=>after===null||BigInt(r.cursor)<BigInt(after));
   return rows.slice(0,limit);
  },
  listConversationMessages:(id,scope,contactJid,after,limit)=>{
   if(!inScope(id,scope))throw missing();
   const phone=contactJid.split('@')[0];
   return messages.filter(m=>m.instance_id===id&&m.contact===phone&&(after===null||BigInt(m.cursor)<BigInt(after))).slice(0,limit);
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
  view:id=>({status:id==='30'?'pairing':'connected',qr:null,configured:true}),
  sendApi:async(id,contactJid,payload)=>{sent.push([id,contactJid,payload]);return {id:'SENT1',created_at:'2026-12-18T10:04:00.000Z'}}
 };
 return {store,runtime,bots,webhooks,sent,audit};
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
 return {...f,call};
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
 assert.deepEqual(ok.body.data,{id:'SENT1',instance_id:'10',to:'59894920949',type:'text',status:'sent',created_at:'2026-12-18T10:04:00.000Z'});
 assert.deepEqual(f.sent[0],['10','59894920949@s.whatsapp.net',{text:'Hola'}]);
 const media=await f.call(base+'/instances/10/messages',{method:'POST',body:{to:'59894920949',type:'audio',media_url:'https://cdn.example.com/a.ogg',mimetype:'audio/ogg'}});
 assert.equal(media.status,201);
 assert.deepEqual(f.sent[1][2],{audio:{url:'https://cdn.example.com/a.ogg'},mimetype:'audio/ogg'});
 // validation 400
 for(const body of [
  {to:'123',type:'text',text:'x'},
  {to:'59894920949',type:'video',media_url:'https://cdn.example.com/v.mp4'},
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
 assert.deepEqual(conv.body.data[0],{contact:'59894920949',last_body:'gracias',last_direction:'out',last_at:'2026-12-18T10:03:00.000Z'});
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
 assert.equal((await f.call(base+'/instances/10/webhook',{method:'PUT',body:{url:'https://crm.example.com/hook',secret:'s'.repeat(20),events:['message.deleted']}})).status,400);
 const secret='super-secret-value-123';
 const put=await f.call(base+'/instances/10/webhook',{method:'PUT',body:{url:'https://crm.example.com/hook',secret,events:['message.received','message.status'],enabled:true}});
 assert.equal(put.status,200);
 assert.deepEqual(put.body.data,{instance_id:'10',url:'https://crm.example.com/hook',events:['message.received','message.status'],enabled:true,secret_set:true});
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
 assert.deepEqual(JSON.parse(options.body),{event:'message.received',instance_id:'10',company_id:'1',message});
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

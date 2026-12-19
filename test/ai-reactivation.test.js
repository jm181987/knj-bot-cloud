import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {createServer} from 'node:http';
import {createHash} from 'node:crypto';
import {createMultiBot} from '../src/multibot.js';
import {createStudio} from '../src/studio.js';
import {createManagementApi,managementScopes} from '../src/management-api.js';
import {missing} from '../src/management-api-validation.js';
import {
  selectPendingBatch,autoResumeDue,AI_REACTIVATION_TIMEOUT_MS
} from '../src/ai-reactivation.js';

// Global AI-reactivation rule, KNJ side: reactivating answers the pending
// customer message exactly once (manual agent, CRM 10-minute timer, panel,
// settings, engine tick), may transfer to the same or another ACTIVE area
// created for that company (>=65%, naming the CRM-informed agent), never to
// an invented area, and phone/LID identities stay consistent.

const lid='123456@lid',pn='59894920949@s.whatsapp.net';

function harness({aiAnswer='respuesta IA',candidates=null}={}){
 const rows=new Map(),sent=[],events=[],manual=new Set(),ev=new EventEmitter();
 let aiCalls=0,seq=0,answer=aiAnswer,candidateQueue=candidates;
 const socket={ev,end(){},sendPresenceUpdate:async()=>{},
  sendMessage:async(contact,message)=>{sent.push({contact,message});return {key:{id:'out'+sent.length}}}};
 const cfg={id:1,name:'Bot',prompt:'custom',ai_enabled:true,
  conversation_settings:{routing_areas:['Bazar','Electrónicos','Ventas'],
   routing_agents:[{area:'Bazar',agent_name:'Ana',agent_id:'42'},
    {area:'Electrónicos',agent_name:'Luis',agent_id:'7'}]}};
 const db={
  runtimeWanted:async()=>[{id:1}],runtimeSecret:async()=>null,runtimeSecrets:async()=>{},runtimeStatus:async()=>{},
  tenantNameSave:async()=>{},tenantContactName:async()=>'María',
  runtimeContactAliasSave:async()=>{},
  runtimeContactAlias:async(id,contact)=>[lid,pn].includes(contact)?{lid,pn}:null,
  runtimeConfig:async()=>cfg,runtimeAllowed:async()=>true,
  runtimeManual:async(id,contact)=>manual.has(contact),
  // Real DB writes both identities; mirror that here.
  runtimeSetManual:async(id,contact,value)=>{
   const targets=[lid,pn].includes(contact)?[lid,pn]:[contact];
   for(const target of targets)value?manual.add(target):manual.delete(target);
  },
  tenantRules:async()=>[],runtimeReserve:async()=>true,tenantKnowledge:async()=>'',
  runtimeChat:async(id,contact)=>[...rows.values()].filter(r=>r.contact===contact),
  runtimeMessage:async(id,contact,external,direction,body,live,origin)=>{
   const existing=rows.get(external);
   if(existing){if(origin)existing.origin=origin;return false}
   rows.set(external,{id:++seq,contact,external_id:external,direction,body,origin:origin||null,
    created_at:new Date().toISOString()});return true},
  runtimeReplyResult:async(id,external,status)=>{rows.get(external).reply_status=status},
  ...(candidates?{runtimeResumeCandidates:async()=>{
    const next=candidateQueue;candidateQueue=[];return next||[];
  }}:{})
 };
 const studio=createStudio({env:{AI_GATEWAY_URL:'https://example.com/v1',AI_GATEWAY_KEY:'test',AI_MODEL:'model'},
  request:async()=>{aiCalls++;return new Response(JSON.stringify({choices:[{message:{content:answer}}]}))}});
 const bot=createMultiBot({db,key:'a'.repeat(64),sharedAI:studio,
  load:async()=>({BufferJSON:{replacer:(k,v)=>v,reviver:(k,v)=>v},initAuthCreds:()=>({}),makeWASocket:()=>socket}),
  onMessage:(id,event,message)=>events.push([event,message])});
 const waitFor=async(fn)=>{for(let i=0;i<200&&!fn();i++)await new Promise(setImmediate);assert.ok(fn())};
 const incoming=(id,body,contact=lid,alt=pn)=>ev.emit('messages.upsert',{type:'notify',messages:[
  {key:{remoteJid:contact,...(alt?{remoteJidAlt:alt}:{}),id},pushName:'María',message:{conversation:body}}]});
 const seed=(contact,external,direction,body,reply_status=null,origin=null)=>{
  rows.set(external,{id:++seq,contact,external_id:external,direction,body,reply_status,origin,
   created_at:new Date().toISOString()});
 };
 return {bot,rows,sent,events,manual,cfg,ev,incoming,seed,waitFor,
  aiCalls:()=>aiCalls,setAnswer:v=>{answer=v},
  start:async()=>{await bot.tick();ev.emit('connection.update',{connection:'open'})}};
}

test('pending batch: trailing suppressed incoming only, never answered/in-flight/history',()=>{
 const row=(id,direction,reply_status,body='hola')=>({id,direction,reply_status,body,external_id:'m'+id});
 assert.deepEqual(selectPendingBatch([row(1,'out',null),row(2,'in','manual')]).map(r=>r.id),[2]);
 assert.deepEqual(selectPendingBatch([row(1,'in','manual'),row(2,'out',null)]),[],
  'human/bot already replied: nothing pending');
 assert.deepEqual(selectPendingBatch([row(1,'in','sent')]),[]);
 assert.deepEqual(selectPendingBatch([row(1,'in','queued')]),[]);
 assert.deepEqual(selectPendingBatch([row(1,'in','history')]),[]);
 assert.deepEqual(selectPendingBatch([row(1,'in','opted_out')]),[]);
 assert.deepEqual(selectPendingBatch([row(1,'in','manual','[Audio]')]),[],
  'bare media placeholder has no text to answer');
 assert.deepEqual(
  selectPendingBatch([{...row(1,'in','manual','[Audio]'),interpretation:'quiero una TV'}]).map(r=>r.id),[1],
  'audio transcript is answerable pending text');
 assert.deepEqual(selectPendingBatch([row(1,'in','error:RESUME_FAILED')]),[],
  'errors are not auto-retried');
 assert.deepEqual(selectPendingBatch([row(1,'in','error:RESUME_FAILED')],{includeErrors:true}).map(r=>r.id),[1],
  'explicit reactivation may retry an errored pending');
 const now=Date.parse('2026-12-19T12:00:00Z');
 const batch=[{...row(1,'in','manual'),created_at:new Date(now-AI_REACTIVATION_TIMEOUT_MS-1000).toISOString()}];
 assert.equal(autoResumeDue(batch,{now}),true,'>10 min without reply auto-reactivates');
 assert.equal(autoResumeDue([{...batch[0],created_at:new Date(now-60000).toISOString()}],{now}),false);
 assert.equal(autoResumeDue([{...batch[0],created_at:new Date(now-60000).toISOString()}],
  {now,pauseExpired:true}),true,'expired timed pause reactivates at any age');
 assert.equal(autoResumeDue([{...batch[0],created_at:new Date(now-48*3600*1000).toISOString()}],{now}),false,
  'auto scan never blasts stale chats');
});

test('pause -> reactivate by phone answers LID pending once, same area, agent named',async()=>{
 const h=harness({aiAnswer:'Eso corresponde al sector de Bazar.'});
 await h.start();
 h.manual.add(pn);h.manual.add(lid);
 h.incoming('in1','quiero el precio de un producto de bazar');
 await h.waitFor(()=>h.rows.get('in1')?.reply_status==='manual');
 assert.equal(h.sent.length,0);
 assert.equal(h.aiCalls(),0);

 // Agent reactivates from the CRM by phone; chat lives under the LID.
 const resumed=await h.bot.resumeConversation(1,pn,{reason:'manual'});
 assert.equal(resumed.status,'answered');
 assert.equal(resumed.answered,true);
 assert.deepEqual(resumed.pending_message_ids,['in1']);
 assert.deepEqual(resumed.routing,{area:'Bazar',confidence:0.95,agent_name:'Ana',agent_id:'42'});
 assert.equal(h.aiCalls(),1);
 assert.equal(h.sent.length,1);
 assert.equal(h.sent[0].contact,lid,'answer goes to the stored chat identity');
 assert.match(h.sent[0].message.text,/Te derivo con Ana, de Bazar, que continúa tu atención\./);
 assert.equal(h.rows.get('in1').reply_status,'sent');
 assert.equal(h.manual.size,0,'pause cleared under both identities');
 const botEvent=h.events.find(([e,m])=>e==='message.sent'&&m.origin==='bot')[1];
 assert.deepEqual(botEvent.routing,resumed.routing);
 assert.equal(botEvent.phone,'59894920949');assert.equal(botEvent.lid,lid);

 // Idempotent: reactivating again (CRM retry / timer) sends nothing more.
 const again=await h.bot.resumeConversation(1,lid,{reason:'timeout_10min'});
 assert.equal(again.status,'no_pending');
 assert.equal(again.answered,false);
 assert.equal(h.aiCalls(),1);
 assert.equal(h.sent.length,1);
});

test('concurrent reactivation by phone and LID answers exactly once',async()=>{
 const h=harness();
 await h.start();
 h.manual.add(pn);h.manual.add(lid);
 h.incoming('in1','¿siguen ahí?');
 await h.waitFor(()=>h.rows.get('in1')?.reply_status==='manual');
 const [a,b]=await Promise.all([
  h.bot.resumeConversation(1,pn,{reason:'manual'}),
  h.bot.resumeConversation(1,lid,{reason:'timeout_10min'})
 ]);
 assert.equal([a,b].filter(x=>x.answered).length>=1,true);
 assert.equal(h.sent.length,1,'one WhatsApp answer, never two');
 assert.equal(h.aiCalls(),1);
});

test('reactivate without pending sends nothing (already answered / empty)',async()=>{
 const h=harness();
 await h.start();
 assert.equal((await h.bot.resumeConversation(1,pn,{reason:'manual'})).status,'no_pending');
 h.seed(lid,'in1','in','hola','manual');
 h.seed(lid,'out1','out','Te atiendo yo',null,'human');
 const resumed=await h.bot.resumeConversation(1,pn,{reason:'manual'});
 assert.equal(resumed.status,'no_pending','human already answered the pending');
 assert.equal(h.sent.length,0);
 assert.equal(h.aiCalls(),0);
});

test('after reactivation transfer to another active area names its agent; invented area never routes',async()=>{
 const h=harness({aiAnswer:'Eso lo ve el área de Electrónicos.'});
 await h.start();
 const other='59811111111@s.whatsapp.net';
 h.manual.add(other);
 h.seed(other,'in-tv','in','quiero una TV, ¿precio?','manual');
 const tv=await h.bot.resumeConversation(1,other,{reason:'manual'});
 assert.equal(tv.status,'answered');
 assert.deepEqual(tv.routing,{area:'Electrónicos',confidence:0.95,agent_name:'Luis',agent_id:'7'});
 assert.match(h.sent.at(-1).message.text,/Te derivo con Luis, de Electrónicos/);

 // Area never created for this company (Barão cosméticos case): the
 // routing hint travels for the CRM to reject (#48: a stale/empty synced
 // list must not kill assignment), the reply never names it, and the
 // generic team transfer is confirmed instead. (This expectation was
 // routing:null before #48 and already failed on main b550076.)
 h.setAnswer('Claro, eso corresponde al sector de cosméticos. Te derivo al sector de cosméticos.');
 const third='59822222222@s.whatsapp.net';
 h.manual.add(third);
 h.seed(third,'in-cos','in','quiero un labial','manual');
 const cos=await h.bot.resumeConversation(1,third,{reason:'timeout_10min'});
 assert.equal(cos.status,'answered');
 assert.deepEqual(cos.routing,{area:'Cosméticos',confidence:0.88});
 assert.doesNotMatch(h.sent.at(-1).message.text,/cosméticos/i);
 assert.match(h.sent.at(-1).message.text,/Te derivo con nuestro equipo/);
});

test('engine tick auto-reactivates >10min pending and clears pause both identities',async()=>{
 const h=harness({candidates:[{contact:lid,reason:'timeout_10min'}]});
 await h.start();
 h.manual.add(pn);h.manual.add(lid);
 h.seed(lid,'in-old','in','¿me confirman el precio?','manual');
 await h.bot.tick();
 await h.waitFor(()=>h.rows.get('in-old')?.reply_status==='sent');
 assert.equal(h.sent.length,1);
 assert.equal(h.sent[0].contact,lid);
 assert.equal(h.manual.size,0);
 // Next tick has no candidates left: still exactly one answer.
 await h.bot.tick();
 assert.equal(h.sent.length,1);
});

test('panel setManual(auto) reactivates and answers pending',async()=>{
 const h=harness();
 await h.start();
 h.manual.add(pn);h.manual.add(lid);
 h.seed(lid,'in1','in','hola, ¿precio?','manual');
 const result=await h.bot.setManual(1,lid,false);
 assert.equal(result.status,'queued');
 await h.waitFor(()=>h.rows.get('in1')?.reply_status==='sent');
 assert.equal(h.sent.length,1);
});

test('API: PATCH resume and POST ai/resume queue pending reply idempotently; opt-out and validation',async t=>{
 const globalToken='a'.repeat(64),readToken='b'.repeat(64);
 const hash=v=>createHash('sha256').update(v).digest('hex');
 const config=[
  {id:'global',token_hash:hash(globalToken),scopes:managementScopes},
  {id:'reader',token_hash:hash(readToken),scopes:['messages:read']}
 ];
 const aiStates=new Map(),resumeCalls=[];
 const store={
  bot:(id,scope)=>id==='10'&&(scope===null||scope==='1')
   ?{id:'10',company_id:'1',local_runtime:true,allowed:true}:null,
  audit:()=>{},
  getConversationAi:(id,scope,phone)=>{
   const st=aiStates.get(phone)||{ai_enabled:true,paused_until:null};
   return {instance_id:id,contact:phone,phone,jid:phone+'@s.whatsapp.net',lid:'123456@lid',
    contact_name:'María',ai_enabled:st.ai_enabled,manual:!st.ai_enabled,
    paused_until:st.ai_enabled?null:st.paused_until,global_ai_enabled:true,
    effective_ai_enabled:st.ai_enabled,updated_at:null};
  },
  setConversationAi:(id,scope,phone,fields)=>{
   if(id!=='10'||(scope!==null&&scope!=='1'))throw missing();
   aiStates.set(phone,fields);
   return store.getConversationAi(id,scope,phone);
  }
 };
 let resumeResult={status:'queued',answered:false,reason:'timeout_10min',pending_message_ids:['in1']};
 const runtime={ready:()=>true,view:()=>({status:'connected',qr:null,configured:true}),
  resumeConversation:async(id,contact,opts)=>{resumeCalls.push([id,contact,opts]);return resumeResult}};
 const api=createManagementApi({env:{SAAS_ADMIN_ENABLED:'true',
  SAAS_MANAGEMENT_API_KEYS:JSON.stringify(config)},ready:()=>true,getStore:()=>store,runtime});
 const server=createServer(async(req,res)=>{
  if(!await api.handle(req,res,new URL(req.url,'http://localhost').pathname)){res.writeHead(418);res.end()}
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections()}));
 const call=async(path,{method='GET',token=globalToken,body}={})=>{
  const r=await fetch('http://127.0.0.1:'+server.address().port+path,
   {method,headers:{Authorization:'Bearer '+token,
    ...(body!==undefined?{'Content-Type':'application/json'}:{})},
    ...(body===undefined?{}:{body:JSON.stringify(body)})});
  return {status:r.status,body:await r.json()};
 };
 const base='/api/v1/admin/instances/10/conversations/59894920949/ai';

 // CRM 10-minute timer: POST resume with reason, pending queued.
 const resumed=await call(base+'/resume',{method:'POST',body:{reason:'timeout_10min'}});
 assert.equal(resumed.status,200);
 assert.equal(resumed.body.data.ai_enabled,true);
 assert.deepEqual(resumed.body.data.pending_reply,resumeResult);
 assert.deepEqual(resumeCalls.at(-1),
  ['10','59894920949@s.whatsapp.net',{reason:'timeout_10min',wait:false}]);

 // Retry is safe: engine reports no_pending, still 200, no duplicate send
 // (claim lives in the engine/DB; here we pin the API contract).
 resumeResult={status:'no_pending',answered:false,reason:'timeout_10min'};
 const retry=await call(base+'/resume',{method:'POST',body:{reason:'timeout_10min'}});
 assert.equal(retry.status,200);
 assert.equal(retry.body.data.pending_reply.status,'no_pending');

 // Empty body = manual reactivation.
 resumeResult={status:'queued',answered:false,reason:'manual'};
 const manual=await call(base+'/resume',{method:'POST'});
 assert.equal(manual.status,200,JSON.stringify(manual.body));
 assert.equal(resumeCalls.at(-1)[2].reason,'manual');

 // PATCH ai_enabled:true also answers pending by default.
 const patched=await call(base,{method:'PATCH',body:{ai_enabled:true,reason:'manual'}});
 assert.equal(patched.status,200);
 assert.equal(patched.body.data.pending_reply.status,'queued');

 // answer_pending:false = flag only, engine not called, no pending_reply.
 const before=resumeCalls.length;
 const flagOnly=await call(base,{method:'PATCH',body:{ai_enabled:true,answer_pending:false}});
 assert.equal(flagOnly.status,200);
 assert.equal('pending_reply' in flagOnly.body.data,false);
 assert.equal(resumeCalls.length,before);

 // Pausing never triggers a pending reply.
 const paused=await call(base,{method:'PATCH',body:{ai_enabled:false}});
 assert.equal(paused.status,200);
 assert.equal('pending_reply' in paused.body.data,false);
 assert.equal(resumeCalls.length,before);

 // Validation + scopes.
 assert.equal((await call(base+'/resume',{method:'POST',body:{reason:'inventado'}})).status,400);
 assert.equal((await call(base,{method:'PATCH',body:{ai_enabled:false,reason:'manual'}})).status,400);
 assert.equal((await call(base,{method:'PATCH',body:{ai_enabled:true,answer_pending:'sí'}})).status,400);
 assert.equal((await call(base+'/resume',{method:'POST',token:readToken,body:{}})).status,403);
});

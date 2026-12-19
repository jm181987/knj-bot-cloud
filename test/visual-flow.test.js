import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {defaultFlow,normalizeFlow,evaluateFlow,flowWriteInput} from '../src/visual-flow.js';
import {tenantTextReply} from '../src/tenant-reply.js';
import {createAdmin} from '../src/admin.js';
import {hashPassword} from '../src/access.js';

test('graph evaluates exact, contains, starts, CRM stage and fallback with deterministic trace',()=>{
 const g=defaultFlow();
 assert.deepEqual(evaluateFlow(g,{body:'¿Cuál es el PRECIO?'}),{source:'flow',answer:g.nodes[2].text,path:['start','condition','reply']});
 assert.deepEqual(evaluateFlow(g,{body:'hola'}),{source:'fallback',path:['start','condition','fallback']});
 for(const mode of ['exact','starts','stage']){
  g.nodes[1].mode=mode;g.nodes[1].value=mode==='stage'?'negociacion':'sí';
  assert.equal(evaluateFlow(g,{body:mode==='starts'?' SÍ por favor':' SÍ ',stage:'negociacion'}).source,'flow');
  assert.equal(evaluateFlow(g,{body:'tal vez',stage:'nuevo'}).source,'fallback');
 }
});
test('draft may be incomplete, publishing requires complete reachable acyclic bounded graph',()=>{
 const g=defaultFlow();g.nodes[1].yes=null;g.nodes[2].text='';
 assert.doesNotThrow(()=>normalizeFlow(g));assert.throws(()=>normalizeFlow(g,{publish:true}),{code:'FLOW_INVALID'});
 const cycle=defaultFlow();cycle.nodes[1].no='condition';assert.throws(()=>normalizeFlow(cycle),/circulares/);
 const bad=defaultFlow();bad.nodes[0].next='missing';assert.throws(()=>normalizeFlow(bad),/inexistente/);
 const orphan=defaultFlow();orphan.nodes.push({id:'unused',type:'fallback',x:20,y:20});assert.throws(()=>normalizeFlow(orphan,{publish:true}),/todos los nodos/);
 const duplicate=defaultFlow();duplicate.nodes.push({...duplicate.nodes[1]});assert.throws(()=>normalizeFlow(duplicate),/duplicado/);
 const invalid=defaultFlow();invalid.nodes[1].x=Infinity;assert.throws(()=>normalizeFlow(invalid),/Posición/);
 const malicious=defaultFlow();malicious.nodes[1].execute='arbitrary';assert.equal(normalizeFlow(malicious).nodes[1].execute,undefined);
 assert.throws(()=>normalizeFlow(' '.repeat(12001)),/12 KB/);
 assert.throws(()=>flowWriteInput(new URLSearchParams({action:'publish',revision:'-1',graph:JSON.stringify(defaultFlow())})),/Revisión/);
});
test('flow takes precedence over rules and AI, preserves quota and falls back to the current engine',async()=>{
 const counts={reserve:0,rules:0,ai:0};let allowed=true;
 const db={runtimeReserve:async id=>{assert.equal(id,'7');counts.reserve++;return allowed},tenantRules:async()=>{counts.rules++;return [{keyword:'hola',answer:'Regla',match:'exact',enabled:true}]},tenantKnowledge:async()=>'',visualFlowContactStage:async(id,contact)=>{assert.equal(id,'7');assert.equal(contact,'123@lid');return 'ganado'}};
 const studio={view:()=>({enabled:true,hasKey:true}),replyFor:async()=>{counts.ai++;return 'IA'}};
 const cfg={visual_flow:defaultFlow()};const base={db,id:'7',cfg,studio,contact:'123@lid'};
 assert.equal((await tenantTextReply({...base,body:'precio'})).source,'flow');assert.deepEqual(counts,{reserve:1,rules:0,ai:0});
 assert.equal((await tenantTextReply({...base,body:'hola'})).answer,'Regla');
 assert.equal((await tenantTextReply({...base,body:'otro'})).answer,'IA');
 cfg.visual_flow.nodes[1].mode='stage';cfg.visual_flow.nodes[1].value='ganado';
 assert.equal((await tenantTextReply({...base,body:'no importa',studio:null})).source,'flow');
 allowed=false;assert.deepEqual(await tenantTextReply({...base,body:'precio'}),{status:'quota'});
 assert.equal(counts.ai,1);
});
test('real editor routes enforce tenant isolation, role, subscription, CSRF and draft/publish conflict',async t=>{
 const adminEmail='root@example.invalid',password='local-admin-password',customerPassword='local-customer-password',owner='owner@example.invalid',agent='agent@example.invalid',inactive='inactive@example.invalid';
 const hash=await hashPassword(customerPassword);
 const rows=[{id:'7',bot_id:'7',name:'Bot A <script>',company_name:'Empresa A',local_runtime:true,allowed:true,role:'owner',revision:'1',enabled:true},{id:'8',bot_id:'8',name:'Bot B',company_name:'Empresa B',local_runtime:true,allowed:true,role:'owner',revision:'1',enabled:true}];
 const roleFor=email=>email===agent?'agent':'owner',rowFor=email=>({...rows[0],role:roleFor(email),allowed:email!==inactive});
 const commercial={ready:()=>true,managedBots:async()=>rows,portalCandidates:async email=>[owner,agent,inactive].includes(email)?[{...rowFor(email),password_hash:hash,email}]:[],portalBots:async email=>[rowFor(email)]};
 const states=new Map(rows.map(r=>[r.id,{...r,draft:null,published:null,revision:0}]));
 const calls=[],designs=[],contexts=[];
 const studio={view:()=>({enabled:true,hasKey:true}),designFlow:async(id,input,context)=>{designs.push({id,input,context});return defaultFlow()}};
 const multibot={tenant:async(method,id,...args)=>{
  if(method==='brandVersions')return {};
  if(method==='visualFlowState')return states.get(id);
  if(method==='visualFlowContext'){contexts.push(id);return {prompt:'Prompt privado de '+id,knowledge:'Conocimiento de '+id}}
  assert.equal(method,'visualFlowWrite');const [input,actor]=args,s=states.get(id);
  if(input.revision!==s.revision)return undefined;
  calls.push({id,input,actor});
  if(input.action!=='pause')s.draft=input.graph;if(input.action==='publish')s.published=input.graph;if(input.action==='pause')s.published=null;
  s.revision++;return {draft:s.draft,published:s.published,revision:s.revision};
 }};
 const admin=createAdmin({db:{},env:{SAAS_ADMIN_ENABLED:'true',ADMIN_EMAIL:adminEmail,ADMIN_PASSWORD:password},commercial,multibot,studio});
 const server=createServer(async(req,res)=>{if(!await admin(req,res)){res.writeHead(404);res.end()}});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections()}));
 const url='http://127.0.0.1:'+server.address().port;
 const call=(path,cookie,body,headers={})=>fetch(url+path,{redirect:'manual',method:body?'POST':'GET',headers:{...(cookie?{Cookie:cookie}:{}),...headers},...(body?{body:new URLSearchParams(body)}:{})});
 async function login(email,pw){return (await call('/login',null,{email,password:pw})).headers.get('set-cookie').split(';')[0]}
 const adminCookie=await login(adminEmail,password),ownerCookie=await login(owner,customerPassword),agentCookie=await login(agent,customerPassword),inactiveCookie=await login(inactive,customerPassword);
 const path='/visual-flows?bot=7';
 const central=await call('/visual-flows',adminCookie);assert.match(await central.text(),/Bot B/);
 const page=await call(path,ownerCookie),markup=await page.text();assert.match(markup,/Bot A &lt;script&gt;/);assert.doesNotMatch(markup,/Bot A <script>/);
 const csrf=markup.match(/id="vf-csrf" type="hidden" value="([a-f0-9]{64})"/)[1];
 const input={action:'publish',revision:'0',graph:JSON.stringify(defaultFlow()),csrf};
 assert.equal((await call('/visual-flows?bot=8',ownerCookie,input)).status,403);
 assert.equal((await call(path,agentCookie)).status,403);
 assert.equal((await call(path,ownerCookie,{...input,csrf:'wrong'})).status,403);
 assert.equal((await call(path,ownerCookie,input,{'Sec-Fetch-Site':'cross-site'})).status,403);
 const inactivePage=await call(path,inactiveCookie),inactiveCsrf=(await inactivePage.text()).match(/id="vf-csrf" type="hidden" value="([a-f0-9]{64})"/)[1];
 assert.equal((await call(path,inactiveCookie,{...input,csrf:inactiveCsrf})).status,403);
 assert.match(markup,/Diseñar con IA/);
 const design={...input,action:'design',mode:'new',instruction:'Diseña el flujo',context:'no'};
 assert.equal((await call('/visual-flows?bot=8',ownerCookie,design)).status,403);
 assert.equal((await call(path,agentCookie,design)).status,403);
 assert.equal((await call(path,inactiveCookie,{...design,csrf:inactiveCsrf})).status,403);
 assert.equal((await call(path,ownerCookie,{...design,csrf:'wrong'})).status,403);
 assert.equal((await call(path,ownerCookie,design,{'Sec-Fetch-Site':'cross-site'})).status,403);
 assert.equal(designs.length,0);
 const proposed=await call(path,ownerCookie,design);assert.equal(proposed.status,200);assert.deepEqual((await proposed.json()).graph,defaultFlow());assert.equal(designs.length,1);assert.deepEqual(designs[0].context,{});assert.equal(contexts.length,0);
 const revised=await call(path,ownerCookie,{...design,mode:'improve',context:'yes'});assert.equal(revised.status,200);assert.deepEqual(designs[1].input.graph,defaultFlow());assert.deepEqual(contexts,['7']);assert.match(designs[1].context.prompt,/7/);
 assert.equal(states.get('7').draft,null);assert.equal(states.get('7').published,null);assert.equal(states.get('7').revision,0);assert.equal(calls.length,0);
 const preview=await call(path,ownerCookie,{...input,action:'test',message:'precio',stage:'nuevo'});assert.equal((await preview.json()).source,'flow');assert.equal(calls.length,0);
 assert.equal((await call(path,ownerCookie,{...input,action:'save'})).status,200);assert.equal(states.get('7').published,null);
 assert.equal((await call(path,ownerCookie,input)).status,409);
 assert.equal((await call(path,ownerCookie,{...input,revision:'1'})).status,200);
 assert.ok(states.get('7').published);assert.equal(states.get('8').published,null);
 assert.equal((await call(path,ownerCookie,{...input,action:'pause',revision:'2'})).status,200);
 assert.equal(states.get('7').published,null);assert.ok(states.get('7').draft);
 assert.equal(calls.length,3);
});

test('live WhatsApp text executes the published graph once, records source and respects manual and disabled states',async()=>{
 const {EventEmitter}=await import('node:events'),{createMultiBot}=await import('../src/multibot.js');
 const ev=new EventEmitter(),rows=new Map(),sent=[];let manual=false,quota=0;
 const cfg={id:1,name:'Bot',prompt:'existing prompt',ai_enabled:true,visual_flow:defaultFlow()};
 const socket={ev,end(){},sendPresenceUpdate:async()=>{},sendMessage:async(c,m)=>{sent.push({c,m});return {key:{id:'out'+sent.length}}}};
 const db={runtimeWanted:async()=>[{id:1}],runtimeSecret:async()=>null,runtimeSecrets:async()=>{},runtimeStatus:async()=>{},tenantNameSave:async()=>{},runtimeConfig:async()=>cfg,runtimeAllowed:async()=>true,runtimeManual:async()=>manual,tenantRules:async()=>[{keyword:'hola',answer:'Regla habitual',enabled:true,match:'exact'}],runtimeReserve:async()=>{quota++;return true},runtimeChat:async()=>[...rows.values()],runtimeMessage:async(id,c,external,direction,body)=>{if(rows.has(external))return false;rows.set(external,{contact:c,external_id:external,direction,body});return true},runtimeReplyResult:async(id,external,status,source)=>Object.assign(rows.get(external),{status,source})};
 const bot=createMultiBot({db,key:'a'.repeat(64),load:async()=>({BufferJSON:{replacer:(k,v)=>v,reviver:(k,v)=>v},initAuthCreds:()=>({}),makeWASocket:()=>socket})});
 await bot.tick();ev.emit('connection.update',{connection:'open'});
 const send=(id,body)=>{const m={key:{remoteJid:'123@lid',id},message:{conversation:body}};ev.emit('messages.upsert',{type:'notify',messages:[m,m]})};
 const wait=async(id,status)=>{for(let n=0;n<160&&rows.get(id)?.status!==status;n++)await new Promise(r=>setTimeout(r,25));assert.equal(rows.get(id)?.status,status)}; // sends are paced 1/s per instance
 send('flow1','precio');await wait('flow1','sent');assert.equal(rows.get('flow1').source,'flow');assert.equal(sent[0].m.text,'Asistente virtual:\n'+cfg.visual_flow.nodes[2].text);
 send('rule1','hola');await wait('rule1','sent');assert.equal(rows.get('rule1').source,'rule');
 manual=true;send('manual','precio');await wait('manual','manual');manual=false;
 cfg.ai_enabled=false;send('disabled','precio');await wait('disabled','bot_disabled');
 assert.equal(sent.length,2);assert.equal(quota,2);
});

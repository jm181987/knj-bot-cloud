import {defaults as agendaDefaults} from '../src/booking.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {createServer} from 'node:http';
import {workspaceView,accessModule,taskInput} from '../src/tenant-workspace.js';
import {workspaceToday} from '../src/workspace-panels.js';
import {createAdmin} from '../src/admin.js';
import {hashPassword} from '../src/access.js';

const base={bot:'7',role:'owner',csrf:'x&y',now:new Date('2026-12-16T15:00:00Z')};
const tasks=[{id:'1',title:'Seguimiento <urgente>',contact:'123@lid',due:'2026-12-15',done:false},{id:'2',title:'Llamada',contact:'',due:'2026-12-16',done:false},{id:'3',title:'Propuesta',contact:'',due:'2026-12-20',done:false},{id:'4',title:'Finalizada',contact:'',due:'2026-12-12',done:true}];
const contact={contact:'123@lid',name:'María',body:'Hola',direction:'in',created_at:new Date('2026-12-15T15:00:00Z')};
const render=(mod,data,extra={})=>workspaceView({...base,mod,data,...extra});

test('dashboard uses real counts and recent authorized records, with role-specific links',()=>{
 const stats={company_name:'Empresa',name:'Bot',runtime_status:'connected',plan:'Pro',contacts:'8',incoming:'30',outgoing:'20',tasks:'3'};
 const extras={recent:[contact],tasks};
 const owner=render('dashboard',stats,{extras});assert.match(owner,/WhatsApp: Conectado/);assert.match(owner,/60 por ciento recibidos y 40 por ciento enviados/);
 assert.match(owner,/María/);assert.match(owner,/Seguimiento &lt;urgente&gt;/);assert.match(owner,/customer-bot\?bot=7/);
 assert.doesNotMatch(render('dashboard',stats,{role:'viewer',extras}),/customer-bot\?bot=7/);
 assert.match(render('dashboard',stats),/Agenda no disponible/);assert.match(render('dashboard',stats),/Historial no disponible/);
 assert.doesNotMatch(render('dashboard',{...stats,incoming:'0',outgoing:'0'}),/NaN|Infinity/);
});
test('agenda has meaningful dates, status filters, named contacts and protected task actions',()=>{
 const html=render('tasks',tasks,{extras:{contacts:[contact]}});assert.match(html,/data-ws-status="overdue open"/);assert.match(html,/data-ws-status="today open"/);assert.match(html,/data-ws-status="pending open"/);assert.match(html,/data-ws-status="done"/);assert.match(html,/data-ws-create/);assert.match(html,/option value="123@lid" label="María"/);assert.match(html,/customer-inbox\?bot=7&amp;contact=123%40lid/);assert.match(html,/name="action" value="done"/);assert.match(html,/name="action" value="reopen"/);assert.match(html,/name="csrf" value="x&amp;y"/);
 assert.doesNotMatch(render('tasks',tasks,{role:'viewer'}),/name="action"|Nueva tarea|name="csrf"/);
 assert.doesNotMatch(render('tasks',tasks,{role:'agent',allowed:false}),/name="action"|Nueva tarea/);
 assert.match(render('tasks',tasks,{role:'agent'}),/Crear tarea/);
 assert.equal(workspaceToday(new Date('2026-12-16T01:00:00Z')),'2026-12-15');
 assert.equal(taskInput(new URLSearchParams({title:'Tarea',due:'2026-12-16',contact:'123@lid'})).contact,'123@lid');
});
test('knowledge and simulator preserve escaped drafts, limits and explicit non-WhatsApp behavior',()=>{
 const k=render('knowledge','<script>secret</script>',{draft:{knowledge:'<textarea>draft</textarea>'}});
 assert.match(k,/maxlength="12000" data-ws-counter="knowledge"/);assert.match(k,/&lt;textarea&gt;draft&lt;\/textarea&gt;/);assert.doesNotMatch(k,/<script>secret|<textarea>draft/);assert.match(k,/data-ws-template/);
 assert.doesNotMatch(render('knowledge','Private',{allowed:false}),/name="action"|data-ws-template/);
 const sim=render('simulator',{message:'Hola <x>',answer:'Respuesta <script>test</script>'});
 assert.match(sim,/ws-sim-user/);assert.match(sim,/ws-sim-bot/);assert.match(sim,/No se envía ningún mensaje a WhatsApp/);assert.match(sim,/cuota del bot/);assert.match(sim,/&lt;script&gt;test&lt;\/script&gt;/);
 assert.doesNotMatch(render('simulator',{}, {allowed:false}),/name="action"/);
});
test('rules show priority and readable conditions with real actions and destructive confirmation',()=>{
 const rows=[{id:'1',keyword:'Precio',answer:'<img onerror=bad>',match:'exact',priority:5,enabled:true},{id:'2',keyword:'Pago',answer:'Gracias',match:'starts',priority:10,enabled:false}];
 const h=render('rules',rows);assert.match(h,/Coincidencia exacta/);assert.match(h,/Comienza con la frase/);assert.match(h,/Prioridad 5/);assert.match(h,/data-ws-status="active"/);assert.match(h,/data-ws-status="paused"/);assert.match(h,/name="action" value="pause"/);assert.match(h,/name="action" value="enable"/);assert.match(h,/data-ws-confirm="¿Eliminar/);assert.match(h,/&lt;img onerror=bad&gt;/);assert.doesNotMatch(h,/<img onerror=bad>/);assert.doesNotMatch(render('rules',rows,{allowed:false}),/name="action"/);
});
test('team, plan and audit use readable statuses without exposing passwords or invented metrics',()=>{
 const users=[{email:'owner@example.com',role:'owner',enabled:true,password_hash:'secret-hash'},{email:'agent@example.com',role:'agent',enabled:true,password_hash:'secret-hash'},{email:'reader@example.com',role:'viewer',enabled:false}];
 const team=render('team',users,{extras:{subscription:{user_limit:4}}});assert.match(team,/Titular protegido/);assert.match(team,/Límite: 4/);assert.match(team,/data-ws-role="viewer"/);assert.match(team,/name="previous" value="agent@example.com"/);assert.doesNotMatch(team,/name="previous" value="owner@example.com"|secret-hash/);assert.doesNotMatch(render('team',users,{allowed:false}),/name="action"/);
 const plan=render('subscription',{plan:'Pro',company_status:'active',expires:'2027-01-01',used:'95',reply_limit:100,user_limit:4});
 assert.match(plan,/95%/);assert.match(plan,/Consumo crítico/);assert.match(plan,/value="95"/);assert.match(render('subscription',{used:100,reply_limit:100}),/Respuestas automáticas pausadas/);
 const audit=render('audit',[{actor:'agent@example.com',action:'rules:delete',created_at:'2026-12-16T15:00:00Z'},{actor:'x',action:'<x>',created_at:'invalid'}]);
 assert.match(audit,/Regla eliminada/);assert.match(audit,/data-ws-module="rules"/);assert.match(audit,/&lt;x&gt;/);assert.match(audit,/Hasta 200 registros/);assert.doesNotMatch(audit,/Invalid Date|<x>/);
});
test('filter UI handles accents, compound status, clear, mobile create forms and confirmations',()=>{
 const el=(extra={})=>({value:'',hidden:false,dataset:{},events:{},addEventListener(k,fn){this.events[k]=fn},focus(){},...extra});
 const search=el(),filter=el({dataset:{wsFilter:'status'}}),count=el(),clear=el(),empty=el();
 const row=(name,status)=>el({dataset:{wsText:name},getAttribute:()=>status});const rows=[row('María urgente','overdue open'),row('Propuesta','done')];
 const dir=el({querySelector:s=>({'[data-ws-search]':search,'[data-ws-count]':count,'[data-ws-empty]':empty,'[data-ws-clear]':clear})[s],querySelectorAll:s=>s==='[data-ws-filter]'?[filter]:rows});
 const details={open:true},root=el({clientWidth:400,classList:{add(){}},querySelectorAll:s=>s==='[data-ws-directory]'?[dir]:s.startsWith('[data-ws-create]')?[details]:[],querySelector:()=>null});
 let confirmed=false;
 runInNewContext(readFileSync(new URL('../src/workspace-panels-ui.js',import.meta.url),'utf8'),{document:{querySelectorAll:()=>[root]},window:{addEventListener(){},confirm:()=>confirmed}});
 assert.equal(details.open,false);search.value='MARIA';search.events.input();assert.equal(rows[0].hidden,false);assert.equal(rows[1].hidden,true);filter.value='done';filter.events.change();assert.equal(empty.hidden,false);clear.events.click();assert.equal(count.textContent,'2 de 2 resultados');assert.equal(rows[1].hidden,false);
 const form={matches:()=>true,dataset:{wsConfirm:'¿Eliminar?'},setAttribute(){},classList:{contains:()=>false}},event={target:form,preventDefault(){this.prevented=true}};
 root.events.submit(event);assert.equal(event.prevented,true);assert.equal(form.dataset.wsSubmitting,undefined);
 confirmed=true;root.events.submit({target:form,preventDefault(){assert.fail('unexpected reject')}});assert.equal(form.dataset.wsSubmitting,'true');
});
test('real portal workspace route retains scoped mutations, subscription, role and CSRF checks',async()=>{
 const hash=await hashPassword('password-test-12345');let role='owner',allowed=true;const calls=[];
 const row=()=>({bot_id:'7',revision:'1',enabled:true,password_hash:hash,role,local_runtime:true,allowed});
 const datasets={agenda:{config:{...agendaDefaults,enabled:true},rows:[]},tenantStats:{company_name:'Empresa',name:'Bot',runtime_status:'connected',plan:'Pro',contacts:1,incoming:2,outgoing:1,tasks:1},runtimeChats:[contact],tenantTasks:tasks,tenantKnowledge:'Conocimiento',tenantRules:[],centralAccounts:[],tenantSubscription:{plan:'Pro',reply_limit:100,user_limit:2,used:1},tenantAudit:[],brandVersions:{}};
 const admin=createAdmin({db:{},env:{ADMIN_EMAIL:'admin@example.invalid',ADMIN_PASSWORD:'long-admin-password-123',SAAS_ADMIN_ENABLED:'true'},commercial:{ready:()=>true,portalCandidates:async()=>[row()],portalBots:async()=>[row()]},multibot:{ready:()=>true,tenant:async(method,...args)=>{calls.push([method,...args]);return datasets[method]},simulate:async()=>{throw Error('unavailable')}}});
 const server=createServer((req,res)=>admin(req,res).catch(e=>{res.writeHead(500);res.end(String(e))}));await new Promise(r=>server.listen(0,'127.0.0.1',r));
 try{
  const base='http://127.0.0.1:'+server.address().port,login=await fetch(base+'/login',{method:'POST',body:new URLSearchParams({email:'owner@example.invalid',password:'password-test-12345'}),redirect:'manual'});
  assert.equal(login.status,303);const cookie=login.headers.get('set-cookie').split(';')[0],url=base+'/customer-workspace?bot=7&module=';
  const get=mod=>fetch(url+mod,{headers:{cookie},redirect:'manual'});
  for(const mod of ['dashboard','tasks','knowledge','rules','simulator','team','subscription','audit']){const page=await get(mod);assert.equal(page.status,200,mod);assert.match(await page.text(),/workspace-panels\.js/)}
  const page=await get('tasks'),html=await page.text(),csrf=html.match(/name="csrf" value="([^"]+)"/)[1];assert.match(html,/María/);assert.match(html,/ag-grid/);assert.match(html,/Nueva cita/);assert.doesNotMatch(html,/Abrir agenda de reservas/);
  const post=(mod,body)=>fetch(url+mod,{method:'POST',headers:{cookie},body:new URLSearchParams(body),redirect:'manual'});
  const values={csrf,action:'create',title:'Nueva',due:'2026-12-16',contact:'123@lid'};
  assert.equal((await post('tasks',{...values,csrf:'wrong'})).status,400);
  allowed=false;assert.equal((await post('tasks',values)).status,400);allowed=true;
  role='viewer';assert.equal((await post('tasks',values)).status,403);assert.equal((await get('knowledge')).status,403);role='owner';
  const saved=await post('tasks',values);assert.equal(saved.status,303);assert.match(saved.headers.get('location'),/saved=1/);
  assert.deepEqual(calls.filter(c=>c[0]==='tenantTaskAdd'),[['tenantTaskAdd','7',{contact:'123@lid',title:'Nueva',due:'2026-12-16'}]]);
  const failed=await post('tasks',{...values,due:'bad',title:'Retener borrador'});assert.equal(failed.status,400);assert.match(await failed.text(),/value="Retener borrador"/);
  const failedSim=await post('simulator',{csrf,action:'test',message:'Retener texto'});assert.equal(failedSim.status,400);assert.match(await failedSim.text(),/Retener texto/);
  assert.ok(calls.filter(c=>['tenantStats','runtimeChats','tenantTasks','tenantKnowledge','tenantRules','centralAccounts','tenantSubscription','tenantAudit'].includes(c[0])).every(c=>c[1]==='7'));
 }finally{await new Promise(r=>server.close(r))}
});

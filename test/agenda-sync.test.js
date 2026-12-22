import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {createHash,createHmac} from 'node:crypto';
import {available,defaults,bookingStore,appointmentPayload,appointmentEvents,upsertCrmAppointment,cancelCrmAppointment} from '../src/booking.js';
import {webhookEvents,deliverWebhook,createWebhookDispatcher} from '../src/messaging-webhook.js';
import {createManagementApi,managementScopes,managementRoute} from '../src/management-api.js';
import {createManagementStore} from '../src/management-api-store.js';

const now=Date.parse('2027-03-01T11:00Z'); // 08:00 America/Montevideo
const config=()=>({...defaults,enabled:true,staff:'Ana,Beto',capacity:1});

test("available: una fila person='*' bloquea a todo el staff; cancelada no bloquea",()=>{
 const c=config();
 const empty=available(c,[],'2027-03-02',0,'Ana',now);
 const slot=empty[0];
 assert.equal(slot.when,'2027-03-02 09:00');
 const blocker={id:'crm:1',source:'crm',person:'*',status:'confirmada',start:slot.start,end:slot.end};
 for(const person of ['Ana','Beto']){
  const slots=available(c,[blocker],'2027-03-02',0,person,now);
  assert.ok(!slots.some(s=>s.when===slot.when),person+' bloqueado por *');
  assert.ok(slots.some(s=>s.when==='2027-03-02 09:30'),person+' conserva el resto');
 }
 const cancelled={...blocker,status:'cancelada'};
 assert.ok(available(c,[cancelled],'2027-03-02',0,'Ana',now).some(s=>s.when===slot.when));
 // Una fila de una persona exacta sigue bloqueando solo a esa persona.
 const anaOnly={...blocker,person:'Ana'};
 assert.ok(!available(c,[anaOnly],'2027-03-02',0,'Ana',now).some(s=>s.when===slot.when));
 assert.ok(available(c,[anaOnly],'2027-03-02',0,'Beto',now).some(s=>s.when===slot.when));
});

test('upsert CRM idempotente: no duplica, actualiza horario/persona y cancelar libera',()=>{
 const data={config:config(),rows:[],sessions:{}};
 const start=Date.parse('2027-03-02T12:00:00Z'),end=start+1800000; // 09:00 local
 const fields={customer:'María',phone:'+59899123456',service:'Control',person:'Ana',start,end,status:'confirmada'};
 const row=upsertCrmAppointment(data,'ext-1',fields);
 assert.equal(data.rows.length,1);
 assert.deepEqual(
  {id:row.id,who:row.who,source:row.source,external_id:row.external_id,name:row.name,person:row.person,status:row.status,when:row.when},
  {id:'crm:ext-1',who:'crm:ext-1',source:'crm',external_id:'ext-1',name:'Control',person:'Ana',status:'confirmada',when:'2027-03-02 09:00'});
 assert.ok(!available(data.config,data.rows,'2027-03-02',0,'Ana',now).some(s=>s.when==='2027-03-02 09:00'));
 assert.ok(available(data.config,data.rows,'2027-03-02',0,'Beto',now).some(s=>s.when==='2027-03-02 09:00'));
 // Mismo external_id, otro horario y persona no configurada -> '*', sin duplicar.
 const moved=upsertCrmAppointment(data,'ext-1',{...fields,person:'Desconocido',start:start+3600000,end:end+3600000});
 assert.equal(data.rows.length,1);
 assert.equal(moved.person,'*');
 assert.equal(moved.start,start+3600000);
 assert.equal(moved.when,'2027-03-02 10:00');
 for(const person of ['Ana','Beto'])
  assert.ok(!available(data.config,data.rows,'2027-03-02',0,person,now).some(s=>s.when==='2027-03-02 10:00'));
 // Cancelar (PUT status cancelled / DELETE) libera el horario para todos.
 const cancelled=cancelCrmAppointment(data,'ext-1');
 assert.equal(cancelled.status,'cancelada');
 assert.equal(data.rows.length,1);
 for(const person of ['Ana','Beto'])
  assert.ok(available(data.config,data.rows,'2027-03-02',0,person,now).some(s=>s.when==='2027-03-02 10:00'));
 assert.equal(cancelCrmAppointment(data,'no-existe'),null);
 // Sin servicio: nombre por defecto; reactivar el mismo external_id reusa la fila.
 const again=upsertCrmAppointment(data,'ext-1',{...fields,service:null});
 assert.equal(data.rows.length,1);
 assert.equal(again.name,'Cita CRM');
 assert.equal(again.status,'confirmada');
});

test('diff de agenda: created/updated/cancelled y nunca filas source=crm (anti-loop)',()=>{
 const base={customer:'Ana Cliente',phone:'+59899123456',name:'Consulta',person:'Ana',start:1000,end:2000,status:'confirmada',who:'whatsapp:59899123456@s.whatsapp.net'};
 const before=[
  {id:'a1',...base},
  {id:'a2',...base,customer:'Beto Cliente'},
  {id:'crm:9',...base,source:'crm',external_id:'9',who:'crm:9'}
 ];
 const after=[
  {id:'a1',...base,start:3000,end:4000},                       // modificada
  {id:'a2',...base,customer:'Beto Cliente',status:'cancelada'},// cancelada
  {id:'crm:9',...base,source:'crm',external_id:'9',who:'crm:9',start:9000,end:9999,status:'cancelada'},
  {id:'a3',...base,customer:'Nueva',status:'pendiente',who:'telegram:7'}, // nueva
  {id:'crm:10',...base,source:'crm',external_id:'10',who:'crm:10'}        // nueva CRM: no emitir
 ];
 const events=appointmentEvents(before,after);
 assert.deepEqual(events.map(e=>[e.event,e.appointment.id]),[
  ['appointment.updated','a1'],
  ['appointment.cancelled','a2'],
  ['appointment.created','a3']
 ]);
 assert.deepEqual(events[2].appointment,{
  id:'a3',customer:'Nueva',phone:'+59899123456',service:'Consulta',person:'Ana',
  start_at:new Date(1000).toISOString(),end_at:new Date(2000).toISOString(),
  status:'pendiente',channel:'telegram'});
 // Sin cambios relevantes (solo campos internos de aviso) no se emite nada.
 const internal=before.map(r=>({...r,change:'new',notify:true,sent:[24],retry:[]}));
 assert.deepEqual(appointmentEvents(before,internal),[]);
 assert.deepEqual(appointmentPayload(before[0]).channel,'whatsapp');
});

function fakeAgendaPool(data){
 const query=async(sql,args=[])=>{
  if(['BEGIN','COMMIT','ROLLBACK'].includes(sql))return {rows:[]};
  if(sql.startsWith('INSERT INTO public.knj_agenda'))return {rows:[]};
  if(sql.startsWith('SELECT data FROM public.knj_agenda'))return {rows:[{data}]};
  if(sql.startsWith('UPDATE public.knj_agenda'))return {rows:[]};
  if(sql.includes('knj_tenant_contacts'))return {rows:[]};
  throw Error('Unexpected SQL: '+sql.slice(0,100));
 };
 return {query,connect:async()=>({query,release(){}})};
}

test('bookingStore emite por onAppointment tras guardar y no emite filas CRM',async()=>{
 const future=Date.now()+86400000;
 const data={config:config(),sessions:{},rows:[
  {id:'a1',who:'whatsapp:59899123456@s.whatsapp.net',customer:'María',phone:'+59899123456',name:'Consulta',person:'Ana',start:future,end:future+1800000,when:'x',status:'confirmada'},
  {id:'crm:9',who:'crm:9',source:'crm',external_id:'9',customer:'CRM',phone:'',name:'Cita CRM',person:'*',start:future,end:future+1800000,when:'x',status:'confirmada'}
 ]};
 const events=[];
 const store=bookingStore(fakeAgendaPool(data));
 store.setOnAppointment((botId,event,appointment)=>events.push([botId,event,appointment]));
 await store.agenda('10',new URLSearchParams({op:'cancelada',id:'a1'}),true);
 assert.equal(events.length,1);
 assert.equal(events[0][0],'10');
 assert.equal(events[0][1],'appointment.cancelled');
 assert.equal(events[0][2].id,'a1');
 assert.equal(events[0][2].status,'cancelada');
 assert.equal(events[0][2].channel,'whatsapp');
 assert.equal(events[0][2].start_at,new Date(future).toISOString());
 // Cancelar desde el panel una fila originada en el CRM no rebota al CRM.
 await store.agenda('10',new URLSearchParams({op:'cancelada',id:'crm:9'}),true);
 assert.equal(data.rows[1].status,'cancelada');
 assert.equal(events.length,1);
});

test('las filas CRM no reciben recordatorios ni avisos de agenda',async()=>{
 const data={config:{...config(),reminders:true},sessions:{},rows:[
  {id:'a1',who:'telegram:2',customer:'María',phone:'+59899123456',name:'Consulta',person:'Ana',start:Date.now()+2*3600000,end:Date.now()+3*3600000,status:'confirmada'},
  {id:'crm:9',who:'crm:9',source:'crm',external_id:'9',customer:'CRM',phone:'',name:'Cita CRM',person:'*',start:Date.now()+2*3600000,end:Date.now()+3*3600000,status:'confirmada',change:'new',notify:true}
 ]};
 const pool=fakeAgendaPool(data);
 pool.query=async(sql,args)=>sql.includes("data->'config'")?{rows:[{bot_id:4}]}:fakeAgendaPool(data).query(sql,args);
 const sent=[];
 await bookingStore(pool).agendaTick(async(id,who)=>sent.push([id,who]));
 assert.deepEqual(sent,[[4,'telegram:2']]);
});

test('webhook appointment.*: eventos registrables y payload sin message, firmado',async()=>{
 for(const event of ['appointment.created','appointment.updated','appointment.cancelled'])
  assert.ok(webhookEvents.includes(event),event);
 const secret='secreto-webhook-123456';
 const appointment={id:'a1',customer:'María',phone:'+59899123456',service:'Consulta',person:'Ana',
  start_at:'2027-03-02T12:00:00.000Z',end_at:'2027-03-02T12:30:00.000Z',status:'confirmada',channel:'whatsapp'};
 let captured;
 const fetchImpl=async(url,options)=>{captured={url,options};return {ok:true,status:200,headers:new Headers(),body:{cancel:async()=>{}}}};
 const delivered=await deliverWebhook({config:{url:'https://crm.example.com/hook',secret,events:['appointment.created'],enabled:true},
  event:'appointment.created',instance_id:'10',company_id:'1',appointment,fetchImpl});
 assert.equal(delivered,true);
 const body=JSON.parse(captured.options.body);
 assert.deepEqual(body,{event:'appointment.created',instance_id:'10',company_id:'1',appointment});
 assert.equal(captured.options.headers['X-KNJ-Event'],'appointment.created');
 assert.equal(captured.options.headers['X-KNJ-Signature'],
  'sha256='+createHmac('sha256',secret).update(captured.options.body).digest('hex'));
 // El dispatcher no enriquece citas como mensajes (getMessage no se llama).
 let messageLookups=0;const bodies=[];
 const dispatcher=createWebhookDispatcher({
  getConfig:async()=>({url:'https://crm.example.com/hook',secret,events:['appointment.updated'],enabled:true,company_id:'1'}),
  getMessage:async()=>{messageLookups++;return null},
  fetchImpl:async(url,options)=>{bodies.push(JSON.parse(options.body));return {ok:true,status:200,headers:new Headers(),body:{cancel:async()=>{}}}},
  statsIntervalMs:0,log:()=>{}});
 assert.equal(await dispatcher.dispatch('10','appointment.updated',null,appointment),true);
 assert.equal(messageLookups,0);
 assert.deepEqual(bodies,[{event:'appointment.updated',instance_id:'10',company_id:'1',appointment}]);
});

test('management store: upsert/list/delete de citas CRM sobre knj_agenda con scope',async()=>{
 let agenda=null;const calls=[];
 const botRow={id:'10',company_id:'1',name:'Bot',local_runtime:true,allowed:true,enabled:true,desired_running:true};
 const query=async(sql,args=[])=>{
  calls.push([sql,args]);
  if(/^(CREATE|ALTER)/.test(sql))return {rows:[]};
  if(['BEGIN','COMMIT','ROLLBACK'].includes(sql))return {rows:[]};
  if(sql.startsWith('INSERT INTO public.knj_audit'))return {rows:[]};
  if(sql.startsWith('INSERT INTO public.knj_agenda')){
   if(!agenda)agenda=structuredClone(args[1]);
   return {rows:[]};
  }
  if(sql.startsWith('SELECT data FROM public.knj_agenda'))
   return {rows:agenda?[{data:agenda}]:[]};
  if(sql.startsWith('UPDATE public.knj_agenda')){agenda=args[1];return {rows:[]}}
  if(sql.includes('FROM public.knj_managed_bots b JOIN public.knj_companies'))
   return {rows:args[0]==='10'&&(args[1]===null||args[1]==='1')?[botRow]:[]};
  throw Error('Unexpected SQL: '+sql.slice(0,120));
 };
 const store=createManagementStore({query,connect:async()=>({query,release(){}})});
 const start=Date.now()+86400000;
 const fields={customer:'María',phone:'+59899123456',service:'Control',person:'Nadie',start,end:start+1800000,status:'confirmada'};
 const created=await store.putAppointment('10','1','ext-1',fields,'crm-key');
 assert.equal(created.id,'crm:ext-1');
 assert.equal(created.external_id,'ext-1');
 assert.equal(created.source,'crm');
 assert.equal(created.person,'*'); // staff por defecto es 'Equipo'
 assert.equal(created.status,'confirmada');
 assert.equal(created.start_at,new Date(start).toISOString());
 // Reintento idempotente con horario nuevo: una sola fila.
 const moved=await store.putAppointment('10','1','ext-1',{...fields,start:start+3600000,end:start+5400000},'crm-key');
 assert.equal(agenda.rows.length,1);
 assert.equal(moved.start_at,new Date(start+3600000).toISOString());
 // Reconciliación: futuras no canceladas, ordenadas; fuera canceladas/pasadas.
 agenda.rows.push(
  {id:'knj-1',who:'whatsapp:1',customer:'KNJ',phone:'1',name:'Consulta',person:'Equipo',start:start+7200000,end:start+9000000,status:'pendiente'},
  {id:'knj-2',who:'whatsapp:2',customer:'Cancelada',phone:'2',name:'Consulta',person:'Equipo',start:start+7200000,end:start+9000000,status:'cancelada'},
  {id:'knj-3',who:'whatsapp:3',customer:'Pasada',phone:'3',name:'Consulta',person:'Equipo',start:Date.now()-3600000,end:Date.now()-1800000,status:'confirmada'});
 const list=await store.listAppointments('10','1');
 assert.deepEqual(list.map(a=>a.id),['crm:ext-1','knj-1']);
 assert.equal(list[1].source,'knj');
 assert.equal(list[1].external_id,null);
 assert.equal(list[1].channel,'whatsapp');
 // DELETE marca cancelada y es idempotente; desconocida -> 404; otro tenant -> 404.
 const deleted=await store.deleteAppointment('10','1','ext-1','crm-key');
 assert.equal(deleted.status,'cancelada');
 assert.equal((await store.deleteAppointment('10','1','ext-1','crm-key')).status,'cancelada');
 assert.deepEqual((await store.listAppointments('10','1')).map(a=>a.id),['knj-1']);
 await assert.rejects(()=>store.deleteAppointment('10','1','no-existe','crm-key'),e=>e.status===404);
 await assert.rejects(()=>store.putAppointment('10','2','ext-2',fields,'crm-key'),e=>e.status===404);
 await assert.rejects(()=>store.listAppointments('10','2'),e=>e.status===404);
 assert.ok(calls.some(([sql])=>sql.startsWith('INSERT INTO public.knj_audit')));
});

test('API appointments: scopes settings, validación y rutas',async t=>{
 const hash=v=>createHash('sha256').update(v).digest('hex');
 const writer='d'.repeat(64),reader='e'.repeat(64),noScope='f'.repeat(64);
 const config=[
  {id:'writer',token_hash:hash(writer),company_id:'1',scopes:['settings:read','settings:write']},
  {id:'reader',token_hash:hash(reader),company_id:'1',scopes:['settings:read']},
  {id:'none',token_hash:hash(noScope),company_id:'1',scopes:['instances:read']}
 ];
 const calls=[];
 const store={
  bot:(id,scope)=>id==='10'&&(scope===null||scope==='1')?{id:'10',company_id:'1',local_runtime:true}:null,
  listAppointments:async(id,scope)=>{calls.push(['list',id,scope]);return [{id:'crm:ext-1'}]},
  putAppointment:async(id,scope,external,fields,actor)=>{calls.push(['put',id,scope,external,fields,actor]);return {id:'crm:'+external,external_id:external,status:fields.status}},
  deleteAppointment:async(id,scope,external,actor)=>{calls.push(['delete',id,scope,external,actor]);return {id:'crm:'+external,status:'cancelada'}},
  audit:async()=>{}
 };
 const api=createManagementApi({env:{SAAS_ADMIN_ENABLED:'true',SAAS_MANAGEMENT_API_KEYS:JSON.stringify(config)},
  ready:()=>true,getStore:()=>store,runtime:{ready:()=>true},statsIntervalMs:0,log:()=>{}});
 const server=createServer(async(req,res)=>{if(!await api.handle(req,res,new URL(req.url,'http://localhost').pathname)){res.writeHead(418);res.end()}});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections()}));
 const base='http://127.0.0.1:'+server.address().port+'/api/v1/admin/instances/10/appointments';
 const call=async(path,{method='GET',token=writer,body}={})=>{
  const r=await fetch(path,{method,headers:{Authorization:'Bearer '+token,...(body!==undefined?{'Content-Type':'application/json'}:{})},
   ...(body===undefined?{}:{body:JSON.stringify(body)})});
  return {status:r.status,body:await r.json()};
 };
 const put=await call(base+'/ext-1',{method:'PUT',body:{customer:'María',phone:'+59899123456',service:'Control',person:'Ana',
  start_at:'2027-03-02T12:00:00.000Z',end_at:'2027-03-02T12:30:00.000Z',status:'scheduled'}});
 assert.equal(put.status,200);
 assert.equal(put.body.data.id,'crm:ext-1');
 assert.equal(put.body.data.status,'confirmada');
 const putCall=calls.find(c=>c[0]==='put');
 assert.equal(putCall[4].start,Date.parse('2027-03-02T12:00:00.000Z'));
 assert.equal(putCall[4].end,Date.parse('2027-03-02T12:30:00.000Z'));
 assert.equal(putCall[4].status,'confirmada');
 // status cancelled -> cancelada; sin status -> scheduled/confirmada.
 const cancelled=await call(base+'/ext-1',{method:'PUT',body:{start_at:'2027-03-02T12:00:00Z',end_at:'2027-03-02T12:30:00Z',status:'cancelled'}});
 assert.equal(cancelled.body.data.status,'cancelada');
 assert.equal((await call(base+'/ext-2',{method:'PUT',body:{start_at:'2027-03-02T12:00:00-03:00',end_at:'2027-03-02T12:30:00-03:00'}})).body.data.status,'confirmada');
 // Validación: rango, status, campos desconocidos, external_id.
 for(const body of [
  {start_at:'2027-03-02T12:30:00Z',end_at:'2027-03-02T12:00:00Z'},
  {start_at:'2027-03-02 12:00',end_at:'2027-03-02T12:30:00Z'},
  {start_at:'2027-03-02T12:00:00Z',end_at:'2027-03-02T12:30:00Z',status:'pendiente'},
  {start_at:'2027-03-02T12:00:00Z',end_at:'2027-03-02T12:30:00Z',extra:1}
 ])assert.equal((await call(base+'/ext-1',{method:'PUT',body})).status,400,JSON.stringify(body));
 assert.equal((await call(base+'/mal%3Aid',{method:'PUT',body:{start_at:'2027-03-02T12:00:00Z',end_at:'2027-03-02T12:30:00Z'}})).status,400);
 // Scopes: read no escribe, sin settings no lee.
 assert.equal((await call(base+'/ext-1',{method:'PUT',token:reader,body:{start_at:'2027-03-02T12:00:00Z',end_at:'2027-03-02T12:30:00Z'}})).status,403);
 assert.equal((await call(base+'/ext-1',{method:'DELETE',token:reader})).status,403);
 assert.equal((await call(base,{token:noScope})).status,403);
 const list=await call(base,{token:reader});
 assert.equal(list.status,200);
 assert.deepEqual(list.body.data,[{id:'crm:ext-1'}]);
 const deleted=await call(base+'/ext-1',{method:'DELETE'});
 assert.equal(deleted.status,200);
 assert.equal(deleted.body.data.status,'cancelada');
 assert.equal((await call(base,{method:'POST'})).status,405);
 assert.equal(managementRoute('/api/v1/admin/instances/10/appointments'),'/instances/{id}/appointments');
 assert.equal(managementRoute('/api/v1/admin/instances/10/appointments/ext-1'),'/instances/{id}/appointments/{external_id}');
 assert.ok(managementScopes.includes('settings:write'));
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {converse,available,validate,defaults,agendaView,bookingStore,bookingIntent} from '../src/booking.js';
const now=Date.parse('2027-03-01T11:00Z');
const state=()=>({config:{...defaults,enabled:true},rows:[],sessions:{}});
function visit(d,key,when='09:00'){
 for(const s of ['agendar','1','1','hoy',when,'Cliente','+59812345678'])assert.ok(converse(d,key,s,now));
}
for(const who of ['whatsapp:123@lid','telegram:45','webchat:29'])test('appointment '+who,()=>{
 const d=state();
 assert.equal(converse(d,who,'hola',now),null);
 visit(d,who);assert.equal(d.rows.length,0);
 assert.match(converse(d,who,'confirmar',now),/pendiente/);
 assert.equal(d.rows[0].start,now+3600000);
 assert.equal(converse(d,who,'confirmar',now),null);
 assert.match(converse(d,'telegram:66','mis citas',now),/No hay/);
 for(const s of ['reprogramar cita','1','1','1','hoy','10:00','confirmar'])converse(d,who,s,now);
 assert.equal(d.rows[0].status,'cancelada');assert.equal(d.rows[1].start,now+7200000);
 for(const s of ['cancelar cita','1','confirmar'])converse(d,who,s,now);
 assert.ok(d.rows.every(r=>r.status==='cancelada'));
});
test('same slot confirmed only once across channels',()=>{
 const d=state();d.config.approval=false;
 visit(d,'telegram:1');visit(d,'webchat:2');
 assert.match(converse(d,'webchat:2','confirmar',now),/confirmada/);
 assert.match(converse(d,'telegram:1','confirmar',now),/ya no/);
 assert.equal(d.rows.length,1);
});
test('breaks, closures, expiry, disabled feature and escaping',()=>{
 const d=state(),c=d.config;c.pause='10:00-11:00';c.holidays='2027-03-02';validate(c);
 assert.equal(available(c,[],'2027-03-02',0,'Equipo',now).length,0);
 assert.equal(available(c,[],'2027-03-01',0,'Equipo',now).length,14);
 visit(d,'webchat:1');assert.equal(converse(d,'webchat:1','confirmar',now+1900000),null);
 c.enabled=false;assert.match(converse(d,'webchat:1','agendar',now),/aún no está activa/);assert.equal(d.rows.length,0);
 assert.throws(()=>validate({...c,services:'Prueba|0|10'}));
 c.staff='<script>';assert.ok(!agendaView(d,'1','x',true,new URLSearchParams(),false).includes('<script>'));
});
test('approved appointment remains valid while a new time awaits approval',()=>{
 const d=state(),key='webchat:1';
 visit(d,key);converse(d,key,'confirmar',now);d.rows[0].status='confirmada';
 for(const step of ['reprogramar cita','1','1','1','hoy','11:00','confirmar'])converse(d,key,step,now);
 assert.equal(d.rows[0].status,'confirmada');
 assert.equal(d.rows[1].replaces,d.rows[0].id);
 assert.equal(d.rows[1].status,'pendiente');
});
test('only one reminder per window and only to the booked thread',async()=>{
 const d=state(),sent=[];d.config.reminders=true;
 d.rows.push({id:'abc',who:'telegram:2',status:'confirmada',start:Date.now()+2*3600000});
 const store=bookingStore({query:async()=>({rows:[{bot_id:4}]}),connect:async()=>({query:async()=>({rows:[{data:d}]}),release(){}})});
 for(let i=0;i<2;i++)await store.agendaTick(async(id,key)=>sent.push([id,key]));
 assert.deepEqual(sent,[[4,'telegram:2']]);
});

test('detects booking requests in ordinary Spanish and Portuguese, without product or negative requests',()=>{
 for(const t of ['marcar','quiero marcar','¿Se puede marcar?','Necesito marcar para el jueves','Quero marcar para amanhã às 10h30','Hola, quisiera marcar una hora','¿Puedo marcar una cita?','Quiero marcar horario para mañana','Me gustaría marcar una visita','quiero sacar turno','Preciso marcar um horário','Gostaria de agendar uma consulta','Quero marcar','agenda','agendar','Hola\nquiero marcar una hora'])assert.equal(bookingIntent(t),'new',t);
 for(const t of ['quiero marcar un producto como favorito','no quiero marcar una visita','não quero marcar horário','hola','marcar un precio','cómo marco un número de teléfono'])assert.equal(bookingIntent(t),null,t);
 assert.equal(bookingIntent('remarcar minha consulta'),'move');assert.equal(bookingIntent('desmarcar horário'),'cancel');assert.equal(bookingIntent('mis citas'),'list');
});
test('ordinary replies reserve the same actual slot from WhatsApp',()=>{
 const d=state();d.config.approval=false;
 const who='whatsapp:123@lid';
 for(const input of ['Quiero marcar una hora','opción 1','Equipo','para mañana','a las 10','Me llamo Ana Pérez','Mi teléfono es +598 (99) 123-456'])assert.ok(converse(d,who,input,now),input);
 assert.equal(d.rows.length,0);
 assert.match(converse(d,who,'Sí, confirmo',now),/confirmada/);
 assert.equal(d.rows.length,1);
 assert.equal(d.rows[0].customer,'Ana Pérez');assert.equal(d.rows[0].phone,'+59899123456');assert.equal(d.rows[0].when,'2027-03-02 10:00');
});
test('Portuguese booking request and natural date and hour share the real webchat agenda',()=>{
 const d=state(),who='webchat:1';
 for(const input of ['Gostaria de marcar um horário','opção 1','Equipe','amanhã','10h30','Meu nome é Ana','+55 (11) 99999-1234','sim, confirmo']){
  if(input==='Equipe')d.config.staff='Equipe';
  assert.ok(converse(d,who,input,now),input);
 }
 assert.equal(d.rows[0].when,'2027-03-02 10:30');
 assert.equal(d.rows[0].customer,'Ana');
 assert.equal(d.rows[0].status,'pendiente');
});
test('missing booking configuration gives a truthful reply without invoking creation',async()=>{
 const sql=[];
 const store=bookingStore({connect:async()=>({query:async(s)=>{sql.push(s);return {rows:[]}},release(){}})});
 assert.match((await store.bookingReply(7,'whatsapp:1@lid','quiero marcar una hora')).answer,/aún no está activa/);
 assert.equal(await store.bookingReply(7,'whatsapp:1@lid','hola'),null);
 assert.ok(sql.every(s=>!s.startsWith('INSERT')&&!s.startsWith('UPDATE')));
});

test('named meeting intent works with singular reunión and Portuguese, without a booking keyword',()=>{
 for(const message of ['Quiero agendar una reunión con Maiko','Quiero reunirme con Maiko','Me gustaría tener una reunión con Maiko','Reunión con Maiko','Quero marcar uma reunião com Maiko','Gostaria de me reunir com Maiko','Quiero marcar con Maiko'])assert.equal(bookingIntent(message),'new',message);
 for(const message of ['No quiero reunirme con Maiko','no quiero marcar una reunión','Quiero hablar con Maiko','¿Quién es Maiko?','Quiero marcar un producto como favorito'])assert.equal(bookingIntent(message),null,message);
 assert.equal(bookingIntent('quiero cancelar mi reunión con Maiko'),'cancel');
 assert.equal(bookingIntent('quiero reprogramar la reunión con Maiko'),'move');
});
test('named meeting retains the configured person and service across WhatsApp, Telegram and webchat',()=>{
 for(const who of ['whatsapp:123@lid','telegram:2','webchat:3']){
  const d=state();Object.assign(d.config,{approval:false,services:'Reunión|30|0\nConsulta|60|50',staff:'Ana,Maiko Silva'});
  const first=converse(d,who,'Quiero reunirme con Maiko mañana',now);
  assert.match(first,/2027-03-02 con Maiko Silva/);
  assert.equal(d.sessions[who].person,'Maiko Silva');
  assert.equal(d.sessions[who].index,0);
  for(const input of ['10:00','Cliente','+59812345678'])converse(d,who,input,now);
  assert.equal(d.rows.length,0);
  assert.match(converse(d,who,'Sí, confirmo',now),/Cita confirmada/);
  assert.equal(d.rows.length,1);assert.deepEqual([d.rows[0].name,d.rows[0].person,d.rows[0].who,d.rows[0].when],['Reunión','Maiko Silva',who,'2027-03-02 10:00']);
 }
});
test('unconfigured and ambiguous professionals cannot be assigned or replaced without a choice',()=>{
 for(const staff of ['Equipo','Maiko Silva,Maiko Pérez']){
  const d=state(),who='webchat:1';Object.assign(d.config,{staff,services:'Reunión|30|0'});
  assert.match(converse(d,who,'Quiero una reunión con Maiko para mañana',now),/No encontré un profesional único/);
  assert.equal(d.sessions[who].person,undefined);
  assert.equal(d.sessions[who].step,'staff');
  converse(d,who,'confirmar',now);assert.equal(d.rows.length,0);
  assert.equal(d.sessions[who].person,undefined);
 }
});
test('named meeting does not invent an unconfigured service or offer a conflicting slot',()=>{
 const d=state(),a='webchat:1',b='telegram:2';
 Object.assign(d.config,{staff:'Maiko,Ana',services:'Consulta|30|0',approval:false});
 assert.match(converse(d,a,'Quiero una reunión con Maiko el martes',now),/elegí el servicio/);
 assert.match(converse(d,a,'Consulta',now),/2027-03-02 con Maiko/);
 for(const input of ['10:00','Cliente','+59812345678','confirmar'])converse(d,a,input,now);
 assert.equal(d.rows[0].person,'Maiko');
 assert.match(converse(d,b,'Quiero una reunión con Maiko mañana',now),/elegí el servicio/);
 const slots=converse(d,b,'1',now);assert.ok(!slots.includes('10:00'));assert.ok(slots.includes('10:30'));
});

test('agenda prioritizes every future pending request and keeps history separate',()=>{
 const d=state(),who='telegram:1';
 visit(d,who);converse(d,who,'confirmar',now);
 const slot=available(d.config,[],'2027-04-01',0,'Equipo',now)[0];
 d.rows.push({...slot,id:'other',who:'webchat:2',customer:'Pendiente distante',phone:'12345678',status:'pendiente'});
 d.rows.push({...slot,id:'confirmed',who:'whatsapp:3',customer:'Confirmada distante',phone:'12345678',status:'confirmada'});
 d.rows.push({...slot,id:'cancelled',who:'telegram:4',customer:'Cancelada distante',phone:'12345678',status:'cancelada'});
 const html=agendaView(d,'1','token',true,new URLSearchParams(),false,now);
 assert.match(html,/Por confirmar <b>2/);
 assert.match(html,/Pendiente distante/);
 assert.doesNotMatch(html,/Confirmada distante|Cancelada distante/);
 assert.match(html,/value="confirmada">Confirmar cita/);
 assert.match(html,/name="csrf" value="token"/);
 assert.doesNotMatch(html,/name="hour" type="time"/);
 const upcoming=agendaView(d,'1','token',false,new URLSearchParams('view=upcoming&date=2027-04-01'),false,now);
 assert.match(upcoming,/Confirmada distante/);
 assert.doesNotMatch(upcoming,/Pendiente distante|Cancelada distante|Configuración de la agenda/);
 const history=agendaView(d,'1','token',false,new URLSearchParams('view=history&date=2027-04-01'),false,now);
 assert.match(history,/Cancelada distante/);
 assert.doesNotMatch(history,/value="confirmada">Confirmar cita/);
});
test('manual booking and rescheduling show only actual available slots and require explicit selection',()=>{
 const d=state();visit(d,'telegram:1');converse(d,'telegram:1','confirmar',now);
 const query=new URLSearchParams('who=webchat:2&date=2027-03-01&preview=1&service=0&person=Equipo');
 const html=agendaView(d,'1','token',true,query,false,now);
 assert.match(html,/Horario disponible/);
 assert.match(html,/<option value="" selected>Elegí una hora/);
 assert.doesNotMatch(html,/<option value="09:00"/);
 assert.match(html,/<option value="09:30"/);
 assert.match(html,/name="who" value="webchat:2"/);
 const move=agendaView(d,'1','token',true,new URLSearchParams({move:d.rows[0].id,date:'2027-03-01',preview:'1'}),false,now);
 assert.match(move,/Guardar nuevo horario/);
 assert.match(move,/<option value="09:00"/);
 const empty=agendaView(d,'1','token',true,new URLSearchParams('who=webchat:2&date=2027-03-06&preview=1'),false,now);
 assert.match(empty,/No hay horarios libres/);
 assert.doesNotMatch(empty,/value="new">Confirmar cita/);
});
test('customer confirmation distinguishes a request from a confirmed appointment',()=>{
 const d=state(),key='webchat:1';
 let reply;
 for(const input of ['agendar','1','1','hoy','09:00','Cliente','+59812345678'])reply=converse(d,key,input,now);
 assert.match(reply,/Revisá tu cita antes de confirmar/);
 assert.match(reply,/Todavía no estará confirmada/);
 assert.equal(d.rows.length,0);
 assert.match(converse(d,key,'Sí, por favor',now),/pendiente de aprobación/);
 assert.equal(d.rows[0].status,'pendiente');
});

test('single agenda shows calendar, tasks and conversation picker inside the module',()=>{
 const d=state();visit(d,'telegram:1');converse(d,'telegram:1','confirmar',now);
 const options={tasks:[{title:'Llamar a Ana',due:'2027-03-01'}],taskPanel:'Seguimiento',contacts:[{contact:'123@lid',name:'Ana'}],threads:[{kind:'webchat',id:'10',name:'Web'},{kind:'telegram',id:'9',name:'T'}]};
 const html=agendaView(d,'1','csrf',true,new URLSearchParams('view=day&date=2027-03-01'),false,now,options);
 for(const label of ['Llamar a Ana','Seguimiento','whatsapp:123@lid','webchat:10','telegram:9','Confirmar cita','ag-grid','Configuración de la agenda'])assert.ok(html.includes(label),label);
 assert.match(html,/method="post" action="[^"]*agenda=1/);
 assert.doesNotMatch(html,/Volver a tareas|Abrir agenda de reservas/);
});

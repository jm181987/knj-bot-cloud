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

import test from 'node:test';
import assert from 'node:assert/strict';
import {converse,available,validate,defaults,agendaView,bookingStore} from '../src/booking.js';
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
 c.enabled=false;assert.equal(converse(d,'webchat:1','agendar',now),null);
 assert.throws(()=>validate({...c,services:'Prueba|0|10'}));
 c.staff='<script>';assert.ok(!agendaView(d,'1','x',true,new URLSearchParams(),false).includes('<script>'));
});

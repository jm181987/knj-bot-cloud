import test from 'node:test';
import assert from 'node:assert/strict';
import {defaults,converse,bookingStore,validate,agendaView} from '../src/booking.js';
import {collectAlerts,queueChange} from '../src/booking-alerts.js';

const now=Date.parse('2027-03-01T11:00Z'),hour=3600000;
const who='webchat:45',client='whatsapp:59812345678@s.whatsapp.net';
const owner='whatsapp:59899111111@s.whatsapp.net',staff='whatsapp:59899222222@s.whatsapp.net';
const summary=r=>r.when;
function state(overrides={}){
 return {config:{...defaults,enabled:true,approval:false,staff:'Ana,Leo',ownerWhatsApp:'+598 99 111111',
  staffWhatsApp:'Ana|+59899222222\nLeo|+59899333333',clientWhatsApp:true,reminders:true,reminder15:true,...overrides},rows:[],sessions:{}};
}
function book(d,confirm='CONFIRMAR WHATSAPP',source=who){
 for(const step of ['agendar','1','1','2027-03-03','10:00','Lucía','+59812345678']){
  const result=converse(d,source,step,now);
  if(step.startsWith('+')&&source===who&&d.config.clientWhatsApp)assert.match(result,/CONFIRMAR WHATSAPP/);
 }
 assert.match(converse(d,source,confirm,now),/confirmada|pendiente/);
 return d.rows[0];
}
test('web consent adds WhatsApp without repeating the inline reply, then all three reminders fire once',()=>{
 const d=state(),r=book(d);
 const event=collectAlerts(d,now,summary);
 assert.deepEqual(event.map(x=>x.who),[client,owner,staff]);
 assert.match(event[1].text,/Lucía/);assert.doesNotMatch(event[0].text,/99111111/);
 for(const hours of [24,1,0.25]){
  const at=r.start-hours*hour;
  const jobs=collectAlerts(d,at,summary);
  assert.deepEqual(jobs.map(j=>j.who),[who,client,owner,staff]);
  assert.ok(jobs.every(j=>j.text.startsWith('Recordatorio')));
  assert.deepEqual(collectAlerts(d,at+60000,summary),[]);
 }
});
test('plain confirmation never opts in, and customer can withdraw consent',()=>{
 for(const confirmation of ['SÍ','CONFIRMAR WHATSAPP']){
  const d=state(),r=book(d,confirmation);
  if(r.waConsent)assert.match(converse(d,who,'BAJA WHATSAPP',now),/Desactivamos/);
  assert.deepEqual(collectAlerts(d,now,summary).map(j=>j.who),[owner,staff]);
  assert.deepEqual(collectAlerts(d,r.start-hour,summary).map(j=>j.who),[who,owner,staff]);
 }
});
test('pending appointments, changes, opt-in cancellation and duplicate staff destinations',()=>{
 const d=state({approval:true,staffWhatsApp:'Ana|59899111111'}),r=book(d);
 assert.deepEqual(collectAlerts(d,now,summary).map(j=>j.who),[client,owner]);
 assert.deepEqual(collectAlerts(d,r.start-24*hour,summary),[]);
 r.status='confirmada';queueChange(r,'confirmada',true);
 assert.deepEqual(collectAlerts(d,r.start-20*hour,summary).map(j=>j.who),[who,client,owner]);
 for(const step of ['cancelar cita','1','confirmar'])converse(d,who,step,r.start-18*hour);
 const cancelled=collectAlerts(d,r.start-17*hour,summary);
 assert.deepEqual(cancelled.map(j=>j.who),[client,owner]);
 assert.ok(cancelled.every(j=>j.text.includes('cancelada')));
 assert.deepEqual(collectAlerts(d,r.start-hour,summary),[]);
});
test('WhatsApp stays on its original thread and changing professional releases the old slot',()=>{
 const d=state(),r=book(d,'confirmar',client);
 assert.deepEqual(collectAlerts(d,now,summary).map(j=>j.who),[owner,staff]);
 for(const step of ['reprogramar cita','1','1','2','2027-03-03','11:00','confirmar'])converse(d,client,step,now);
 assert.equal(r.status,'cancelada');
 const changes=collectAlerts(d,now,summary);
 assert.equal(changes.filter(j=>j.who===staff&&j.text.includes('cancelada')).length,1);
 assert.equal(changes.filter(j=>j.who===owner&&j.text.includes('reprogramada')).length,1);
 assert.equal(changes.filter(j=>j.who.endsWith('333333@s.whatsapp.net')).length,1);
});
test('only the disconnected recipient retries, never a delivery with uncertain result',async()=>{
 const d=state(),r=book(d),sent=[];
 r.start=Date.now()+48*hour;
 const store=bookingStore({query:async()=>({rows:[{bot_id:'7'}]}),connect:async()=>({query:async()=>({rows:[{data:d}]}),release(){}})});
 await store.agendaTick(async(id,key)=>{sent.push(key);if(key===staff)throw Object.assign(Error(),{code:'WA_NOT_CONNECTED'});if(key===owner)throw Error('unknown')});
 await store.agendaTick(async(id,key)=>sent.push(key));
 assert.deepEqual(sent,[client,owner,staff,staff]);assert.equal(r.failed,true);
});
test('only owner sees confidential settings and malformed destinations are rejected',()=>{
 const d=state();
 validate(d.config);
 assert.throws(()=>validate({...d.config,ownerWhatsApp:'123'}));
 assert.throws(()=>validate({...d.config,staffWhatsApp:'Other|59811111111'}));
 assert.throws(()=>validate({...d.config,reminder24:false,reminder1:false,reminder15:false}));
 for(const owner of [true,false]){
  const html=agendaView(d,1,'token',owner,new URLSearchParams(),false,now);
  assert.equal(html.includes('59899222222'),owner);
  assert.equal(html.includes('name="reminder15"'),owner);
 }
});

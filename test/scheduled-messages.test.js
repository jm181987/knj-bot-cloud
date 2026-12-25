import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizePhone,montevideoToUtc,formatMontevideo,scheduledInput,
 scheduledView,scheduledRequest,createScheduledWorker,createScheduledStore,
 scheduledLimits} from '../src/scheduled-messages.js';

const now=new Date('2026-12-25T15:00:00Z'); // 12:00 en Montevideo

test('número internacional se normaliza a JID; nacional sin código se rechaza',()=>{
 assert.deepEqual(normalizePhone('+598 94 920 949'),
  {phone:'+59894920949',jid:'59894920949@s.whatsapp.net'});
 assert.equal(normalizePhone('0055 48 99999-0000').jid,'5548999990000@s.whatsapp.net');
 assert.equal(normalizePhone('094920949'),null);
 assert.equal(normalizePhone('+598'),null);
 assert.equal(normalizePhone('hola'),null);
});

test('fecha/hora se interpreta en America/Montevideo (UTC-3)',()=>{
 assert.equal(montevideoToUtc('2026-12-26T10:30').toISOString(),'2026-12-26T13:30:00.000Z');
 assert.equal(formatMontevideo('2026-12-26T13:30:00Z'),'26/12/2026, 10:30');
 assert.equal(montevideoToUtc('2026-02-31T10:00'),null);
 assert.equal(montevideoToUtc('26/12/2026 10:30'),null);
});

test('validación: bot, número, texto, fecha futura',()=>{
 const ok=scheduledInput({bot:'5',phone:'+59894920949',body:' Hola ',when:'2026-12-26T10:30'},now);
 assert.equal(ok.body,'Hola');
 assert.equal(ok.sendAt.toISOString(),'2026-12-26T13:30:00.000Z');
 assert.throws(()=>scheduledInput({bot:'x',phone:'+59894920949',body:'Hola',when:'2026-12-26T10:30'},now),/invalid_bot/);
 assert.throws(()=>scheduledInput({bot:'5',phone:'094920949',body:'Hola',when:'2026-12-26T10:30'},now),/invalid_phone/);
 assert.throws(()=>scheduledInput({bot:'5',phone:'+59894920949',body:'  ',when:'2026-12-26T10:30'},now),/invalid_text/);
 assert.throws(()=>scheduledInput({bot:'5',phone:'+59894920949',body:'x'.repeat(4001),when:'2026-12-26T10:30'},now),/invalid_text/);
 assert.throws(()=>scheduledInput({bot:'5',phone:'+59894920949',body:'Hola',when:'2026-12-25T11:00'},now),/past_when/);
});

// In-memory store double with the same claim semantics as the SQL:
// claim flips pending->sending atomically, so a second tick (or a
// restarted worker) cannot claim the same row again.
function fakeStore(rows){
 return {rows,
  async scheduledClaimDue(at){
   const due=rows.filter(r=>r.attempts<scheduledLimits.maxAttempts&&
    ((r.status==='pending'&&r.send_at<=at&&(!r.next_attempt_at||r.next_attempt_at<=at))||
     (r.status==='sending'&&r.claimed_at<new Date(at-5*60000))));
   for(const r of due){r.status='sending';r.attempts++;r.claimed_at=at}
   return due;
  },
  async scheduledSent(id,waId){const r=rows.find(x=>x.id===id);
   if(r?.status==='sending'){r.status='sent';r.wa_message_id=waId;r.sent_at=new Date()}return r},
  async scheduledFailed(id,code,at){const r=rows.find(x=>x.id===id);
   if(r?.status!=='sending')return null;r.last_error=code;
   if(r.attempts>=scheduledLimits.maxAttempts)r.status='failed';
   else{r.status='pending';r.next_attempt_at=new Date(at.getTime()+60000)}
   return r}};
}
const row=(over={})=>({id:1,bot_id:5,phone:'+59894920949',
 contact:'59894920949@s.whatsapp.net',body:'Hola',send_at:new Date(now-60000),
 status:'pending',attempts:0,wa_message_id:'3EB0ABC',...over});

test('worker despacha al vencer y marca enviado con el id de WhatsApp',async()=>{
 const store=fakeStore([row(),row({id:2,send_at:new Date(now.getTime()+3600000)})]);
 const sent=[];
 const worker=createScheduledWorker({store,now:()=>now,log:{},
  send:async r=>{sent.push(r.id);return r.wa_message_id}});
 assert.deepEqual(await worker.tick(),{claimed:1,sent:1,failed:0});
 assert.deepEqual(sent,[1]);
 assert.equal(store.rows[0].status,'sent');
 assert.equal(store.rows[1].status,'pending');
});

test('no duplica: ticks concurrentes y fila ya enviada no se reenvían',async()=>{
 const store=fakeStore([row()]);
 let sends=0;
 const worker=createScheduledWorker({store,now:()=>now,log:{},
  send:async()=>{sends++;await new Promise(r=>setTimeout(r,10));return '3EB0ABC'}});
 await Promise.all([worker.tick(),worker.tick()]);
 await worker.tick();
 assert.equal(sends,1);
 assert.equal(store.rows[0].status,'sent');
});

test('bot desconectado: reintento acotado con backoff y luego fallido visible',async()=>{
 const store=fakeStore([row()]);
 let clock=new Date(now);
 const worker=createScheduledWorker({store,now:()=>clock,log:{},
  send:async()=>{throw Error('disconnected')}});
 for(let i=0;i<scheduledLimits.maxAttempts;i++){
  await worker.tick();
  clock=new Date(clock.getTime()+3600000);
 }
 assert.equal(store.rows[0].status,'failed');
 assert.equal(store.rows[0].last_error,'disconnected');
 assert.equal(store.rows[0].attempts,scheduledLimits.maxAttempts);
 const again=await worker.tick();
 assert.equal(again.claimed,0);
});

test('reinicio en el medio: sending vencido se reclama con el mismo id',async()=>{
 const store=fakeStore([row({status:'sending',attempts:1,
  claimed_at:new Date(now-10*60000)})]);
 const seen=[];
 const worker=createScheduledWorker({store,now:()=>now,log:{},
  send:async r=>{seen.push(r.wa_message_id);return r.wa_message_id}});
 await worker.tick();
 assert.deepEqual(seen,['3EB0ABC']);
 assert.equal(store.rows[0].status,'sent');
});

test('store SQL: claim atómico con SKIP LOCKED, cancelar solo pendiente y con scope',async()=>{
 const queries=[];
 const pool={query:async(sql,params)=>{queries.push([sql,params]);return {rows:[]}},
  connect:async()=>({query:async()=>({rows:[{n:0}]}),release(){}})};
 const store=createScheduledStore(pool);
 await store.scheduledClaimDue(now,10);
 assert.match(queries[0][0],/status='failed'.*expired/s);
 assert.match(queries[1][0],/FOR UPDATE SKIP LOCKED/);
 assert.match(queries[1][0],/status='sending'/);
 await store.scheduledCancel('7',['5']);
 assert.match(queries[2][0],/status='pending'/);
 assert.deepEqual(queries[2][1],['7',['5']]);
 assert.equal(await store.scheduledCancel('7',[]),null);
 assert.deepEqual(await store.scheduledList([]),[]);
});

// Handler con fakes: permisos por empresa y rol.
function handler({bots,method='GET',form={},url='/scheduled-messages'}){
 const calls={created:[],cancelled:[]};
 const store={scheduledList:async ids=>calls.listed=ids,
  scheduledCreate:async v=>{calls.created.push(v);return {id:9,...v}},
  scheduledCancel:async(id,ids)=>{calls.cancelled.push([id,ids]);
   return ids.includes('5')?{id}:null}};
 let out={};
 return {calls,run:()=>scheduledRequest({
  req:{method,url},res:{},bots,csrf:'tok',actor:'cliente@example.com',store,
  readForm:async()=>({get:k=>form[k]??null}),
  html:(res,status,body)=>{out={status,body}},
  page:(title,body)=>body,
  redirect:(res,to)=>{out={status:302,to}}}).then(()=>out)};
}
const bots=[{id:'5',name:'Nally',company_name:'KNJ',canManage:true},
 {id:'7',name:'Otro',company_name:'Otra',canManage:false}];

test('panel: cliente crea solo en sus bots; bot ajeno se rechaza',async()=>{
 const ok=handler({bots,method:'POST',form:{csrf:'tok',action:'create',bot:'5',
  phone:'+598 94 920 949',body:'Hola',when:'2999-01-01T10:00'}});
 // fecha lejana >1 año también se rechaza: usar una válida cercana
 const soon=new Date(Date.now()+86400000);
 const when=soon.toISOString().slice(0,16);
 const ok2=handler({bots,method:'POST',form:{csrf:'tok',action:'create',bot:'5',
  phone:'+598 94 920 949',body:'Hola',when}});
 assert.equal((await ok2.run()).status,302);
 assert.equal(ok2.calls.created[0].jid,'59894920949@s.whatsapp.net');
 const ajeno=handler({bots,method:'POST',form:{csrf:'tok',action:'create',bot:'7',
  phone:'+59894920949',body:'Hola',when}});
 assert.equal((await ajeno.run()).status,403);
 assert.equal(ajeno.calls.created.length,0);
 assert.equal((await ok.run()).status,400);
});

test('panel: cancelar respeta scope; viewer no ve formulario',async()=>{
 const cancel=handler({bots,method:'POST',form:{csrf:'tok',action:'cancel',id:'9'}});
 assert.equal((await cancel.run()).status,302);
 assert.deepEqual(cancel.calls.cancelled,[['9',['5']]]);
 const view=scheduledView({bots:[],rows:[row({status:'failed',last_error:'disconnected'})],
  csrf:'tok',canManage:false,botNames:{5:'Nally'}});
 assert.match(view,/Consulta/);
 assert.match(view,/Fallido/);
 assert.match(view,/WhatsApp desconectado/);
 assert.doesNotMatch(view,/Programar envío/);
});

test('vista: lista con estado, hora de Uruguay y botón cancelar solo pendiente',()=>{
 const view=scheduledView({bots:[{id:'5',name:'Nally'}],csrf:'tok',botNames:{5:'Nally'},
  rows:[row({send_at:new Date('2026-12-26T13:30:00Z')}),
        row({id:2,status:'sent',sent_at:new Date('2026-12-25T13:30:00Z')})]});
 assert.match(view,/Pendiente/);
 assert.match(view,/26\/12\/2026, 10:30/);
 assert.match(view,/Enviado el 25\/12\/2026, 10:30/);
 assert.equal((view.match(/>Cancelar</g)||[]).length,1);
});

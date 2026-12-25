import test from 'node:test';
import assert from 'node:assert/strict';
import {createQuotaAlerter,quotaTelegramEnabled,quotaThresholdsCrossed,quotaAlertMessage} from '../src/quota-alerts.js';

const env={PLAN_TELEGRAM_TOKEN:'123456789:AAEabcdefghijklmnopqrstuvwxyz0123456789',PLAN_TELEGRAM_CHAT_ID:'-1001234567890'};
const t0=Date.parse('2026-12-25T13:37:00Z');
const flush=()=>new Promise(r=>setTimeout(r,10));
// Store falso con la misma semántica de claim que el SQL: una vez por
// (bot, período, cuota, umbral); 'failed' puede reintentarse.
function fakeStore(usage=null){
 const rows=new Map();
 return {
  rows,
  async claimQuotaAlert(botId,period,quota,threshold,used){
   const key=[botId,period,quota,threshold].join('|');
   const row=rows.get(key);
   if(row&&row.status!=='failed')return false;
   rows.set(key,{status:'sending',used});return true;
  },
  async finishQuotaAlert(botId,period,quota,threshold,status){
   const row=rows.get([botId,period,quota,threshold].join('|'));
   if(row&&row.status==='sending')row.status=status;
  },
  async quotaUsage(){return usage}
 };
}
const state=(used,limit=1000,period='2026-12')=>({botId:3,company:'Zarko CRM',bot:'Mathias',used,limit,period,at:t0});

test('umbrales: 80 y 100 solo con límite positivo',()=>{
 assert.deepEqual(quotaThresholdsCrossed(799,1000),[]);
 assert.deepEqual(quotaThresholdsCrossed(800,1000),[80]);
 assert.deepEqual(quotaThresholdsCrossed(999,1000),[80]);
 assert.deepEqual(quotaThresholdsCrossed(1000,1000),[80,100]);
 assert.deepEqual(quotaThresholdsCrossed(1500,1000),[80,100]);
 assert.deepEqual(quotaThresholdsCrossed(10,0),[]);
 assert.deepEqual(quotaThresholdsCrossed(0,1000),[]);
});

test('cruce del 80% avisa una vez al Telegram admin con empresa, uso y resto',async()=>{
 const messages=[],store=fakeStore();
 const alerter=createQuotaAlerter({env,store,send:async(e,text)=>messages.push(text)});
 alerter.check(state(799));await flush();
 assert.equal(messages.length,0);
 alerter.check(state(800));await flush();
 assert.equal(messages.length,1);
 assert.match(messages[0],/🟡 Cuota mensual al 80%/);
 assert.match(messages[0],/Empresa: Zarko CRM/);
 assert.match(messages[0],/Bot: Mathias \(#3\)/);
 assert.match(messages[0],/800 \/ 1\.000 respuestas \(80%\)/);
 assert.match(messages[0],/Quedan: 200/);
 alerter.check(state(850));alerter.check(state(999));await flush();
 assert.equal(messages.length,1);
});

test('cruce del 100% avisa una vez y dice que las automáticas se pausan',async()=>{
 const messages=[],store=fakeStore();
 const alerter=createQuotaAlerter({env,store,send:async(e,text)=>messages.push(text)});
 alerter.check(state(800));await flush();
 alerter.check(state(1000));await flush();
 assert.equal(messages.length,2);
 assert.match(messages[1],/🔴 Cuota mensual agotada \(100%\)/);
 assert.match(messages[1],/respuestas automáticas de este bot quedan pausadas/);
 assert.match(messages[1],/atención manual siguen disponibles/);
 alerter.check(state(1000));await flush();
 assert.equal(messages.length,2);
});

test('nuevo período resetea y subir el límite vuelve a avisar al recruzarlo',async()=>{
 const messages=[],store=fakeStore();
 const alerter=createQuotaAlerter({env,store,send:async(e,text)=>messages.push(text)});
 alerter.check(state(1000));await flush();
 assert.equal(messages.length,2);
 alerter.check(state(800,1000,'2027-01'));await flush();
 assert.equal(messages.length,3);
 // Límite subido a 2000 en el mismo período: al llegar a 1600 (80% de la
 // nueva cuota) avisa de nuevo, y a 2000 el 100%.
 alerter.check(state(1600,2000));await flush();
 assert.equal(messages.length,4);
 assert.match(messages[3],/1\.600 \/ 2\.000/);
 alerter.check(state(2000,2000));await flush();
 assert.equal(messages.length,5);
 assert.match(messages[4],/🔴/);
});

test('sin límite positivo no avisa',async()=>{
 const messages=[],store=fakeStore();
 const alerter=createQuotaAlerter({env,store,send:async(e,text)=>messages.push(text)});
 alerter.check(state(500,0));await flush();
 assert.equal(messages.length,0);
 assert.equal(store.rows.size,0);
});

test('reserva rechazada con cuota agotada dispara el 100% una vez, con throttle',async()=>{
 const messages=[];
 const store=fakeStore({company:'Zarko CRM',bot:'Mathias',used:1000,limit:1000,period:'2026-12'});
 const alerter=createQuotaAlerter({env,store,send:async(e,text)=>messages.push(text)});
 alerter.checkUnknown(3,t0);await flush();
 assert.equal(messages.length,2);
 alerter.checkUnknown(3,t0+60000);await flush();
 assert.equal(messages.length,2);
 alerter.checkUnknown(3,t0+11*60000);await flush();
 assert.equal(messages.length,2);
});

test('fallo de Telegram no rompe y el aviso queda reintentable',async()=>{
 const messages=[],store=fakeStore();let fail=true;
 const alerter=createQuotaAlerter({env,store,warn:()=>{},send:async(e,text)=>{if(fail)throw Error('telegram_failed');messages.push(text)}});
 alerter.check(state(800));await flush();
 assert.equal(messages.length,0);
 assert.equal([...store.rows.values()][0].status,'failed');
 fail=false;
 alerter.check(state(801));await flush();
 assert.equal(messages.length,1);
 assert.equal([...store.rows.values()][0].status,'sent');
});

test('toggles: QUOTA_TELEGRAM_ALERTS=false o RUNTIME_TELEGRAM_ALERTS=false apagan',async()=>{
 assert.equal(quotaTelegramEnabled(env),true);
 assert.equal(quotaTelegramEnabled({...env,QUOTA_TELEGRAM_ALERTS:'false'}),false);
 assert.equal(quotaTelegramEnabled({...env,RUNTIME_TELEGRAM_ALERTS:'false'}),false);
 assert.equal(quotaTelegramEnabled({}),false);
 const messages=[],store=fakeStore();
 const alerter=createQuotaAlerter({env:{...env,QUOTA_TELEGRAM_ALERTS:'false'},store,send:async(e,text)=>messages.push(text)});
 alerter.check(state(1000));alerter.checkUnknown(3,t0);await flush();
 assert.equal(messages.length,0);
 assert.equal(store.rows.size,0);
});

test('el mensaje no lleva datos del cliente final ni la clave',()=>{
 const text=quotaAlertMessage({threshold:80,company:'Zarko CRM',bot:'Mathias',botId:3,used:800,limit:1000,period:'2026-12',at:t0});
 assert.ok(!text.includes(env.PLAN_TELEGRAM_TOKEN));
 assert.match(text,/Hora: 25\/12\/2026, 10:37:00 \(Uruguay\)/);
});

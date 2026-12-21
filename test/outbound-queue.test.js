import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {createMultiBot} from '../src/multibot.js';
import {createOutboundQueueStore,outboundQueueLimits,outboundRetryDelayMs}
 from '../src/outbound-queue.js';

const contact='59894920949@s.whatsapp.net';

// In-memory double with the same state machine as the Postgres store:
// claim is the atomic gate, confirmed rows are never claimable/due.
function fakeDb(){
 const rows=new Map();let seq=0;
 const db={
  rows,history:[],manual:[],
  runtimeWanted:async()=>[{id:1,name:'Bot',runtime_status:'connected'}],
  runtimeSecret:async()=>null,runtimeSecrets:async()=>{},
  runtimeStatus:async()=>{},runtimeDesired:async()=>{},runtimeResetAuth:async()=>{},
  runtimeConfig:async()=>({id:1,runtime_status:'connected',ai_enabled:false,conversation_settings:{}}),
  runtimeAllowed:async()=>true,
  runtimeChat:async()=>[{id:1,direction:'in',external_id:'IN1',body:'hola'}],
  runtimeSetManual:async(id,c,v)=>{db.manual.push([c,v])},
  runtimeMessage:async(id,c,external,direction,body)=>{db.history.push({c,external,direction,body})},
  tenantContactName:async()=>'',runtimeContactAlias:async()=>null,
  outboundEnqueue:async(id,{key,waId,contact:c,body,historyBody,source})=>{
   for(const row of rows.values())
    if(String(row.bot_id)===String(id)&&row.idempotency_key===key)return row;
   const pending=[...rows.values()].filter(r=>String(r.bot_id)===String(id)
    &&['pending','sending','unknown'].includes(r.status)
    &&r.attempts<outboundQueueLimits.maxAttempts).length;
   if(pending>=outboundQueueLimits.maxPendingPerBot)return null;
   const row={id:++seq,bot_id:id,idempotency_key:key,wa_message_id:waId,
    contact:c,body,history_body:historyBody,source,status:'pending',
    attempts:0,next_attempt_at:0,claimed_at:0,created_at:new Date()};
   rows.set(row.id,row);return row;
  },
  outboundClaim:async(id,queueId)=>{
   const row=rows.get(queueId);
   if(!row||String(row.bot_id)!==String(id)||row.attempts>=outboundQueueLimits.maxAttempts)return null;
   const due=(['pending','unknown'].includes(row.status)&&row.next_attempt_at<=Date.now())
    ||(row.status==='sending'&&row.claimed_at<Date.now()-outboundQueueLimits.staleSendingMs);
   if(!due)return null;
   row.status='sending';row.attempts++;row.claimed_at=Date.now();
   return {...row};
  },
  outboundConfirm:async(id,queueId,waId)=>{
   const row=rows.get(queueId);
   if(!row||String(row.bot_id)!==String(id)||!['sending','unknown','pending'].includes(row.status))return null;
   row.status='confirmed';row.wa_message_id=waId;return {...row};
  },
  outboundUnknown:async(id,queueId,error,delayMs)=>{
   const row=rows.get(queueId);
   if(!row||String(row.bot_id)!==String(id)||row.status!=='sending')return null;
   row.status='unknown';row.last_error=error;
   row.next_attempt_at=Date.now()+delayMs;return {...row};
  },
  outboundDue:async(id,limit=3)=>[...rows.values()].filter(r=>String(r.bot_id)===String(id)
   &&r.attempts<outboundQueueLimits.maxAttempts
   &&((['pending','unknown'].includes(r.status)&&r.next_attempt_at<=Date.now())
    ||(r.status==='sending'&&r.claimed_at<Date.now()-outboundQueueLimits.staleSendingMs)))
   .slice(0,limit).map(r=>({...r}))
 };
 return db;
}

async function connectedBot(db,sendMessage){
 const sockets=[];
 const lib={BufferJSON:{replacer:(k,v)=>v,reviver:(k,v)=>v},
  initAuthCreds:()=>({registered:true}),
  makeWASocket:()=>{const s={ev:new EventEmitter(),end(){},sendMessage};
   sockets.push(s);return s}};
 const bot=createMultiBot({db,key:'a'.repeat(64),load:async()=>lib,sendIntervalMs:1});
 await bot.tick();
 sockets[0].ev.emit('connection.update',{connection:'open'});
 await new Promise(r=>setImmediate(r));
 await new Promise(r=>setImmediate(r));
 return {bot,sockets};
}
const okSend=calls=>async(c,payload,options)=>{
 calls.push({c,payload,options});
 return {key:{id:options.messageId},messageTimestamp:Date.now()};
};

test('outbound queue: intent recorded before send, confirmed with pre-generated WhatsApp id',async()=>{
 const db=fakeDb();const calls=[];let statusAtSend=null;
 const {bot}=await connectedBot(db,async(c,payload,options)=>{
  statusAtSend=[...db.rows.values()][0]?.status;
  return okSend(calls)(c,payload,options);
 });
 const sent=await bot.sendApi(1,contact,{text:'Hola desde la API'},{type:'text'});
 assert.equal(calls.length,1);
 assert.equal(statusAtSend,'sending','intent existed before sendMessage');
 assert.match(calls[0].options.messageId,/^3EB0[0-9A-F]{36}$/);
 assert.equal(sent.id,calls[0].options.messageId,'caller ack carries the stable id');
 const row=[...db.rows.values()][0];
 assert.equal(row.status,'confirmed');
 assert.equal(row.wa_message_id,sent.id);
 assert.equal(db.history[0].external,sent.id);
 // Manual panel text goes through the same queue, label only on the wire.
 await bot.send(1,contact,'Hola manual');
 assert.equal(calls.length,2);
 assert.equal(calls[1].payload.text,'Asesor humano:\nHola manual');
 assert.equal(db.history[1].body,'Hola manual');
 assert.deepEqual(db.manual,[[contact,true]]);
});

test('outbound queue: crash before attempt retries once on tick; confirmed never resent',async()=>{
 const db=fakeDb();const calls=[];
 const {bot}=await connectedBot(db,okSend(calls));
 // Intent persisted, process died before any attempt.
 await db.outboundEnqueue(1,{key:'k-crash',waId:'3EB0'+'A'.repeat(36),
  contact,body:'pendiente',historyBody:'pendiente',source:'api'});
 await bot.tick();
 assert.equal(calls.length,1,'pending row sent on tick');
 assert.equal([...db.rows.values()][0].status,'confirmed');
 await bot.tick();await bot.tick();
 assert.equal(calls.length,1,'confirmed row never resent');
});

test('outbound queue: double tick does not duplicate a due row',async()=>{
 const db=fakeDb();const calls=[];
 let release;const gate=new Promise(r=>release=r);
 const {bot}=await connectedBot(db,async(c,payload,options)=>{
  calls.push({c,payload,options});await gate;
  return {key:{id:options.messageId},messageTimestamp:Date.now()};
 });
 await db.outboundEnqueue(1,{key:'k-double',waId:'3EB0'+'B'.repeat(36),
  contact,body:'una vez',historyBody:'una vez',source:'api'});
 const a=bot.tick(),b=bot.tick();
 await new Promise(r=>setTimeout(r,30));
 release();await Promise.all([a,b]);
 assert.equal(calls.length,1);
 assert.equal([...db.rows.values()][0].attempts,1);
});

test('outbound queue: uncertain attempt retries with same WhatsApp id, bounded',async()=>{
 const db=fakeDb();const calls=[];let fail=true;
 const {bot}=await connectedBot(db,async(c,payload,options)=>{
  calls.push({c,payload,options});
  if(fail)throw Object.assign(Error('socket closed'),{code:'ECONNRESET'});
  return {key:{id:options.messageId},messageTimestamp:Date.now()};
 });
 // Caller is acked with the stable id instead of an error that would
 // invite a differently-keyed retry; the queue owns delivery now.
 const sent=await bot.sendApi(1,contact,{text:'quizás salió'},{type:'text'});
 const row=[...db.rows.values()][0];
 assert.equal(row.status,'unknown');
 assert.equal(sent.id,row.wa_message_id);
 fail=false;row.next_attempt_at=0;
 await bot.tick();
 assert.equal(calls.length,2);
 assert.equal(calls[1].options.messageId,calls[0].options.messageId,
  'retry reuses the pre-generated WhatsApp id');
 assert.equal(row.status,'confirmed');
 assert.equal(db.history.length,1,'history written once, on confirmation');
});

test('outbound queue: lost confirmation after delivery retries same id, no fresh message',async()=>{
 const db=fakeDb();const calls=[];
 const realConfirm=db.outboundConfirm;let confirmFails=true;
 db.outboundConfirm=async(...args)=>{
  if(confirmFails){confirmFails=false;throw Error('db down')}
  return realConfirm(...args);
 };
 const {bot}=await connectedBot(db,okSend(calls));
 await bot.sendApi(1,contact,{text:'salió pero no confirmó'},{type:'text'});
 const row=[...db.rows.values()][0];
 assert.equal(row.status,'unknown');
 row.next_attempt_at=0;
 await bot.tick();
 assert.equal(calls.length,2);
 assert.equal(calls[1].options.messageId,calls[0].options.messageId);
 assert.equal(row.status,'confirmed');
});

test('outbound queue: unknown rows stop at maxAttempts instead of retrying forever',async()=>{
 const db=fakeDb();const calls=[];
 const {bot}=await connectedBot(db,async(c,payload,options)=>{
  calls.push({c,payload,options});throw Error('down');
 });
 await bot.sendApi(1,contact,{text:'nunca confirma'},{type:'text'});
 const row=[...db.rows.values()][0];
 for(let i=0;i<outboundQueueLimits.maxAttempts+2;i++){
  row.next_attempt_at=0;await bot.tick();
 }
 assert.equal(calls.length,outboundQueueLimits.maxAttempts);
 assert.equal(row.status,'unknown','left for manual review');
 assert.ok(outboundRetryDelayMs(1)<outboundRetryDelayMs(4));
});

test('outbound queue store: idempotent init and claim/confirm/due predicates exclude confirmed',async()=>{
 const queries=[];
 const pool={query:async(sql,params)=>{queries.push({sql,params});
  return {rows:[],rowCount:0}}};
 const store=createOutboundQueueStore(pool);
 await store.initOutboundQueue();await store.initOutboundQueue();
 assert.match(queries[0].sql,/CREATE TABLE IF NOT EXISTS public\.knj_outbound_queue/);
 assert.match(queries[0].sql,/UNIQUE\(bot_id,idempotency_key\)/);
 assert.match(queries[0].sql,/UNIQUE\(bot_id,wa_message_id\)/);
 assert.match(queries[1].sql,/CREATE INDEX IF NOT EXISTS/);
 queries.length=0;
 await store.outboundClaim(1,9);
 assert.match(queries[0].sql,/status IN \('pending','unknown'\)/);
 assert.match(queries[0].sql,/attempts<\$3/);
 assert.doesNotMatch(queries[0].sql,/'confirmed'/);
 await store.outboundConfirm(1,9,'WA1');
 assert.match(queries[1].sql,/status IN \('sending','unknown','pending'\)/);
 await store.outboundDue(1,3);
 assert.match(queries[2].sql,/status='expired'/,'stale pending expires');
 assert.match(queries[3].sql,/status IN \('pending','unknown'\)/);
 assert.doesNotMatch(queries[3].sql,/'confirmed'/);
});

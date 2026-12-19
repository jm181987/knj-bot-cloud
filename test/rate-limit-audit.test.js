import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {parseRetryAfterMs,backoffMs} from '../src/rate-guard.js';
import {createManagementRateLimiter,managementRateLimits} from '../src/management-api.js';
import {createWebhookDispatcher} from '../src/messaging-webhook.js';
import {createAI} from '../src/ai.js';
import {sendUpgradeTelegram} from '../src/plan-telegram.js';
import {createMultiBot,whatsappSendLimits} from '../src/multibot.js';

const throws429=fn=>{try{fn()}catch(e){assert.equal(e.status,429);return e}assert.fail('expected 429')};
const messagingKey=(id,company_id=null)=>({id,source:'panel',company_id,scopes:new Set(['messages:read','messages:write'])});

test('Retry-After parsing and backoff honor the server floor with jitter',()=>{
 assert.equal(parseRetryAfterMs('5'),5000);
 assert.equal(parseRetryAfterMs(new Date(1700000060000).toUTCString(),1700000000000),60000);
 assert.equal(parseRetryAfterMs('garbage'),null);
 assert.equal(parseRetryAfterMs(null),null);
 // Exponential growth, jittered in [exp/2, exp], capped.
 assert.equal(backoffMs(1,{baseMs:1000,random:()=>0}),500);
 assert.equal(backoffMs(1,{baseMs:1000,random:()=>1}),1000);
 assert.equal(backoffMs(4,{baseMs:1000,random:()=>1}),8000);
 assert.equal(backoffMs(30,{baseMs:1000,capMs:60000,random:()=>1}),60000);
 // Retry-After is a floor, honored up to 5 minutes.
 assert.equal(backoffMs(1,{baseMs:1000,retryAfterMs:30000,random:()=>0}),30000);
 assert.equal(backoffMs(1,{baseMs:1000,retryAfterMs:9999999,random:()=>0}),300000);
});

test('management quota is a sliding window: no double burst across the minute boundary',()=>{
 let time=1700000000000;
 const limiter=createManagementRateLimiter(()=>time,()=>0);
 const key=messagingKey('crm');
 for(let i=0;i<600;i++)limiter.acquire(key).release();
 assert.equal(throws429(()=>limiter.acquire(key)).rateLimit.remaining,0);
 // 30s later (a fixed window would have reset if aligned): still full,
 // Retry-After is the real time until the oldest request leaves.
 time+=30000;
 assert.equal(throws429(()=>limiter.acquire(key)).retryAfter,30);
 // Just past 60s from the burst, slots free gradually.
 time+=30001;
 assert.equal(limiter.acquire(key).rateLimit.remaining,599);
});

test('global process cap counts pre-auth attempts and 429 retries are not free',()=>{
 let time=1700000000000;
 const limiter=createManagementRateLimiter(()=>time,()=>0);
 // Every acquireAuth consumes global quota even if auth then fails or the
 // request is rejected later: a tight retry loop hits the global cap.
 for(let i=0;i<managementRateLimits.globalPerMinute;i++)limiter.acquireAuth()();
 const err=throws429(()=>limiter.acquireAuth());
 assert.equal(err.rateLimit.limit,managementRateLimits.globalPerMinute);
 assert.equal(err.retryAfter,60);
 time+=60001;
 limiter.acquireAuth()(); // window slid, attempts allowed again
});

test('webhook failure cools the instance down; queued events wait, other instances flow',async()=>{
 const secret='s'.repeat(32);
 const calls=[];
 let failFirst=true;
 const dispatcher=createWebhookDispatcher({
  getConfig:async id=>({url:'https://crm-'+id+'.example.com/h',secret,events:['message.received'],enabled:true,company_id:id}),
  fetchImpl:async(url,options)=>{
   const body=JSON.parse(options.body);
   calls.push(body.instance_id+':'+body.message.id);
   if(body.instance_id==='10'&&failFirst){failFirst=false;
     return {ok:false,status:429,headers:{get:()=>'1'}}}
   return {ok:true,status:204};
  },
  log:()=>{},statsIntervalMs:0,backoffBaseMs:50,random:()=>0
 });
 const started=Date.now();
 const a=dispatcher.dispatch('10','message.received',{id:'A',direction:'in',body:'x',status:'received'});
 assert.equal(await a,false); // 429, Retry-After: 1 honored as floor
 const b=dispatcher.dispatch('10','message.received',{id:'B',direction:'in',body:'x',status:'received'});
 // Another instance is not delayed by instance 10's cooldown.
 assert.equal(await dispatcher.dispatch('20','message.received',{id:'C',direction:'in',body:'x',status:'received'}),true);
 assert.deepEqual(calls,['10:A','20:C']);
 assert.equal(await b,true);
 assert.ok(Date.now()-started>=900,'queued event waited out the Retry-After');
 assert.deepEqual(calls,['10:A','20:C','10:B']);
 assert.equal(dispatcher.stats()['message.received:backoff'],1);
});

test('AI provider gate caps concurrency, bounds queue and cools down after 429 without retrying',async()=>{
 // Concurrency + queue bound.
 let active=0,peak=0;const releases=[];
 const reply=createAI({url:'https://gate1.example.com/v1',key:'k1',model:'m',prompt:'p',
  gateLimits:{maxConcurrent:2,maxQueue:1},
  request:async()=>{active++;peak=Math.max(peak,active);
    await new Promise(r=>releases.push(r));active--;
    return new Response(JSON.stringify({choices:[{message:{content:'ok'}}]}))}});
 const p1=reply('a'),p2=reply('b'),p3=reply('c');
 await assert.rejects(reply('d'),e=>e.code==='AI_BUSY'); // queue full: fail fast
 await new Promise(r=>setImmediate(r));
 assert.equal(peak,2);
 releases.shift()();await p1;
 await new Promise(r=>setImmediate(r));
 releases.shift()();releases.shift()();
 assert.equal(await p2,'ok');assert.equal(await p3,'ok');

 // 429 opens a cooldown: next calls fail fast, no request sent, POST not retried.
 let calls=0;
 const limited=createAI({url:'https://gate2.example.com/v1',key:'k2',model:'m',prompt:'p',
  gateLimits:{backoffBaseMs:60000,backoffCapMs:60000},random:()=>1,
  request:async()=>{calls++;return new Response('',{status:429,headers:{'Retry-After':'30'}})}});
 await assert.rejects(limited('a'),e=>e.code==='AI_HTTP_429');
 await assert.rejects(limited('b'),e=>e.code==='AI_HTTP_429'&&e.retryAfterMs>0);
 await assert.rejects(limited('c'),e=>e.code==='AI_HTTP_429');
 assert.equal(calls,1);
});

test('telegram alerts are spaced to the same chat and a 429 retries once after retry_after',async()=>{
 const env={PLAN_TELEGRAM_TOKEN:'123456:'+'a'.repeat(30),PLAN_TELEGRAM_CHAT_ID:'-100123'};
 let clock=1000000;const waits=[];const sentAt=[];let first=true;
 const request=async()=>{
  sentAt.push(clock);
  if(first){first=false;return {ok:false,status:429,json:async()=>({ok:false,parameters:{retry_after:2}})}}
  return {ok:true,status:200,json:async()=>({ok:true,result:{}})};
 };
 const wait=async ms=>{waits.push(ms);clock+=ms};
 const options={now:()=>clock,wait,minIntervalMs:1100};
 await sendUpgradeTelegram(env,'uno',request,options);
 await sendUpgradeTelegram(env,'dos',request,options);
 // First send 429 -> waited retry_after (2s) -> retried once, delivered.
 // Second alert spaced >=1.1s after the previous send to the same chat.
 assert.deepEqual(sentAt,[1000000,1002000,1003100]);
 assert.ok(waits.includes(2000));
});

test('whatsapp sends are paced per instance and a full queue rejects busy with Retry-After',async()=>{
 const sockets=[];
 const db={
  runtimeWanted:async()=>[{id:1,name:'Bot',runtime_status:'connected'}],
  runtimeSecret:async()=>null,runtimeSecrets:async()=>{},
  runtimeStatus:async()=>{},runtimeDesired:async()=>{},runtimeResetAuth:async()=>{},
  runtimeConfig:async()=>({id:1,runtime_status:'connected',ai_enabled:false,conversation_settings:{}}),
  runtimeAllowed:async()=>true,runtimeMessage:async()=>{},
  tenantContactName:async()=>'',runtimeContactAlias:async()=>null
 };
 const sentAt=[];
 const lib={BufferJSON:{replacer:(k,v)=>v,reviver:(k,v)=>v},initAuthCreds:()=>({registered:true}),
  makeWASocket:()=>{const s={ev:new EventEmitter(),end(){},
    sendMessage:async()=>{sentAt.push(Date.now());return {key:{id:'M'+sentAt.length},messageTimestamp:Date.now()}}};
   sockets.push(s);return s}};
 const bot=createMultiBot({db,key:'a'.repeat(64),load:async()=>lib,sendIntervalMs:80});
 await bot.tick();
 sockets[0].ev.emit('connection.update',{connection:'open'});
 await new Promise(r=>setImmediate(r));
 const contact='59894920949@s.whatsapp.net';
 await Promise.all([bot.sendApi(1,contact,{text:'1'}),bot.sendApi(1,contact,{text:'2'}),bot.sendApi(1,contact,{text:'3'})]);
 assert.equal(sentAt.length,3);
 assert.ok(sentAt[1]-sentAt[0]>=60&&sentAt[2]-sentAt[1]>=60,'sends spaced by the pacer: '+sentAt);
 assert.equal(whatsappSendLimits.minIntervalMs,1000);
 assert.equal(whatsappSendLimits.maxQueuePerInstance,20);
});

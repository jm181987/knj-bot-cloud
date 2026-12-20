import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {createRuntimeTelegram,runtimeTelegramEnabled} from '../src/runtime-telegram.js';
import {createMultiBot} from '../src/multibot.js';

const env={PLAN_TELEGRAM_TOKEN:'123:'+'a'.repeat(30),PLAN_TELEGRAM_CHAT_ID:'-123'};
const row={id:1,name:'Kellybot',company_name:'Kellypop'};
const flush=()=>new Promise(setImmediate);

test('runtime Telegram shares the existing destination, deduplicates per bot and sends recovery',async()=>{
 const messages=[],notifier=createRuntimeTelegram({env,send:async(e,text)=>{assert.equal(e,env);messages.push(text)},now:()=>new Date('2026-12-15T20:00:00Z')});
 const event=(status,code,id=1)=>notifier({...row,id,status,code});
 await event('connected');assert.equal(messages.length,0);
 await event('disconnected',408);await event('disconnected',428);
 await event('disconnected',408,2);await event('logged_out',401);await event('logged_out',401);
 await event('connected');await event('connected');await event('connected',null,2);
 assert.equal(messages.length,5);
 assert.match(messages[0],/desconectado[\s\S]*Kellybot \(#1\)[\s\S]*Kellypop[\s\S]*408[\s\S]*17:00/);
 assert.match(messages[1],/#2/);assert.match(messages[2],/desvinculado[\s\S]*nuevo QR/);
 assert.match(messages[3],/reconectado/);assert.match(messages[4],/reconectado/);
 assert.ok(!messages.join('').includes(env.PLAN_TELEGRAM_TOKEN));
});

test('disabled or unconfigured runtime alerts have no side effects, failures are sanitized',async()=>{
 let calls=0;const send=async()=>{calls++};
 assert.equal(runtimeTelegramEnabled({}),false);
 assert.equal(runtimeTelegramEnabled({...env,RUNTIME_TELEGRAM_ALERTS:'false'}),false);
 for(const e of [{},{...env,RUNTIME_TELEGRAM_ALERTS:'false'}])await createRuntimeTelegram({env:e,send})({...row,status:'disconnected'});
 assert.equal(calls,0);
 const warnings=[];const notifier=createRuntimeTelegram({env,send:async()=>{calls++;throw Error(env.PLAN_TELEGRAM_TOKEN)},warn:(...v)=>warnings.push(v.join(' '))});
 await notifier({...row,status:'disconnected'});await notifier({...row,status:'connected'});
 assert.equal(calls,1);assert.equal(warnings.length,1);assert.ok(!warnings.join('').includes(env.PLAN_TELEGRAM_TOKEN));
});

test('Baileys disconnect alerts do not block reconnect, ignore pairing and manual stops',async()=>{
 const sockets=[],events=[];let running=true,status='stopped',registered=false;
 const db={runtimeWanted:async()=>running?[{...row,runtime_status:status}]:[],runtimeSecret:async()=>null,runtimeSecrets:async()=>{},runtimeStatus:async(id,s)=>{status=s},runtimeDesired:async(id,v)=>{running=v},runtimeResetAuth:async()=>{registered=false;running=false},runtimeConfig:async()=>({id:1,runtime_status:status})};
 const lib={BufferJSON:{replacer:(k,v)=>v,reviver:(k,v)=>v},initAuthCreds:()=>({registered}),makeWASocket:()=>{const s={ev:new EventEmitter(),end(){s.ev.emit('connection.update',{connection:'close'})}};sockets.push(s);return s}};
 let release;const slow=new Promise(r=>{release=r});
 const notify=createRuntimeTelegram({env,send:async(e,msg)=>{events.push(msg);if(events.length===1)await slow}});
 const bot=createMultiBot({db,key:'a'.repeat(64),load:async()=>lib,notifyConnection:notify,random:()=>0});
 const close=async(code)=>{sockets.at(-1).ev.emit('connection.update',{connection:'close',lastDisconnect:{error:{output:{statusCode:code}}}});await flush()};
 const open=async()=>{sockets.at(-1).ev.emit('connection.update',{connection:'open'});await flush()};
 await bot.tick();await close(515);assert.equal(events.length,0);
 registered=true;await bot.tick();await open();assert.equal(events.length,0);
 await close(408);assert.equal(status,'disconnected');assert.equal(events.length,1);
 await bot.tick();assert.equal(sockets.length,3);
 await close(428);assert.equal(events.length,1);
 await bot.tick();await open();assert.equal(status,'connected');assert.equal(events.length,1);
 release();await flush();assert.equal(events.length,2);assert.match(events[1],/reconectado/);
 await bot.action(1,'stop');await flush();assert.equal(events.length,2);
 await bot.action(1,'start');await open();await close(401);assert.equal(status,'logged_out');assert.match(events[2],/nuevo QR/);
});

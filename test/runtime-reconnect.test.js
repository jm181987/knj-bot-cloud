import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {createMultiBot} from '../src/multibot.js';

function setup(overrides = {}) {
 let time = 0, running = true, status, resets = 0;
 const sockets = [];
 const db = {
  runtimeWanted: async () => running ? [{id:1}] : [],
  runtimeSecret: async () => null, runtimeSecrets: async () => {},
  runtimeStatus: async (_, value) => {status = value},
  runtimeDesired: async (_, value) => {running = value},
  runtimeResetAuth: async () => {resets++; running = false},
  runtimeConfig: async () => ({id:1, runtime_status:status}), ...overrides
 };
 const lib = {
  BufferJSON: {replacer:(_,v)=>v, reviver:(_,v)=>v},
  initAuthCreds: () => ({registered:true}),
  makeWASocket(options) {
   assert.equal(options.keepAliveIntervalMs, 20000);
   const socket = {ev:new EventEmitter(),end(){}};
   sockets.push(socket);
   return socket;
  }
 };
 const bot = createMultiBot({db,key:'a'.repeat(64),load:async()=>lib,now:()=>time});
 async function event(code) {
  sockets.at(-1).ev.emit('connection.update', code ?
   {connection:'close', lastDisconnect:{error:{output:{statusCode:code}}}} :
   {connection:'open'});
  await new Promise(resolve=>setImmediate(resolve));
 }
 return {bot,sockets,event,advance:ms=>{time+=ms},resets:()=>resets};
}

test('428 preserves auth and backs off brief reconnects per bot until stable', async () => {
 const {bot,sockets,event,advance,resets} = setup();
 await bot.tick();
 for (const delay of [0,15000,30000,60000,120000,120000,0]) {
  const count = sockets.length;
  await event();
  advance(count === 7 ? 300000 : 1000);
  await event(428);
  if (delay) {
   advance(delay-1);
   await bot.tick();
   assert.equal(sockets.length,count);
   advance(1);
  }
  await Promise.all([bot.tick(),bot.tick()]);
  assert.equal(sockets.length,count+1);
 }
 assert.equal(resets(),0);
});

test('manual restart bypasses cooldown, pairing restart remains immediate and logout clears auth', async () => {
 const {bot,sockets,event,resets} = setup();
 await bot.tick(); await event(428); await bot.tick(); await event(428);
 await bot.tick(); assert.equal(sockets.length,2);
 await bot.action(1,'restart'); assert.equal(sockets.length,3);
 await event(515); await bot.tick(); assert.equal(sockets.length,4);
 await event(401); await bot.tick(); assert.equal(sockets.length,4);
 assert.equal(resets(),1);
});

test('stop during credential persistence cannot create an orphan socket', async () => {
 let resolve, signal; const promise = new Promise(done=>{resolve=done});
 const entered = new Promise(done=>{signal=done});
 const {bot,sockets} = setup({runtimeSecrets:async()=>{signal();await promise}});
 const starting = bot.tick();
 await entered;
 const stopping = bot.action(1,'stop');
 await new Promise(done=>setImmediate(done));
 resolve();
 await Promise.all([starting,stopping]);
 assert.equal(sockets.length,0);
});

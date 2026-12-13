import test from 'node:test';
import assert from 'node:assert/strict';
import {startTyping} from '../src/typing-presence.js';
test('typing begins immediately, renews, and pauses on cleanup',async t=>{
 t.mock.timers.enable({apis:['setInterval']});
 const calls=[],socket={sendPresenceUpdate:(...args)=>calls.push(args)};
 const stop=startTyping(socket,'123@s.whatsapp.net');
 assert.deepEqual(calls,[['composing','123@s.whatsapp.net']]);
 await Promise.resolve();await Promise.resolve();await Promise.resolve();
 t.mock.timers.tick(4000);
 assert.equal(calls.filter(c=>c[0]==='composing').length,2);
 stop();assert.equal(calls.at(-1)[0],'paused');
 t.mock.timers.tick(8000);
 assert.equal(calls.filter(c=>c[0]==='composing').length,2);
});
test('overlapping jobs and separate chats do not cancel one another',()=>{
 const calls=[],socket={sendPresenceUpdate:(...args)=>calls.push(args)};
 const a=startTyping(socket,'a'),b=startTyping(socket,'a'),c=startTyping(socket,'b');
 a();assert.equal(calls.filter(x=>x[0]==='paused').length,0);
 b();assert.deepEqual(calls.at(-1),['paused','a']);
 c();assert.deepEqual(calls.at(-1),['paused','b']);
});
test('presence failures and missing socket never block replies',async()=>{
 const stop=startTyping({sendPresenceUpdate:()=>Promise.reject(Error('offline'))},'a');
 stop();await Promise.resolve();startTyping(null,'a')();
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {reactionChange} from '../src/wa-reactions.js';
import {inboxView} from '../src/customer-inbox.js';
import {createMultiBot} from '../src/multibot.js';

const jid='123@lid',pn='456@s.whatsapp.net';
const target={remoteJid:jid,id:'original',fromMe:true};
const sender={remoteJid:jid,remoteJidAlt:pn,id:'reaction-1',fromMe:false};
test('reaction targets original message and identifies its author independently',()=>{
 assert.deepEqual(reactionChange(target,{key:sender,text:'❤️',senderTimestampMs:123}),{contacts:[jid,pn],external:'original',direction:'out',own:false,emoji:'❤️',timestamp:123});
 assert.equal(reactionChange({...target,fromMe:false},{key:{...sender,fromMe:true},text:'👍'}).own,true);
 assert.equal(reactionChange(target,{key:sender,senderTimestampMs:456}).emoji,'');
 assert.equal(reactionChange({...target,remoteJid:'123@g.us'},{key:sender,text:'👍'}),null);
 assert.equal(reactionChange(target,{key:{...sender,remoteJid:'status@broadcast'},text:'👍'}),null);
 assert.equal(reactionChange(target,{text:'👍'}),null);
});

test('inbox shows both reactions on the original message and escapes incoming text',()=>{
 const args={bot:'1',role:'owner',contacts:[],messages:[{id:5,direction:'out',body:'hola',created_at:new Date(),own_reaction:'👍',contact_reaction:'❤️'}],contact:jid,csrf:'x',connected:true,allowed:true};
 const html=inboxView(args);
 assert.match(html,/title="Tu reacción"[^>]*>👍/);
 assert.match(html,/title="Reacción del cliente"[^>]*>❤️/);
 assert.match(html,/value="" aria-label="Quitar reacción" aria-pressed="true">👍/);
 const escaped=inboxView({...args,messages:[{...args.messages[0],own_reaction:null,contact_reaction:'<script>'}]});
 assert.doesNotMatch(escaped,/<script>/);
 assert.match(escaped,/&lt;script&gt;/);
 assert.doesNotMatch(inboxView({...args,messages:[{...args.messages[0],own_reaction:null,contact_reaction:null}]}),/class="wa-reaction-badge"/);
});

test('runtime handles WhatsApp reaction event, raw upsert, and removal without AI or new messages',async()=>{
 const ev=new EventEmitter(),changes=[],messages=[],sent=[];
 const db={runtimeWanted:async()=>[{id:1}],runtimeSecret:async()=>null,runtimeSecrets:async()=>{},runtimeStatus:async()=>{},runtimeReaction:async(id,change)=>{changes.push({id,...change});return true},runtimeMessage:async(...args)=>{messages.push(args);return true},runtimeAllowed:async()=>true,runtimeConfig:async()=>({id:1,ai_enabled:true})};
 const bot=createMultiBot({db,key:'a'.repeat(64),load:async()=>({BufferJSON:{replacer:(k,v)=>v,reviver:(k,v)=>v},initAuthCreds:()=>({}),makeWASocket:()=>({ev,end(){},sendMessage:async(...args)=>{sent.push(args)}})})});
 await bot.tick();
 ev.emit('messages.reaction',[{key:target,reaction:{key:sender,text:'❤️',senderTimestampMs:1}}]);
 ev.emit('messages.upsert',{type:'notify',messages:[{key:{...sender,fromMe:true},message:{reactionMessage:{key:target,text:'👍',senderTimestampMs:2}}}]});
 ev.emit('messages.reaction',[{key:target,reaction:{key:sender,text:'',senderTimestampMs:3}}]);
 for(let i=0;i<20&&changes.length<3;i++)await new Promise(setImmediate);
 assert.deepEqual(changes.map(c=>[c.id,c.external,c.own,c.emoji]),[['1','original',false,'❤️'],['1','original',true,'👍'],['1','original',false,'']]);
 assert.equal(messages.length,0);
 assert.equal(sent.length,0);
});

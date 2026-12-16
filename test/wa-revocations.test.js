import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {canRevoke,revokeFromUpdate,revokeFromUpsert} from '../src/wa-revocations.js';
import {canEditText} from '../src/wa-edits.js';
import {inboxView} from '../src/customer-inbox.js';
import {createMultiBot} from '../src/multibot.js';

const jid='123@lid',pn='456@s.whatsapp.net',now=Date.now();
const original={id:1,external_id:'original',direction:'out',body:'Texto privado',created_at:new Date(now),wa_text_sent_at:now-30000};
const media={...original,id:2,external_id:'media',wa_text_sent_at:null,wa_sent_at:now-1000,attachment_name:'secret.jpg',attachment_available:true,attachment_mime:'image/jpeg'};
test('delete for everyone is limited to own messages with verified recent send time',()=>{
 assert.equal(canRevoke(original,now),true);assert.equal(canRevoke(media,now),true);
 for(const data of [{direction:'in'},{wa_revoked_at:now},{wa_sent_at:now-48*3600000},{wa_text_sent_at:null}])assert.equal(canRevoke({...original,...data},now),false);
 assert.equal(canEditText({...original,wa_revoked_at:now},now),false);
});

test('only explicit revoke events target the original ID and direct chat',()=>{
 const key={remoteJid:jid,remoteJidAlt:pn,id:'original',fromMe:false};
 const expected={contacts:[jid,pn],external:'original',direction:'in',timestamp:now};
 assert.deepEqual(revokeFromUpdate(key,{message:null,messageStubType:1,messageTimestamp:now}),expected);
 assert.deepEqual(revokeFromUpsert({key:{...key,id:'different-event'},message:{protocolMessage:{type:0,key:{id:'original'},timestampMs:now}}}),expected);
 assert.equal(revokeFromUpdate(key,{message:null}),null);
 assert.equal(revokeFromUpdate({...key,remoteJid:'123@g.us'},{messageStubType:1}),null);
 assert.equal(revokeFromUpsert({key,message:{protocolMessage:{type:14,key:{id:'original'}}}}),null);
});

test('revoked bubbles and quotes do not expose body, files, reactions or edit controls',()=>{
 const args={bot:'1',role:'agent',contacts:[],contact:jid,csrf:'x',connected:true,allowed:true};
 assert.match(inboxView({...args,messages:[original,media]}),/data-revoke-message/);
 assert.doesNotMatch(inboxView({...args,role:'viewer',messages:[original]}),/data-revoke-message/);
 const deleted={...media,wa_revoked_at:now,own_reaction:'👍',contact_reaction:'❤️',interpretation:'private transcription'};
 const html=inboxView({...args,messages:[deleted]});
 assert.match(html,/wa-revoked[^>]*>[^]*?Mensaje eliminado/);
 assert.doesNotMatch(html,/Texto privado|secret\.jpg|private transcription|👍|❤️|data-revoke-message|data-edit-message|data-quote-message|customer-attachment/);
 const reply={...original,id:3,body:'Respuesta',quoted_message_id:2};
 assert.match(inboxView({...args,messages:[deleted,reply]}),/data-quote-target="2"[^]*?<span>Mensaje eliminado<\/span>/);
});

test('runtime uses native revoke, ignores unrelated deletes, rejects unauthorized messages and skips revoked replays',async()=>{
 const ev=new EventEmitter(),sends=[],changes=[],rows=[],stamps=[];
 const incoming={...original,id:3,direction:'in',external_id:'incoming'},expired={...original,id:4,external_id:'old',wa_text_sent_at:now-49*3600000};
 const db={runtimeWanted:async()=>[{id:1}],runtimeSecret:async()=>null,runtimeSecrets:async()=>{},runtimeStatus:async()=>{},runtimeAllowed:async()=>true,runtimeChat:async(id,contact)=>contact===jid?[original,media,incoming,expired]:[],runtimeMessage:async(...args)=>{rows.push(args);return true},runtimeRevoke:async(id,ch)=>{changes.push([id,ch]);return true},runtimeStampSent:async(...args)=>stamps.push(args)};
 const bot=createMultiBot({db,key:'a'.repeat(64),load:async()=>({BufferJSON:{replacer:(k,v)=>v,reviver:(k,v)=>v},initAuthCreds:()=>({}),makeWASocket:()=>({ev,end(){},sendMessage:async(contact,payload)=>{sends.push({contact,payload});return {key:{id:'revoke-ok'}}}})})});
 await bot.tick();ev.emit('connection.update',{connection:'open'});await new Promise(setImmediate);
 await assert.rejects(bot.revoke(1,jid,'3'),/invalid_chat/);
 await assert.rejects(bot.revoke(1,jid,'4'),/revoke_expired/);
 await assert.rejects(bot.revoke(1,'456@lid','1'),/invalid_chat/);
 assert.equal(sends.length,0);
 ev.emit('messages.delete',{keys:[{remoteJid:jid,id:'incoming'}]});
 ev.emit('messages.update',[{key:{remoteJid:jid,id:'incoming'},update:{message:null,messageStubType:1,messageTimestamp:now}}]);
 ev.emit('messages.upsert',{type:'notify',messages:[{key:{remoteJid:jid,id:'raw-revoke'},message:{protocolMessage:{type:0,key:{id:'incoming'},timestampMs:now}}},{key:{remoteJid:jid,id:'incoming'},message:{conversation:'Texto que no debe reingresar'}}]});
 for(let i=0;i<20&&changes.length<2;i++)await new Promise(setImmediate);
 assert.deepEqual(changes.map(([id,c])=>[id,c.external,c.direction]),[['1','incoming','in'],['1','incoming','in']]);
 assert.equal(rows.length,0);assert.equal(sends.length,0);
 assert.deepEqual(await bot.revoke(1,jid,'2'),{saved:true});
 assert.deepEqual(sends[0],{contact:jid,payload:{delete:{remoteJid:jid,id:'media',fromMe:true}}});
 assert.equal(changes[2][1].external,'media');assert.equal(changes[2][1].direction,'out');
 assert.equal(rows.length,0);
});

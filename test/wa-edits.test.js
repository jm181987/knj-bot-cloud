import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {waTimestamp,plainText,canEditText,editFromUpdate,editFromUpsert} from '../src/wa-edits.js';
import {inboxView} from '../src/customer-inbox.js';
import {createMultiBot} from '../src/multibot.js';

const jid='123@lid',pn='456@s.whatsapp.net',now=Date.now();
const target={id:1,external_id:'original',direction:'out',body:'Texto original',created_at:new Date(now),wa_text_sent_at:now-30000};
const editKey={remoteJid:jid,remoteJidAlt:pn,id:'original',fromMe:false};
const editMessage={editedMessage:{message:{conversation:'Texto corregido'}}};

test('only known recent outgoing text can be edited, using WhatsApp timestamp rather than insertion date',()=>{
 assert.equal(canEditText(target,now),true);
 assert.equal(canEditText({...target,direction:'in'},now),false);
 assert.equal(canEditText({...target,wa_text_sent_at:now-15*60*1000},now),false);
 assert.equal(canEditText({...target,wa_text_sent_at:null},now),false);
 assert.equal(canEditText({...target,attachment_name:'photo.jpg'},now),false);
 assert.equal(waTimestamp(Math.floor(now/1000)),Math.floor(now/1000)*1000);
 assert.equal(waTimestamp(now),now);
 assert.equal(waTimestamp(0),null);
 assert.equal(plainText({imageMessage:{caption:'foto'}}),null);
 assert.equal(plainText({ephemeralMessage:{message:{conversation:'private'}}}),null);
});

test('normal edit events and raw protocol edits target the original ID and direction, not the event ID',()=>{
 const time=Math.floor(now/1000);
 assert.deepEqual(editFromUpdate(editKey,{message:editMessage,messageTimestamp:time}),{contacts:[jid,pn],external:'original',direction:'in',body:'Texto corregido',timestamp:time*1000});
 const raw={key:{...editKey,id:'edit-event',fromMe:true},message:{protocolMessage:{type:14,key:{remoteJid:jid,id:'original',fromMe:true},editedMessage:{extendedTextMessage:{text:'Nuevo'}},timestampMs:now}}};
 assert.deepEqual(editFromUpsert(raw),{contacts:[jid,pn],external:'original',direction:'out',body:'Nuevo',timestamp:now});
 assert.equal(editFromUpdate({...editKey,remoteJid:'123@g.us'},{message:editMessage}),null);
 assert.equal(editFromUpdate(editKey,{message:{conversation:'normal'}}),null);
 assert.equal(editFromUpdate(editKey,{message:{editedMessage:{message:{imageMessage:{caption:'foto'}}}}}),null);
});

test('inbox only offers edit for authorized recent outgoing text and shows edits for both directions',()=>{
 const args={bot:'1',role:'agent',contacts:[],contact:jid,csrf:'x',connected:true,allowed:true};
 const html=inboxView({...args,messages:[{...target,wa_edited_at:now}]});
 assert.match(html,/data-edit-message/);assert.match(html,/Mensaje editado">Editado/);
 for(const overrides of [{direction:'in'},{wa_text_sent_at:null},{wa_text_sent_at:now-900001},{attachment_name:'foto.jpg'}])assert.doesNotMatch(inboxView({...args,messages:[{...target,...overrides}]}),/data-edit-message/);
 assert.doesNotMatch(inboxView({...args,role:'viewer',messages:[target]}),/data-edit-message/);
 assert.doesNotMatch(inboxView({...args,connected:false,messages:[target]}),/data-edit-message/);
});

test('runtime syncs edits without inserting a separate message or triggering AI; sends only authorized native edits',async()=>{
 const ev=new EventEmitter(),changes=[],rows=[],sends=[],stamps=[];
 const original={...target},incoming={...target,id:2,external_id:'incoming',direction:'in'},old={...target,id:3,external_id:'old',wa_text_sent_at:now-900001};
 const db={runtimeWanted:async()=>[{id:1}],runtimeSecret:async()=>null,runtimeSecrets:async()=>{},runtimeStatus:async()=>{},runtimeAllowed:async()=>true,runtimeChat:async(id,contact)=>contact===jid?[original,incoming,old]:[],runtimeMessage:async(...args)=>{rows.push(args);return true},runtimeStampText:async(...args)=>stamps.push(args),runtimeSetManual:async()=>{},runtimeEditText:async(id,ch)=>{changes.push([id,ch]);return true}};
 const bot=createMultiBot({db,key:'a'.repeat(64),load:async()=>({BufferJSON:{replacer:(k,v)=>v,reviver:(k,v)=>v},initAuthCreds:()=>({}),makeWASocket:()=>({ev,end(){},sendMessage:async(contact,payload)=>{sends.push({contact,payload});return {key:{id:'event'+sends.length},messageTimestamp:Math.floor(now/1000)}}})})});
 await bot.tick();ev.emit('connection.update',{connection:'open'});await new Promise(setImmediate);
 await assert.rejects(bot.edit(1,jid,'2','No'),/invalid_chat/);
 await assert.rejects(bot.edit(1,jid,'3','No'),/edit_expired/);
 await assert.rejects(bot.edit(1,'456@lid','1','No'),/invalid_chat/);
 assert.equal(sends.length,0);
 ev.emit('messages.update',[{key:{...editKey,id:'incoming'},update:{message:editMessage,messageTimestamp:Math.floor(now/1000)}}]);
 ev.emit('messages.upsert',{type:'notify',messages:[{key:{remoteJid:jid,id:'edit-event',fromMe:false},message:{protocolMessage:{type:14,key:{id:'incoming'},editedMessage:{conversation:'Otra corrección'},timestampMs:now}}}]});
 for(let i=0;i<20&&changes.length<2;i++)await new Promise(setImmediate);
 assert.deepEqual(changes.map(([id,c])=>[id,c.external,c.direction,c.body]),[['1','incoming','in','Texto corregido'],['1','incoming','in','Otra corrección']]);
 assert.equal(rows.length,0);assert.equal(sends.length,0);
 assert.deepEqual(await bot.edit(1,jid,'1','Texto nuevo'),{saved:true});
 assert.deepEqual(sends[0],{contact:jid,payload:{text:'Asesor humano:\nTexto nuevo',edit:{remoteJid:jid,id:'original',fromMe:true}}});
 assert.equal(changes[2][1].external,'original');assert.equal(changes[2][1].body,'Texto nuevo');assert.equal(rows.length,0);
 await bot.send(1,jid,'Nuevo mensaje');assert.equal(stamps.length,1);assert.equal(stamps[0][2],'event2');
});

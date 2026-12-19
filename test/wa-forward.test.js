import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {forwardDescriptor,canOfferForward,forwardCaption} from '../src/wa-forward.js';
import {inboxView} from '../src/customer-inbox.js';
import {createMultiBot} from '../src/multibot.js';

const source='123@lid',dest='456@lid',jpeg=Buffer.from([255,216,255,224,0,0]);
const textMessage={id:'1',external_id:'txt',direction:'in',body:'Hola',wa_forward_kind:'text',created_at:new Date()};
const mediaMessage={...textMessage,id:'2',external_id:'media',body:'[Imagen]',attachment_kind:'image',attachment_available:true,attachment_name:'photo.jpg',wa_forward_kind:'image'};
const archived={...mediaMessage,id:'3',external_id:'archived',body:'[Imagen: photo.jpg]\nFoto archivada'};
const blocked={...textMessage,id:'4',external_id:'private',wa_forward_kind:'blocked'};
const revoked={...textMessage,id:'5',external_id:'revoked',wa_revoked_at:Date.now()};
const rawMedia={key:{remoteJid:source,id:'media',fromMe:false},message:{imageMessage:{caption:'Foto',url:'https://example.invalid/media',mediaKey:Buffer.from('test'),contextInfo:{participant:'private',stanzaId:'quoted',quotedMessage:{conversation:'private'}}}}};

test('only ordinary supported content is forwardable and native payload strips private quote metadata',()=>{
 assert.deepEqual(forwardDescriptor({extendedTextMessage:{text:'Hola',contextInfo:{isForwarded:true}}}),{kind:'text',forwarded:true,message:{conversation:'Hola'}});
 const raw=forwardDescriptor(rawMedia.message);
 assert.equal(raw.kind,'image');assert.equal(raw.native,true);
 assert.equal(raw.message.imageMessage.contextInfo,undefined);
 assert.equal(raw.message.imageMessage.caption,'Foto');
 for(const m of [{viewOnceMessage:{message:rawMedia.message}},{viewOnceMessageV2Extension:{message:rawMedia.message}},{ephemeralMessage:{message:{conversation:'private'}}},{imageMessage:{viewOnce:true}},{extendedTextMessage:{text:'secret',contextInfo:{expiration:60}}},{protocolMessage:{type:0}}])assert.equal(forwardDescriptor(m).kind,'blocked');
 assert.equal(forwardCaption('[Imagen: photo.jpg]\nHola'),'Hola');
});

test('forward controls respect message privacy and role; forwarded messages show a label',()=>{
 const args={bot:'1',role:'agent',contacts:[],contact:source,csrf:'x',connected:true,allowed:true};
 assert.equal(canOfferForward(textMessage),true);assert.equal(canOfferForward(mediaMessage),true);assert.equal(canOfferForward(blocked),false);assert.equal(canOfferForward(revoked),false);
 assert.match(inboxView({...args,messages:[{...textMessage,wa_forwarded:true}]}),/Reenviado/);
 assert.match(inboxView({...args,messages:[textMessage]}),/data-forward-message/);
 assert.doesNotMatch(inboxView({...args,messages:[blocked,revoked]}),/data-forward-message/);
 assert.doesNotMatch(inboxView({...args,role:'viewer',messages:[textMessage]}),/data-forward-message/);
});

test('runtime forwards text and native cached media only to an existing conversation, and reuploads archived media when needed',async()=>{
 const ev=new EventEmitter(),sends=[],manual=[],metadata=[],history=[],archives=[];
 const file={content:jpeg,filename:'photo.jpg',mime:'image/jpeg',kind:'image'};
 const db={runtimeWanted:async()=>[{id:1}],runtimeSecret:async()=>null,runtimeSecrets:async()=>{},runtimeStatus:async()=>{},runtimeAllowed:async()=>true,
 runtimeChat:async(id,contact)=>contact===source?[textMessage,mediaMessage,archived,blocked,revoked]:contact===dest?[{...textMessage,id:'99'}]:[],
 runtimeSetManual:async(...args)=>manual.push(args),
 runtimeMessage:async(...args)=>{history.push(args);return true},runtimeOutgoingAttachment:async(...args)=>history.push(args),
 runtimeStampForward:async(...args)=>metadata.push(args),runtimeStampText:async()=>{},runtimeStampSent:async()=>{},runtimeAttachment:async(id,contact,messageId)=>contact===source&&['2','3'].includes(String(messageId))?file:null,
 runtimeStoreAttachment:async(...args)=>{archives.push(args);return true},runtimeReplyResult:async()=>{},runtimeMediaResult:async()=>{},tenantNameSave:async()=>{}};
 const bot=createMultiBot({db,key:'a'.repeat(64),load:async()=>({BufferJSON:{replacer:(k,v)=>v,reviver:(k,v)=>v},initAuthCreds:()=>({}),makeWASocket:()=>({ev,end(){},sendMessage:async(contact,payload)=>{sends.push({contact,payload});return {key:{id:'fwd-'+sends.length}}}})})});
 await bot.tick();ev.emit('connection.update',{connection:'open'});await new Promise(setImmediate);
 for(const [messageId,target] of [['5',dest],['4',dest],['99',dest],['1','999@lid'],['1',source]])await assert.rejects(bot.forward(1,source,messageId,target),/invalid_chat|invalid_destination|forward_unavailable/);
 assert.equal(sends.length,0);assert.equal(manual.length,0);
 assert.deepEqual(await bot.forward(1,source,'1',dest),{historySaved:true,forwarded_message_id:'fwd-1'});
 assert.deepEqual(sends[0],{contact:dest,payload:{forward:{key:{remoteJid:source,id:'txt',fromMe:false},message:{conversation:'Hola'}},force:true}});
 assert.deepEqual(manual[0],[1,dest,true]);assert.deepEqual(metadata.at(-1),[1,dest,'fwd-1','out','text',true]);
 ev.emit('messages.upsert',{type:'append',messages:[rawMedia]});
 await new Promise(setImmediate);
 assert.deepEqual(await bot.forward(1,source,'2',dest),{historySaved:true,archiveSaved:true,forwarded_message_id:'fwd-2'});
 assert.equal(sends[1].payload.forward.message.imageMessage.contextInfo,undefined);
 assert.equal(sends[1].payload.force,true);assert.equal(archives[0][1],dest);
 assert.deepEqual(await bot.forward(1,source,'3',dest),{historySaved:true,archiveSaved:true,sent_message_id:'fwd-3',forwarded_message_id:'fwd-3'});
 assert.equal(sends[2].payload.caption,'Foto archivada');assert.deepEqual(sends[2].payload.contextInfo,{isForwarded:true,forwardingScore:1});
 assert.deepEqual(sends[2].payload.image,jpeg);assert.deepEqual(metadata.at(-1),[1,dest,'fwd-3','out','image',true]);
 assert.equal(manual.every(row=>row[1]===dest),true);
});

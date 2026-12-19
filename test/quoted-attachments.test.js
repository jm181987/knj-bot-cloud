import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {Readable} from 'node:stream';
import {spawnSync} from 'node:child_process';
import {createMultiBot} from '../src/multibot.js';
import {readChatAttachment} from '../src/chat-attachments.js';

const person='123@lid',jpeg=Buffer.from([255,216,255,224,0,0]);
const original={id:'17',direction:'in',body:'Mensaje original',external_id:'original'};
const textQuote={key:{remoteJid:person,id:'original',fromMe:false},message:{conversation:'Mensaje original'}};
const picture={id:'18',direction:'out',body:'[Imagen: foto.jpg]',external_id:'picture',attachment_name:'foto.jpg'};
const pictureQuote={key:{remoteJid:person,id:'picture',fromMe:true},message:{imageMessage:{caption:'foto'}}};

async function multipart(ids){
 const form=new FormData();form.append('file',new Blob([jpeg],{type:'image/jpeg'}),'photo.jpg');
 for(const id of ids)form.append('quoteId',id);
 const req=new Request('http://localhost',{method:'POST',body:form});
 const stream=Readable.from([Buffer.from(await req.arrayBuffer())]);stream.headers={'content-type':req.headers.get('content-type')};
 return readChatAttachment(stream);
}
test('multipart quote ID is optional, bounded and cannot be duplicated',async()=>{
 assert.equal((await multipart([])).quoteId,undefined);
 assert.equal((await multipart(['17'])).quoteId,'17');
 for(const ids of [['17','18'],['0'],['-1'],['abc'],['9223372036854775808'],['']])await assert.rejects(multipart(ids),/invalid_chat/);
});

async function setup(){
 const ev=new EventEmitter(),sends=[],saved=[],generated=[],relayed=[],manual=[],archives=[];let quoteFailure=false;
 const socket={ev,end(){},user:{id:'999@s.whatsapp.net'},waUploadToServer:async()=>{},relayMessage:async(...args)=>relayed.push(args),sendMessage:async(contact,payload,options)=>{sends.push({contact,payload,options});return {key:{id:'sent-'+sends.length},message:payload.audio?{audioMessage:{ptt:payload.ptt,mimetype:payload.mimetype}}:{},bytes:payload.audio}}};
 const db={runtimeWanted:async()=>[{id:1}],runtimeSecret:async()=>null,runtimeSecrets:async()=>{},runtimeStatus:async()=>{},runtimeAllowed:async()=>true,runtimeChat:async(id,contact)=>contact===person?[original,picture]:[],runtimeSetManual:async(...args)=>manual.push(args),runtimeMessage:async()=>true,runtimeOutgoingAttachment:async()=>{},runtimeSaveQuote:async(...args)=>{if(quoteFailure)throw Error('db');saved.push(args)},runtimeStoreAttachment:async(...args)=>{archives.push(args);return true}};
 const bot=createMultiBot({db,key:'a'.repeat(64),load:async()=>({BufferJSON:{replacer:(k,v)=>v,reviver:(k,v)=>v},initAuthCreds:()=>({}),makeWASocket:()=>socket,generateWAMessage:async(contact,payload,options)=>{generated.push({contact,payload,options});return {key:{id:'generated-'+generated.length},message:{audioMessage:{mimetype:payload.mimetype}},bytes:payload.audio}},downloadMediaMessage:async sent=>Readable.from([sent.bytes])})});
 await bot.tick();ev.emit('connection.update',{connection:'open'});await new Promise(setImmediate);
 return {bot,sends,saved,manual,archives,generated,relayed,ev,setQuoteFailure:()=>quoteFailure=true};
}

test('quoted attachments are only sent for a valid same-chat original, save the reference, and retain archive on quote persistence failure',async()=>{
 const x=await setup(),image={bytes:jpeg,mime:'image/jpeg',name:'photo.jpg'};
 await assert.rejects(x.bot.sendAttachment(1,person,{...image,quoteId:'999'}),/invalid_chat/);
 await assert.rejects(x.bot.sendAttachment(1,person,{...image,quoteId:'18'}),/quote_unavailable/);
 assert.equal(x.manual.length,0);assert.equal(x.sends.length,0);
 assert.deepEqual(await x.bot.sendAttachment(1,person,{...image,quoteId:'17'}),{historySaved:true,archiveSaved:true,sent_message_id:'sent-1',quoteSaved:true});
 assert.deepEqual(x.sends[0].options,{quoted:textQuote});assert.deepEqual(x.saved[0],[1,person,'sent-1','17']);
 x.ev.emit('messages.upsert',{type:'append',messages:[pictureQuote]});
 assert.deepEqual(await x.bot.sendAttachment(1,person,{...image,quoteId:'18'}),{historySaved:true,archiveSaved:true,sent_message_id:'sent-2',quoteSaved:true});
 assert.deepEqual(x.sends[1].options,{quoted:pictureQuote});
 x.setQuoteFailure();
 assert.deepEqual(await x.bot.sendAttachment(1,person,{...image,quoteId:'17'}),{historySaved:true,archiveSaved:true,sent_message_id:'sent-3',quoteSaved:false});
 assert.equal(x.archives.length,3);
 assert.deepEqual(await x.bot.sendAttachment(1,person,image),{historySaved:true,archiveSaved:true,sent_message_id:'sent-4'});
 assert.equal(x.sends[3].options,undefined);
});

test('audio quote survives native Opus send and verified MP3 relay path',async(t)=>{
 if(spawnSync('ffmpeg',['-version']).status!==0){t.skip('ffmpeg unavailable');return}
 const source=spawnSync('ffmpeg',['-v','error','-f','lavfi','-i','sine=frequency=400:duration=0.25','-f','wav','pipe:1']);
 assert.equal(source.status,0);
 const x=await setup();
 const input={bytes:source.stdout,voice:true,quoteId:'17'};
 assert.deepEqual(await x.bot.sendAttachment(1,person,{...input,audioMode:'ptt'}),{historySaved:true,archiveSaved:true,sent_message_id:'sent-1',quoteSaved:true,mediaVerified:true});
 assert.equal(x.sends[0].payload.ptt,true);assert.deepEqual(x.sends[0].options.quoted,textQuote);
 assert.deepEqual(await x.bot.sendAttachment(1,person,{...input,audioMode:'mp3'}),{historySaved:true,archiveSaved:true,sent_message_id:'generated-1',quoteSaved:true,mediaVerified:true});
 assert.equal(x.generated[0].payload.ptt,false);assert.deepEqual(x.generated[0].options.quoted,textQuote);
 assert.equal(x.relayed.length,1);assert.equal(x.relayed[0][2].messageId,'generated-1');
 assert.deepEqual(x.saved.map(row=>row.slice(2)),[['sent-1','17'],['generated-1','17']]);
});

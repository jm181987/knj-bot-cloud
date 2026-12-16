import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {extractQuotedReply} from '../src/wa-quotes.js';
import {inboxView} from '../src/customer-inbox.js';
import {createMultiBot} from '../src/multibot.js';

const jid='123@lid', pn='456@s.whatsapp.net';
const key={remoteJid:jid,remoteJidAlt:pn,id:'reply'};
const quotedMessage={conversation:'Mensaje original'};
const contextInfo={stanzaId:'original',quotedMessage};
const reply={key,message:{extendedTextMessage:{text:'Respuesta',contextInfo}}};
test('extracts text and attachment references, handles wrappers and rejects other chats',()=>{
 assert.deepEqual(extractQuotedReply(reply),{external:'original',preview:'Mensaje original'});
 assert.deepEqual(extractQuotedReply({key,message:{documentWithCaptionMessage:{message:{documentMessage:{contextInfo:{...contextInfo,remoteJid:pn,quotedMessage:{imageMessage:{caption:'Foto'}}}}}}}}),{external:'original',preview:'[Imagen] Foto'});
 assert.deepEqual(extractQuotedReply({key,message:{extendedTextMessage:{contextInfo:{...contextInfo,quotedMessage:{audioMessage:{}}}}}}),{external:'original',preview:'[Audio]'});
 assert.equal(extractQuotedReply({key,message:{extendedTextMessage:{contextInfo:{...contextInfo,remoteJid:'789@lid'}}}}),null);
 assert.equal(extractQuotedReply({key,message:{extendedTextMessage:{contextInfo:{...contextInfo,remoteJid:'123@g.us'}}}}),null);
 assert.equal(extractQuotedReply({key:{...key,id:'original'},message:reply.message}),null);
 assert.equal(extractQuotedReply({key,message:{viewOnceMessage:{message:reply.message}}}),null);
 assert.equal(extractQuotedReply({key,message:{extendedTextMessage:{contextInfo:{...contextInfo,quotedMessage:{viewOnceMessage:{message:{imageMessage:{caption:'private'}}}}}}}}).preview,'Contenido no disponible');
 assert.equal(extractQuotedReply({key,message:{extendedTextMessage:{contextInfo:{...contextInfo,quotedMessage:{imageMessage:{caption:'private',viewOnce:true}}}}}}).preview,'Contenido no disponible');
 assert.equal(extractQuotedReply({key,message:{conversation:'normal'}}),null);
});

test('inbox displays resolved replies and safely falls back when original is missing or outside the visible page',()=>{
 const args={bot:'1',role:'owner',contacts:[],contact:jid,csrf:'x',connected:true,allowed:true};
 const base={created_at:new Date(),direction:'in'};
 const original={...base,id:1,direction:'out',body:'Mensaje original'};
 const response={...base,id:2,body:'Respuesta',quoted_external_id:'original',resolved_quoted_message_id:1};
 let html=inboxView({...args,messages:[original,response]});
 assert.match(html,/data-quote-target="1" role="button" tabindex="0" aria-label="Ir al mensaje citado"><strong>Tú<\/strong><span>Mensaje original<\/span>/);
 html=inboxView({...args,messages:[{...response,resolved_quoted_message_id:null,quoted_preview:'<img src=x onerror=alert(1)>'}]});
 assert.match(html,/Mensaje citado<\/strong><span>&lt;img/);
 assert.doesNotMatch(html,/data-quote-target=|<img src=x/);
 html=inboxView({...args,messages:[{...response,quoted_direction:'out',quoted_body:'Mensaje más antiguo'}]});
 assert.match(html,/<strong>Tú<\/strong><span>Mensaje más antiguo<\/span>/);
 assert.doesNotMatch(html,/data-quote-target=/);
 assert.match(inboxView({...args,messages:[original,{...response,resolved_quoted_message_id:null,quoted_external_id:null,quoted_message_id:1}]}),/data-quote-target="1"/);
});

test('receiving and sending a quoted message from a linked phone persists reference without altering message body',async()=>{
 const ev=new EventEmitter(),rows=[],quotes=[],sent=[];
 const db={runtimeWanted:async()=>[{id:1}],runtimeSecret:async()=>null,runtimeSecrets:async()=>{},runtimeStatus:async()=>{},tenantNameSave:async()=>{},runtimeMessage:async(...args)=>{rows.push(args);return true},runtimeSaveQuoteReference:async(...args)=>quotes.push(args),runtimeReplyResult:async()=>{}};
 const bot=createMultiBot({db,key:'a'.repeat(64),load:async()=>({BufferJSON:{replacer:(k,v)=>v,reviver:(k,v)=>v},initAuthCreds:()=>({}),makeWASocket:()=>({ev,end(){},sendMessage:async(...args)=>sent.push(args)})})});
 await bot.tick();
 ev.emit('messages.upsert',{type:'append',messages:[reply,{...reply,key:{...key,id:'from-phone',fromMe:true}}]});
 for(let i=0;i<20&&quotes.length<2;i++)await new Promise(setImmediate);
 assert.deepEqual(rows.map(r=>[r[2],r[3],r[4]]),[['reply','in','Respuesta'],['from-phone','out','Respuesta']]);
 assert.deepEqual(quotes.map(q=>[q[2],q[3],q[4]]),[['reply','in',{external:'original',preview:'Mensaje original'}],['from-phone','out',{external:'original',preview:'Mensaje original'}]]);
 assert.equal(sent.length,0);
});

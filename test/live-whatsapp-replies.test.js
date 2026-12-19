import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {createMultiBot} from '../src/multibot.js';
import {converse,defaults} from '../src/booking.js';
import {createStudio} from '../src/studio.js';
test('history followed by live notification generates and sends exactly one response',async()=>{
 const rows=new Map(),sent=[],calls=[],ev=new EventEmitter();
 const socket={ev,end(){},sendPresenceUpdate:async()=>{},sendMessage:async(contact,message)=>{sent.push({contact,message});return {key:{id:'out1'}}}};
 const cfg={id:1,name:'Bot',prompt:'custom',ai_enabled:true};
 const db={runtimeWanted:async()=>[{id:1}],runtimeSecret:async()=>null,runtimeSecrets:async()=>{},runtimeStatus:async()=>{},tenantNameSave:async()=>{},runtimeConfig:async()=>cfg,runtimeAllowed:async()=>true,runtimeManual:async()=>false,tenantRules:async()=>[],runtimeReserve:async()=>true,tenantKnowledge:async()=>'',runtimeChat:async()=>[...rows.values()],runtimeMessage:async(id,contact,external,direction,body)=>{if(rows.has(external))return false;rows.set(external,{contact,external_id:external,direction,body});return true},runtimeReplyResult:async(id,external,status)=>{rows.get(external).reply_status=status},runtimeClaimLive:async(id,contact,external)=>{const row=rows.get(external);if(row?.contact!==contact||row.reply_status!=='history')return false;row.reply_status='queued';return true}};
 const studio=createStudio({env:{AI_GATEWAY_URL:'https://example.com/v1',AI_GATEWAY_KEY:'test',AI_MODEL:'model'},request:async(url,opts)=>{calls.push(JSON.parse(opts.body));return new Response(JSON.stringify({choices:[{message:{content:'respuesta'}}]}))}});
 const bot=createMultiBot({db,key:'a'.repeat(64),sharedAI:studio,load:async()=>({BufferJSON:{replacer:(k,v)=>v,reviver:(k,v)=>v},initAuthCreds:()=>({}),makeWASocket:()=>socket})});
 await bot.tick();ev.emit('connection.update',{connection:'open'});
 const msg={key:{remoteJid:'123@lid',id:'in1'},message:{conversation:'hola'}};
 ev.emit('messages.upsert',{type:'append',messages:[msg]});await new Promise(setImmediate);
 assert.equal(rows.get('in1').reply_status,'history');assert.equal(sent.length,0);
 ev.emit('messages.upsert',{type:'notify',messages:[msg,msg]});
 for(let i=0;i<20&&rows.get('in1').reply_status!=='sent';i++)await new Promise(setImmediate);
 assert.equal(rows.get('in1').reply_status,'sent');assert.equal(sent.length,1);assert.equal(sent[0].contact,'123@lid');assert.equal(sent[0].message.text,'Asistente virtual:\nrespuesta');assert.equal(calls.length,1);assert.match(calls[0].messages[0].content,/custom/);
});

test('WhatsApp meeting with Maiko starts the native booking workflow before the language model and saves a confirmed appointment',async()=>{
 const rows=new Map(),sent=[],ev=new EventEmitter(),agenda={config:{...defaults,enabled:true,approval:false,services:'Reunión|30|0',staff:'Maiko,Ana'},rows:[],sessions:{}};
 const now=Date.parse('2027-03-01T11:00:00Z'), cfg={id:1,name:'Bot',prompt:'custom',ai_enabled:true};
 const socket={ev,end(){},sendPresenceUpdate:async()=>{},sendMessage:async(contact,message)=>{sent.push({contact,message});return {key:{id:'out'+sent.length}}}};
 const db={runtimeWanted:async()=>[{id:1}],runtimeSecret:async()=>null,runtimeSecrets:async()=>{},runtimeStatus:async()=>{},tenantNameSave:async()=>{},runtimeConfig:async()=>cfg,runtimeAllowed:async()=>true,runtimeManual:async()=>false,bookingReply:async(id,who,body)=>{assert.equal(String(id),'1');assert.equal(who,'whatsapp:123@lid');const answer=converse(agenda,who,body,now);return answer?{answer,source:'rule'}:null},runtimeChat:async()=>[...rows.values()],runtimeMessage:async(id,contact,external,direction,body)=>{if(rows.has(external))return false;rows.set(external,{contact,external_id:external,direction,body});return true},runtimeReplyResult:async(id,external,status)=>{rows.get(external).reply_status=status}};
 const studio=createStudio({env:{AI_GATEWAY_URL:'https://example.com/v1',AI_GATEWAY_KEY:'test',AI_MODEL:'model'},request:async()=>assert.fail('booking must not fall back to the AI gateway')});
 const bot=createMultiBot({db,key:'a'.repeat(64),sharedAI:studio,load:async()=>({BufferJSON:{replacer:(k,v)=>v,reviver:(k,v)=>v},initAuthCreds:()=>({}),makeWASocket:()=>socket})});
 await bot.tick();ev.emit('connection.update',{connection:'open'});
 const conversation=['Me gustaría reunirme con Maiko mañana','a las 10','Ana Pérez','099123456','sí, confirmo'];
 for(let i=0;i<conversation.length;i++){
  const external='in'+(i+1);ev.emit('messages.upsert',{type:'notify',messages:[{key:{remoteJid:'123@lid',id:external},message:{conversation:conversation[i]}}]});
  for(let n=0;n<200&&rows.get(external)?.reply_status!=='sent';n++)await new Promise(r=>setTimeout(r,25));
  assert.equal(rows.get(external)?.reply_status,'sent');
  if(i<conversation.length-1)assert.equal(agenda.rows.length,0);
 }
 assert.equal(sent.length,conversation.length);assert.match(sent[0].message.text,/2027-03-02 con Maiko/);
 assert.match(sent.at(-1).message.text,/Cita confirmada/);
 assert.equal(agenda.rows.length,1);assert.equal(agenda.rows[0].who,'whatsapp:123@lid');assert.equal(agenda.rows[0].person,'Maiko');assert.equal(agenda.rows[0].name,'Reunión');assert.equal(agenda.rows[0].when,'2027-03-02 10:00');
});

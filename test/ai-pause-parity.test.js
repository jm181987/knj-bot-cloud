import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {createMultiBot} from '../src/multibot.js';
import {createStudio} from '../src/studio.js';

// Engine-level parity for an external CRM (KNJ provider): pause AI per
// conversation, human replies without double answer, bot replies visible via
// message.sent with origin, real phone + name resolved from a LID chat.
test('paused conversation: incoming saved+webhooked, AI silent, human sends, resume restores AI',async()=>{
 const rows=new Map(),sent=[],events=[],aliases=[],names=[],manual=new Set(),ev=new EventEmitter();
 let aiCalls=0,followupClaims=0,clock=Date.now();
 const lid='123456@lid',pn='59894920949@s.whatsapp.net';
 const socket={ev,end(){},sendPresenceUpdate:async()=>{},
  sendMessage:async(contact,message)=>{sent.push({contact,message});return {key:{id:'out'+sent.length}}}};
 const cfg={id:1,name:'Bot',prompt:'custom',ai_enabled:true,conversation_settings:{followupEnabled:true,followupHours:24}};
 const db={
  runtimeWanted:async()=>[{id:1}],runtimeSecret:async()=>null,runtimeSecrets:async()=>{},runtimeStatus:async()=>{},
  tenantNameSave:async(id,v)=>names.push(v),tenantContactName:async()=>'María',
  runtimeContactAliasSave:async(id,l,p)=>aliases.push([l,p]),
  runtimeContactAlias:async()=>({lid,pn}),
  runtimeConfig:async()=>cfg,runtimeAllowed:async()=>true,
  runtimeManual:async(id,contact)=>manual.has(contact),
  runtimeSetManual:async(id,contact,value)=>{value?manual.add(contact):manual.delete(contact)},
  tenantRules:async()=>[],runtimeReserve:async()=>true,tenantKnowledge:async()=>'',
  runtimeChat:async()=>[...rows.values()],
  runtimeMessage:async(id,contact,external,direction,body,live,origin)=>{
   const existing=rows.get(external);
   if(existing){if(origin)existing.origin=origin;return false}
   rows.set(external,{contact,external_id:external,direction,body,origin:origin||null});return true},
  runtimeReplyResult:async(id,external,status)=>{rows.get(external).reply_status=status},
  followupCandidates:async()=>[{contact:lid,id:99,body:'propuesta'}],
  claimFollowup:async()=>{followupClaims++;return true},
  followupConsentStatus:async()=>true
 };
 const studio=createStudio({env:{AI_GATEWAY_URL:'https://example.com/v1',AI_GATEWAY_KEY:'test',AI_MODEL:'model'},
  request:async()=>{aiCalls++;return new Response(JSON.stringify({choices:[{message:{content:'respuesta IA'}}]}))}});
 const bot=createMultiBot({db,key:'a'.repeat(64),sharedAI:studio,now:()=>clock,
  load:async()=>({BufferJSON:{replacer:(k,v)=>v,reviver:(k,v)=>v},initAuthCreds:()=>({}),makeWASocket:()=>socket}),
  onMessage:(id,event,message)=>events.push([event,message])});
 await bot.tick();ev.emit('connection.update',{connection:'open'});
 const waitFor=async(fn)=>{for(let i=0;i<200&&!fn();i++)await new Promise(r=>setTimeout(r,25));assert.ok(fn())};
 const incoming=(id,body)=>ev.emit('messages.upsert',{type:'notify',messages:[
  {key:{remoteJid:lid,remoteJidAlt:pn,id},pushName:'María',message:{conversation:body}}]});

 // CRM pauses by phone JID; the chat itself is addressed by LID.
 manual.add(pn);
 incoming('in1','hola, quiero un humano');
 await waitFor(()=>rows.get('in1')?.reply_status==='manual');
 assert.equal(sent.length,0,'AI must not reply while paused');
 assert.equal(aiCalls,0);
 assert.deepEqual(aliases,[[lid,pn]]);
 assert.ok(names.some(n=>n.contact===lid&&n.name==='María'));
 assert.ok(names.some(n=>n.contact===pn&&n.name==='María'));
 const received=events.find(([e])=>e==='message.received')[1];
 assert.equal(received.phone,'59894920949');
 assert.equal(received.jid,pn);assert.equal(received.lid,lid);
 assert.equal(received.contact_name,'María');assert.equal(received.origin,'contact');
 assert.equal(received.direction,'in');assert.equal(received.from_me,false);
 assert.equal(received.sender_type,'customer');assert.equal(received.sender_name,'María');

 // Human replies through the API path: visible as message.sent/human.
 const human=await bot.sendApi(1,pn,{text:'Te atiendo yo'});
 assert.equal(human.origin,'human');
 await waitFor(()=>events.some(([e,m])=>e==='message.sent'&&m.origin==='human'));
 const humanEvent=events.find(([e,m])=>e==='message.sent'&&m.origin==='human')[1];
 assert.equal(humanEvent.id,human.id);
 assert.equal(humanEvent.phone,'59894920949');assert.equal(humanEvent.lid,lid);
 assert.equal(humanEvent.contact_name,'María');assert.equal(humanEvent.body,'Te atiendo yo');
 assert.equal(humanEvent.direction,'out');assert.equal(humanEvent.from_me,true);
 assert.equal(humanEvent.sender_type,'human');assert.equal(humanEvent.sender_name,null);
 assert.equal(rows.get(human.id).origin,'human');

 // Followup must not fire (nor consume its claim) while paused.
 await bot.tick();
 assert.equal(followupClaims,0);
 assert.equal(sent.length,1);

 // Resume: next incoming gets exactly one AI reply, emitted as bot.
 manual.delete(pn);
 incoming('in2','gracias, ¿precio?');
 await waitFor(()=>rows.get('in2')?.reply_status==='sent');
 assert.equal(aiCalls,1);
 assert.equal(sent.at(-1).contact,lid,'internal chat key unchanged (additive)');
 await waitFor(()=>events.some(([e,m])=>e==='message.sent'&&m.origin==='bot'));
 const botEvent=events.find(([e,m])=>e==='message.sent'&&m.origin==='bot')[1];
 assert.equal(botEvent.body,'respuesta IA');
 assert.equal(botEvent.phone,'59894920949');assert.equal(botEvent.contact_name,'María');
 assert.equal(botEvent.from_me,true);assert.equal(botEvent.sender_type,'bot');assert.equal(botEvent.sender_name,null);
 assert.equal(rows.get(botEvent.id).origin,'bot');

 // Global ai_enabled=false (settings) also silences the engine.
 cfg.ai_enabled=false;
 incoming('in3','¿siguen ahí?');
 await waitFor(()=>rows.get('in3')?.reply_status==='bot_disabled');
 assert.equal(aiCalls,1);
 cfg.ai_enabled=true;

 // Followup fires once unpaused and is emitted as bot. The followup scan
 // is throttled to ~5min per bot, so advance the clock past it.
 clock+=6*60*1000;
 await bot.tick();
 assert.equal(followupClaims,1);
 await waitFor(()=>events.filter(([e,m])=>e==='message.sent'&&m.origin==='bot').length>=2);

 // Sent from the phone/other device (fromMe, not through KNJ): emitted live
 // as origin unknown, never attributed to the customer or the bot.
 ev.emit('messages.upsert',{type:'notify',messages:[
  {key:{remoteJid:lid,remoteJidAlt:pn,id:'phone1',fromMe:true},message:{conversation:'desde el teléfono'}}]});
 await waitFor(()=>events.some(([e,m])=>e==='message.sent'&&m.id==='phone1'));
 const phoneEvent=events.find(([e,m])=>e==='message.sent'&&m.id==='phone1')[1];
 assert.equal(phoneEvent.origin,'unknown');assert.equal(phoneEvent.sender_type,'unknown');
 assert.equal(phoneEvent.from_me,true);assert.equal(phoneEvent.direction,'out');
 assert.equal(phoneEvent.phone,'59894920949');assert.equal(phoneEvent.contact_name,'María');
 assert.equal(phoneEvent.sender_name,null);
 // Echo of an already-stored human send is not re-emitted as unknown.
 const before=events.filter(([e,m])=>e==='message.sent'&&m.id===human.id).length;
 ev.emit('messages.upsert',{type:'notify',messages:[
  {key:{remoteJid:pn,id:human.id,fromMe:true},message:{conversation:'Te atiendo yo'}}]});
 await new Promise(r=>setTimeout(r,50));
 assert.equal(events.filter(([e,m])=>e==='message.sent'&&m.id===human.id).length,before);
});

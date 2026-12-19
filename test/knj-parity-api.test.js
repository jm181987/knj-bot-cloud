import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {createHash} from 'node:crypto';
import {EventEmitter} from 'node:events';
import {createManagementApi,managementScopes} from '../src/management-api.js';
import {messageFields,messageActionFields,baileysPayload,normalizeWebhookMessage} from '../src/messaging-webhook.js';
import {extractWaContent,buildVcard,parseVcard} from '../src/wa-content.js';
import {createMultiBot} from '../src/multibot.js';

const phone='59894920949',jid=phone+'@s.whatsapp.net';

test('parity send fields validate and build Baileys payloads',()=>{
 const f=messageFields,b=baileysPayload;
 assert.deepEqual(b(f({to:phone,type:'video',media_url:'https://cdn.example.com/v.mp4',caption:'miren',quoted_message_id:'Q1'})),
  {video:{url:'https://cdn.example.com/v.mp4'},caption:'miren'});
 assert.deepEqual(b(f({to:phone,type:'sticker',media_url:'https://cdn.example.com/s.webp'})),
  {sticker:{url:'https://cdn.example.com/s.webp'},mimetype:'image/webp'});
 assert.deepEqual(b(f({to:phone,type:'audio',media_url:'https://cdn.example.com/a.ogg',voice:true})),
  {audio:{url:'https://cdn.example.com/a.ogg'},ptt:true,mimetype:'audio/ogg; codecs=opus'});
 assert.deepEqual(b(f({to:phone,type:'location',location:{latitude:-30.9,longitude:-55.5,name:'Casa',address:'Av. 1'}})),
  {location:{degreesLatitude:-30.9,degreesLongitude:-55.5,name:'Casa',address:'Av. 1'}});
 const contact=f({to:phone,type:'contact',contact:{name:'Ana',phone:'+598 99 123 456'}});
 assert.equal(contact.contact_card.phone,'59899123456');
 assert.match(b(contact).contacts.contacts[0].vcard,/FN:Ana/);
 assert.match(b(contact).contacts.contacts[0].vcard,/waid=59899123456/);
 const vcard=f({to:phone,type:'contact',vcard:buildVcard({name:'Luis',phone:'59811111111'})});
 assert.deepEqual([vcard.contact_card.name,vcard.contact_card.phone],['Luis','59811111111']);
 assert.deepEqual(b(f({to:phone,type:'reaction',target_message_id:'M1',reaction:'❤️'})),
  {react:{text:'❤️',key:{id:'M1',remoteJid:jid,fromMe:false}}});
 assert.equal(f({to:phone,type:'reaction',target_message_id:'M1',reaction:''}).reaction,'');
 assert.equal(f({to:phone,type:'text',text:'sí',quoted_message_id:'Q1'}).quoted_message_id,'Q1');
 for(const bad of [
  {to:phone,type:'reaction',target_message_id:'M1',reaction:'hola'},
  {to:phone,type:'reaction',reaction:'👍'},
  {to:phone,type:'reaction',target_message_id:'M1',reaction:'👍',quoted_message_id:'Q1'},
  {to:phone,type:'location',location:{latitude:91,longitude:0}},
  {to:phone,type:'location',location:{latitude:0}},
  {to:phone,type:'contact',contact:{name:'Ana'}},
  {to:phone,type:'contact',vcard:'not a vcard'},
  {to:phone,type:'sticker',media_url:'https://cdn.example.com/s.png',mimetype:'image/png'},
  {to:phone,type:'sticker',media_url:'https://cdn.example.com/s.webp',caption:'x'},
  {to:phone,type:'audio',media_url:'https://cdn.example.com/a.ogg',ptt:true,voice:false},
  {to:phone,type:'text',text:'x',location:{latitude:0,longitude:0}},
  {to:phone,type:'image',media_url:'https://cdn.example.com/a.jpg',reaction:'👍'}
 ])assert.throws(()=>f(bad),JSON.stringify(bad));
 // actions
 assert.deepEqual(messageActionFields({action:'edit',text:'corregido'}),{action:'edit',text:'corregido'});
 assert.deepEqual(messageActionFields({action:'delete'}),{action:'delete'});
 assert.deepEqual(messageActionFields({action:'read'}),{action:'read'});
 assert.deepEqual(messageActionFields({action:'typing'}),{action:'typing',state:'composing'});
 assert.deepEqual(messageActionFields({action:'forward',to:'59811111111',pause_ai:true}),
  {action:'forward',to:'59811111111',pause_ai:true});
 for(const bad of [{action:'pin'},{action:'edit'},{action:'delete',text:'x'},{action:'typing',state:'online'},{action:'forward'}])
  assert.throws(()=>messageActionFields(bad),JSON.stringify(bad));
});

test('incoming sticker/location/contact/ptt extraction, view-once stays private',()=>{
 assert.deepEqual(extractWaContent({stickerMessage:{mimetype:'image/webp'}}),{type:'sticker',body:'[Sticker]'});
 const loc=extractWaContent({locationMessage:{degreesLatitude:-30.9,degreesLongitude:-55.5,name:'Casa'}});
 assert.equal(loc.type,'location');assert.equal(loc.location.name,'Casa');assert.match(loc.body,/Ubicación/);
 assert.equal(extractWaContent({liveLocationMessage:{degreesLatitude:1,degreesLongitude:2}}).location.live,true);
 const card=extractWaContent({contactMessage:{displayName:'Ana',vcard:buildVcard({name:'Ana',phone:'59899123456'})}});
 assert.deepEqual(card.contact_card,{name:'Ana',phone:'59899123456'});
 assert.deepEqual(extractWaContent({audioMessage:{ptt:true}}),{type:'audio',body:'[Audio]',ptt:true});
 assert.equal(extractWaContent({viewOnceMessage:{message:{locationMessage:{degreesLatitude:1,degreesLongitude:2}}}}),null);
 assert.equal(extractWaContent({conversation:'hola'}),null);
 assert.deepEqual(parseVcard('BEGIN:VCARD\nFN:Luis\nTEL;waid=59811111111:+59811111111\nEND:VCARD'),
  {name:'Luis',phone:'59811111111'});
 // webhook normalization sanitizes parity fields
 const msg=normalizeWebhookMessage('message.received',{id:'M1',direction:'in',body:'x',type:'location',
  location:{latitude:1,longitude:2,name:'Casa',evil:1},quoted_message_id:'Q1',
  reaction:{emoji:'👍',target_message_id:'Q1',from_me:false},ptt:true});
 assert.deepEqual(msg.location,{latitude:1,longitude:2,name:'Casa',address:null});
 assert.equal(msg.quoted_message_id,'Q1');assert.equal(msg.ptt,true);
});

// --- Management API integration ---
const hash=v=>createHash('sha256').update(v).digest('hex');
const globalToken='a'.repeat(64),readerToken='b'.repeat(64),tenantToken='c'.repeat(64);
const config=[
 {id:'global',token_hash:hash(globalToken),scopes:managementScopes},
 {id:'reader',token_hash:hash(readerToken),scopes:['messages:read']},
 {id:'tenant',token_hash:hash(tenantToken),company_id:'1',scopes:managementScopes}
];
async function apiSystem(t){
 const bots=new Map([['10',{id:'10',company_id:'1',local_runtime:true,allowed:true}],
  ['20',{id:'20',company_id:'2',local_runtime:true,allowed:true}]]);
 const sent=[],actions=[],ai=[];
 let failWith=null;
 const store={
  bot:(id,scope)=>{const b=bots.get(id);return b&&(scope===null||b.company_id===scope)?b:null},
  audit:async()=>{},
  setConversationAi:async(id,scope,to,fields)=>{ai.push([id,to,fields]);return {}},
  getWebhook:async id=>({instance_id:id,url:null,events:[],enabled:false,secret_set:false}),
  putWebhook:async(id,scope,v)=>({instance_id:id,url:v.url,events:v.events,enabled:v.enabled,secret_set:true})
 };
 const runtime={ready:()=>true,view:()=>({status:'connected',qr:null,configured:true}),
  sendApi:async(id,contact,payload,fields)=>{if(failWith)throw Error(failWith);
   sent.push([id,contact,payload,fields]);return {id:fields.type==='reaction'?fields.target_message_id:'SENT1',
    created_at:'2026-12-19T10:00:00.000Z'}},
  messageAction:async(id,messageId,fields)=>{if(failWith)throw Error(failWith);
   actions.push([id,messageId,fields]);
   return fields.action==='forward'?{forwarded_message_id:'FWD1'}:{}}};
 const api=createManagementApi({env:{SAAS_ADMIN_ENABLED:'true',SAAS_MANAGEMENT_API_KEYS:JSON.stringify(config)},
  ready:()=>true,getStore:()=>store,runtime});
 const server=createServer(async(req,res)=>{if(!await api.handle(req,res,new URL(req.url,'http://localhost').pathname)){res.writeHead(418);res.end()}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 t.after(()=>new Promise(r=>{server.close(r);server.closeAllConnections()}));
 const call=async(path,{method='POST',token=globalToken,body}={})=>{
  const r=await fetch('http://127.0.0.1:'+server.address().port+path,
   {method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)});
  return {status:r.status,body:await r.json()};
 };
 return {call,sent,actions,ai,setFail:v=>failWith=v};
}

test('API sends parity types, maps quote errors, actions route with scope+isolation',async t=>{
 const f=await apiSystem(t),base='/api/v1/admin/instances/10/messages';
 const loc=await f.call(base,{body:{to:phone,type:'location',location:{latitude:-30.9,longitude:-55.5,name:'Casa'}}});
 assert.equal(loc.status,201);assert.deepEqual(loc.body.data.location,{latitude:-30.9,longitude:-55.5,name:'Casa'});
 const react=await f.call(base,{body:{to:phone,type:'reaction',target_message_id:'M1',reaction:'👍'}});
 assert.equal(react.status,201);assert.equal(react.body.data.id,'M1');
 assert.deepEqual(react.body.data.reaction,{emoji:'👍',target_message_id:'M1',from_me:true});
 const quoted=await f.call(base,{body:{to:phone,type:'text',text:'sí',quoted_message_id:'Q1'}});
 assert.equal(quoted.body.data.quoted_message_id,'Q1');
 assert.equal(f.sent.at(-1)[3].quoted_message_id,'Q1','fields reach the runtime');
 const ptt=await f.call(base,{body:{to:phone,type:'audio',media_url:'https://cdn.example.com/a.ogg',ptt:true}});
 assert.equal(ptt.body.data.ptt,true);
 assert.equal(f.sent.at(-1)[2].ptt,true);
 // clear quote errors
 f.setFail('quote_unavailable');
 const unavailable=await f.call(base,{body:{to:phone,type:'text',text:'sí',quoted_message_id:'Q9'}});
 assert.equal(unavailable.status,409);assert.equal(unavailable.body.error.code,'quote_unavailable');
 f.setFail('quoted_message_not_found');
 assert.equal((await f.call(base,{body:{to:phone,type:'text',text:'sí',quoted_message_id:'Q9'}})).status,404);
 f.setFail(null);
 // actions
 const edit=await f.call(base+'/M1/actions',{body:{action:'edit',text:'corregido'}});
 assert.equal(edit.status,200);assert.deepEqual([edit.body.data.action,edit.body.data.edited,edit.body.data.body],
  ['edit',true,'corregido']);
 const fwd=await f.call(base+'/M1/actions',{body:{action:'forward',to:'59811111111',pause_ai:true}});
 assert.equal(fwd.body.data.forwarded_message_id,'FWD1');
 assert.deepEqual(f.ai.at(-1),['10','59811111111',{ai_enabled:false,paused_until:null}]);
 assert.equal((await f.call(base+'/M1/actions',{body:{action:'typing',state:'recording'}})).body.data.state,'recording');
 assert.equal((await f.call(base+'/M1/actions',{token:readerToken,body:{action:'delete'}})).status,403);
 assert.equal((await f.call('/api/v1/admin/instances/20/messages/M1/actions',
  {token:tenantToken,body:{action:'delete'}})).status,404,'company key cannot act on another company');
 f.setFail('edit_expired');
 const expired=await f.call(base+'/M1/actions',{body:{action:'edit',text:'tarde'}});
 assert.equal(expired.status,409);assert.equal(expired.body.error.code,'edit_expired');
 f.setFail(null);
 // webhook subscription accepts the new events
 const hook=await f.call('/api/v1/admin/instances/10/webhook',{method:'PUT',
  body:{url:'https://crm.example.com/hook',secret:'s'.repeat(32),
   events:['message.received','message.reaction','message.edited','message.deleted']}});
 assert.equal(hook.status,200);assert.equal(hook.body.data.events.length,4);
});

// --- Runtime (Baileys socket mock) ---
async function runtimeSystem(){
 const ev=new EventEmitter(),sends=[],events=[],meta=[],stored=[],manual=[],reactions=[],presence=[],reads=[];
 const now=Date.now();
 const chat=[
  {id:'17',direction:'in',body:'Mensaje original',external_id:'original',wa_forward_kind:'text'},
  {id:'18',direction:'out',body:'[Imagen: foto.jpg]',external_id:'picture',attachment_name:'foto.jpg'},
  {id:'19',direction:'out',body:'texto propio',external_id:'own',wa_text_sent_at:now-1000,wa_sent_at:now-1000},
  {id:'20',direction:'in',body:'gracias',external_id:'incoming'}
 ];
 const destChat=[{id:'30',direction:'in',body:'hola',external_id:'dest1'}];
 const byExternal=new Map(chat.map(m=>[m.external_id,{...m,contact:jid}]));
 const db={
  runtimeWanted:async()=>[{id:1}],runtimeSecret:async()=>null,runtimeSecrets:async()=>{},
  runtimeStatus:async()=>{},runtimeAllowed:async()=>true,
  runtimeConfig:async()=>({id:1,ai_enabled:false,conversation_settings:{}}),
  runtimeChat:async(id,contact)=>contact===jid?chat:contact==='59811111111@s.whatsapp.net'?destChat:[],
  runtimeMessageByExternal:async(id,external)=>byExternal.get(external)||null,
  runtimeContactAlias:async()=>null,
  runtimeMessage:async(...args)=>{stored.push(args);return true},
  runtimeMessageMeta:async(...args)=>meta.push(args),
  runtimeSaveQuote:async()=>{},runtimeSaveQuoteReference:async()=>{},
  runtimeOwnReaction:async(...args)=>reactions.push(args),
  runtimeReaction:async()=>true,
  runtimeEditText:async()=>true,runtimeRevoke:async()=>true,
  runtimeSetManual:async(...args)=>manual.push(args),
  runtimeStampText:async()=>{},runtimeStampSent:async()=>{},runtimeStampForward:async()=>{},
  runtimeReplyResult:async()=>{},runtimeMediaResult:async()=>{},tenantNameSave:async()=>{},
  runtimeManual:async()=>true,tenantContactName:async()=>'María'
 };
 const socket={ev,end(){},user:{id:'999@s.whatsapp.net'},
  sendMessage:async(contact,payload,options)=>{sends.push({contact,payload,options});
   return {key:{id:'sent-'+sends.length},message:{},messageTimestamp:Math.floor(now/1000)}},
  sendPresenceUpdate:async(state,contact)=>presence.push([state,contact]),
  readMessages:async keys=>reads.push(keys)};
 const bot=createMultiBot({db,key:'a'.repeat(64),sendIntervalMs:1,
  onMessage:(id,event,message)=>events.push([event,message]),
  load:async()=>({BufferJSON:{replacer:(k,v)=>v,reviver:(k,v)=>v},initAuthCreds:()=>({}),
   makeWASocket:()=>socket})});
 await bot.tick();ev.emit('connection.update',{connection:'open'});
 await new Promise(setImmediate);
 return {bot,ev,sends,events,meta,stored,manual,reactions,presence,reads};
}

test('runtime sendApi: quoted, reaction, location/contact/sticker/video/ptt',async()=>{
 const x=await runtimeSystem();
 const send=(body)=>x.bot.sendApi(1,jid,baileysPayload(messageFields(body)),messageFields(body));
 await send({to:phone,type:'text',text:'sí',quoted_message_id:'original'});
 assert.deepEqual(x.sends.at(-1).options,
  {quoted:{key:{remoteJid:jid,id:'original',fromMe:false},message:{conversation:'Mensaje original'}}});
 await assert.rejects(send({to:phone,type:'text',text:'sí',quoted_message_id:'picture'}),/quote_unavailable/);
 await assert.rejects(send({to:phone,type:'text',text:'sí',quoted_message_id:'nope'}),/quoted_message_not_found/);
 const react=await send({to:phone,type:'reaction',target_message_id:'original',reaction:'❤️'});
 assert.equal(react.id,'original');
 assert.deepEqual(x.sends.at(-1).payload,{react:{text:'❤️',key:{remoteJid:jid,id:'original',fromMe:false}}});
 assert.equal(x.reactions.length,1);
 assert.ok(x.events.some(([e,m])=>e==='message.reaction'&&m.reaction.emoji==='❤️'));
 await assert.rejects(send({to:phone,type:'reaction',target_message_id:'nope',reaction:'👍'}),
  /target_message_not_found/);
 await send({to:phone,type:'location',location:{latitude:-30.9,longitude:-55.5,name:'Casa'}});
 assert.equal(x.meta.at(-1)[4].type,'location');
 assert.equal(x.meta.at(-1)[4].payload.location.name,'Casa');
 await new Promise(setImmediate);
 assert.ok(x.events.some(([e,m])=>e==='message.sent'&&m.type==='location'&&m.location.latitude===-30.9));
 await send({to:phone,type:'contact',contact:{name:'Ana',phone:'59899123456'}});
 assert.equal(x.meta.at(-1)[4].payload.contact_card.name,'Ana');
 await send({to:phone,type:'sticker',media_url:'https://cdn.example.com/s.webp'});
 assert.deepEqual(x.sends.at(-1).payload,{sticker:{url:'https://cdn.example.com/s.webp'},mimetype:'image/webp'});
 await send({to:phone,type:'video',media_url:'https://cdn.example.com/v.mp4',caption:'miren'});
 assert.equal(x.meta.at(-1)[4].type,'video');
 await send({to:phone,type:'audio',media_url:'https://cdn.example.com/a.ogg',ptt:true});
 assert.equal(x.sends.at(-1).payload.ptt,true);
 assert.equal(x.meta.at(-1)[4].payload.ptt,true);
 assert.equal(x.manual.length,0,'API sends never switch the chat to manual by themselves');
});

test('runtime messageAction: edit/delete/read/typing/forward with inbox rules',async()=>{
 const x=await runtimeSystem();
 await x.bot.messageAction(1,'own',{action:'edit',text:'corregido'});
 assert.deepEqual(x.sends.at(-1).payload,
  {text:'corregido',edit:{remoteJid:jid,id:'own',fromMe:true}},'no human label on API edit');
 assert.ok(x.events.some(([e,m])=>e==='message.edited'&&m.edited===true&&m.id==='own'));
 await assert.rejects(x.bot.messageAction(1,'incoming',{action:'edit',text:'x'}),/invalid_action_target/);
 await x.bot.messageAction(1,'own',{action:'delete'});
 assert.deepEqual(x.sends.at(-1).payload,{delete:{remoteJid:jid,id:'own',fromMe:true}});
 assert.ok(x.events.some(([e])=>e==='message.deleted'));
 await x.bot.messageAction(1,'incoming',{action:'read'});
 assert.deepEqual(x.reads.at(-1),[{remoteJid:jid,id:'incoming',fromMe:false}]);
 await assert.rejects(x.bot.messageAction(1,'own',{action:'read'}),/invalid_action_target/);
 await x.bot.messageAction(1,'incoming',{action:'typing',state:'composing'});
 assert.deepEqual(x.presence.at(-1),['composing',jid]);
 const fwd=await x.bot.messageAction(1,'original',{action:'forward',to:'59811111111'});
 assert.ok(fwd.forwarded_message_id);
 assert.equal(x.sends.at(-1).contact,'59811111111@s.whatsapp.net');
 assert.equal(x.manual.length,0,'forward without pause_ai does not take over the destination');
 await assert.rejects(x.bot.messageAction(1,'nope',{action:'delete'}),/message_not_found/);
});

test('incoming location/contact/sticker are stored and webhook carries parity fields',async()=>{
 const x=await runtimeSystem();
 const incoming=(id,message)=>x.ev.emit('messages.upsert',{type:'notify',messages:[
  {key:{remoteJid:jid,id,fromMe:false},pushName:'María',message}]});
 incoming('loc1',{locationMessage:{degreesLatitude:-30.9,degreesLongitude:-55.5,name:'Casa'}});
 incoming('card1',{contactMessage:{displayName:'Ana',vcard:buildVcard({name:'Ana',phone:'59899123456'})}});
 incoming('stk1',{stickerMessage:{mimetype:'image/webp'}});
 incoming('q1',{extendedTextMessage:{text:'sí, eso',contextInfo:{stanzaId:'original',
  quotedMessage:{conversation:'Mensaje original'}}}});
 for(let i=0;i<30&&x.events.filter(([e])=>e==='message.received').length<4;i++)
  await new Promise(setImmediate);
 const received=x.events.filter(([e])=>e==='message.received').map(([,m])=>m);
 const byId=Object.fromEntries(received.map(m=>[m.id,m]));
 assert.equal(byId.loc1.type,'location');assert.equal(byId.loc1.location.name,'Casa');
 assert.equal(byId.card1.type,'contact');assert.equal(byId.card1.contact_card.phone,'59899123456');
 assert.equal(byId.stk1.type,'sticker');
 assert.equal(byId.q1.quoted_message_id,'original');
 assert.ok(x.stored.some(args=>args[2]==='loc1'),'location is stored, not filtered');
 assert.ok(x.meta.some(args=>args[2]==='loc1'&&args[4].type==='location'));
 // incoming reaction/edit/delete travel as their own events
 x.ev.emit('messages.reaction',[{key:{remoteJid:jid,id:'original',fromMe:true},
  reaction:{key:{remoteJid:jid,id:'r1',fromMe:false},text:'👍',senderTimestampMs:Date.now()}}]);
 for(let i=0;i<30&&!x.events.some(([e])=>e==='message.reaction');i++)
  await new Promise(setImmediate);
 const reaction=x.events.find(([e])=>e==='message.reaction')[1];
 assert.deepEqual(reaction.reaction,{emoji:'👍',target_message_id:'original',from_me:false});
});

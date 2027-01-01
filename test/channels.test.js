import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {converse,defaults} from '../src/booking.js';
import {createChannels,createTelegramClient,telegramIncoming,channelBaseUrl,digest,verifyWebhook} from '../src/channel-runtime.js';
import {publicChannelRequest} from '../src/channel-public.js';
import {defaultFlow} from '../src/visual-flow.js';
import {vault} from '../src/multibot.js';
import {createAdmin} from '../src/admin.js';
import {hashPassword} from '../src/access.js';
const key='a'.repeat(64),publicKey='b'.repeat(48),secret='c'.repeat(64),token='123456789:abcdefghijklmnopqrstuvwxyzABCDE',origin='https://bots.example.com';
const cfg=(kind)=>({bot_id:'7',kind,public_key:publicKey,enabled:true,allowed:true,name:'Bot <privado>',company_name:'Empresa',webhook_hash:digest(secret)});
function message(id=1){return {update_id:id,message:{message_id:id,chat:{type:'private',id:123456},from:{first_name:'Cliente',is_bot:false},text:'precio'}}}
const wait=async check=>{for(let n=0;n<100&&!check();n++)await new Promise(setImmediate);assert.ok(check())};

test('Telegram uses HTTPS official endpoints, verified private text messages and webhook header only',async()=>{
 assert.equal(channelBaseUrl(origin+'/'),origin);for(const url of ['http://bots.example.com','https://bots.example.com:3000','https://u:p@bots.example.com','https://bots.example.com/path'])assert.equal(channelBaseUrl(url),'');
 assert.deepEqual(telegramIncoming(message()),{peer:'123456',name:'Cliente',external:'update:1',body:'precio'});
 assert.equal(telegramIncoming({message:{chat:{type:'group',id:-1},text:'hola'}}),null);
 assert.equal(telegramIncoming({edited_message:message().message}),null);
 assert.equal(verifyWebhook(cfg('telegram'),secret),true);assert.equal(verifyWebhook(cfg('telegram'),'wrong'),false);
 const calls=[],client=createTelegramClient({request:async(url,opts)=>{calls.push({url,opts});return new Response(JSON.stringify({ok:true,result:{message_id:1}}))}});
 await client(token,'sendMessage',{chat_id:'123456',text:'Hola'});
 assert.equal(calls[0].url,'https://api.telegram.org/bot'+token+'/sendMessage');assert.equal(calls[0].opts.redirect,'error');
 await assert.rejects(client('invalid','sendMessage',{}),{code:'CHANNEL_TELEGRAM_TOKEN'});
});
test('Telegram connection verifies identity, avoids taking another webhook and stores token encrypted',async()=>{
 let saved,enabled,calls=[],remoteUrl='';
 const store={config:async()=>saved,telegramPrepare:async(bot,v)=>{saved={...cfg('telegram'),public_key:v.key,provider_id:v.providerId,username:v.username,secret_cipher:v.cipher,webhook_hash:v.hash,enabled:false};return {public_key:v.key}},enableTelegram:async(bot,hash)=>{assert.equal(hash,saved.webhook_hash);enabled=true;saved.enabled=true;return {bot_id:bot}}};
 const telegram=async(t,m,body)=>{assert.equal(t,token);calls.push({m,body});if(m==='getMe')return {id:123456789,is_bot:true,username:'test_automation_bot'};if(m==='getWebhookInfo')return {url:remoteUrl};if(m==='setWebhook')return true;throw Error('Unexpected')};
 const runtime=createChannels({db:{},store,key,baseUrl:origin,telegram});
 await runtime.connectTelegram('7',token,'owner');assert.equal(enabled,true);assert.equal(vault(key,'7').open(saved.secret_cipher,'channel:telegram:token'),token);assert.notEqual(saved.secret_cipher,token);
 const webhook=calls.find(x=>x.m==='setWebhook').body;assert.equal(webhook.url,origin+'/channels/telegram/'+saved.public_key);assert.equal(digest(webhook.secret_token),saved.webhook_hash);assert.deepEqual(webhook.allowed_updates,['message']);
 remoteUrl='https://another.example.com/webhook';await assert.rejects(runtime.connectTelegram('7',token,'owner'),{code:'CHANNEL_TELEGRAM_WEBHOOK'});assert.equal(calls.filter(x=>x.m==='setWebhook').length,1);
});
test('runtime shares rules/flow and quota without requiring WhatsApp, sends to correct channel and respects manual mode',async()=>{
 const jobs=[{id:'11',thread_id:'1',bot_id:'7',kind:'webchat',peer:'visitor',body:'precio'},{id:'12',thread_id:'2',bot_id:'7',kind:'telegram',peer:'123456',body:'precio'},{id:'13',thread_id:'3',bot_id:'7',kind:'webchat',peer:'manual',body:'precio'}];
 const done=[],reserves=[],deliveries=[];
 const store={expireClaims:async()=>{},claim:async()=>jobs.splice(0),thread:async(bot,id)=>({id,kind:id==='2'?'telegram':'webchat',peer:'123456',enabled:true,allowed:true,stage:'nuevo',manual:id==='3'}),config:async(bot,kind)=>({...cfg(kind),secret_cipher:vault(key,bot).seal(token,'channel:telegram:token')}),history:async()=>[],reserve:async(bot,kind)=>{reserves.push([bot,kind]);return true},finish:async(...args)=>done.push(args)};
 const db={runtimeConfig:async()=>({name:'Bot',ai_enabled:true,desired_running:false,prompt:'Existing',visual_flow:defaultFlow()}),tenantRules:async()=>[],tenantKnowledge:async()=>''};
 const runtime=createChannels({db,store,key,baseUrl:origin,telegram:async(t,m,payload)=>{deliveries.push({t,m,payload});return {message_id:28}}});
 await runtime.tick();await wait(()=>done.length===3);
 assert.deepEqual(reserves.sort(),[['7','telegram'],['7','webchat']]);assert.equal(deliveries.length,1);assert.equal(deliveries[0].payload.chat_id,'123456');assert.equal(done.find(d=>d[0]==='11')[2],'flow');assert.equal(done.find(d=>d[0]==='12')[4],'telegram:28');assert.equal(done.find(d=>d[0]==='13')[1],'manual');
 assert.equal(deliveries[0].payload.text,'Asistente virtual:\n'+done.find(d=>d[0]==='12')[3]);
});
test('public webchat uses a scoped HttpOnly session, authorizes submissions and keeps visitor histories isolated; Telegram webhook is authenticated',async t=>{
 const messages=new Map(),received=[];
 const runtime={publicConfig:async(k,kind)=>k===publicKey?cfg(kind):null,
  visitorMessages:async(c,visitor)=>messages.get(digest(visitor))||[],
  receiveWeb:async(c,visitor,external,body)=>{const id=digest(visitor);messages.set(id,[{body,id:'1',direction:'in'}]);received.push({id,body,external});return {status:'queued'}},
  receiveTelegram:async(c,header,update)=>{received.push({header,update});return {status:'queued'}},tick:async()=>{}};
 const server=createServer(async(req,res)=>{if(!await publicChannelRequest(req,res,new URL(req.url,'http://localhost'),runtime)){res.writeHead(404);res.end()}});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections()}));
 const base='http://127.0.0.1:'+server.address().port,web='/chat-web/'+publicKey,tg='/channels/telegram/'+publicKey;
 const open=async()=>{const r=await fetch(base+web),cookie=r.headers.get('set-cookie'),page=await r.text();assert.match(cookie,/HttpOnly; SameSite=Strict/);assert.match(page,/Bot &lt;privado&gt;/);return {cookie:cookie.split(';')[0],csrf:page.match(/data-csrf="([a-f0-9]{64})"/)[1]}};
 const a=await open(),b=await open();assert.notEqual(a.cookie,b.cookie);
 const send=(session,csrf,headers={})=>fetch(base+web,{method:'POST',headers:{'Content-Type':'application/json','Cookie':session.cookie,...headers},body:JSON.stringify({csrf,body:'SOLO PARA A',external:'unique-message-1'})});
 assert.equal((await send(a,b.csrf)).status,403);assert.equal((await send(a,a.csrf,{'Sec-Fetch-Site':'cross-site'})).status,403);
 assert.equal((await send(a,a.csrf)).status,202);
 const poll=session=>fetch(base+web+'?messages=1',{headers:{Cookie:session.cookie}}).then(r=>r.json());
 assert.equal((await poll(a)).messages[0].body,'SOLO PARA A');assert.equal((await poll(b)).messages.length,0);
 const hook=header=>fetch(base+tg,{method:'POST',headers:{'Content-Type':'application/json',...(header?{'X-Telegram-Bot-Api-Secret-Token':header}:{})},body:JSON.stringify(message())});
 assert.equal((await hook()).status,403);assert.equal((await hook('wrong')).status,403);assert.equal((await hook(secret)).status,200);assert.equal(received.length,2);
});
test('central and tenant channel panels restrict configuration to owners and chat access to the granted bot',async t=>{
 const adminEmail='root@example.invalid',password='local-admin-password',clientPw='local-client-password',owner='owner@example.invalid',agent='agent@example.invalid',viewer='viewer@example.invalid',hash=await hashPassword(clientPw);
 const rows=[{id:'7',bot_id:'7',name:'A',company_name:'A corp',local_runtime:true,allowed:true,role:'owner',revision:'1',enabled:true},{id:'8',bot_id:'8',name:'B',company_name:'B corp',local_runtime:true,allowed:true,role:'owner',revision:'1',enabled:true}];
 const grant=email=>({...rows[0],role:email===agent?'agent':email===viewer?'viewer':'owner'});
 const commercial={ready:()=>true,managedBots:async()=>rows,portalCandidates:async email=>[owner,agent,viewer].includes(email)?[{...grant(email),password_hash:hash,email}]:[],portalBots:async email=>[grant(email)]};
 const calls=[],runtime={settings:async()=>[],telegramReady:()=>true,origin,enableWeb:async(bot,actor)=>calls.push({bot,actor}),thread:async(bot,id)=>{if(bot!=='7'||id!=='1')throw Error('not found');return {id:'1',kind:'webchat',name:'Visitor',manual:false,stage:'nuevo',enabled:true,allowed:true}},threads:async()=>[{id:'1',kind:'webchat',name:'Visitor',body:'hi'}],history:async()=>[],send:async(...args)=>calls.push(args)};
 const contact='59899999999@s.whatsapp.net';
 const multibot={
  tenant:async(method,bot,...args)=>{
   assert.equal(bot,'7');
   if(method==='runtimeOperatorChats')return [{id:'1',contact,name:'Cliente',unread:3,created_at:'2027-03-10'}];
   if(method==='runtimeOperatorContact')return args[0]==='1'?{contact,enabled:true}:null;
   if(method==='runtimeReadThrough')calls.push([method,...args]);
  },
  manual:async()=>false,chat:async()=>[{id:'45',body:'Hola',direction:'in',external_id:'private'}],
  send:async(...args)=>calls.push(['wa',...args]),setManual:async(...args)=>calls.push(['mode',...args])
 };
 const admin=createAdmin({db:{},multibot,env:{SAAS_ADMIN_ENABLED:'true',ADMIN_EMAIL:adminEmail,ADMIN_PASSWORD:password},commercial,channels:()=>runtime});
 const server=createServer(async(req,res)=>{if(!await admin(req,res)){res.writeHead(404);res.end()}});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections()}));
 const base='http://127.0.0.1:'+server.address().port;
 const call=(path,cookie,body,headers={})=>fetch(base+path,{redirect:'manual',method:body?'POST':'GET',headers:{...(cookie?{Cookie:cookie}:{}),...headers},...(body?{body:new URLSearchParams(body)}:{})});
 const login=async(email,pw)=>(await call('/login',null,{email,password:pw})).headers.get('set-cookie').split(';')[0];
 const own=await login(owner,clientPw),ag=await login(agent,clientPw),vi=await login(viewer,clientPw),root=await login(adminEmail,password);
 assert.match(await (await call('/channels',root)).text(),/B corp/);
 assert.equal((await call('/channels?bot=8',own)).status,403);assert.equal((await call('/channels?bot=7',ag)).status,403);
 const markup=await (await call('/channels?bot=7',own)).text(),csrf=markup.match(/name="csrf" value="([a-f0-9]{64})"/)[1];assert.match(markup,/Telegram/);
 assert.equal((await call('/channels?bot=7',own,{action:'webchat-enable',csrf:'bad'})).status,403);assert.equal((await call('/channels?bot=7',own,{action:'webchat-enable',csrf})).status,303);assert.deepEqual(calls[0],{bot:'7',actor:owner});
 const inbox='/channel-inbox?bot=7&thread=1',agentPage=await (await call(inbox,ag)).text(),ac=agentPage.match(/name="csrf" value="([a-f0-9]{64})"/)[1];
 assert.equal((await call('/channel-inbox?bot=8&thread=1',ag)).status,403);assert.equal((await call('/channel-inbox?bot=7&thread=9',ag)).status,404);
 assert.equal((await call(inbox,vi,{action:'send',csrf:ac,body:'test'})).status,403);assert.equal((await call(inbox,ag,{action:'send',csrf:ac,body:'test'})).status,303);assert.deepEqual(calls[1],['7','1','test',agent]);
 runtime.operatorThreads=async(bot,email)=>{assert.equal(bot,'7');assert.ok([viewer,agent].includes(email));return [{id:'1',name:'Ana',unread:2}]};
 runtime.mode=async(...args)=>calls.push(args);
 const op=inbox+'&operator=1',ext='chrome-extension://'+'a'.repeat(32);
 assert.equal((await call(op,null)).status,303);
 assert.equal((await call('/channel-inbox?bot=8&operator=1',ag)).status,403);
 const panel=await (await call(op,ag)).json();
 assert.equal(panel.write,true);assert.equal(panel.threads[0].unread,2);
 assert.deepEqual(await (await call('/channel-inbox?bot=7&operator=1&badge=1',ag)).json(),{unread:2});
 assert.equal((await call('/channel-inbox?bot=8&operator=1&badge=1',ag)).status,403);
 assert.notEqual(panel.token,ac);
 const headers={Origin:ext,'X-Operator-Token':panel.token,'Sec-Fetch-Site':'cross-site'};
 const reply={action:'send',body:'¡Buenos días!'};
 const restricted=await (await call(op,vi)).json();
 assert.equal(restricted.write,false);
 assert.equal((await call(op,vi,reply,{...headers,'X-Operator-Token':restricted.token})).status,403);
 assert.equal((await call(op,ag,reply,{...headers,Origin:'https://example.com'})).status,403);
 assert.equal((await call(op,ag,reply,{...headers,'X-Operator-Token':restricted.token})).status,403);
 assert.equal((await call(op,ag,{action:'manual'},headers)).status,200);
 assert.deepEqual(calls.at(-1),['7','1',true,agent]);
 assert.equal((await call(op,ag,reply,headers)).status,200);
 assert.deepEqual(calls.at(-1),['7','1',reply.body,agent]);
 assert.equal((await call(op,ag,{action:'auto'},headers)).status,200);
 assert.deepEqual(calls.at(-1),['7','1',false,agent]);
 runtime.thread=async()=>({kind:'telegram',allowed:true,enabled:true});
 assert.equal((await call(op,ag,reply,headers)).status,404);

 const route='/channel-inbox?bot=7&operator=2';
 runtime.operatorThreads=async(bot,email,kind)=>[{id:kind==='telegram'?'2':kind==='instagram'?'3':'1',name:'Cliente',kind,unread:kind==='telegram'?4:kind==='instagram'?1:2,created_at:kind==='telegram'?'2027-03-09':kind==='instagram'?'2027-03-07':'2027-03-08'}];
 runtime.thread=async(bot,id)=>({kind:id==='2'?'telegram':id==='3'?'instagram':'webchat',name:'Cliente',peer:'private',enabled:true,allowed:true});
 const merged=await (await call(route,ag)).json();
 assert.deepEqual(merged.threads.map(t=>t.id),['whatsapp:1','telegram:2','webchat:1','whatsapp_official:1','instagram:3']);
 assert.deepEqual(await (await call(route+'&badge=1',ag)).json(),{unread:12});
 const multiHeaders={...headers,'X-Operator-Token':merged.token};
 const wa=route+'&thread=whatsapp:1';
 const data=await (await call(wa,ag)).json();
 assert.equal(data.thread.kind,'whatsapp');
 assert.doesNotMatch(JSON.stringify(data),/@s.whatsapp.net|private/);
 assert.equal((await call(wa,ag,reply,multiHeaders)).status,200);
 assert.deepEqual(calls.at(-1),['wa','7',contact,reply.body]);
 assert.equal((await call(wa,ag,{action:'read',through:'45'},multiHeaders)).status,200);
 assert.deepEqual(calls.at(-1),['runtimeReadThrough',agent,contact,'45']);
 assert.equal((await call(wa,ag,{action:'auto'},multiHeaders)).status,200);
 assert.deepEqual(calls.at(-1),['mode','7',contact,false]);
 for(const [kind,id] of [['telegram','2'],['webchat','1'],['instagram','3']]){
  assert.equal((await call(route+'&thread='+kind+':'+id,ag,reply,multiHeaders)).status,200);
  assert.deepEqual(calls.at(-1),['7',id,reply.body,agent]);
 }
 assert.equal((await call(route+'&thread=telegram:1',ag,reply,multiHeaders)).status,404);
 assert.equal((await call(route+'&thread=whatsapp:9',ag,reply,multiHeaders)).status,404);
 assert.equal((await call(route+'&thread=whatsapp:1:2',ag,reply,multiHeaders)).status,400);
 assert.equal((await call(wa,ag,reply,headers)).status,403);
 const viewerToken=(await (await call(route,vi)).json()).token;
 assert.equal((await call(wa,vi,reply,{...headers,'X-Operator-Token':viewerToken})).status,403);
 assert.equal((await call('/channel-inbox?bot=8&operator=2',ag)).status,403);

});

test('visitor labels follow each message, independently of the current chat mode',async()=>{
 const store={visitorMessages:async()=>['manual','flow','ai','rule',null].map(source=>({direction:'out',body:'Hola',source})).concat({direction:'in',source:'manual',body:'Cliente'})};
 const runtime=createChannels({db:{},store,key,baseUrl:origin});
 const rows=await runtime.visitorMessages(cfg('webchat'),secret);
 assert.deepEqual(rows.map(r=>r.senderLabel),['Asesor humano','Asistente virtual','Asistente virtual','Asistente virtual',undefined,undefined]);
 assert.ok(rows.every(r=>!('source' in r)));
 assert.equal(rows[0].body,'Hola');
});
test('Telegram identifies a human without sending private actor data or modifying history',async()=>{
 const messages=[],saved=[];
 const store={thread:async()=>({kind:'telegram',enabled:true,allowed:true,peer:'123456'}),config:async()=>({...cfg('telegram'),secret_cipher:vault(key,'7').seal(token,'channel:telegram:token')}),setThread:async()=>true,manualMessage:async(...args)=>saved.push(args)};
 const runtime=createChannels({db:{},store,key,baseUrl:origin,telegram:async(t,m,p)=>{messages.push(p);return {message_id:42}}});
 await runtime.send('7','2','Hola','agent@example.com');
 assert.deepEqual(messages,[{chat_id:'123456',text:'Asesor humano:\nHola'}]);
 assert.equal(saved[0].at(-1),'Hola');
});

test('Telegram and webchat route a named meeting through the shared agenda and deliver its confirmed result',async()=>{
 const agenda={config:{...defaults,enabled:true,approval:false,staff:'Maiko,Ana',services:'Reunión|30|0'},rows:[],sessions:{}};
 const now=Date.parse('2027-03-01T11:00Z'),jobs=[],done=[],deliveries=[],config={name:'Bot',ai_enabled:true,prompt:'existing'};
 const store={expireClaims:async()=>{},claim:async()=>jobs.splice(0),thread:async(bot,id)=>({id,kind:id==='1'?'telegram':'webchat',peer:'123456',enabled:true,allowed:true,stage:'nuevo',manual:false}),config:async(bot,kind)=>({...cfg(kind),secret_cipher:vault(key,bot).seal(token,'channel:telegram:token')}),history:async()=>[],finish:async(...args)=>done.push(args)};
 const db={runtimeConfig:async()=>config,bookingReply:async(id,who,body)=>{const answer=converse(agenda,who,body,now);assert.ok(answer,'booking must not fall back to AI');return {answer,source:'rule'}},tenantRules:async()=>assert.fail('rules must not be used for appointments')};
 const runtime=createChannels({db,store,key,baseUrl:origin,telegram:async(t,m,payload)=>{deliveries.push(payload);return {message_id:deliveries.length}}});
 for(const [thread,kind,hour] of [['1','telegram','10:00'],['2','webchat','10:30']]){
  const inputs=['Quiero una reunión con Maiko mañana',hour,'Cliente','+59812345678','Confirmar'];
  for(const body of inputs){
   const id=String(done.length+1);
   jobs.push({id,thread_id:thread,bot_id:'7',kind,peer:'123456',body});
   await runtime.tick();await wait(()=>done.some(d=>d[0]===id));
   const result=done.find(d=>d[0]===id);
   assert.equal(result[1],'sent');assert.equal(result[2],'rule');
   if(body===inputs[0])assert.match(result[3],/2027-03-02 con Maiko/);
   if(body==='Confirmar')assert.match(result[3],/Cita confirmada/);
  }
 }
 assert.equal(agenda.rows.length,2);
 assert.deepEqual(agenda.rows.map(r=>[r.who,r.person,r.when]),[['telegram:1','Maiko','2027-03-02 10:00'],['webchat:2','Maiko','2027-03-02 10:30']]);
 assert.match(deliveries.at(-1).text,/Asistente virtual:\nCita confirmada/);
});

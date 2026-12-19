import test from 'node:test';
import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import {EventEmitter} from 'node:events';
import {createServer} from 'node:http';
import {readChatAttachment,prepareChatAttachment,attachmentLimit,encodeVoice,verifySentAudio} from '../src/chat-attachments.js';
import {createMultiBot} from '../src/multibot.js';
import {createAdmin} from '../src/admin.js';
import {hashPassword} from '../src/access.js';
import {inboxView} from '../src/customer-inbox.js';
import {spawnSync} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {createHash,createHmac,createDecipheriv} from 'node:crypto';

const jpeg=Buffer.from([255,216,255,0,1,2]),png=Buffer.from([137,80,78,71,13,10,26,10,1]),mp4=Buffer.from('0000ftypisom00000000'),ogg=Buffer.from('OggS0000');
const person='123@lid';
test('attachment payloads use dedicated WhatsApp formats with safe document fallback',async()=>{
 for(const [bytes,mime,field] of [[jpeg,'image/jpeg','image'],[png,'image/png','image'],[mp4,'video/mp4','video'],[Buffer.from('pdf'),'application/pdf','document']]){
  const v=await prepareChatAttachment({bytes,mime,name:'../prueba.pdf',caption:'Hola'});
  assert.equal(v.payload[field],bytes);assert.equal(v.payload.caption,'Hola');assert.match(v.history,/prueba.pdf.*\nHola/);if(field==='document')assert.equal(v.payload.fileName,'prueba.pdf');
 }
 const f=await prepareChatAttachment({bytes:Buffer.from('html'),mime:'text/html',name:'evil.html'});
 assert.equal(f.payload.mimetype,'application/octet-stream');
 assert.ok((await prepareChatAttachment({bytes:Buffer.from('not an image'),mime:'image/png',name:'x.png'})).payload.document);
 await assert.rejects(prepareChatAttachment({bytes:Buffer.alloc(attachmentLimit+1)}),/attachment_too_large/);
 await assert.rejects(prepareChatAttachment({bytes:ogg,voice:true,caption:'text'}),/voice_caption/);
 const voice=await prepareChatAttachment({bytes:ogg,voice:true,audioMode:'ptt'},{convert:async()=>({bytes:ogg,seconds:1})});
 assert.deepEqual(voice.payload,{audio:ogg,mimetype:'audio/ogg; codecs=opus',ptt:true,seconds:1});
});
test('bounded multipart parser accepts a file and rejects oversized or ambiguous payloads',async()=>{
 const form=new FormData();form.append('file',new Blob([jpeg],{type:'image/jpeg'}),'photo.jpg');form.append('body','hola');
 const req=new Request('http://localhost',{method:'POST',body:form});
 const stream=Readable.from([Buffer.from(await req.arrayBuffer())]);stream.headers={'content-type':req.headers.get('content-type')};
 const input=await readChatAttachment(stream);assert.deepEqual(input.bytes,jpeg);assert.equal(input.caption,'hola');
 const large=Readable.from([]);large.headers={'content-type':req.headers.get('content-type'),'content-length':String(attachmentLimit+100000)};
 await assert.rejects(readChatAttachment(large),/attachment_too_large/);
 const double=new FormData();double.append('file',new Blob(['a']),'a.txt');double.append('file',new Blob(['b']),'b.txt');
 const request=new Request('http://localhost',{method:'POST',body:double});const body=Readable.from([Buffer.from(await request.arrayBuffer())]);body.headers={'content-type':request.headers.get('content-type')};
 await assert.rejects(readChatAttachment(body),/invalid_attachment/);
});
test('real audio conversion produces Opus voice note when ffmpeg is installed',async(t)=>{
 if(spawnSync('ffmpeg',['-version']).status!==0){t.skip('ffmpeg unavailable');return}
 const source=spawnSync('ffmpeg',['-v','error','-f','lavfi','-i','sine=frequency=400:duration=0.25','-c:a','libopus','-f','webm','pipe:1']);
 assert.equal(source.status,0,source.stderr.toString());
 const prepared=await prepareChatAttachment({bytes:source.stdout,voice:true,audioMode:'ptt'});
 const ogg=prepared.payload.audio;assert.equal(ogg.subarray(0,4).toString(),'OggS');assert.ok(ogg.includes(Buffer.from('OpusHead')));assert.equal(prepared.payload.seconds,1);
 const decoded=spawnSync('ffmpeg',['-v','error','-f','ogg','-i','pipe:0','-f','s16le','pipe:1'],{input:ogg});
 assert.equal(decoded.status,0,decoded.stderr.toString());assert.ok(decoded.stdout.length>10000);assert.ok(decoded.stdout.some(b=>b!==0));
 const mp3=spawnSync('ffmpeg',['-v','error','-f','lavfi','-i','sine=frequency=650:duration=1.2','-f','mp3','pipe:1']);
 assert.equal(mp3.status,0);const attached=await prepareChatAttachment({bytes:mp3.stdout,mime:'audio/mpeg',name:'audio.mp3'});
 assert.equal(attached.payload.ptt,false);assert.equal(attached.payload.seconds,2);assert.equal(attached.archive.name,'audio.mp3');assert.equal(attached.archive.mime,'audio/mpeg');
 const recorded=await prepareChatAttachment({bytes:source.stdout,voice:true});assert.equal(recorded.payload.ptt,false);assert.equal(recorded.payload.mimetype,'audio/mpeg');assert.equal(recorded.archive.name,'nota-de-voz.mp3');assert.equal(recorded.payload.seconds,1);
 const alternative=await prepareChatAttachment({bytes:source.stdout,voice:true,audioMode:'document'});assert.ok(alternative.payload.document);assert.equal(alternative.payload.fileName,'nota-de-voz.mp3');
 await assert.rejects(prepareChatAttachment({bytes:source.stdout,voice:true,audioMode:'bad'}),/invalid_attachment/);
 await assert.rejects(encodeVoice(source.stdout,{maxSeconds:0.1}),/invalid_voice/);
 await assert.rejects(encodeVoice(Buffer.from('not audio')),/invalid_voice/);
});
test('runtime sends attachments only to an existing authorized connected contact and preserves text path',async()=>{
 const ev=new EventEmitter(),calls=[];let allowed=true,historyFailure=false;
 const socket={ev,end(){},sendMessage:async(contact,payload)=>{calls.push(['send',contact,payload]);return {key:{id:'out'+calls.length}}}};
 const db={runtimeWanted:async()=>[{id:1}],runtimeSecret:async()=>null,runtimeSecrets:async()=>{},runtimeStatus:async()=>{},runtimeAllowed:async()=>allowed,runtimeChat:async(id,contact)=>contact===person?[{body:'Hi'}]:[],runtimeSetManual:async(...args)=>calls.push(['manual',...args]),runtimeMessage:async(...args)=>calls.push(['textHistory',...args]),runtimeOutgoingAttachment:async(...args)=>{if(historyFailure)throw Error('db');calls.push(['mediaHistory',...args])},runtimeStoreAttachment:async(...args)=>{calls.push(['archive',...args]);return true}};
 const bot=createMultiBot({db,key:'a'.repeat(64),load:async()=>({BufferJSON:{replacer:(k,v)=>v,reviver:(k,v)=>v},initAuthCreds:()=>({}),makeWASocket:()=>socket})});
 const input={bytes:jpeg,mime:'image/jpeg',name:'photo.jpg'};
 await bot.tick();await assert.rejects(bot.sendAttachment(1,person,input),/disconnected/);
 ev.emit('connection.update',{connection:'open'});await new Promise(setImmediate);
 await assert.rejects(bot.sendAttachment(1,'456@lid',input),/invalid_chat/);
 await assert.rejects(bot.sendAttachment(2,person,input),/disconnected/);
 allowed=false;await assert.rejects(bot.sendAttachment(1,person,input),/inactive/);allowed=true;assert.equal(calls.length,0);
 assert.deepEqual(await bot.sendAttachment(1,person,input),{historySaved:true,archiveSaved:true,sent_message_id:'out2'});assert.equal(calls[0][0],'manual');assert.equal(calls[1][2].image,jpeg);assert.equal(calls[1][2].caption,'Asesor humano');assert.match(calls[2].at(-1),/Imagen: photo.jpg/);assert.equal(calls[3][0],'archive');assert.equal(calls[3].at(-1).bytes,jpeg);
 await bot.send(1,person,'hola');assert.equal(calls.find(c=>c[0]==='send'&&c[2].text)[2].text,'Asesor humano:\nhola');
 historyFailure=true;assert.equal((await bot.sendAttachment(1,person,input)).historySaved,false);
});
test('portal attachment route checks session, bot, role and CSRF before sending',async()=>{
 const hash=await hashPassword('password-test-12345');let role='agent',allowed=true;
 const row=()=>({bot_id:'1',revision:'1',enabled:true,password_hash:hash,role,local_runtime:true,allowed});
 const sent=[],edits=[],revokes=[],forwards=[];
 const multibot={forward:async(...args)=>{forwards.push(args);return {historySaved:true}},revoke:async(...args)=>{revokes.push(args);return {saved:true}},edit:async(...args)=>{edits.push(args);return {saved:true}},ready:()=>true,chats:async()=>[{contact:person,body:'hello'},{contact:'789@lid',body:'destination'}],chat:async(id,contact)=>contact===person?[{id:1,body:'Hi',direction:'in',created_at:new Date()}]:[],view:async()=>({status:'connected'}),manual:async()=>false,tenant:async(method,...args)=>method==='brandVersions'?{}:method==='runtimeAttachment'&&args[0]==='1'&&args[1]===person&&args[2]==='1'?{filename:'foto.jpg',kind:'image',mime:'image/jpeg',content:jpeg}:false,sendAttachment:async(...args)=>{sent.push(args);return {historySaved:true}}};
 const admin=createAdmin({db:{},env:{ADMIN_EMAIL:'admin@example.invalid',ADMIN_PASSWORD:'long-admin-password-123',SAAS_ADMIN_ENABLED:'true'},commercial:{ready:()=>true,portalCandidates:async()=>[row()],portalBots:async()=>[row()]},multibot});
 const server=createServer((req,res)=>admin(req,res).catch(e=>{res.writeHead(500);res.end(String(e))}));await new Promise(r=>server.listen(0,'127.0.0.1',r));
 try{
  const base='http://127.0.0.1:'+server.address().port,login=await fetch(base+'/login',{method:'POST',body:new URLSearchParams({email:'agent@example.invalid',password:'password-test-12345'}),redirect:'manual'});assert.equal(login.status,303);
  const cookie=login.headers.get('set-cookie').split(';')[0],url=base+'/customer-inbox?bot=1&contact='+encodeURIComponent(person);
  const page=await fetch(url,{headers:{cookie}});const markup=await page.text();assert.equal(page.status,200);assert.match(page.headers.get('content-security-policy'),/media-src 'self' blob:/);const csrf=markup.match(/name="csrf" value="([^"]+)"/)[1];
  const upload=(target=url,token=csrf,extra={},quoteId=null)=>{const form=new FormData();form.append('file',new Blob([jpeg],{type:'image/jpeg'}),'photo.jpg');form.append('body','caption');if(quoteId!==null)form.append('quoteId',quoteId);return fetch(target,{method:'POST',headers:{cookie,'X-CSRF-Token':token,...extra},body:form,redirect:'manual'})};
  assert.equal((await upload(url,'wrong')).status,403);
  assert.equal((await upload(url,csrf,{'Sec-Fetch-Site':'cross-site'})).status,403);
  assert.equal((await upload(base+'/customer-inbox?bot=2&contact='+person)).status,403);
  assert.equal((await upload(base+'/customer-inbox?bot=1&contact=456@lid')).status,403);
  role='viewer';assert.equal((await upload()).status,403);role='agent';allowed=false;assert.equal((await upload()).status,403);allowed=true;
  assert.equal(sent.length,0);const result=await upload();assert.equal(result.status,200);assert.equal((await result.json()).sent,true);assert.equal(sent.length,1);assert.equal(sent[0][0],'1');assert.equal(sent[0][1],person);
  assert.equal((await upload(url,csrf,{},'2')).status,400);assert.equal(sent.length,1);
  assert.equal((await upload(url,csrf,{},'invalid')).status,400);assert.equal(sent.length,1);
  assert.equal((await upload(url,csrf,{},'1')).status,200);assert.equal(sent.length,2);assert.equal(sent[1][2].quoteId,'1');
  const editPost=(token=csrf,target=url)=>fetch(target,{method:'POST',headers:{cookie},body:new URLSearchParams({csrf:token,contact:person,action:'edit',messageId:'1',body:'Texto nuevo'}),redirect:'manual'});
  assert.equal((await editPost('wrong')).status,400);role='viewer';assert.equal((await editPost()).status,400);role='agent';
  assert.equal(edits.length,0);
  const edited=await editPost();assert.equal(edited.status,200);assert.equal((await edited.json()).sent,true);assert.deepEqual(edits[0],['1',person,'1','Texto nuevo']);
  const revokePost=(token=csrf)=>fetch(url,{method:'POST',headers:{cookie},body:new URLSearchParams({csrf:token,contact:person,action:'revoke',messageId:'1'}),redirect:'manual'});
  assert.equal((await revokePost('wrong')).status,400);role='viewer';assert.equal((await revokePost()).status,400);role='agent';
  assert.equal(revokes.length,0);const revoked=await revokePost();assert.equal(revoked.status,200);assert.equal((await revoked.json()).sent,true);assert.deepEqual(revokes[0],['1',person,'1']);
  const forwardPost=(destination='789@lid',token=csrf)=>fetch(url,{method:'POST',headers:{cookie},body:new URLSearchParams({csrf:token,contact:person,action:'forward',messageId:'1',destination}),redirect:'manual'});
  assert.equal((await forwardPost('456@lid')).status,400);assert.equal((await forwardPost(person)).status,400);assert.equal((await forwardPost('789@lid','wrong')).status,400);role='viewer';assert.equal((await forwardPost()).status,400);role='agent';
  assert.equal(forwards.length,0);const forwarded=await forwardPost();assert.equal(forwarded.status,200);assert.equal((await forwarded.json()).sent,true);assert.deepEqual(forwards[0],['1',person,'1','789@lid']);
  const download=base+'/customer-attachment?bot=1&contact='+encodeURIComponent(person)+'&message=1';
  const response=await fetch(download,{headers:{cookie}});assert.equal(response.status,200);assert.equal(response.headers.get('content-type'),'application/octet-stream');assert.match(response.headers.get('content-disposition'),/attachment;.*foto.jpg/);assert.deepEqual(Buffer.from(await response.arrayBuffer()),jpeg);
  const inline=await fetch(download+'&view=1',{headers:{cookie,Range:'bytes=1-3'}});
  assert.equal(inline.status,206);assert.equal(inline.headers.get('content-type'),'image/jpeg');assert.equal(inline.headers.get('content-range'),'bytes 1-3/6');assert.deepEqual(Buffer.from(await inline.arrayBuffer()),jpeg.subarray(1,4));
  assert.equal((await fetch(download+'&view=1',{headers:{cookie,Range:'bytes=99-100'}})).status,416);

  assert.equal((await fetch(download.replace('bot=1','bot=2'),{headers:{cookie}})).status,404);
  assert.equal((await fetch(download.replace('contact=123%40lid','contact=456%40lid'),{headers:{cookie}})).status,404);
  assert.equal((await fetch(download.replace('message=1','message=2'),{headers:{cookie}})).status,404);
  assert.equal((await fetch(download,{redirect:'manual'})).status,303);

 }finally{await new Promise(r=>server.close(r))}
});
test('composer exposes controls only in active authorized chats',()=>{
 const args={bot:'1',role:'agent',contacts:[],messages:[],contact:person,csrf:'t',connected:true,allowed:true};assert.match(inboxView(args),/data-attach[^]*?data-record/);assert.doesNotMatch(inboxView({...args,role:'viewer'}),/data-attach/);assert.doesNotMatch(inboxView({...args,connected:false}),/data-attach/);
});

test('real Baileys preparation encrypts an audio and document with the matching media type and hashes',async(t)=>{
 if(spawnSync('ffmpeg',['-version']).status!==0){t.skip('ffmpeg unavailable');return}
 const source=spawnSync('ffmpeg',['-v','error','-f','lavfi','-i','sine=frequency=500:duration=0.5','-metadata','title=Private original title','-c:a','libopus','-f','webm','pipe:1']);
 assert.equal(source.status,0);
 const {prepareWAMessageMedia,getMediaKeys}=await import('@whiskeysockets/baileys');
 const logger={level:'silent',trace(){},debug(){},info(){},warn(){},error(){},fatal(){},child(){return this}};
 for(const audioMode of ['mp3','ptt','document']){
  const {payload,archive}=await prepareChatAttachment({bytes:source.stdout,voice:true,audioMode});
  assert.ok(!archive.bytes.includes(Buffer.from('Private original title')));
  let encrypted;const type=audioMode==='document'?'document':'audio';
  const message=await prepareWAMessageMedia(payload,{logger,upload:async(path,metadata)=>{
   encrypted=await readFile(path);assert.equal(metadata.mediaType,type);assert.equal(metadata.fileEncSha256B64,createHash('sha256').update(encrypted).digest('base64'));
   return {mediaUrl:'https://mmg.whatsapp.net/media.enc',directPath:'/media.enc'};
  }});
  const media=message[type+'Message'];
  assert.equal(media.mimetype,payload.mimetype);assert.equal(Number(media.fileLength),archive.bytes.length);assert.deepEqual(Buffer.from(media.fileSha256),createHash('sha256').update(archive.bytes).digest());
  const {cipherKey,iv,macKey}=await getMediaKeys(media.mediaKey,type);
  const ciphertext=encrypted.subarray(0,-10);assert.deepEqual(encrypted.subarray(-10),createHmac('sha256',macKey).update(iv).update(ciphertext).digest().subarray(0,10));
  const decipher=createDecipheriv('aes-256-cbc',cipherKey,iv);assert.deepEqual(Buffer.concat([decipher.update(ciphertext),decipher.final()]),archive.bytes);
 }
});
test('verifies audio only when actual decrypted download matches exactly and is available',async()=>{
 const data=Buffer.from('audio'),sent={message:{audioMessage:{}}};
 assert.equal(await verifySentAudio(sent,data,async(msg,type,opts)=>{assert.equal(msg,sent);assert.equal(type,'stream');assert.ok(opts.options.signal);return Readable.from([data])}),true);
 assert.equal(await verifySentAudio(sent,data,async()=>Readable.from([Buffer.from('other')])),false);
 assert.equal(await verifySentAudio(sent,data,async()=>Readable.from([Buffer.alloc(100)])),false);
 assert.equal(await verifySentAudio(sent,data,async()=>{throw Error('download unavailable')}),false);
 assert.equal(await verifySentAudio(sent,data,undefined),false);
 assert.equal(await verifySentAudio(sent,data,async()=>{await new Promise(r=>setTimeout(r,50));return Readable.from([data])},{timeoutMs:5}),false);
});

test('recorded voice sends only once and keeps archive even if media download fails',async(t)=>{
 if(spawnSync('ffmpeg',['-version']).status!==0){t.skip('ffmpeg unavailable');return}
 const source=spawnSync('ffmpeg',['-v','error','-f','lavfi','-i','sine=frequency=500:duration=0.3','-c:a','libopus','-f','webm','pipe:1']);assert.equal(source.status,0);
 const ev=new EventEmitter();let attempts=0,archive,actual,available=false;
 const socket={ev,end(){},sendMessage:async(contact,payload)=>{attempts++;actual=payload.audio;return {key:{id:'audio'+attempts},message:{audioMessage:{}}}}};
 const db={runtimeWanted:async()=>[{id:1}],runtimeSecret:async()=>null,runtimeSecrets:async()=>{},runtimeStatus:async()=>{},runtimeAllowed:async()=>true,runtimeChat:async()=>[{body:'Hi'}],runtimeSetManual:async()=>{},runtimeOutgoingAttachment:async()=>{},runtimeStoreAttachment:async(...args)=>{archive=args.at(-1);return true}};
 const bot=createMultiBot({db,key:'a'.repeat(64),load:async()=>({BufferJSON:{replacer:(k,v)=>v,reviver:(k,v)=>v},initAuthCreds:()=>({}),makeWASocket:()=>socket,downloadMediaMessage:async()=>{if(!available)throw Error('404');return Readable.from([actual])}})});
 await bot.tick();ev.emit('connection.update',{connection:'open'});await new Promise(setImmediate);
 const input={bytes:source.stdout,voice:true};
 assert.deepEqual(await bot.sendAttachment(1,person,input),{historySaved:true,archiveSaved:true,sent_message_id:'audio1',mediaVerified:false});assert.equal(attempts,1);assert.equal(archive.mime,'audio/mpeg');assert.deepEqual(archive.bytes,actual);
 available=true;assert.deepEqual(await bot.sendAttachment(1,person,input),{historySaved:true,archiveSaved:true,sent_message_id:'audio2',mediaVerified:true});assert.equal(attempts,2);
});

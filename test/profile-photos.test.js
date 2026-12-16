import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {createServer} from 'node:http';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {createProfilePhotos,downloadProfilePhoto,profilePhotoURL} from '../src/profile-photos.js';
import {profileAvatar} from '../src/profile-avatar.js';
import {contactDirectory} from '../src/contact-directory.js';
import {inboxView} from '../src/customer-inbox.js';
import {recentChats} from '../src/recent-chats.js';
import {createMultiBot} from '../src/multibot.js';
import {createAdmin} from '../src/admin.js';
import {hashPassword} from '../src/access.js';

const contact='123@lid',cdn='https://pps.whatsapp.net/v/photo.jpg',jpeg=Buffer.from([255,216,255,224,255,217]);
const photo={content:jpeg,mime:'image/jpeg'};

test('profile proxy only fetches HTTPS WhatsApp CDN raster images, with limits and no redirects',async()=>{
 assert.equal(profilePhotoURL(cdn).hostname,'pps.whatsapp.net');
 assert.ok(profilePhotoURL('https://media-a.cdn.whatsapp.net/p.jpg'));
 for(const url of ['http://pps.whatsapp.net/test','https://pps.whatsapp.net.evil.example/test','https://pps.whatsapp.net@localhost/test','https://127.0.0.1/test','https://pps.whatsapp.net:1234/test','https://pps.whatsapp.net/test#fragment','file:///etc/passwd'])assert.equal(profilePhotoURL(url),null);
 let calls=0;const download=async(u,opts)=>{calls++;assert.equal(u.href,cdn);assert.equal(opts.redirect,'error');assert.ok(opts.signal);return new Response(jpeg,{headers:{'Content-Type':'image/jpeg'}})};
 assert.deepEqual(await downloadProfilePhoto(cdn,'preview',download),photo);
 assert.equal(await downloadProfilePhoto('https://evil.example','preview',download),null);assert.equal(calls,1);
 assert.equal(await downloadProfilePhoto(cdn,'preview',async()=>new Response('<svg/>',{headers:{'Content-Type':'image/svg+xml'}})),null);
 assert.equal(await downloadProfilePhoto(cdn,'preview',async()=>new Response('not jpeg',{headers:{'Content-Type':'image/jpeg'}})),null);
 assert.equal(await downloadProfilePhoto(cdn,'preview',async()=>new Response(jpeg,{headers:{'Content-Type':'image/jpeg','Content-Length':'999999'}})),null);
 assert.equal(await downloadProfilePhoto(cdn,'preview',async()=>new Response(Buffer.alloc(300000),{headers:{'Content-Type':'image/jpeg'}})),null);
});
test('cache deduplicates requests, isolates sessions and sizes, expires negatives and invalidates on profile changes',async()=>{
 let time=0,calls=0;
 const cache=createProfilePhotos({clock:()=>time,download:async()=>photo});
 const lookup=async()=>{calls++;return cdn};
 const [a,b]=await Promise.all([cache.get('bot1',contact,'preview',lookup),cache.get('bot1',contact,'preview',lookup)]);
 assert.deepEqual(a,photo);assert.deepEqual(b,photo);assert.equal(calls,1);
 await cache.get('bot2',contact,'preview',lookup);await cache.get('bot1',contact,'image',lookup);assert.equal(calls,3);
 cache.invalidate('bot1',contact);await cache.get('bot1',contact,'preview',lookup);assert.equal(calls,4);
 await cache.get('bot2',contact,'preview',lookup);assert.equal(calls,4);
 const missing=async()=>{calls++;return undefined};
 await cache.get('bot1','999@lid','preview',missing);await cache.get('bot1','999@lid','preview',missing);assert.equal(calls,5);
 time=91000;await cache.get('bot1','999@lid','preview',missing);assert.equal(calls,6);
 time=310001;await cache.get('bot2',contact,'preview',lookup);assert.equal(calls,7);
 const blocked=cache.get('closed',contact,'preview',lookup,()=>false);assert.equal(await blocked,null);assert.equal(calls,7);
});
test('profile work is concurrency-bounded and pending invalidation discards old results',async()=>{
 const cache=createProfilePhotos({maxActive:1,maxPending:2,download:async()=>photo});
 let release,started=0;
 const first=cache.get('s','1@lid','preview',()=>{started++;return new Promise(r=>{release=r})});
 const second=cache.get('s','2@lid','preview',async()=>{started++;return cdn});
 assert.equal(await cache.get('s','3@lid','preview',async()=>cdn),null);assert.equal(started,1);
 cache.invalidate('s','1@lid');assert.equal(await first,null);release(cdn);
 assert.deepEqual(await second,photo);assert.equal(started,2);
 assert.deepEqual(await cache.get('s','1@lid','preview',async()=>cdn),photo);
});
test('runtime requests pictures only for connected authorized contacts in their bot and respects hidden pictures',async()=>{
 const ev=new EventEmitter(),lookups=[],existChecks=[];let allowed=true;
 const db={runtimeWanted:async()=>[{id:1}],runtimeSecret:async()=>null,runtimeSecrets:async()=>{},runtimeStatus:async()=>{},runtimeAllowed:async()=>allowed,runtimeContactExists:async(id,c)=>{existChecks.push([id,c]);return id==='1'&&c===contact},runtimeConfig:async()=>({id:1,ai_enabled:false}),tenantNameSave:async()=>{}};
 const bot=createMultiBot({db,key:'a'.repeat(64),load:async()=>({BufferJSON:{replacer:(k,v)=>v,reviver:(k,v)=>v},initAuthCreds:()=>({}),makeWASocket:()=>({ev,end(){},profilePictureUrl:async(...args)=>{lookups.push(args);return undefined}})})});
 await bot.tick();assert.equal(await bot.profilePhoto(1,contact),null);assert.equal(lookups.length,0);
 ev.emit('connection.update',{connection:'open'});for(let i=0;i<10;i++)await new Promise(setImmediate);
 assert.equal(await bot.profilePhoto(2,contact),null);assert.equal(await bot.profilePhoto(1,'456@lid'),null);assert.equal(await bot.profilePhoto(1,'123@g.us'),null);assert.equal(lookups.length,0);
 assert.equal(await bot.profilePhoto(1,contact),null);assert.equal(await bot.profilePhoto(1,contact),null);assert.deepEqual(lookups,[[contact,'preview',6000]]);
 ev.emit('contacts.update',[{id:contact,imgUrl:'changed'}]);assert.equal(await bot.profilePhoto(1,contact),null);assert.equal(lookups.length,2);
 allowed=false;assert.equal(await bot.profilePhoto(1,contact,'image'),null);assert.equal(lookups.length,2);
 assert.ok(existChecks.every(([id])=>id==='1'));
});
test('photos are visible in portal contacts, inbox and recent chats with safe initials and full photo action',()=>{
 const rows=[{contact,name:'Ana'}],args={bot:'7',role:'viewer',contacts:rows,messages:[],contact,connected:true,allowed:true};
 const directory=contactDirectory({rows,bot:'7'});assert.match(directory,/data-profile-photo loading="lazy"/);assert.match(directory,/data-profile-photo loading="eager"/);assert.match(directory,/size=image/);
 const inbox=inboxView(args);assert.match(inbox,/tenant-header-avatar wa-profile-avatar/);assert.match(inbox,/\/customer-profile-photo\?bot=7&amp;contact=123%40lid/);assert.match(inbox,/Ver foto de perfil de WhatsApp/);
 assert.match(recentChats(rows,'7'),/data-profile-photo/);
 assert.doesNotMatch(recentChats(rows,'7',true),/customer-profile-photo/);
 assert.doesNotMatch(contactDirectory({rows,legacy:true}),/customer-profile-photo/);
 assert.doesNotMatch(profileAvatar({bot:'7',contact:'x@g.us',initials:'<x>'}),/<img/);
 assert.match(profileAvatar({bot:'7',contact,initials:'<x>'}),/&lt;x&gt;/);
});
test('profile endpoint requires a valid portal grant, known bot and read permission and never caches photos',async()=>{
 const hash=await hashPassword('password-test-12345');let allowed=true,role='viewer',revision='1';const calls=[];
 const row=()=>({bot_id:'1',revision,enabled:true,password_hash:hash,role,local_runtime:true,allowed});
 const admin=createAdmin({db:{},env:{ADMIN_EMAIL:'admin@example.invalid',ADMIN_PASSWORD:'long-admin-password-123',SAAS_ADMIN_ENABLED:'true'},commercial:{ready:()=>true,portalCandidates:async()=>[row()],portalBots:async()=>[row()]},multibot:{ready:()=>true,tenant:async()=>({}),profilePhoto:async(...args)=>{calls.push(args);return args[1]===contact?photo:null}}});
 const server=createServer((req,res)=>admin(req,res).catch(e=>{res.writeHead(500);res.end(String(e))}));
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 try{
  const base='http://127.0.0.1:'+server.address().port,login=await fetch(base+'/login',{method:'POST',body:new URLSearchParams({email:'viewer@example.invalid',password:'password-test-12345'}),redirect:'manual'});
  assert.equal(login.status,303);const cookie=login.headers.get('set-cookie').split(';')[0],url=base+'/customer-profile-photo?bot=1&contact='+encodeURIComponent(contact);
  assert.equal((await fetch(url,{redirect:'manual'})).status,303);
  const get=(target=url,options={})=>fetch(target,{...options,headers:{cookie,...options.headers},redirect:'manual'});
  assert.equal((await get(url.replace('bot=1','bot=2'))).status,404);assert.equal((await get(url+'&size=invalid')).status,404);
  assert.equal((await get(url,{method:'POST'})).status,405);assert.equal((await get(url,{headers:{'Sec-Fetch-Site':'cross-site'}})).status,404);
  allowed=false;assert.equal((await get()).status,404);allowed=true;assert.equal(calls.length,0);
  const result=await get();assert.equal(result.status,200);assert.equal(result.headers.get('content-type'),'image/jpeg');assert.match(result.headers.get('cache-control'),/no-store/);assert.equal(result.headers.get('cross-origin-resource-policy'),'same-origin');assert.deepEqual(Buffer.from(await result.arrayBuffer()),jpeg);
  assert.equal((await get(url+'&size=image')).status,200);assert.deepEqual(calls[1],['1',contact,'image']);
  assert.equal((await get(url.replace('123%40lid','456%40lid'))).status,404);
  revision='2';assert.equal((await get()).status,404);
 }finally{await new Promise(r=>server.close(r))}
});
test('photo load and error events show the image only after it really loads, keeping fallback otherwise',()=>{
 const source=readFileSync(new URL('../src/app-ui.js',import.meta.url),'utf8').split('// Lazy images')[1];
 const events={},parent={ready:false,toggleAttribute(name,value){assert.equal(name,'data-profile-ready');this.ready=value}},img={matches:()=>true,closest:()=>parent,complete:true,naturalWidth:0};
 runInNewContext('// Lazy images'+source,{document:{addEventListener(name,fn){events[name]=fn},querySelectorAll(){return [img]}}});
 assert.equal(parent.ready,false);img.naturalWidth=120;events.load({target:img});assert.equal(parent.ready,true);img.naturalWidth=0;events.error({target:img});assert.equal(parent.ready,false);
});

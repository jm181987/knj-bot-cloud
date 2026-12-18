import test from 'node:test';
import assert from 'node:assert/strict';
import {channelPanelRequest,channelSettingsView} from '../src/channel-panel.js';
import {chatExtension} from '../src/channel-extension.js';

const origin='https://chat.example.com',key='a'.repeat(48);
const web={kind:'webchat',public_key:key,enabled:true,allowed:true,widget:{color:'#0f3832',sites:['private.example']}};
const bot={id:'7',name:'Soporte'};
function response(){
 return {writeHead(status,headers){this.status=status;this.headers=headers},end(body){this.body=body}};
}
test('owner download contains a host-scoped operator panel without visitor keys or credentials',async()=>{
 const runtime={origin,settings:async id=>{assert.equal(id,'7');return [web]}};
 const req={method:'GET',url:'/channels?bot=7&extension=1'},res=response();
 await channelPanelRequest({req,res,path:'/channels',bot,role:'owner',allowed:true,runtime});
 assert.equal(res.status,200);
 assert.equal(res.headers['Content-Type'],'application/zip');
 const zip=res.body;
 assert.equal(zip.readUInt32LE(zip.length-22),0x06054b50);
 const files=new Map();
 for(let i=0;zip.readUInt32LE(i)===0x04034b50;){
  const size=zip.readUInt32LE(i+18),start=i+30+zip.readUInt16LE(i+26);
  files.set(zip.toString('utf8',i+30,start),zip.toString('utf8',start,start+size));
  i=start+size;
 }
 const manifest=JSON.parse(files.get('manifest.json'));
 assert.deepEqual(manifest.permissions,['sidePanel','alarms']);
 assert.equal(manifest.action.default_icon,manifest.icons[128]);
 assert.deepEqual(manifest.host_permissions,[origin+'/*']);
 assert.ok(files.has(manifest.side_panel.default_path));
 assert.deepEqual(JSON.parse(files.get('config.json')),{origin,bot:'7',name:'Atención · Soporte'});
 assert.ok(!zip.includes(key));
 assert.match(files.get('panel.js'),/credentials:'include'/);
 assert.doesNotMatch(files.get('panel.js'),/localStorage|chat-web|X-Chat-Visitor/);
 assert.ok(!zip.includes('private.example'));
 assert.throws(()=>chatExtension('http://example.com','7',bot.name));
 assert.throws(()=>chatExtension(origin,'invalid',bot.name));
 const view=editable=>channelSettingsView({bot,editable,rows:[web],origin,csrf:'test'});
 assert.match(view(true),/extension=1/);
 assert.match(channelSettingsView({bot,editable:true,rows:[],origin,csrf:'fixture'}),/Descargar extensión multicanal/);
 assert.doesNotMatch(view(false),/extension=1/);
});

import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {setImmediate as flush} from 'node:timers/promises';
test('lateral inbox opens a customer, sends, hands back to automation and clears on logout',async()=>{
 const nodes={},sent=[];
 function node(key){
  return nodes[key]??={value:'',dataset:{},children:[],scrollHeight:40,clientHeight:50,scrollTop:0,
   setAttribute(){},querySelector:node,append(...items){this.children.push(...items)},focus(){},
   replaceChildren(...items){this.children=items;this.lastElementChild=items.at(-1)}};
 }
 const document={getElementById:node,querySelector:node,createElement:()=>node(Symbol()),createTextNode:t=>t,addEventListener(){}};
 let active=true,manual=false,tick;
 const fetch=async(url,opts)=>{
  if(url==='config.json')return {json:async()=>({origin,bot:'7',name:'Soporte'})};
  assert.equal(opts.credentials,'include');
  if(!active)return {type:'opaqueredirect'};
  const visitor={kind:'webchat',id:'webchat:2',name:'Ana',body:'Hola',manual,enabled:true,unread:1};
  if(opts.body){
   assert.equal(opts.headers['X-Operator-Token'],'token');
   sent.push(Object.fromEntries(opts.body));
   if(opts.body.get('action')!=='read')manual=opts.body.get('action')!=='auto';
  }
  return {ok:true,headers:{get:()=>'application/json'},json:async()=>({
   token:'token',write:true,threads:[visitor,{kind:'telegram',name:'Luis',id:'telegram:1',unread:3,body:'Hola'},{kind:'whatsapp',name:'Paz',id:'whatsapp:2',unread:2,body:'Hola'}],thread:url.endsWith('&thread=webchat%3A2')?visitor:null,
   messages:[{id:'9',direction:'in',body:'Hola'}]})};
 };
 await runInNewContext(readFileSync(new URL('../src/side-panel/panel.js',import.meta.url),'utf8'),
  {document,fetch,URLSearchParams,AbortSignal,setInterval:cb=>{tick=cb}});
 await flush();
 assert.equal(nodes.total.textContent,'6 sin leer');
 assert.equal(nodes.list.children.length,3);
 nodes.whatsapp.onclick();assert.equal(nodes.list.children.length,1);
 assert.equal(nodes.whatsapp.textContent,'WhatsApp · 2');
 nodes.telegram.onclick();assert.equal(nodes.telegram.textContent,'Telegram · 3');
 nodes.webchat.onclick();assert.equal(nodes.webchat.textContent,'Chat web · 1');
 nodes.list.children[0].onclick();await flush();
 assert.equal(nodes.title.textContent,'Ana #2');
 assert.deepEqual(sent[0],{action:'read',through:'9'});
 nodes.switch.onclick();await flush();assert.equal(manual,true);
 nodes.textarea.value='Buenas tardes';
 nodes.form.onsubmit({preventDefault(){}});await flush();
 assert.deepEqual(sent.at(-1),{action:'send',body:'Buenas tardes'});
 nodes.switch.onclick();await flush();assert.equal(manual,false);
 active=false;await tick();
 assert.equal(nodes.access.hidden,false);
 assert.equal(nodes.log.children.length,0);
});

test('background unread badge survives a closed panel and clears on read or sign out',async()=>{
 const events={},updates=[];
 const event=name=>({addListener:cb=>{events[name]=cb}});
 const url=path=>'chrome-extension://'+'a'.repeat(32)+'/'+path;
 let alarm,total=4,loggedIn=true;
 const chrome={
  runtime:{getManifest:()=>({action:{default_title:'Equipo'}}),getURL:url,onInstalled:event('install'),onStartup:event('start'),onMessage:event('message')},
  action:{setBadgeText:({text})=>updates.push(text),setBadgeBackgroundColor(){},setBadgeTextColor(){},setTitle(){}},
  sidePanel:{setPanelBehavior(){}},
  alarms:{get:async()=>alarm,create:(name,opts)=>{alarm={name,...opts}},onAlarm:event('alarm')}
 };
 const fetch=async(path,opts)=>{
  if(path===url('config.json'))return {json:async()=>({origin,bot:'7'})};
  assert.equal(path,origin+'/channel-inbox?operator=2&badge=1&bot=7');
  assert.equal(opts.credentials,'include');
  return {ok:loggedIn,status:loggedIn?200:0,headers:{get:()=>'application/json'},json:async()=>({unread:total})};
 };
 runInNewContext(readFileSync(new URL('../src/side-panel/worker.js',import.meta.url),'utf8'),
  {chrome,fetch,AbortSignal,navigator:{userAgent:'Chrome/130.0'}});
 await events.install();assert.equal(alarm.periodInMinutes,0.5);assert.equal(updates.at(-1),'4');
 total=1000;await events.alarm(alarm);assert.equal(updates.at(-1),'999+');
 total=0;await events.alarm(alarm);assert.equal(updates.at(-1),'');
 await new Promise(resolve=>events.message({type:'operator-badge',count:6},{url:url('panel.html')},resolve));
 assert.equal(updates.at(-1),'6');
 loggedIn=false;await events.alarm(alarm);assert.equal(updates.at(-1),'');
 alarm=null;await events.start();assert.ok(alarm);
});

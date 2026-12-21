import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {channelSettingsView,channelPanelRequest} from '../src/channel-panel.js';

const config={bot:{id:'17',name:'Bot de prueba'},rows:[],csrf:'csrf-sample',editable:true,telegramReady:true,origin:'https://bots.example.com',portal:true};
const render=changes=>channelSettingsView({...config,...changes});
const guide=(html,kind)=>html.match(new RegExp('<dialog id="channel-guide-'+kind+'"[^]*?</dialog>'))?.[0];

test('each channel renders its own accessible guide with steps and non-submitting actions',()=>{
 const html=render();
 for(const [kind,label] of [['wa','WhatsApp'],['tg','Telegram'],['web','Chat web']]){
  assert.match(html,new RegExp('type="button" data-channel-guide-open="'+kind+'" aria-haspopup="dialog" aria-controls="channel-guide-'+kind+'" aria-label="Cómo conectar '+label+'"'));
  const modal=guide(html,kind);
  assert.ok(modal);
  assert.match(modal,new RegExp('aria-labelledby="channel-guide-'+kind+'-title"'));
  assert.equal((modal.match(/<li>/g)||[]).length,4);
  assert.match(modal,/type="button"[^>]*data-channel-guide-close/);
  assert.doesNotMatch(modal,/<form|name="action"|type="submit"|name="token"/);
 }
 assert.match(guide(html,'wa'),/\/customer-bot\?bot=17#runtime-connection/);
 assert.match(guide(html,'wa'),/Dispositivos vinculados → Vincular dispositivo/);
 assert.match(guide(html,'tg'),/https:\/\/t.me\/BotFather/);
 assert.match(guide(html,'tg'),/\/newbot/);
 assert.match(guide(html,'tg'),/data-channel-guide-focus="channel-telegram-token"/);
 assert.match(guide(html,'web'),/data-channel-guide-focus="channel-webchat-enable"/);
 assert.match(html,/<input id="channel-telegram-token" name="token" type="password"/);
 assert.match(guide(render({portal:false}),'wa'),/\/runtime-admin\?bot=17#runtime-connection/);
});

test('guides reflect disabled, paused and connected channel configurations',()=>{
 const rows=[{kind:'telegram',enabled:true,username:'ejemplo_bot',secret_cipher:'private-token-never-rendered'},{kind:'webchat',enabled:true,public_key:'a'.repeat(48)}];
 const active=render({rows});
 assert.match(guide(active,'tg'),/Reconectar Telegram/);
 assert.match(guide(active,'web'),/data-channel-guide-focus="channel-webchat-link"/);
 assert.doesNotMatch(active,/private-token-never-rendered/);
 const paused=render({rows:rows.map(r=>({...r,enabled:false}))});
 assert.match(guide(paused,'web'),/data-channel-guide-focus="channel-webchat-enable"/);
 const unavailable=render({portal:false,telegramReady:false});
 assert.match(guide(unavailable,'tg'),/CHANNEL_PUBLIC_BASE_URL/);
 assert.doesNotMatch(guide(unavailable,'tg'),/data-channel-guide-focus/);
 const restricted=render({editable:false,telegramReady:false});
 assert.match(guide(restricted,'tg'),/Solicita al administrador/);
 assert.doesNotMatch(guide(restricted,'tg'),/data-channel-guide-focus/);
 assert.doesNotMatch(guide(restricted,'web'),/data-channel-guide-focus/);
});

test('instagram connect buttons start oauth via fetch, never a form post blocked by CSP form-action',()=>{
 const html=render({instagramReady:true});
 assert.match(html,/<button type="button" id="channel-instagram-connect" data-instagram-connect="4" data-instagram-url="\/channels\?bot=17" data-instagram-csrf="csrf-sample">Conectar Instagram<\/button>/);
 const modal=guide(html,'ig');
 assert.match(modal,/<button type="button" data-instagram-connect="4" data-instagram-url="\/channels\?bot=17" data-instagram-csrf="csrf-sample">Conectar Instagram<\/button>/);
 assert.doesNotMatch(html,/name="action" value="instagram-connect"/);
 assert.doesNotMatch(modal,/data-channel-guide-focus="channel-instagram-connect"/);
 const ui=readFileSync(new URL('../src/channel-ui.js',import.meta.url),'utf8');
 assert.match(ui,/querySelectorAll\('\[data-instagram-connect\]'\)/);
 assert.match(ui,/action:'instagram-connect',ajax:'1'/);
 assert.match(ui,/location\.assign\(url\.href\)/);
});

test('instagram connect ajax returns the meta oauth url as json only for an authorized owner',async()=>{
 const oauth='https://www.facebook.com/dialog/oauth?client_id=1&state=x';
 async function apply({role='owner',csrf='ok',allowed=true,ajax='1'}={}){
  let status,headers,body,redirected;
  const res={writeHead:(s,h)=>{status=s;headers=h},end:v=>body=v};
  await channelPanelRequest({req:{url:'/channels?bot=7',method:'POST',headers:{}},res,bot:{id:'7'},path:'/channels',role,allowed,actor:'owner',csrf:'ok',readForm:async()=>new URLSearchParams({csrf,action:'instagram-connect',ajax}),runtime:{instagramConnectUrl:()=>'https://www.facebook.com/dialog/oauth?client_id=1&state=x',settings:async()=>[],telegramReady:()=>false},html:(_,s)=>status=s,page:()=>'',redirect:(_,url)=>redirected=url});
  return {status,headers,body,redirected};
 }
 const ok=await apply();
 assert.equal(ok.status,200);assert.match(ok.headers['Content-Type'],/application\/json/);
 assert.deepEqual(JSON.parse(ok.body),{url:oauth});assert.equal(ok.redirected,undefined);
 assert.equal((await apply({csrf:'bad'})).status,403);
 assert.equal((await apply({role:'agent'})).status,403);
 assert.equal((await apply({ajax:''})).redirected,oauth);
});

test('modal controls open, close, restore focus and move to configuration without submitting',()=>{
 const events=[];
 function control(name,dataset={}){
  const handlers=new Map();
  return {name,dataset,disabled:false,addEventListener(type,fn){handlers.set(type,fn)},emit(type,event={}){handlers.get(type)?.(event)},focus(){events.push('focus:'+name)}};
 }
 const trigger=control('trigger',{channelGuideOpen:'tg'}),configuration=control('token'),close=control('close'),go=control('go',{channelGuideFocus:'channel-telegram-token'});
 const modal=Object.assign(control('modal'),{
  open:false,
  querySelectorAll(sel){return sel==='[data-channel-guide-close]'?[close]:sel==='[data-channel-guide-focus]'?[go]:[]},
  showModal(){assert.equal(this.open,false);this.open=true;events.push('open')},
  close(){assert.equal(this.open,true);this.open=false;events.push('close');this.emit('close')}
 });
 const document={
  getElementById(id){return {'channel-guide-tg':modal,'channel-telegram-token':configuration}[id]||null},
  querySelectorAll(sel){return sel==='[data-channel-guide-open]'?[trigger]:[]}
 };
 vm.runInNewContext(readFileSync(new URL('../src/channel-ui.js',import.meta.url),'utf8'),{document});
 trigger.emit('click');assert.equal(modal.open,true);trigger.emit('click');
 close.emit('click');assert.deepEqual(events,['open','close','focus:trigger']);
 trigger.emit('click');go.emit('click');assert.deepEqual(events.slice(-3),['open','close','focus:token']);
 trigger.emit('click');modal.emit('click',{target:go,detail:1});assert.equal(modal.open,true);
 modal.emit('click',{target:modal,detail:1});assert.deepEqual(events.slice(-3),['open','close','focus:trigger']);
 configuration.disabled=true;trigger.emit('click');go.emit('click');assert.deepEqual(events.slice(-3),['open','close','focus:trigger']);
 // Simulate the native Escape close event.
 trigger.emit('click');modal.close();assert.deepEqual(events.slice(-3),['open','close','focus:trigger']);
});

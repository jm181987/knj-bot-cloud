import test from 'node:test';
import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import {channelPanelRequest,channelSettingsView} from '../src/channel-panel.js';
import {publicChannelRequest} from '../src/channel-public.js';
import {chatExtension} from '../src/channel-extension.js';

const origin='https://chat.example.com',key='a'.repeat(48);
const web={kind:'webchat',public_key:key,enabled:true,allowed:true,widget:{color:'#0f3832',sites:['private.example']}};
const bot={id:'7',name:'Soporte'};
function response(){
 return {writeHead(status,headers){this.status=status;this.headers=headers},end(body){this.body=body}};
}
test('owner download contains only the public chat endpoint and a host-scoped side panel',async()=>{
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
 assert.deepEqual(manifest.permissions,['sidePanel']);
 assert.deepEqual(manifest.host_permissions,[origin+'/*']);
 assert.ok(files.has(manifest.side_panel.default_path));
 assert.equal(JSON.parse(files.get('config.json')).url,origin+'/chat-web/'+key+'?extension=1');
 assert.ok(!zip.includes('private.example'));
 assert.throws(()=>chatExtension('http://example.com',web,bot.name));
 assert.throws(()=>chatExtension(origin,{...web,enabled:false},bot.name));
 const view=editable=>channelSettingsView({bot,editable,rows:[web],origin,csrf:'test'});
 assert.match(view(true),/extension=1/);
 assert.doesNotMatch(view(false),/extension=1/);
});
test('extension credentials are independent of website cookies, other installations and paused bots',async()=>{
 const messages=new Map();
 let enabled=true;
 const runtime={publicConfig:async()=>({...web,enabled,name:'Asistente',company_name:'Empresa'}),
  visitorMessages:async(_,token)=>messages.get(token)||[],
  receiveWeb:async(_,token,id,body)=>{messages.set(token,[{body}]);return {status:'queued'}},tick:async()=>{}};
 async function request(token,body){
  const url=new URL('/chat-web/'+key+'?extension=1',origin);
  const req=Readable.from(body?[Buffer.from(JSON.stringify({body,external:'e'.repeat(16)}))]:[]);
  req.headers={'x-chat-visitor':token,cookie:'knj_webchat='+'f'.repeat(64),'content-type':'application/json','sec-fetch-site':'cross-site'};
  req.method=body?'POST':'GET';
  const res=response();
  await publicChannelRequest(req,res,url,runtime);
  return {status:res.status,...JSON.parse(res.body)};
 }
 const a='b'.repeat(64),b='c'.repeat(64);
 assert.equal((await request(null,'hola')).status,403);
 assert.equal((await request(a,'hola')).status,202);
 const result=await request(a);
 assert.deepEqual(result.messages,[{body:'hola'}]);
 assert.equal(result.style.color,'#0f3832');
 assert.ok(!JSON.stringify(result).includes('private.example'));
 assert.deepEqual((await request(b)).messages,[]);
 enabled=false;
 assert.equal((await request(a)).status,404);
 assert.equal((await request(a,'hola')).status,404);
});

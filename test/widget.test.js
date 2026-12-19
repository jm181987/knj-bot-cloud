import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {widgetSettings,widgetEditor} from '../src/widget-settings.js';
import {createChannels} from '../src/channel-runtime.js';
import {publicChannelRequest} from '../src/channel-public.js';
import {channelPanelRequest} from '../src/channel-panel.js';
const key='e'.repeat(48),site='https://shop.example.com',other='https://blog.example.com';
const fields={widget_enabled:'yes',sites:'shop.example.com, https://blog.example.com',title:'Ayuda',welcome:'Hola </textarea><script>mal</script>',color:'#102030',position:'left'};
const parse=changes=>widgetSettings(new URLSearchParams({...fields,...changes}));
test('widget accepts exact HTTPS origins and validates brand data',()=>{
 assert.deepEqual(parse({sites:'SHOP.example.com https://shop.example.com/'}).sites,[site]);
 for(const sites of ['','*','https://*.example.com','http://shop.example.com','example.com:80','a.com#x','a.com/page','user@a.com','x.com; script-src','x.example.','a..com',Array.from({length:11},(_,i)=>i+'.example.com').join(',')])assert.throws(()=>parse({sites}),{code:'CHANNEL_WIDGET'});
 for(const data of [{color:'red'},{position:'top'},{title:'a'.repeat(61)},{logo:'data:image/svg+xml;base64,AA'}])assert.throws(()=>parse(data),{code:'CHANNEL_WIDGET'});
 assert.equal(parse({widget_enabled:'',sites:''}).enabled,false);
 const html=widgetEditor({enabled:true,widget:parse(),widget_key:key},'https://bots.example.com',true,'secret');
 assert.ok(html.includes('https://bots.example.com/widget.js'));
 assert.ok(html.includes(key));assert.doesNotMatch(html,/<script>|<\/textarea><script/);
 assert.doesNotMatch(widgetEditor({enabled:true,widget_key:key},'',true,'secret'),/data-chat=/);
});
test('saving a widget requires an owner, CSRF and an active subscription and preserves selected bot',async()=>{
 const calls=[];
 async function apply({role='owner',csrf='ok',allowed=true,sites=fields.sites}={}){
  let status;
  await channelPanelRequest({req:{url:'/channels?bot=7',method:'POST',headers:{}},res:{},bot:{id:'7'},path:'/channels',role,allowed,actor:'owner',csrf:'ok',readForm:async()=>new URLSearchParams({...fields,sites,csrf,action:'widget-save'}),runtime:{saveWidget:async(...v)=>calls.push(v),settings:async()=>[],telegramReady:()=>false},html:(_,s)=>status=s,page:()=>'',redirect:(_,url)=>status=url});
  return status;
 }
 assert.equal(await apply({role:'agent'}),403);assert.equal(await apply({csrf:'bad'}),403);assert.equal(await apply({allowed:false}),403);
 assert.equal(await apply({sites:'*'}),400);assert.equal(calls.length,0);
 assert.equal(await apply(),'/channels?bot=7&saved=1#widget');assert.deepEqual(calls,[['7',parse(),'owner']]);
});
test('widget only frames allowed sites and isolates conversations by site and visitor without cookies',async t=>{
 const history=new Map(),direct='b'.repeat(48);
 let active=true;
 const store={
  widgetConfig:async(k,o)=>active&&k===key&&[site,other].includes(o)?{bot_id:'7',public_key:direct,widget:parse()}:null,
  receive:async m=>{assert.equal(m.bot,'7');assert.equal(m.kind,'webchat');assert.equal(m.key,direct);history.set(m.peer,[{direction:'in',body:m.body}]);return {status:'queued'}},
  visitorMessages:async(bot,peer)=>history.get(peer)||[],
  publicConfig:async()=>({bot_id:'7',public_key:direct,enabled:true,allowed:true})
 };
 const rt=createChannels({db:{},store});rt.tick=async()=>{};
 const server=createServer(async(req,res)=>{if(!await publicChannelRequest(req,res,new URL(req.url,'http://localhost'),rt))res.end()});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>{server.closeAllConnections();server.close()});
 const base='http://127.0.0.1:'+server.address().port,path=base+'/chat-widget/'+key+'?site=',token='1'.repeat(64);
 const headers={'X-KNJ-Visitor':token,'Content-Type':'application/json'};
 const script=await fetch(base+'/widget.js');assert.match(await script.text(),/document.currentScript/);
 assert.equal((await fetch(path+site+'.evil.org')).status,403);
 const frame=await fetch(path+site);assert.equal(frame.status,200);assert.equal(frame.headers.get('set-cookie'),null);
 assert.ok(frame.headers.get('content-security-policy').endsWith('frame-ancestors '+site));
 const html=await frame.text();assert.ok(!html.includes(direct));assert.doesNotMatch(html,/<script>mal/);
 const read=(origin,h)=>fetch(path+origin+'&messages=1',{headers:h});
 assert.equal((await read(site,{Cookie:'knj_webchat='+token})).status,403);
 assert.equal((await read(site,{...headers,'Sec-Fetch-Site':'cross-site'})).status,403);
 const send=()=>fetch(path+site,{method:'POST',headers,body:JSON.stringify({external:'visitor-msg-42',body:'Hola tienda'})});
 assert.equal((await send()).status,202);
 assert.equal((await (await read(site,headers)).json()).messages[0].body,'Hola tienda');
 assert.deepEqual((await (await read(other,headers)).json()).messages,[]);
 assert.deepEqual((await (await read(site,{'X-KNJ-Visitor':'2'.repeat(64)})).json()).messages,[]);
 const link=await fetch(base+'/chat-web/'+direct);assert.equal(link.headers.get('x-frame-options'),'DENY');
 assert.deepEqual((await (await fetch(base+'/chat-web/'+direct+'?messages=1',{headers:{Cookie:'knj_webchat='+token}})).json()).messages,[]);
 active=false;assert.equal((await send()).status,403);assert.equal((await read(site,headers)).status,403);
});

test('widget appearance round trips, defaults to the saved brand and rejects unsafe CSS',()=>{
 const classic=parse();
 assert.equal(classic.accent,fields.color);
 assert.equal(classic.width,'390');
 const changes={accent:'#efefef',background:'#121212',incoming:'#151515',outgoing:'#123abc',font:'serif',size:'18',width:'460',corners:'24',launcher:'label',diameter:'68',caption:'Habla con nosotros',subtitle:'Soporte',placeholder:'Tu consulta'};
 const saved=parse(changes);
 for(const [name,value] of Object.entries(changes))assert.equal(saved[name],value);
 const view=widgetEditor({widget:saved,enabled:true},'',true,'token');
 assert.match(view,/value="serif" selected/);
 assert.match(view,/name="accent" value="#efefef"/);
 assert.match(view,/value="Habla con nosotros"/);
 assert.match(view,/class="widget-activation"><input type="checkbox"[^>]+><span>Mostrar en sitios autorizados/);
 for(const invalid of [{font:'constructor'},{width:'100vw'},{accent:'blue'},{background:'url(x)'},{outgoing:'#000'},{incoming:'black'},{diameter:'0'},{size:'44'},{corners:'-1'},{launcher:'script'},{caption:'a'.repeat(21)}])assert.throws(()=>parse(invalid),{code:'CHANNEL_WIDGET'});
});

test('widget treats www and apex as the same authorized site, nothing else',async t=>{
 const history=new Map(),direct='b'.repeat(48);
 let allowed=['https://www.grupozarko.com.br'];
 const store={
  widgetConfig:async(k,o)=>k===key&&allowed.includes(o)?{bot_id:'7',public_key:direct,widget:parse()}:null,
  receive:async m=>{history.set(m.peer,[{direction:'in',body:m.body}]);return {status:'queued'}},
  visitorMessages:async(bot,peer)=>history.get(peer)||[],
  publicConfig:async()=>({bot_id:'7',public_key:direct,enabled:true,allowed:true})
 };
 const rt=createChannels({db:{},store});rt.tick=async()=>{};
 const server=createServer(async(req,res)=>{if(!await publicChannelRequest(req,res,new URL(req.url,'http://localhost'),rt))res.end()});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>{server.closeAllConnections();server.close()});
 const base='http://127.0.0.1:'+server.address().port,path=base+'/chat-widget/'+key+'?site=';
 const www='https://www.grupozarko.com.br',apex='https://grupozarko.com.br';
 const headers={'X-KNJ-Visitor':'1'.repeat(64),'Content-Type':'application/json'};
 // www autorizado: el apex entra, con frame-ancestors y data-site del origen real (apex).
 const frameApex=await fetch(path+apex);
 assert.equal(frameApex.status,200);
 assert.ok(frameApex.headers.get('content-security-policy').endsWith('frame-ancestors '+apex));
 assert.ok((await frameApex.text()).includes('data-site="'+apex+'"'));
 // La conversación se comparte entre apex y www para el mismo visitante.
 assert.equal((await fetch(path+apex,{method:'POST',headers,body:JSON.stringify({external:'visitor-msg-apex',body:'Hola desde apex'})})).status,202);
 const readWww=await fetch(path+www+'&messages=1',{headers});
 assert.equal((await readWww.json()).messages[0].body,'Hola desde apex');
 // Apex autorizado: www entra, con frame-ancestors de www.
 allowed=[apex];
 const frameWww=await fetch(path+www);
 assert.equal(frameWww.status,200);
 assert.ok(frameWww.headers.get('content-security-policy').endsWith('frame-ancestors '+www));
 // Nada más entra: otro subdominio, otro dominio y http siguen 403.
 assert.equal((await fetch(path+'https://blog.grupozarko.com.br')).status,403);
 assert.equal((await fetch(path+'https://otro.example.com')).status,403);
 assert.equal((await fetch(path+'http://grupozarko.com.br')).status,403);
 assert.equal((await fetch(path+'http://www.grupozarko.com.br')).status,403);
});

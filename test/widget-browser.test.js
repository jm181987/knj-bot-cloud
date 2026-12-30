// Run an actual cross-origin widget on GitHub's Linux runner without external sites.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:https';
import {createHash,createPublicKey} from 'node:crypto';
import {rm} from 'node:fs/promises';
import {mkdtempSync,readFileSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {execFileSync,spawn} from 'node:child_process';
import {publicChannelRequest} from '../src/channel-public.js';
import {channelSettingsView} from '../src/channel-panel.js';

const chrome='/usr/bin/google-chrome';
test('Chrome opens the editor, launches a cross-site widget, sends and resumes a conversation',{skip:!existsSync(chrome),timeout:40000},async t=>{
 const dir=mkdtempSync(tmpdir()+'/knj-widget-');
 // Chrome helpers may still flush the disposable profile after the parent exits.
 t.after(async()=>{
  await new Promise(resolve=>setTimeout(resolve,500));
  await rm(dir,{recursive:true,force:true,maxRetries:8,retryDelay:200});
 });
 execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-keyout',dir+'/key','-out',dir+'/cert','-days','1','-subj','/CN=knj.test','-addext','subjectAltName=DNS:shop.test,DNS:knj.test'],{stdio:'ignore'});
 const key=readFileSync(dir+'/key'),cert=readFileSync(dir+'/cert');
 const spki=createHash('sha256').update(createPublicKey(key).export({type:'spki',format:'der'})).digest('base64');
 const id='b'.repeat(48),site='https://shop.test',origin='https://knj.test';
 const widget={enabled:true,sites:[site],welcome:'Bienvenido',title:'Soporte',color:'#147561',position:'left',accent:'#7549b6',incoming:'#ffffff',outgoing:'#e6d6ff',background:'#f5f1fa',launcher:'label',caption:'Ayuda',width:'330',size:'18',font:'serif',diameter:'48',corners:'24',subtitle:'Equipo',placeholder:'Tu consulta'};
 const row={kind:'webchat',enabled:true,widget,widget_key:id,public_key:'c'.repeat(48)};
 let resolve,fail,visitor,child,second=false;
 const done=new Promise((r,j)=>{resolve=r;fail=j});
 const rt={
  widgetConfig:async(k,s)=>k===id&&s===site?row:null,
  receiveWeb:async(_,token,external,body)=>{assert.equal(body,'Hola');visitor=token;return {status:'queued'}},
  visitorMessages:async(_,token)=>visitor===token?[{direction:'in',body:'Hola',status:'sent',created_at:new Date()},{direction:'out',body:'Bienvenido al chat',senderLabel:'Asistente virtual',created_at:new Date()}]:[],
  tick:async()=>{}
 };
 const page=channelSettingsView({bot:{id:1,name:'Test'},rows:[row],editable:true,origin,csrf:'fixture'});
 const snippet=page.match(/id="widget-code"[^>]*>([^<]+)/)[1].replaceAll('&lt;','<').replaceAll('&gt;','>').replaceAll('&quot;','"');
 // Test-only drivers are appended to local assets. No production code exposes the closed shadow root.
 const host=`<script>
 const attach=Element.prototype.attachShadow;
 Element.prototype.attachShadow=function(opts){return window.root=attach.call(this,opts)};
 const timer=setInterval(()=>{const b=window.root?.querySelector("button");if(b?.style.display==="flex"){clearInterval(timer);
 const frame=window.root.querySelector('iframe');
 if(b.textContent!=='Ayuda'||b.style.height!=='48px'||b.style.left!=='16px'||b.style.backgroundColor!=='rgb(117, 73, 182)'||frame.style.borderRadius!=='24px')fetch('/failed-launcher');
 else b.click()}},50);
 window.addEventListener("message",e=>{if(e.origin==="https://knj.test"&&e.data.type==="knj:minimize")location.href="/second"});
 </script>`+snippet;
 const driver=`
 ;(()=>{
 if(document.getElementById('widget-settings')){
  document.querySelector('[data-channel-guide-open="widget"]').click();
  const edit=document.getElementById('widget-settings');
  const modal=edit.closest('dialog'),toggle=edit.querySelector('.widget-activation'),preview=edit.querySelector('.widget-preview');
  for(const width of [930,550,320]){
   modal.style.inlineSize=width+'px';
   const box=toggle.querySelector('input').getBoundingClientRect(),text=toggle.querySelector('span').getBoundingClientRect();
   if(box.width>24||box.width<15||text.width<150||text.height>55||modal.scrollWidth>modal.clientWidth+2){
    fetch('/failed-layout-'+width+'-'+Math.round(box.width)+'-'+Math.round(text.width)+'-'+modal.scrollWidth+'-'+modal.clientWidth);return;
   }
  }
  modal.style.inlineSize='';
  edit.querySelector('[data-preset="2"]').click();
  edit.elements.namedItem('title').value='Prueba';
  edit.dispatchEvent(new Event('input'));
  const bubble=preview.querySelector('.widget-question');
  if(getComputedStyle(bubble).backgroundColor!=='rgb(230, 214, 255)'||getComputedStyle(bubble).fontSize!=='18px'||preview.querySelector('.widget-launch').textContent!=='Ayuda'){
   fetch('/failed-preview');return;
  }
  if(edit.closest('dialog').open&&edit.querySelector('.widget-brand b').textContent==='Prueba')location.href='https://shop.test/';
  return;
 }
 const initial=document.querySelector('.webchat-welcome');
 if(getComputedStyle(initial).fontSize!=='18px'||getComputedStyle(document.querySelector('.webchat-log')).backgroundColor!=='rgb(245, 241, 250)'||document.getElementById('webchat-input').placeholder!=='Tu consulta'){
  fetch('/failed-frame');return;
 }
 let sent=false;
 const timer=setInterval(()=>{
  const log=document.getElementById('webchat-log');
  if(log.querySelector('.channel-message p')?.textContent==='Hola'){
   if(log.querySelector('.channel-message.out p')?.textContent!=='Bienvenido al chat'||log.querySelector('.channel-sender')?.textContent!=='Asistente virtual'){fetch('/failed-reply');clearInterval(timer);return}
   if(document.getElementById('webchat-send').disabled)return;
   if(document.getElementById('webchat-status').textContent){fetch('/failed-status');clearInterval(timer);return}
   clearInterval(timer);document.getElementById('widget-minimize').click();
  }else if(!sent&&!initial.isConnected&&log.querySelector('.webchat-welcome')?.textContent==='Bienvenido'){
   sent=true;document.getElementById('webchat-input').value='Hola';document.getElementById('webchat-form').requestSubmit();
  }
 },50);
 })();`;
 const trace=[];
 const server=createServer({key,cert},async(req,res)=>{
  try{
   const url=new URL(req.url,origin);
   if(trace.length<32)trace.push(req.method+' '+req.headers.host+url.pathname.slice(0,22));
   if(url.pathname.startsWith('/failed-'))throw Error(url.pathname);
   if(req.headers.host==='shop.test'){
    if(url.pathname==='/second'){if(second)resolve();second=true}
    res.writeHead(200,{'Content-Type':'text/html'});return res.end('<!doctype html><body>'+host);
   }
   if(url.pathname==='/editor'){res.writeHead(200,{'Content-Type':'text/html'});return res.end('<!doctype html><link rel="stylesheet" href="/assets/app.css"><body class="signed"><main>'+page+'</main>')}
   if(url.pathname==='/assets/app.css'||url.pathname==='/assets/channel-ui.js'||url.pathname==='/assets/channel.css'){
    const js=url.pathname.endsWith('.js');
    res.writeHead(200,{'Content-Type':js?'application/javascript':'text/css'});
    return res.end(readFileSync(new URL('../src/'+url.pathname.split('/').pop(),import.meta.url),'utf8')+(js?driver:''));
   }
   if(second&&req.method==='POST')throw Error('Conversation lost on navigation');
   if(!await publicChannelRequest(req,res,url,rt)){res.writeHead(404);res.end()}
  }catch(e){res.end();fail(e)}
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const port=server.address().port;
 const timer=setTimeout(()=>fail(Error('Widget timed out: sent='+!!visitor+', navigated='+second+' '+trace.join(', '))),25000);
 try{
  child=spawn(chrome,['--headless','--window-size=1280,900','--disable-gpu','--disable-background-networking','--no-first-run','--no-proxy-server','--user-data-dir='+dir+'/profile','--ignore-certificate-errors-spki-list='+spki,'--host-resolver-rules=MAP shop.test 127.0.0.1:'+port+', MAP knj.test 127.0.0.1:'+port,'https://knj.test/editor'],{stdio:'ignore'});
  child.on('error',fail);child.on('exit',code=>fail(Error('Chrome exited '+code)));
  await done;
  assert.ok(visitor);
 }finally{
  clearTimeout(timer);server.close();server.closeAllConnections();
  if(child?.pid&&child.exitCode===null)await new Promise(r=>{child.once('exit',r);child.kill()});
 }
});

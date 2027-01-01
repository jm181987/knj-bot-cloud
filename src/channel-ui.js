(()=>{
'use strict';
const $=id=>document.getElementById(id),el=(tag,cls,text)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(text!==undefined)e.textContent=text;return e};
const labels={telegram:'Telegram',webchat:'Chat web',instagram:'Instagram',whatsapp_official:'WhatsApp oficial'},statuses={queued:'En cola',processing:'Procesando',sent:'Enviada',delivered:'Entregada',read:'Leída',failed:'Falló la entrega',window:'Fuera de ventana 24 h',manual:'Atención humana',inactive:'Canal inactivo',bot_disabled:'IA pausada',quota:'Cuota agotada',gateway_disabled:'IA no configurada',skipped:'Configuración cambió',error:'Error de envío',uncertain:'Entrega no confirmada'};
const stamp=v=>{const d=new Date(v);return Number.isNaN(d.getTime())?'':d.toLocaleString('es',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'})};
const atBottom=e=>e.scrollHeight-e.scrollTop-e.clientHeight<100;
function drawMessages(log,messages,web){
 const bottom=atBottom(log)||!log.querySelector('.channel-message');
 const rows=messages.map(m=>{const box=el('article','channel-message '+(m.direction==='out'?'out':'in'));if(web&&m.direction==='out'&&m.senderLabel)box.append(el('strong','channel-sender',m.senderLabel));
  box.append(el('p','',m.body));let detail=stamp(m.created_at);if(!web)detail+=' · '+(m.direction==='in'?(statuses[m.status]||m.status):m.source==='manual'?'Agente':m.source==='flow'?'Flujo':m.source==='rule'?'Regla':'IA');box.append(el('small','',detail));return box});
 if(web&&!rows.length){const welcome=el('div','webchat-welcome');if($('webchat-app').dataset.welcome)welcome.textContent=$('webchat-app').dataset.welcome;else welcome.append(el('strong','','¿En qué podemos ayudarte?'),el('p','','Escribe tu consulta para iniciar la conversación.'));rows.push(welcome)}
 log.replaceChildren(...rows);if(bottom)log.scrollTop=log.scrollHeight;
}
async function responseData(response){let data;try{data=await response.json()}catch{throw Error('No se pudo confirmar la operación.')}if(!response.ok)throw Error(data.message||'No se pudo completar la operación.');return data}
function darkInk(color){
 const [r,g,b]=color.slice(1).match(/../g).map(x=>parseInt(x,16)/255).map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4);
 return .2126*r+.7152*g+.0722*b>.18;
}
function applyStyle(target,style){
 const fonts={system:'system-ui,sans-serif',humanist:'Trebuchet MS, Verdana, sans-serif',serif:'Georgia, serif'};
 for(const name of ['color','accent','background','incoming','outgoing']){
  target.style.setProperty('--widget-'+name,style[name]);
  target.style.setProperty('--widget-'+name+'-ink',darkInk(style[name])?'#090909':'#fff');
 }
 target.style.setProperty('--widget-font',fonts[style.font]);
 target.style.setProperty('--widget-size',style.size+'px');
 target.style.setProperty('--widget-radius',style.corners+'px');
}
function launcherText(style,caption){
 return style.launcher==='label'?(caption||'Chatea con nosotros'):style.launcher==='chat'?'💬':'•••';
}
function startWidget(app,input,read){
 const {site,key,position,caption}=app.dataset;
 const style=JSON.parse(app.dataset.style);
 if(parent===window)return;
 const minimize=()=>parent.postMessage({type:'knj:minimize'},site);
 $('widget-minimize').addEventListener('click',minimize);
 document.addEventListener('keydown',e=>{if(e.key==='Escape')minimize()});
 applyStyle(app,style);
 window.addEventListener('message',e=>{
  if(e.source!==parent||e.origin!==site||e.data?.type!=='knj:visibility')return;
  widgetOpen=e.data.open===true;
  if(!widgetOpen)return;
  if(!visitor){
   const name='knj:widget:'+key+':'+site;
   try{
    const saved=JSON.parse(localStorage.getItem(name));
    if(saved?.expires>Date.now()&&/^[a-f0-9]{64}$/.test(saved.id))visitor=saved.id;
   }catch{}
   if(!visitor)visitor=Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,'0')).join('');
   try{localStorage.setItem(name,JSON.stringify({id:visitor,expires:Date.now()+30*86400000}))}catch{}
  }
  input.focus();read();
 });
 parent.postMessage({type:'knj:ready',color:style.accent,position,dark:darkInk(style.accent),width:style.width,diameter:style.diameter,corners:style.corners,label:launcherText(style,caption)},site);
}
let widgetOpen=false,visitor='';
const web=$('webchat-app');
if(web){
 const form=$('webchat-form'),input=$('webchat-input'),send=$('webchat-send'),status=$('webchat-status'),log=$('webchat-log');let polling=false,sending=false,last='',pending=null;
 const embedded=!!web.dataset.site,endpoint=location.pathname+(embedded?location.search:'');
 const options=()=>embedded?{credentials:'omit',headers:{'X-KNJ-Visitor':visitor}}:{credentials:'same-origin',headers:{}};
 const read=async()=>{if(polling||document.hidden||(embedded&&!widgetOpen))return;polling=true;try{const data=await responseData(await fetch(endpoint+(embedded?'&':'?')+'messages=1',{cache:'no-store',...options()}));const value=JSON.stringify(data.messages);if(last!==value){drawMessages(log,data.messages,true);last=value}}catch(e){if(!sending)status.textContent=e.message}finally{polling=false}};
 form.addEventListener('submit',async e=>{e.preventDefault();if(sending||!input.value.trim()||(embedded&&!visitor))return;
  const text=input.value.trim();if(!pending||pending.body!==text)pending={body:text,external:globalThis.crypto?.randomUUID?.()||Date.now().toString(36)+'-'+Math.random().toString(36).slice(2)};
  sending=true;send.disabled=true;input.disabled=true;status.textContent='Enviando…';
  try{
   await responseData(await fetch(endpoint,{...options(),method:'POST',headers:{...options().headers,'Content-Type':'application/json'},body:JSON.stringify({...pending,csrf:web.dataset.csrf})}));
   input.value='';pending=null;status.textContent='Mensaje recibido. Esperando respuesta.';await read();
  }catch(e){status.textContent=e.message}finally{sending=false;send.disabled=false;input.disabled=false;input.focus()}
 });
 input.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();form.requestSubmit()}});
 if(embedded)startWidget(web,input,read);else read();setInterval(read,3000);document.addEventListener('visibilitychange',read);
}
const inbox=$('channel-inbox');
if(inbox){
 const list=$('channel-threads'),log=$('channel-log'),base=new URL(inbox.dataset.poll,location.origin),selected=base.searchParams.get('thread')||'';
 let lastThreads='',lastMessages='',busy=false;
 function drawThreads(threads){
  if(!threads.length){list.replaceChildren(el('p','channel-empty','Aún no hay conversaciones en este canal.'));return}
  list.replaceChildren(...threads.map(t=>{
   const u=new URL(base.pathname,location.origin);u.searchParams.set('bot',base.searchParams.get('bot'));u.searchParams.set('kind',base.searchParams.get('kind'));u.searchParams.set('thread',t.id);
   const a=el('a','channel-thread'+(String(t.id)===selected?' is-selected':''));a.href=u.pathname+u.search;
   const icon=el('span','channel-icon '+(t.kind==='telegram'?'tg':t.kind==='instagram'?'ig':t.kind==='whatsapp_official'?'wa':'web'),t.kind==='telegram'?'✈':t.kind==='instagram'?'◎':t.kind==='whatsapp_official'?'W':'▤'),main=el('span','channel-thread-main');
   main.append(el('strong','',t.name||labels[t.kind]),el('small','',labels[t.kind]+' · '+(t.body||'')));
   a.append(icon,main,el('time','',stamp(t.created_at)));return a
  }));
 }
 async function poll(){
  if(busy||document.hidden)return;busy=true;try{const u=new URL(base);u.searchParams.set('data','1');const data=await responseData(await fetch(u.pathname+u.search,{cache:'no-store'}));const t=JSON.stringify(data.threads),m=JSON.stringify(data.messages);if(t!==lastThreads){drawThreads(data.threads);lastThreads=t}if(log&&m!==lastMessages){drawMessages(log,data.messages,false);lastMessages=m}}catch{}finally{busy=false}
 }
 if(log)log.scrollTop=log.scrollHeight;poll();setInterval(poll,4000);document.addEventListener('visibilitychange',poll);
}
// Keep connection help separate from the forms: opening/closing never changes channel state.
document.querySelectorAll('[data-channel-guide-open]').forEach(trigger=>{
 const dialog=$('channel-guide-'+trigger.dataset.channelGuideOpen);
 if(!dialog||typeof dialog.showModal!=='function')return;
 let nextFocus=null;
 trigger.addEventListener('click',()=>{if(!dialog.open){nextFocus=null;dialog.showModal()}});
 dialog.querySelectorAll('[data-channel-guide-close]').forEach(b=>b.addEventListener('click',()=>dialog.close()));
 dialog.querySelectorAll('[data-channel-guide-focus]').forEach(b=>b.addEventListener('click',()=>{
  const target=$(b.dataset.channelGuideFocus);
  nextFocus=target&&!target.disabled?target:null;
  dialog.close();
 }));
 // Native modal handles Escape and keyboard focus confinement.
 dialog.addEventListener('click',e=>{if(e.target===dialog&&e.detail>0)dialog.close()});
 dialog.addEventListener('close',()=>{if(dialog.open)return;const target=nextFocus||trigger;nextFocus=null;target.focus()});
});
const editor=$('widget-settings');
if(editor){
 const field=name=>editor.elements.namedItem(name),preview=editor.querySelector('.widget-preview');
 const file=$('widget-file'),save=$('widget-save'),error=$('widget-error');
 const palettes=[
  ['#147561','#147561','#f1f3f8','#ffffff','#e0e9ff'],
  ['#103e62','#0969a0','#e9f5fc','#ffffff','#0969a0'],
  ['#593795','#7549b6','#f5f1fa','#ffffff','#e6d6ff'],
  ['#192437','#236f62','#101827','#243249','#226356']
 ];
 const hexes=[...editor.querySelectorAll('[data-hex]')];
 const readStyle=()=>Object.fromEntries(['color','accent','background','incoming','outgoing','font','size','width','position','corners','launcher','diameter'].map(k=>[k,field(k).value]));
 function render(){
  const style=readStyle(),logo=field('logo').value,img=preview.querySelector('img');
  const title=field('title').value.trim()||'Atención al cliente';
  preview.querySelector('.widget-brand b').textContent=title;
  preview.querySelector('.widget-initial').textContent=Array.from(title)[0];
  preview.querySelector('.widget-initial').hidden=!!logo;
  preview.querySelector('.widget-subtitle').textContent=field('subtitle').value.trim();
  preview.querySelector('.widget-reply').textContent=field('welcome').value.trim()||'¡Hola! ¿En qué podemos ayudarte?';
  preview.querySelector('.widget-compose span').textContent=field('placeholder').value.trim()||'Escribe un mensaje…';
  preview.style.alignItems=style.position==='left'?'flex-start':'flex-end';
  applyStyle(preview,style);
  const launch=preview.querySelector('.widget-launch');
  launch.textContent=launcherText(style,field('caption').value.trim());
  launch.style.width=style.launcher==='label'?'auto':style.diameter+'px';
  launch.style.height=style.diameter+'px';
  preview.querySelector('.widget-sample').style.width=Math.round(Number(style.width)*.8)+'px';
  $('widget-label-field').hidden=style.launcher!=='label';
  for(const hex of hexes)if(document.activeElement!==hex)hex.value=field(hex.dataset.hex).value;
  img.hidden=!logo;if(logo)img.src=logo;else img.removeAttribute('src');
  $('widget-remove').hidden=!logo;
 }
 for(const hex of hexes){
  hex.addEventListener('input',()=>{if(/^#[a-f0-9]{6}$/i.test(hex.value))field(hex.dataset.hex).value=hex.value});
  hex.addEventListener('blur',()=>{hex.value=field(hex.dataset.hex).value});
 }
 for(const button of editor.querySelectorAll('[data-preset]')){
  button.addEventListener('click',()=>{
   const colors=palettes[button.dataset.preset];
   ['color','accent','background','incoming','outgoing'].forEach((name,i)=>{field(name).value=colors[i]});
   render();
  });
 }
 editor.addEventListener('input',render);render();
 $('widget-remove').addEventListener('click',()=>{field('logo').value='';file.value='';error.textContent='';render()});
 file.addEventListener('change',async()=>{
  const image=file.files[0];if(!image)return;
  file.disabled=true;save.disabled=true;$('widget-remove').disabled=true;error.textContent='';
  try{
   if(image.size>4000000||!['image/png','image/jpeg','image/webp'].includes(image.type))throw Error();
   const bitmap=await createImageBitmap(image),canvas=document.createElement('canvas');
   canvas.width=canvas.height=64;
   const ratio=64/Math.max(bitmap.width,bitmap.height),w=bitmap.width*ratio,h=bitmap.height*ratio;
   canvas.getContext('2d').drawImage(bitmap,(64-w)/2,(64-h)/2,w,h);bitmap.close();
   field('logo').value=canvas.toDataURL('image/png');render();
  }catch{error.textContent='Elige un PNG, JPEG o WebP de hasta 4 MB.'}
  finally{file.disabled=false;save.disabled=false;$('widget-remove').disabled=false}
 });
 $('widget-copy')?.addEventListener('click',async()=>{
  const code=$('widget-code'),status=$('widget-copy-status');
  try{await navigator.clipboard.writeText(code.value);status.textContent='Código copiado.'}
  catch{code.focus();code.select();status.textContent='Copia el código seleccionado.'}
 });
 if(location.hash==='#widget'){
  document.querySelector('[data-channel-guide-open="widget"]')?.click();
  if($('widget-code'))$('widget-code').scrollIntoView({block:'center'});
 }
}

// Instagram OAuth start via fetch + location: a form POST is blocked by the
// page CSP form-action in Chrome even when the action origin is allowlisted
// (the POST -> 303 -> facebook.com redirect chain is re-checked). fetch is
// governed by connect-src 'self' and the final navigation is a plain GET.
document.querySelectorAll('[data-instagram-connect]').forEach(button=>{
 button.addEventListener('click',async()=>{
  if(button.disabled)return;
  const label=button.textContent;
  button.disabled=true;button.textContent='Abriendo Meta…';
  try{
   const body=new URLSearchParams({csrf:button.dataset.instagramCsrf||'',action:'instagram-connect',ajax:'1'});
   const response=await fetch(button.dataset.instagramUrl,{method:'POST',credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/x-www-form-urlencoded'},body});
   const data=await responseData(response);
   const url=new URL(data.url);
   if(url.protocol!=='https:'||!['www.facebook.com','facebook.com'].includes(url.hostname))throw Error('Meta devolvió una dirección inesperada.');
   location.assign(url.href);
  }catch(e){
   button.disabled=false;button.textContent=label;
   let note=button.parentElement?.querySelector('[data-instagram-error]');
   if(!note){note=el('p','error');note.dataset.instagramError='1';note.setAttribute('role','alert');button.after(note)}
   note.textContent='No se pudo abrir la autorización de Meta: '+(e.message||'error desconocido')+' Vuelve a intentarlo.';
  }
 });
});
document.querySelectorAll('[data-copy-chat]').forEach(b=>b.addEventListener('click',async()=>{try{await navigator.clipboard.writeText(new URL(b.dataset.copyChat,location.origin).href);b.textContent='Enlace copiado'}catch{b.textContent='Copia el enlace del campo superior'}}));
// Copy buttons (webhook URL, verify token): only say "Copiado" after
// reading the clipboard back and matching; otherwise select the field
// so Ctrl+C / long-press copy works. Never claim a copy that failed.
document.querySelectorAll('[data-copy-target]').forEach(b=>b.addEventListener('click',async()=>{
 const input=document.getElementById(b.dataset.copyTarget);if(!input)return;
 const label=b.textContent;
 try{
  await navigator.clipboard.writeText(input.value);
  const back=await navigator.clipboard.readText().catch(()=>null);
  if(back!==null&&back!==input.value)throw Error('mismatch');
  b.textContent='Copiado ✓';
 }catch{
  input.focus();input.select();
  b.textContent='Seleccionado: copialo con Ctrl+C';
 }
 setTimeout(()=>{b.textContent=label},3500);
}));
})();

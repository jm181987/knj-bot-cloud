(()=>{
'use strict';
const $=id=>document.getElementById(id),el=(tag,cls,text)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(text!==undefined)e.textContent=text;return e};
const labels={telegram:'Telegram',webchat:'Chat web'},statuses={queued:'En cola',processing:'Procesando',sent:'Enviada',manual:'Atención humana',inactive:'Canal inactivo',bot_disabled:'IA pausada',quota:'Cuota agotada',gateway_disabled:'IA no configurada',skipped:'Configuración cambió',error:'Error de envío',uncertain:'Entrega no confirmada'};
const stamp=v=>{const d=new Date(v);return Number.isNaN(d.getTime())?'':d.toLocaleString('es',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'})};
const atBottom=e=>e.scrollHeight-e.scrollTop-e.clientHeight<100;
function drawMessages(log,messages,web){
 const bottom=atBottom(log)||!log.querySelector('.channel-message');
 const rows=messages.map(m=>{const box=el('article','channel-message '+(m.direction==='out'?'out':'in'));box.append(el('p','',m.body));let detail=stamp(m.created_at);if(!web)detail+=' · '+(m.direction==='in'?(statuses[m.status]||m.status):m.source==='manual'?'Agente':m.source==='flow'?'Flujo':m.source==='rule'?'Regla':'IA');box.append(el('small','',detail));return box});
 if(web&&!rows.length){const welcome=el('div','webchat-welcome');welcome.append(el('strong','','¿En qué podemos ayudarte?'),el('p','','Escribe tu consulta para iniciar la conversación.'));rows.push(welcome)}
 log.replaceChildren(...rows);if(bottom)log.scrollTop=log.scrollHeight;
}
async function responseData(response){let data;try{data=await response.json()}catch{throw Error('No se pudo confirmar la operación.')}if(!response.ok)throw Error(data.message||'No se pudo completar la operación.');return data}
const web=$('webchat-app');
if(web){
 const form=$('webchat-form'),input=$('webchat-input'),send=$('webchat-send'),status=$('webchat-status'),log=$('webchat-log');let polling=false,sending=false,last='',pending=null;
 const read=async()=>{if(polling||document.hidden)return;polling=true;try{const data=await responseData(await fetch(location.pathname+'?messages=1',{cache:'no-store',credentials:'same-origin'}));const value=JSON.stringify(data.messages);if(last!==value){drawMessages(log,data.messages,true);last=value}}catch(e){if(!sending)status.textContent=e.message}finally{polling=false}};
 form.addEventListener('submit',async e=>{e.preventDefault();if(sending||!input.value.trim())return;
  const text=input.value.trim();if(!pending||pending.body!==text)pending={body:text,external:globalThis.crypto?.randomUUID?.()||Date.now().toString(36)+'-'+Math.random().toString(36).slice(2)};
  sending=true;send.disabled=true;input.disabled=true;status.textContent='Enviando…';
  try{
   await responseData(await fetch(location.pathname,{method:'POST',headers:{'Content-Type':'application/json'},credentials:'same-origin',body:JSON.stringify({...pending,csrf:web.dataset.csrf})}));
   input.value='';pending=null;status.textContent='Mensaje recibido. Esperando respuesta.';await read();
  }catch(e){status.textContent=e.message}finally{sending=false;send.disabled=false;input.disabled=false;input.focus()}
 });
 input.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();form.requestSubmit()}});
 read();setInterval(read,3000);document.addEventListener('visibilitychange',read);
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
   const icon=el('span','channel-icon '+(t.kind==='telegram'?'tg':'web'),t.kind==='telegram'?'✈':'▤'),main=el('span','channel-thread-main');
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
document.querySelectorAll('[data-copy-chat]').forEach(b=>b.addEventListener('click',async()=>{try{await navigator.clipboard.writeText(new URL(b.dataset.copyChat,location.origin).href);b.textContent='Enlace copiado'}catch{b.textContent='Copia el enlace del campo superior'}}));
})();

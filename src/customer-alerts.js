(()=>{const host=document.getElementById('customer-alerts'),toggle=document.getElementById('alert-sound');if(!host||!toggle)return;let audio,enabled=false,busy=false,cursor=null,stopped=false;const storageKey='knj-alert-sound';let preferred=true;try{preferred=localStorage.getItem(storageKey)!=='off'}catch{}const label=()=>{toggle.textContent=enabled?'Silenciar avisos':'Activar sonido';toggle.setAttribute('aria-pressed',String(enabled))};const unlock=async()=>{try{const Audio=window.AudioContext||window.webkitAudioContext;if(!Audio)return;audio||=new Audio();await audio.resume();enabled=audio.state==='running';label()}catch{enabled=false;label()}};const sound=()=>{if(!enabled||audio?.state!=='running')return;try{const start=audio.currentTime;for(const [hz,delay] of [[660,0],[880,.13]]){const o=audio.createOscillator(),g=audio.createGain();o.type='sine';o.frequency.value=hz;g.gain.setValueAtTime(.001,start+delay);g.gain.exponentialRampToValueAtTime(.11,start+delay+.025);g.gain.exponentialRampToValueAtTime(.001,start+delay+.16);o.connect(g);g.connect(audio.destination);o.start(start+delay);o.stop(start+delay+.17)}}catch{}};toggle.hidden=false;label();toggle.addEventListener('click',async()=>{if(enabled){enabled=false;preferred=false;try{localStorage.setItem(storageKey,'off')}catch{}label()}else{preferred=true;try{localStorage.setItem(storageKey,'on')}catch{}await unlock();sound()}});document.addEventListener('pointerdown',e=>{if(preferred&&!enabled&&e.target!==toggle)void unlock()});document.addEventListener('keydown',e=>{if(preferred&&!enabled&&e.target!==toggle)void unlock()});const seen=new Set(),requests=new Map();function requestKey(u){return [u.bot_id,u.period,u.limit,u.level].join(':')}function syncRequest(u){const state=requests.get(requestKey(u));for(const el of document.querySelectorAll('[data-upgrade-key]')){if(el.dataset.upgradeKey!==requestKey(u))continue;const btn=el.querySelector('button'),status=el.querySelector('[role=status]');btn.disabled=!!(state?.busy||state?.done);btn.textContent=state?.busy?'Enviando…':state?.done?'Administrador avisado':'Avisar al administrador';status.textContent=state?.message||''}}async function requestUpgrade(u){const key=requestKey(u);if(requests.get(key)?.busy||requests.get(key)?.done)return;requests.set(key,{busy:true});syncRequest(u);try{const csrf=document.getElementById('plan-alerts')?.dataset.csrf||'';const r=await fetch('/customer-upgrade-request',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({bot:u.bot_id,csrf})});const data=await r.json();requests.set(key,{done:r.ok,message:data.message||'No se pudo enviar la solicitud.'})}catch{requests.set(key,{message:'Error de conexión. Intenta nuevamente.'})}syncRequest(u)}function usageCard(u,compact=false,portal=false){const card=document.createElement('article');card.className='plan-usage-card '+u.level;const head=document.createElement('div');head.className='plan-usage-head';const title=document.createElement('strong');title.textContent=u.name;const tag=document.createElement('span');tag.className='plan-state';tag.textContent=u.level==='normal'?'Disponible':u.level==='exhausted'?'Límite alcanzado':u.level==='critical'?'Cerca del límite':'Consumo elevado';if(portal)title.textContent='Consumo mensual';head.append(title,tag);const metric=document.createElement('div');metric.className='plan-usage-metric';const pct=document.createElement('strong');pct.textContent=u.percent+'%';const p=document.createElement('span');p.textContent=u.used.toLocaleString('es-UY')+' / '+u.limit.toLocaleString('es-UY')+' respuestas';metric.append(pct,p);const remaining=document.createElement('small');remaining.className='plan-remaining';remaining.textContent=u.remaining.toLocaleString('es-UY')+' respuestas disponibles';const bar=document.createElement('progress');bar.max=100;bar.value=u.percent;bar.setAttribute('aria-label','Consumo mensual');const desc=document.createElement('p');desc.textContent=u.level==='exhausted'?(compact?'IA pausada. Atención manual si el bot y WhatsApp siguen activos.':'Respuestas automáticas pausadas. Puedes seguir atendiendo manualmente si WhatsApp y tu suscripción están activos.'):'Estás cerca de agotar las respuestas de tu plan.';desc.className='plan-description';card.append(head,metric,bar,remaining);if(u.level==='normal')return card;if(!compact||u.level==='exhausted')card.append(desc);if(u.role==='owner'){const a=document.createElement('a');a.href='/customer-workspace?bot='+encodeURIComponent(u.bot_id)+'&module=subscription';a.textContent=compact?'Ver suscripción':'Ver suscripción y consumo';card.append(a)}else{const note=document.createElement('small');note.textContent='Contacta al administrador de tu empresa.';card.append(note)}if(['owner','agent'].includes(u.role)){const wrap=document.createElement('div');wrap.className='upgrade-request';wrap.dataset.upgradeKey=requestKey(u);const button=document.createElement('button');button.type='button';const state=requests.get(requestKey(u));button.textContent=state?.busy?'Enviando…':state?.done?'Administrador avisado':'Avisar al administrador';button.disabled=!!(state?.busy||state?.done);button.addEventListener('click',()=>void requestUpgrade(u));const status=document.createElement('p');status.setAttribute('role','status');status.textContent=state?.message||'';wrap.append(button,status);card.append(wrap)}return card}function showUsage(rows){const hosts=document.querySelectorAll('[data-plan-alerts]'),modal=document.getElementById('plan-limit-modal'),content=document.getElementById('plan-limit-content');if(!hosts.length||!modal||!content||!Array.isArray(rows))return;const alerts=rows.filter(u=>['warning','critical','exhausted'].includes(u.level));const signature=JSON.stringify(alerts);for(const host of hosts){if(host.dataset.portalBot){const scoped=rows.filter(u=>String(u.bot_id)===host.dataset.portalBot),key=JSON.stringify(scoped);if(host.dataset.usageSignature!==key){host.dataset.usageSignature=key;host.hidden=false;host.replaceChildren(...scoped.map(u=>usageCard(u,true,true)));if(!scoped.length)host.textContent='Consumo no disponible';}continue}host.hidden=!alerts.length;if(host.dataset.usageSignature!==signature){host.dataset.usageSignature=signature;const title=document.createElement('h2');title.textContent='Consumo del plan';host.replaceChildren(title,...alerts.map(u=>usageCard(u,true)));if(host.closest('.desktop-nav')&&alerts.length){const most=alerts.reduce((a,b)=>Number(b.percent)>Number(a.percent)?b:a);const mini=document.createElement('button');mini.className='secondary sidebar-usage-mini '+most.level;mini.type='button';mini.textContent=most.percent+'%';mini.title='Consumo del plan · Ver detalles';mini.setAttribute('aria-label','Consumo máximo del plan: '+most.percent+'%. Expandir menú lateral para ver detalles');mini.addEventListener('click',()=>{document.getElementById('sidebar-toggle')?.click();document.getElementById('sidebar-toggle')?.focus()});host.prepend(mini)}}}const fresh=alerts.filter(u=>{const key='knj-plan:'+u.bot_id+':'+u.period+':'+u.limit+':'+u.level;let known=seen.has(key);try{known=known||sessionStorage.getItem(key)==='1'}catch{}return !known});if(!fresh.length||modal.open||document.hidden)return;modal.dataset.level=fresh.some(u=>u.level==='exhausted')?'exhausted':fresh.some(u=>u.level==='critical')?'critical':'warning';content.replaceChildren(...fresh.map(u=>usageCard(u)));try{modal.showModal()}catch{return}for(const u of fresh){const key='knj-plan:'+u.bot_id+':'+u.period+':'+u.limit+':'+u.level;seen.add(key);try{sessionStorage.setItem(key,'1')}catch{}}}function show(m){const card=document.createElement('article');card.className='message-toast';const title=document.createElement('strong');title.textContent=m.name||(m.contact.endsWith('@lid')?'Contacto de WhatsApp':m.contact.split('@')[0].split(':')[0]);const caption=document.createElement('small');caption.textContent='Nuevo mensaje · '+m.bot_name;const body=document.createElement('p');body.textContent=m.body;const link=document.createElement('a');link.textContent='Abrir conversación';link.href='/customer-inbox?bot='+encodeURIComponent(m.bot_id)+'&contact='+encodeURIComponent(m.contact);const close=document.createElement('button');close.type='button';close.className='secondary toast-close';close.setAttribute('aria-label','Cerrar aviso');close.textContent='×';close.addEventListener('click',()=>card.remove());card.append(caption,title,body,link,close);host.append(card);while(host.children.length>3)host.firstElementChild.remove();setTimeout(()=>card.remove(),10000)}
const menu=document.getElementById('unread-menu');
const thread=document.getElementById('tenant-messages');
const here=new URL(location.href);
let counts=[],signature='',ack='',saving=false,revision=0;
function badge(node,total){
 let label=node.querySelector('.inbox-count');
 if(!total){label?.remove();return}
 if(!label){
  label=document.createElement('b');
  label.className='inbox-count';
  node.append(label);
 }
 label.textContent=String(total);
 label.setAttribute('aria-label',total===1?'1 mensaje sin leer':total+' mensajes sin leer');
}
function paintLinks(){
 const bots=new Map(),chats=new Map();
 for(const m of counts){
  bots.set(m.bot_id,(bots.get(m.bot_id)||0)+m.total);
  chats.set(m.bot_id+'|'+m.contact,m.total);
 }
 for(const link of document.querySelectorAll('a[href^="/customer-inbox?"]:not(.unread-link)')){
  const p=new URL(link.href).searchParams,bot=p.get('bot'),contact=p.get('contact');
  if(contact&&!link.matches('.chat-summary'))continue;
  badge(link.querySelector('.chat-summary-head')||link,contact?chats.get(bot+'|'+contact):bots.get(bot));
 }
}
function paintUnread(rows){
 if(!menu||!Array.isArray(rows))return;
 counts=rows;
 const key=JSON.stringify(rows);
 if(key===signature)return;
 signature=key;
 paintLinks();
 const total=rows.reduce((sum,m)=>sum+m.total,0);
 menu.hidden=!total;
 if(!total)menu.open=false;
 badge(menu.querySelector('summary'),total);
 const list=menu.querySelector('section');
 const links=rows.map(m=>{
  const link=document.createElement('a'),name=document.createElement('strong'),source=document.createElement('small');
  link.className='unread-link';
  link.href='/customer-inbox?'+new URLSearchParams({bot:m.bot_id,contact:m.contact});
  name.textContent=m.name||(m.contact.endsWith('@lid')?'Contacto de WhatsApp':m.contact.split('@')[0]);
  source.textContent='WhatsApp · '+m.bot_name;
  link.append(name,source);
  badge(link,m.total);
  return link;
 });
 list.replaceChildren(...links);
}
async function markVisible(){
 if(!thread||saving||document.hidden||here.pathname!=='/customer-inbox')return;
 const contact=here.searchParams.get('contact'),bot=here.searchParams.get('bot');
 const csrf=document.querySelector('.topbar-logout [name="csrf"]')?.value;
 if(!csrf||!counts.some(m=>m.contact===contact&&m.bot_id===bot))return;
 const box=thread.getBoundingClientRect();
 if(!box.height||box.bottom>innerHeight+1||box.bottom<=0||thread.scrollHeight-thread.scrollTop-thread.clientHeight>12)return;
 const through=Array.from(thread.querySelectorAll('.tenant-message.in[data-message-key]')).at(-1)?.dataset.messageKey;
 if(!through||ack===through)return;
 saving=true;
 try{
  const r=await fetch('/customer-inbox?'+new URLSearchParams({bot,contact,'read-through':'1'}),{
   method:'POST',credentials:'same-origin',body:new URLSearchParams({csrf,through})
  });
  if(r.status===204){ack=through;revision++;void poll()}
 }catch{}finally{saving=false}
}
if(menu){
 document.addEventListener('click',e=>{if(!menu.contains(e.target))menu.open=false});
 document.addEventListener('keydown',e=>{if(e.key==='Escape'&&menu.open){menu.open=false;menu.querySelector('summary').focus()}});
 const chats=document.getElementById('tenant-chat-list');
 if(chats)new MutationObserver(paintLinks).observe(chats,{childList:true});
 if(thread){
  new MutationObserver(()=>requestAnimationFrame(markVisible)).observe(thread,{childList:true});
  thread.addEventListener('scroll',markVisible,{passive:true});
  window.addEventListener('scroll',markVisible,{passive:true});
  document.addEventListener('visibilitychange',markVisible);
 }
}
async function poll(){const version=revision;if(busy||stopped)return;busy=true;try{const r=await fetch('/customer-notifications'+(cursor===null?'':'?after='+encodeURIComponent(cursor)),{cache:'no-store',credentials:'same-origin'});if(r.redirected||r.status===401||r.status===403){stopped=true;return}if(!r.ok||!r.headers.get('content-type')?.includes('application/json'))return;const data=await r.json();if(typeof data.cursor!=='string'||!Array.isArray(data.messages))return;cursor=data.cursor;if(version===revision){paintUnread(data.unread);void markVisible()}showUsage(data.usage);if(data.messages.length){for(const m of data.messages.slice(-3))show(m);sound()}}catch{}finally{busy=false}}void poll();setInterval(poll,3500);document.addEventListener('visibilitychange',()=>{if(!document.hidden)void poll()})})();
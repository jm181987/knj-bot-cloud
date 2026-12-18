(async()=>{
 const el=id=>document.getElementById(id),form=document.querySelector('form'),field=form.querySelector('textarea');
 const cfg=await fetch('config.json').then(r=>r.json());
 const base=cfg.origin+'/channel-inbox?operator=1&bot='+encodeURIComponent(cfg.bot);
 el('bot').textContent=cfg.name;el('login').href=cfg.origin+'/login';
 let current='',session='',threads=[],previous='',loading=false,saving=false,revision=0,through='',error='';
 const drafts=new Map();
 const label=t=>(t.name||'Cliente')+' #'+t.id;
 const stamp=v=>v?new Date(v).toLocaleString('es',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}):'';
 function node(tag,text){
  const n=document.createElement(tag);n.textContent=text;return n;
 }
 function status(message){el('status').textContent=message}
 function badge(count){
  globalThis.chrome?.runtime?.sendMessage({type:'operator-badge',count}).catch(()=>{});
 }
 function clear(){
  badge(0);
  revision++;current=session=previous=through=error='';threads=[];field.value='';drafts.clear();
  el('log').replaceChildren();el('list').replaceChildren();el('search').value='';
  el('access').hidden=false;
  for(const id of ['chat','inbox','back','total'])el(id).hidden=true;
  el('title').textContent='Bandeja de clientes';
  status('Comprueba la sesión y el acceso al bot.');
 }
 async function request(id,body){
  const r=await fetch(base+(id?'&thread='+encodeURIComponent(id):''),{
   credentials:'include',cache:'no-store',redirect:'manual',signal:AbortSignal.timeout(15000),
   method:body?'POST':'GET',headers:body?{'X-Operator-Token':session}:{},
   body:body?new URLSearchParams(body):undefined
  });
  if(r.type==='opaqueredirect'||[401,403].includes(r.status)||!r.headers.get('content-type')?.includes('application/json')){
   clear();return null;
  }
  const data=await r.json();
  if(!r.ok)throw Error(data.message||'No se pudo completar la operación.');
  return data;
 }
 function select(id){
  if(saving||id===current)return;
  if(current)drafts.set(current,field.value);
  revision++;current=id;through=previous=error='';
  field.value=drafts.get(id)||'';
  el('log').replaceChildren();el('chat').hidden=true;el('inbox').hidden=!!id;
  el('back').hidden=!id;el('title').textContent=id?'Abriendo chat…':'Bandeja de clientes';
  status('Actualizando…');void refresh();
 }
 function list(){
  const query=el('search').value.trim().toLowerCase();
  const rows=threads.filter(t=>(label(t)+' '+t.body).toLowerCase().includes(query));
  el('list').replaceChildren(...rows.map(t=>{
   const item=node('button',''),top=node('div',''),bottom=node('div',''),preview=node('span',t.body);
   top.className=bottom.className='line';preview.className='preview';
   top.append(node('strong',label(t)),node('small',stamp(t.created_at)));
   bottom.append(node('small',t.manual?'Atención humana':'Automático'));
   if(t.unread)bottom.append(node('b',String(t.unread)+' sin leer'));
   item.append(top,preview,bottom);item.onclick=()=>select(t.id);return item;
  }));
  if(!rows.length)el('list').append(node('p',query?'Sin coincidencias.':'Aún no hay conversaciones de chat web.'));
 }
 function render(data){
  el('access').hidden=true;el('back').hidden=!current;
  el('chat').hidden=!current;el('inbox').hidden=!!current;
  const total=data.threads.reduce((sum,t)=>sum+t.unread,0);
  badge(total);
  el('total').hidden=!total;el('total').textContent=total+' sin leer';
  if(JSON.stringify(threads)!==JSON.stringify(data.threads)||!threads.length){threads=data.threads;list()}
  const t=data.thread;
  if(!t){status(data.write?'Chat web · Actualización automática':'Solo lectura');return}
  el('title').textContent=label(t);
  el('mode').textContent=t.manual?'Atención humana':'Automático';
  const toggle=el('switch');
  toggle.hidden=form.hidden=!data.write||!t.enabled;
  toggle.textContent=t.manual?'Devolver al bot':'Tomar chat';
  toggle.onclick=()=>act(t.manual?'auto':'manual');
  const log=el('log'),signature=JSON.stringify(data.messages);
  if(signature!==previous){
   const bottom=!previous||log.scrollHeight-log.scrollTop-log.clientHeight<48;
   previous=signature;
   log.replaceChildren(...data.messages.map(m=>{
    const item=node('article',''),out=m.direction==='out';
    const author=out?(m.source==='manual'?'Equipo':'Bot'):'Cliente';
    if(out)item.className='out';
    item.append(node('small',author+' · '+stamp(m.created_at)),document.createTextNode(m.body));
    item.dataset.id=m.id;return item;
   }));
   if(bottom)log.scrollTop=log.scrollHeight;
  }
  status(error||(!t.enabled?'Canal pausado':!data.write?'Solo lectura':t.manual?'Estás en modo de atención humana.':'Al responder se pausará el bot en este chat.'));
  void mark();
 }
 async function refresh(){
  if(saving||loading||document.hidden)return;
  const rev=revision;loading=true;
  try{
   const data=await request(current);
   if(!data||rev!==revision)return;
   if(session&&data.token!==session){clear();return}
   session=data.token;render(data);
  }catch{status('No se pudo actualizar. Reintentando…')}
  finally{loading=false;if(rev!==revision&&session)void refresh()}
 }
 async function mark(){
  const log=el('log'),id=log.lastElementChild?.dataset.id,rev=revision;
  if(!current||!id||id===through||document.hidden||log.scrollHeight-log.scrollTop-log.clientHeight>12)return;
  through=id;
  try{if(await request(current,{action:'read',through:id}))badge()}catch{if(revision===rev)through=''}
 }
 async function act(action){
  if(saving||!current||!session||form.hidden)return;
  const body=field.value.trim();
  if(action==='send'&&!body)return;
  saving=true;revision++;error='';status('Guardando…');
  const buttons=[el('switch'),el('back'),form.querySelector('button')];
  for(const button of buttons)button.disabled=true;
  try{
   if(!await request(current,{action,body}))return;
   if(action==='send'){
    if(field.value.trim()===body)field.value='';
    drafts.delete(current);previous='';field.focus();
   }
  }catch(e){error='No se confirmó la operación. Revisa el historial antes de repetirla.';status(error)}
  finally{saving=false;for(const button of buttons)button.disabled=false;void refresh()}
 }
 el('log').onscroll=mark;el('search').oninput=list;el('back').onclick=()=>select('');
 el('retry').onclick=refresh;
 field.onkeydown=e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();form.requestSubmit()}};
 form.onsubmit=e=>{e.preventDefault();void act('send')};
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)void refresh()});
 void refresh();setInterval(refresh,3500);
})();

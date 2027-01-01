(async()=>{
 const el=id=>document.getElementById(id),form=el('reply-form'),field=el('reply-text');
 const cfg=await fetch('config.json').then(r=>r.json());
 const base=cfg.origin+'/channel-inbox?operator=2&bot='+encodeURIComponent(cfg.bot);
 el('bot').textContent=cfg.name+' · n.º '+cfg.bot;
 let current='',session='',threads=[],previous='',loading=false,saving=false,revision=0,through='',error='';
 let extToken='',account='',needsLogin=false,signingIn=false;
 const storageKey='knjExtensionSession';
 const store={
  async load(){try{return (await globalThis.chrome?.storage?.local?.get(storageKey))?.[storageKey]||null}catch{return null}},
  async save(value){try{await globalThis.chrome?.storage?.local?.set({[storageKey]:value})}catch{}},
  async remove(){try{await globalThis.chrome?.storage?.local?.remove(storageKey)}catch{}}
 };
 const drafts=new Map();
 let filter='all',readId='';
 const channels={all:'Todos',whatsapp:'WhatsApp',whatsapp_official:'WhatsApp oficial',telegram:'Telegram',instagram:'Instagram',webchat:'Chat web'};
 const label=t=>(t.name||'Cliente')+(t.kind==='whatsapp'?'':' #'+t.id.split(':').at(-1));
 for(const kind of Object.keys(channels))el(kind).onclick=()=>{filter=kind;list()};
 const stamp=v=>v?new Date(v).toLocaleString('es',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}):'';
 function node(tag,text){
  const n=document.createElement(tag);n.textContent=text;return n;
 }
 function status(message){el('status').textContent=message}
 function badge(count){
  globalThis.chrome?.runtime?.sendMessage({type:'operator-badge',count}).catch(()=>{});
 }
 function clear(notice=''){
  badge(0);filter='all';readId='';needsLogin=true;
  revision++;current=session=previous=through=error='';threads=[];field.value='';drafts.clear();
  el('log').replaceChildren();el('list').replaceChildren();el('search').value='';
  el('access').hidden=false;
  for(const id of ['chat','inbox','back','total','logout','account'])el(id).hidden=true;
  el('title').textContent='Bandeja de clientes';
  const box=el('login-notice');box.textContent=notice;box.hidden=!notice;
  status(notice||'Ingresa solo con la contraseña de este bot.');
 }
 async function dropStoredSession(notice){
  extToken='';account='';await store.remove();clear(notice);
 }
 async function request(id,body){
  // El token se captura al salir: si la sesión cambia mientras la petición
  // vuela (cerrar sesión y volver a entrar), su respuesta vieja no debe
  // borrar ni cerrar la sesión nueva.
  const usedToken=extToken;
  const headers={'X-KNJ-Extension':'1'};
  if(body)headers['X-Operator-Token']=session;
  if(usedToken)headers['X-Extension-Session']=usedToken;
  const r=await fetch(base+(id?'&thread='+encodeURIComponent(id):''),{
   credentials:'omit',cache:'no-store',redirect:'manual',signal:AbortSignal.timeout(15000),
   method:body?'POST':'GET',headers,
   body:body?new URLSearchParams(body):undefined
  });
  const isJson=r.headers.get('content-type')?.includes('application/json');
  const data=isJson?await r.json().catch(()=>null):null;
  if(r.type==='opaqueredirect'||!isJson||!r.ok){
   if(usedToken!==extToken)return null;
   // Solo un 401 cierra la sesión guardada. Un 403/409/500 o una respuesta
   // inesperada muestra el motivo real del servidor, nunca el genérico de
   // cuenta, y no borra una sesión que puede seguir siendo válida.
   if(usedToken&&r.status===401){
    await dropStoredSession(data?.message||'Tu sesión venció. Ingresa de nuevo con la contraseña.');
    return null;
   }
   throw Error(data?.message||(r.type==='opaqueredirect'
    ?'El servidor redirigió la bandeja al portal. Recarga la extensión e ingresa con la contraseña.'
    :'El servidor respondió algo inesperado (HTTP '+r.status+'). Intenta de nuevo; si sigue, revisa el registro del servidor.'));
  }
  return data;
 }
 function select(id){
  if(saving||id===current)return;
  if(current)drafts.set(current,field.value);
  revision++;readId='';current=id;through=previous=error='';
  field.value=drafts.get(id)||'';
  el('log').replaceChildren();el('chat').hidden=true;el('inbox').hidden=!!id;
  el('back').hidden=!id;el('title').textContent=id?'Abriendo chat…':'Bandeja de clientes';
  status('Actualizando…');void refresh();
 }
 function list(){
  const query=el('search').value.trim().toLowerCase();
  for(const [kind,name] of Object.entries(channels)){
   const count=threads.reduce((sum,t)=>sum+(kind==='all'||t.kind===kind?t.unread:0),0);
   el(kind).textContent=name+(count?' · '+count:'');
   el(kind).setAttribute('aria-pressed',String(filter===kind));
  }
  const rows=threads.filter(t=>(filter==='all'||filter===t.kind)&&(label(t)+' '+t.body).toLowerCase().includes(query));
  el('list').replaceChildren(...rows.map(t=>{
   const item=node('button',''),top=node('div',''),bottom=node('div',''),preview=node('span',t.body);
   top.className=bottom.className='line';preview.className='preview';
   top.append(node('strong',label(t)),node('small',stamp(t.created_at)));
   const tag=node('small',channels[t.kind]);tag.className='channel '+t.kind;
   bottom.append(tag,node('small',t.manual?'Humana':'Automático'));
   if(t.unread)bottom.append(node('b',String(t.unread)+' sin leer'));
   item.append(top,preview,bottom);item.onclick=()=>select(t.id);return item;
  }));
  if(!rows.length)el('list').append(node('p',query?'Sin coincidencias.':'Aún no hay conversaciones en esta bandeja.'));
 }
 function render(data){
  el('access').hidden=true;needsLogin=false;el('back').hidden=!current;
  el('logout').hidden=false;
  el('account').hidden=!account;el('account').textContent=account;
  el('chat').hidden=!current;el('inbox').hidden=!!current;
  const total=data.threads.reduce((sum,t)=>sum+t.unread,0);
  badge(total);
  el('total').hidden=!total;el('total').textContent=total+' sin leer';
  if(JSON.stringify(threads)!==JSON.stringify(data.threads)||!threads.length){threads=data.threads;list()}
  const t=data.thread;
  if(!t){status(data.write?'Actualización automática':'Solo lectura');return}
  el('title').textContent=label(t);
  el('mode').textContent=channels[t.kind]+' · '+(t.manual?'Humana':'Automático');
  field.placeholder='Responder por '+channels[t.kind]+'…';
  readId=(t.kind==='whatsapp'?data.messages.findLast(m=>m.direction==='in'):data.messages.at(-1))?.id;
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
    const author=out?(t.kind==='whatsapp'?'Empresa':m.source==='manual'?'Equipo':'Bot'):'Cliente';
    if(out)item.className='out';
    item.append(node('small',author+' · '+stamp(m.created_at)),document.createTextNode(m.body));
    item.dataset.id=m.id;return item;
   }));
   if(bottom)log.scrollTop=log.scrollHeight;
  }
  status(error||(!t.enabled?'Canal pausado o desconectado':!data.write?'Solo lectura':t.manual?'Estás en modo de atención humana.':'Al responder se pausará el bot en este chat.'));
  void mark();
 }
 async function refresh(force=false){
  if(saving||loading||document.hidden||!extToken||needsLogin&&!force)return;
  const rev=revision;loading=true;
  try{
   const data=await request(current);
   if(!data||rev!==revision)return;
   if(session&&data.token!==session){clear();return}
   session=data.token;render(data);
  }catch(e){if(rev!==revision)return;const message=e?.message||'No se pudo conectar con KNJ. Revisa tu conexión e intenta de nuevo.';if(!session)clear(message);else status(message)}
  finally{loading=false;if(rev!==revision&&!needsLogin)void refresh()}
 }
 async function mark(){
  const log=el('log'),id=readId,rev=revision;
  if(!current||!id||id===through||document.hidden||log.scrollHeight-log.scrollTop-log.clientHeight>12)return;
  through=id;
  try{if(await request(current,{action:'read',through:id}))badge()}catch{if(revision===rev)through=''}
 }
 async function act(action){
  if(saving||!current||!session||form.hidden)return;
  const body=field.value.trim();
  if(action==='send'&&!body)return;
  saving=true;revision++;error='';status('Guardando…');
  const buttons=[el('switch'),el('back'),el('reply-submit')];
  for(const button of buttons)button.disabled=true;
  try{
   if(!await request(current,{action,body}))return;
   if(action==='send'){
    if(field.value.trim()===body)field.value='';
    drafts.delete(current);previous='';field.focus();
   }
  }catch(e){error=e?.message||'No se confirmó la operación. Revisa el historial antes de repetirla.';status(error)}
  finally{saving=false;for(const button of buttons)button.disabled=false;void refresh()}
 }
 el('log').onscroll=mark;el('search').oninput=list;el('back').onclick=()=>select('');
 const toggleShow=(inputId,buttonId)=>()=>{
  const input=el(inputId),show=input.type==='password';
  input.type=show?'text':'password';
  el(buttonId).textContent=show?'Ocultar':'Mostrar';
  el(buttonId).setAttribute('aria-pressed',String(show));
  input.focus();
 };
 el('toggle-access-password').onclick=toggleShow('access-password','toggle-access-password');
 async function signIn(params,submit,passwordInput){
  if(signingIn)return;
  signingIn=true;let locked=false;
  submit.disabled=true;submit.textContent='Ingresando…';
  const box=el('login-notice');box.hidden=true;box.textContent='';
  try{
   const r=await fetch(cfg.origin+'/extension-session',{
    method:'POST',credentials:'omit',cache:'no-store',redirect:'manual',signal:AbortSignal.timeout(15000),
    headers:{'X-KNJ-Extension':'1'},
    body:new URLSearchParams({...params,bot:cfg.bot})
   });
   const data=r.headers.get('content-type')?.includes('application/json')?await r.json().catch(()=>null):null;
   if(!r.ok||!data?.token){
    const error=Error(data?.message||'No se pudo iniciar sesión. Intenta de nuevo.');
    if(data?.retryAfter)error.retryAfter=data.retryAfter;
    throw error;
   }
   extToken=data.token;account=data.email||params.email||'';needsLogin=false;
   // Solo se guarda el token de sesión de la extensión, nunca la contraseña.
   await store.save({token:extToken,email:account,kind:'password',expiresAt:data.expiresAt,bot:cfg.bot,origin:cfg.origin});
   el('access').hidden=true;status(data.passwordNotice||'Sesión iniciada. Actualizando…');
   void refresh(true);
  }catch(error){
   box.textContent=error.message||'No se pudo iniciar sesión. Intenta de nuevo.';box.hidden=false;
   status(error.retryAfter?'Espera a que termine el bloqueo para volver a intentar.':'Revisa tus datos e intenta de nuevo.');
   if(error.retryAfter){
    // Cuenta regresiva del bloqueo: el botón queda deshabilitado con los
    // segundos exactos que faltan, sin seguir sumando intentos fallidos.
    let left=error.retryAfter;locked=true;
    submit.disabled=true;submit.textContent='Esperá '+left+' s';
    const tick=setInterval(()=>{
     left--;
     if(left<=0){clearInterval(tick);submit.disabled=false;submit.textContent='Ingresar';box.hidden=true;status('Ya puedes intentar de nuevo.')}
     else{submit.textContent='Esperá '+left+' s';box.textContent='Demasiados intentos. Esperá '+left+' segundos e intentá de nuevo.'}
    },1000);
   }
  }finally{
   passwordInput.value='';
   signingIn=false;
   if(!locked){submit.disabled=false;submit.textContent='Ingresar'}
  }
 }
 el('password-form').onsubmit=e=>{
  e.preventDefault();
  const password=el('access-password').value;
  if(!password)return;
  void signIn({action:'password',password},el('password-submit'),el('access-password'));
 };
 el('logout').onclick=async()=>{
  const token=extToken;
  extToken='';account='';
  if(token){
   try{await fetch(cfg.origin+'/extension-session',{method:'POST',credentials:'omit',cache:'no-store',redirect:'manual',
    signal:AbortSignal.timeout(15000),headers:{'X-Extension-Session':token,'X-KNJ-Extension':'1'},body:new URLSearchParams({action:'logout'})})}catch{}
   await store.remove();
  }
  clear('Sesión cerrada.');
 };
 field.onkeydown=e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();form.requestSubmit()}};
 form.onsubmit=e=>{e.preventDefault();void act('send')};
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)void refresh()});
 void (async()=>{
  const saved=await store.load();
  if(saved?.token&&saved.kind==='password'&&saved.bot===cfg.bot&&saved.origin===cfg.origin){
   if(saved.expiresAt&&saved.expiresAt<=Date.now()){await store.remove();clear('Tu sesión venció. Ingresa de nuevo con la contraseña.');return}
   extToken=saved.token;account=saved.email||'';
   void refresh(true);return;
  }
  if(saved)await store.remove();
  clear();
 })();
 setInterval(refresh,3500);
})().catch(()=>{
 const access=document.getElementById('access'),notice=document.getElementById('login-notice');
 if(access)access.hidden=false;
 if(notice){notice.textContent='No se pudo cargar la extensión. Ciérrala y vuelve a abrirla.';notice.hidden=false}
 document.getElementById('status').textContent='No se pudo cargar la extensión.';
});

(async()=>{
 const el=id=>document.getElementById(id);
 const log=el('log'),status=el('status'),form=document.querySelector('form'),field=form.querySelector('textarea'),send=form.querySelector('button');
 const cfg=await fetch('config.json').then(r=>r.json());
 document.querySelector('h1').textContent=cfg.name;
 const key='visitor:'+cfg.url;
 let token=localStorage.getItem(key);
 if(!/^[a-f0-9]{64}$/.test(token)){
  token=Array.from(crypto.getRandomValues(new Uint8Array(32)),n=>n.toString(16).padStart(2,'0')).join('');
  localStorage.setItem(key,token);
 }
 let loading=false,sending=false,ready=false,previous='',draft=null;
 async function request(payload){
  const r=await fetch(cfg.url,{method:payload?'POST':'GET',credentials:'omit',cache:'no-store',redirect:'error',
   headers:{'X-Chat-Visitor':token,...(payload?{'Content-Type':'application/json'}:{})},
   body:payload?JSON.stringify(payload):undefined,signal:AbortSignal.timeout(15000)});
  if(!r.ok)throw Error(r.status===404?'Chat desactivado.':r.status===429?'Espera un momento antes de enviar.':'No se pudo conectar. Reintentando…');
  return r.json();
 }
 function bubble(body,mine,label){
  const item=document.createElement('article');
  if(mine)item.className='mine';
  if(label){const tag=document.createElement('strong');tag.textContent=label;item.append(tag)}
  item.append(document.createTextNode(body));return item;
 }
 function theme(w){
  const style=document.documentElement.style;
  for(const [key,base,ink] of [['color','brand','head'],['accent','accent','send'],['background','bg'],['incoming','incoming','reply'],['outgoing','outgoing','mine']]){
   if(!/^#[a-f0-9]{6}$/i.test(w[key]))continue;
   style.setProperty('--'+base,w[key]);
   const [r,g,b]=w[key].slice(1).match(/../g).map(s=>parseInt(s,16));
   if(ink)style.setProperty('--'+ink,r*299+g*587+b*114>140000?'#102034':'white');
  }
  if(['4','14','24'].includes(w.corners))style.setProperty('--radius',w.corners+'px');
  if(['14','16','18'].includes(w.size))document.body.style.fontSize=w.size+'px';
 }
 async function refresh(){
  if(loading||sending||document.hidden)return;
  loading=true;
  try{
   const data=await request();
   ready=true;
   const signature=JSON.stringify(data);
   if(previous!==signature){
    const bottom=!previous||log.scrollHeight-log.scrollTop-log.clientHeight<60;
    previous=signature;
    theme(data.style);
    el('avatar').textContent=Array.from(data.name)[0];
    document.querySelector('h1').textContent=data.name;
    el('company').textContent=data.company;
    field.placeholder=data.placeholder;
    log.replaceChildren(bubble(data.welcome),...data.messages.map(m=>bubble(m.body,m.direction==='in',m.senderLabel)));
    if(bottom)log.scrollTop=log.scrollHeight;
   }
   if(!sending&&!draft)status.textContent='Conectado';
  }catch(e){ready=false;status.textContent=e.message}
  finally{loading=false;send.disabled=!ready||sending}
 }
 field.addEventListener('keydown',e=>{
  if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();form.requestSubmit()}
 });
 form.addEventListener('submit',async e=>{
  e.preventDefault();
  const body=field.value.trim();
  if(!ready||!body||sending)return;
  if(draft?.body!==body)draft={body,external:crypto.randomUUID()};
  sending=true;send.disabled=true;status.textContent='Enviando…';
  try{
   await request(draft);
   if(field.value.trim()===body)field.value='';
   draft=null;status.textContent='Enviado';log.scrollTop=log.scrollHeight;
  }catch(e){status.textContent=e.message+' Puedes volver a enviar.'}
  finally{sending=false;send.disabled=!ready;field.focus();void refresh()}
 });
 document.addEventListener('visibilitychange',refresh);
 void refresh();setInterval(refresh,3500);
})();

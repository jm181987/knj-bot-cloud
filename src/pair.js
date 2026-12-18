(()=>{
 const key=location.hash.slice(1),el=s=>document.querySelector(s),img=el('img');
 let ended=false,busy=false,timer;
 function show(title,help,qr){
  el('h2').textContent=title;el('#help').textContent=help;
  el('.loader').hidden=!!qr||ended;img.hidden=!qr;
  if(!qr)img.removeAttribute('src');else if(img.src!==qr)img.src=qr;
 }
 function finish(ok){
  ended=true;document.body.className=ok?'done':'expired';
  el('h1').textContent=ok?'¡WhatsApp conectado!':'Enlace no disponible';
  el('.check').hidden=!ok;
  if(!ok)el('#bot').textContent='Vinculación privada';
  show(ok?'Tu cuenta está vinculada':'Este enlace ya no está activo',ok?'Ya puedes cerrar esta página.':'Solicita un nuevo enlace al administrador.');
  history.replaceState(null,'',location.pathname);
 }
 async function poll(){
  clearTimeout(timer);
  if(ended||busy||document.hidden)return;
  if(!/^[a-f0-9]{64}$/.test(key))return finish(false);
  busy=true;
  try{
   const r=await fetch('/vincular',{method:'POST',credentials:'omit',headers:{'X-Pair-Link':key},redirect:'error',signal:AbortSignal.timeout(9000)});
   if([403,410].includes(r.status))return finish(false);
   if(!r.ok)throw Error();
   const data=await r.json();
   el('#bot').textContent=data.name;
   if(data.state==='connected')return finish(true);
   if(data.qr)show('Esperando el escaneo','El código se renueva automáticamente. Abre este enlace en otra pantalla si estás usando tu teléfono.',data.qr);
   else if(data.state==='verifying')show('Verificando la conexión…','Mantén esta página abierta.');
   else show('Preparando el código…','Si tarda demasiado, pide al administrador que revise la instancia.');
  }catch{show('Reconectando…','Volveremos a intentarlo automáticamente.')}
  finally{busy=false;if(!ended)timer=setTimeout(poll,3000)}
 }
 document.addEventListener('visibilitychange',()=>{if(document.hidden&&!ended)show('Actualizando…','');else void poll()});
 void poll();
})();

(()=>{
 const box=document.getElementById('pair-share');
 if(!box)return;
 const field=box.querySelector('input'),note=box.querySelector('small'),actions=box.querySelector('div');
 box.onclick=async e=>{
  const op=e.target.dataset.op;
  if(!op||box.dataset.busy)return;
  if(op==='copy'){
   try{await navigator.clipboard.writeText(field.value);note.textContent='Enlace copiado.'}
   catch{field.select();note.textContent='Copia el enlace seleccionado.'}
   return;
  }
  box.dataset.busy='1';
  try{
   const url=new URL(location.href);url.searchParams.set('pair-link','1');
   const r=await fetch(url,{method:'POST',redirect:'error',body:new URLSearchParams({op,bot:box.dataset.bot,csrf:box.dataset.csrf})});
   if(!r.ok)throw Error();
   const data=await r.json();
   field.value=data.link?location.origin+data.link:'';
   actions.hidden=!field.value;
   box.querySelector('a').href=field.value?'https://wa.me/?text='+encodeURIComponent('Vincula tu WhatsApp con el bot solicitado. Abre este enlace privado en otro dispositivo: '+field.value):'';
   note.textContent=data.revoked?'Enlace revocado.':'Válido hasta 24 horas o hasta la conexión. Envíalo solo al titular.';
  }catch{note.textContent='Comprueba que la instancia esté iniciada y aún sin conectar.'}
  finally{delete box.dataset.busy}
 };
})();

// The explorer sends the token only to the same-origin management API, never to an arbitrary URL.
(()=>{
 const q=(s,root=document)=>root.querySelector(s);
 const copyText=async value=>{
  try{await navigator.clipboard.writeText(value);return true}catch{return false}
 };
 for(const btn of document.querySelectorAll('[data-api-copy]'))btn.addEventListener('click',async()=>{const before=btn.textContent;btn.textContent=await copyText(btn.dataset.apiCopy)?'Copiado':'No se pudo copiar';setTimeout(()=>btn.textContent=before,1600)});
 for(const btn of document.querySelectorAll('[data-api-copy-secret]'))btn.addEventListener('click',async()=>{const field=document.getElementById(btn.dataset.apiCopySecret),feedback=q('#api-copy-feedback');if(!field)return;const ok=await copyText(field.value);if(feedback)feedback.textContent=ok?'Token copiado. Guárdalo de forma segura.':'No se pudo copiar. Puedes mostrarlo y copiarlo manualmente.'});
 for(const btn of document.querySelectorAll('[data-api-toggle-secret]'))btn.addEventListener('click',()=>{const field=document.getElementById(btn.dataset.apiToggleSecret);if(field){field.type=field.type==='password'?'text':'password';btn.textContent=field.type==='password'?'Mostrar':'Ocultar'}});
 for(const btn of document.querySelectorAll('[data-api-scope-preset]'))btn.addEventListener('click',()=>{
  const field=btn.closest('fieldset');if(!field)return;
  if(btn.dataset.apiScopePreset==='all'&&!window.confirm('Se seleccionarán también permisos de escritura, usuarios y QR. ¿Continuar?'))return;
  for(const box of field.querySelectorAll('input[name="scope"]'))box.checked=btn.dataset.apiScopePreset==='all'||box.value.endsWith(':read');
 });
 const issued=q('#api-issued-token');if(issued)window.addEventListener('pagehide',()=>{issued.value='';issued.defaultValue='';issued.removeAttribute('value')});
 const form=q('#api-tester');if(!form)return;
 const operation=q('#api-operation'),method=q('#api-test-method'),path=q('#api-test-path'),token=q('#api-test-token'),body=q('#api-test-body'),bodyLabel=q('#api-body-label'),status=q('#api-result-status'),result=q('#api-result'),picture=q('#api-result-image'),send=q('#api-send'),clear=q('#api-clear');
 let controller=null,generation=0;
 const sync=()=>{const read=method.value==='GET';bodyLabel.hidden=read;body.disabled=read};
 operation.addEventListener('change',()=>{const o=operation.selectedOptions[0];method.value=o.dataset.method;path.value=o.dataset.path;body.value=o.dataset.body;sync()});
 method.addEventListener('change',sync);sync();
 function reset(){controller?.abort();controller=null;generation++;send.disabled=false;token.value='';body.value='';result.textContent='La respuesta aparecerá aquí.';status.textContent='Sin solicitudes';picture.hidden=true;picture.removeAttribute('src')}
 clear.addEventListener('click',reset);window.addEventListener('pagehide',reset);
 form.addEventListener('submit',async event=>{
  event.preventDefault();if(controller)return;
  const value=token.value.trim(),verb=method.value,raw=path.value.trim();
  if(!/^[a-f0-9]{64}$/.test(value)){status.textContent='Introduce un token hexadecimal válido.';return}
  let url;try{url=new URL(raw,window.location.origin);if(url.origin!==window.location.origin||url.username||url.password||url.hash||!/^\/api\/v1\/admin(?:\/|$)/.test(url.pathname)||!raw.startsWith('/api/v1/admin')||raw.includes('{')||raw.includes('}')||raw.includes('\\'))throw Error()}catch{status.textContent='Usa una ruta concreta dentro de /api/v1/admin.';return}
  if(!['GET','POST','PATCH'].includes(verb)){status.textContent='Método no permitido.';return}
  let payload;if(verb!=='GET'){try{const parsed=JSON.parse(body.value);if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))throw Error();payload=JSON.stringify(parsed)}catch{status.textContent='El cuerpo debe contener un objeto JSON válido.';return}
   if(!window.confirm('Esta solicitud modificará datos reales si la clave tiene permisos. ¿Enviar?'))return;
  }
  controller=new AbortController();const current=++generation,signal=controller.signal;send.disabled=true;status.textContent='Enviando…';result.textContent='';picture.hidden=true;picture.removeAttribute('src');
  try{
   const r=await fetch(url.href,{method:verb,headers:{Authorization:'Bearer '+value,...(payload?{'Content-Type':'application/json'}:{})},credentials:'omit',cache:'no-store',redirect:'error',signal,...(payload?{body:payload}:{})});
   if(current!==generation)return;status.textContent='HTTP '+r.status+(r.headers.get('X-Request-Id')?' · '+r.headers.get('X-Request-Id'):'');
   if((r.headers.get('Content-Type')||'').startsWith('image/png')){
    const blob=await r.blob();if(blob.size>524288)throw Error();
    await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>{if(current===generation){picture.src=reader.result;picture.hidden=false;result.textContent='Imagen QR recibida. No la compartas.'}resolve()};reader.onerror=reject;reader.readAsDataURL(blob)})
   }else{
    const response=await r.text();if(current!==generation)return;
    try{result.textContent=JSON.stringify(JSON.parse(response),null,2).slice(0,1500000)}catch{result.textContent=response.slice(0,1500000)}
   }
  }catch{if(current===generation){status.textContent='Error de conexión';result.textContent='No se pudo completar la solicitud. Revisa la conexión, el dominio HTTPS y la disponibilidad de la API.'}}
  finally{if(current===generation){controller=null;send.disabled=false}}
 });
})();

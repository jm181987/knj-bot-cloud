(()=>{
 let busy=false;
 async function update(url,options={}){
  const root=document.querySelector('.agenda');
  if(busy||!root)return;
  busy=true;
  root.setAttribute('aria-busy','true');
  try{
   const response=await fetch(url,options);
   const doc=new DOMParser().parseFromString(await response.text(),'text/html');
   const next=doc.querySelector('.agenda');
   if(!next){location.assign(response.url);return}
   const task=root.querySelector('#tareas'),target=next.querySelector('#tareas');
   if(task&&target)target.replaceWith(task);
   root.replaceWith(next);
   history.replaceState(null,'',response.url);
   const focus=next.querySelector('[role=alert],[role=status],.agenda-editor,.ag-body');
   if(focus){focus.tabIndex=-1;focus.focus({preventScroll:true});if(focus.getBoundingClientRect().top<0||focus.getBoundingClientRect().top>innerHeight*.7)focus.scrollIntoView({block:'start'})}
  }catch{
   const msg=document.createElement('p');msg.setAttribute('role','alert');msg.className='error';
   msg.textContent='No se pudo verificar el resultado. Actualizá la agenda antes de volver a intentar.';
   root.prepend(msg);
  }finally{busy=false;root.removeAttribute('aria-busy')}
 }
 document.addEventListener('click',e=>{
  const a=e.target.closest('.agenda a[href]');
  if(!a||e.defaultPrevented||e.ctrlKey||e.metaKey||e.shiftKey||e.altKey||e.button!==0||a.pathname!=='/customer-workspace'||!new URL(a.href).searchParams.has('agenda'))return;
  e.preventDefault();update(a.href);
 });
 document.addEventListener('submit',e=>{
  const f=e.target;
  if(!f.closest('.agenda')||f.closest('#tareas')||e.defaultPrevented)return;
  e.preventDefault();
  const data=new URLSearchParams(new FormData(f,e.submitter));
  if(f.method==='post')update(f.action,{method:'POST',body:data});
  else update(f.action.split('?')[0]+'?'+data);
 });
})();

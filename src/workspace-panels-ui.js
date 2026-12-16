(()=>{
 const normalize=v=>String(v||'').normalize('NFD').replace(/\p{Diacritic}/gu,'').toLowerCase().trim();
 for(const root of document.querySelectorAll('[data-workspace-suite]')){
  root.classList.add('is-enhanced');
  if(root.clientWidth<=850)for(const detail of root.querySelectorAll('[data-ws-create]:not([data-ws-create-draft])'))detail.open=false;
  for(const dir of root.querySelectorAll('[data-ws-directory]')){
   const search=dir.querySelector('[data-ws-search]'),filters=Array.from(dir.querySelectorAll('[data-ws-filter]')),rows=Array.from(dir.querySelectorAll('[data-ws-row]')),count=dir.querySelector('[data-ws-count]'),empty=dir.querySelector('[data-ws-empty]'),clear=dir.querySelector('[data-ws-clear]');
   const apply=()=>{
    const query=normalize(search.value),terms=query.split(/\s+/).filter(Boolean);let shown=0;
    for(const row of rows){const match=terms.every(t=>normalize(row.dataset.wsText).includes(t))&&filters.every(f=>!f.value||String(row.getAttribute('data-ws-'+f.dataset.wsFilter)||'').split(' ').includes(f.value));row.hidden=!match;if(match)shown++}
    count.textContent=shown+' de '+rows.length+' resultados';if(empty)empty.hidden=shown!==0;clear.hidden=!query&&!filters.some(f=>f.value);
   };
   search.addEventListener('input',apply);for(const f of filters)f.addEventListener('change',apply);
   clear.addEventListener('click',()=>{search.value='';for(const f of filters)f.value='';apply();search.focus()});apply();
  }
  let dirty=false;
  function updateCounter(input){
   const key=input.dataset.wsCounter,max=input.maxLength,n=input.value.length;
   const count=Array.from(root.querySelectorAll('[data-ws-count-for]')).find(x=>x.dataset.wsCountFor===key),progress=Array.from(root.querySelectorAll('[data-ws-progress]')).find(x=>x.dataset.wsProgress===key);
   if(count)count.textContent=n.toLocaleString('es-UY')+' / '+max.toLocaleString('es-UY')+' caracteres';
   if(progress)progress.value=Math.min(n,max);
  }
  for(const input of root.querySelectorAll('[data-ws-counter]'))updateCounter(input);
  root.addEventListener('input',e=>{const input=e.target;if(input.matches('[data-ws-counter]'))updateCounter(input);if(input.closest('[data-ws-dirty]'))dirty=true});
  const template=root.querySelector('[data-ws-template]'),knowledge=root.querySelector('[data-ws-counter="knowledge"]');
  if(template&&knowledge){template.hidden=false;template.addEventListener('click',()=>{
   const text='EMPRESA Y CONTACTO:\n\nPRODUCTOS Y SERVICIOS:\n\nHORARIOS:\n\nPRECIOS Y FORMAS DE PAGO:\n\nPOLÍTICAS Y RESERVAS:\n\nPREGUNTAS FRECUENTES:\n';
   const next=knowledge.value+(knowledge.value.trim()?'\n\n':'')+text;
   if(next.length>knowledge.maxLength){window.alert('No hay espacio suficiente para añadir la estructura.');return}
   knowledge.value=next;knowledge.focus();updateCounter(knowledge);dirty=true;
  })}
  root.addEventListener('submit',e=>{
   const form=e.target;if(!form.matches('.ws-form'))return;
   if(form.dataset.wsConfirm&&!window.confirm(form.dataset.wsConfirm)){e.preventDefault();return}
   if(form.dataset.wsSubmitting==='true'){e.preventDefault();return}
   form.dataset.wsSubmitting='true';form.setAttribute('aria-busy','true');dirty=false;
   if(form.classList.contains('ws-simulator-form')&&e.submitter)e.submitter.textContent='Probando…';
  });
  window.addEventListener('pageshow',()=>{for(const form of root.querySelectorAll('[data-ws-submitting]')){delete form.dataset.wsSubmitting;form.removeAttribute('aria-busy');if(form.classList.contains('ws-simulator-form')){const button=form.querySelector('button[value="test"]');if(button)button.textContent='Probar respuesta'}}});
  window.addEventListener('beforeunload',e=>{if(dirty){e.preventDefault();e.returnValue=''}});
 }
})();

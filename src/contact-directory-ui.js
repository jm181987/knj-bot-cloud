(()=>{
 const normalize=v=>String(v||'').normalize('NFD').replace(/\p{Diacritic}/gu,'').toLowerCase().trim();
 const collator=new Intl.Collator('es',{sensitivity:'base',numeric:true});
 function setup(root){
  const list=root.querySelector('[data-contact-list]'),detail=root.querySelector('[data-contact-detail]'),search=root.querySelector('[data-contact-search]'),stage=root.querySelector('[data-contact-stage-filter]'),sort=root.querySelector('[data-contact-sort]'),count=root.querySelector('[data-contact-count]'),empty=root.querySelector('[data-contact-empty]'),clear=root.querySelector('[data-contact-clear]');
  const rows=Array.from(list.querySelectorAll('[data-contact-row]')),sheets=new Map(Array.from(root.querySelectorAll('template[data-contact-sheet]'),t=>[t.dataset.contactSheet,t]));
  let selected=rows.find(r=>r.classList.contains('is-selected')),dirty=false;
  root.classList.add('is-enhanced');
  root.classList.toggle('is-detail-active',root.dataset.initialDetail==='true');
  const isMobile=()=>getComputedStyle(detail).display==='none'||getComputedStyle(list.closest('.contact-list-panel')).display==='none'||getComputedStyle(root).gridTemplateColumns.split(' ').length===1;
  function localDates(scope){for(const el of scope.querySelectorAll('[data-contact-date]')){const date=new Date(el.dateTime);if(Number.isFinite(date.getTime()))el.textContent=new Intl.DateTimeFormat('es',{dateStyle:'medium'}).format(date)}}
  localDates(root);
  function applyFilters(){
   const raw=normalize(search.value),query=/^\+?[\d\s().-]+$/.test(raw)?raw.replace(/\D/g,''):raw,filter=stage?.value||'',order=sort.value;
   let shown=0;
   const sorted=[...rows].sort((a,b)=>order==='recent'?Number(a.dataset.contactOrder)-Number(b.dataset.contactOrder):(order==='desc'?-1:1)*collator.compare(a.dataset.contactName,b.dataset.contactName)||Number(a.dataset.contactOrder)-Number(b.dataset.contactOrder));
   for(const row of sorted){
    row.hidden=!(query.split(/\s+/).every(term=>row.dataset.contactMatch.includes(term))&&(!filter||row.dataset.contactStage===filter));
    if(!row.hidden)shown++;
    list.appendChild(row);
   }
   count.textContent=shown+' de '+rows.length+' contactos';empty.hidden=shown!==0;clear.hidden=!query&&!filter&&order==='recent';
  }
  function allowLeave(){return !dirty||window.confirm('Tienes cambios sin guardar. ¿Quieres descartarlos?')}
  function open(row,link){
   if(row!==selected){
    const template=sheets.get(row.dataset.contactId);if(!template)return false;
    if(!allowLeave())return true;
    detail.replaceChildren(template.content.cloneNode(true));localDates(detail);dirty=false;
    if(selected){selected.classList.remove('is-selected');selected.querySelector('[data-contact-select]').removeAttribute('aria-current')}
    selected=row;row.classList.add('is-selected');link.setAttribute('aria-current','page');
   }
   root.classList.add('is-detail-active');
   try{history.replaceState(null,'',link.href)}catch{}
   detail.querySelector('[data-contact-title]')?.focus({preventScroll:true});
   if(isMobile())detail.scrollIntoView({block:'start',behavior:'instant'});
   return true;
  }
  search.addEventListener('input',applyFilters);stage?.addEventListener('change',applyFilters);sort.addEventListener('change',applyFilters);
  clear.addEventListener('click',()=>{search.value='';if(stage)stage.value='';sort.value='recent';applyFilters();search.focus()});
  root.addEventListener('click',event=>{
   const link=event.target.closest('[data-contact-select]');
   if(link&&!event.defaultPrevented&&event.button===0&&!event.metaKey&&!event.ctrlKey&&!event.shiftKey&&!event.altKey){if(open(link.closest('[data-contact-row]'),link))event.preventDefault();return}
   if(event.target.closest('[data-contact-back]')){
    root.classList.remove('is-detail-active');
    if(selected?.hidden)search.focus({preventScroll:true});else selected?.querySelector('[data-contact-select]')?.focus({preventScroll:true});
    list.closest('.contact-list-panel').scrollIntoView({block:'start',behavior:'instant'});
   }
  });
  root.addEventListener('input',event=>{if(event.target.closest('[data-contact-form]'))dirty=true});
  root.addEventListener('change',event=>{if(event.target.closest('[data-contact-form]'))dirty=true});
  root.addEventListener('reset',event=>{if(event.target.matches('[data-contact-form]'))dirty=false});
  root.addEventListener('submit',event=>{if(event.target.matches('[data-contact-form]'))dirty=false});
  window.addEventListener('beforeunload',event=>{if(dirty){event.preventDefault();event.returnValue=''}});
  applyFilters();
 }
 for(const root of document.querySelectorAll('[data-contact-directory]'))setup(root);
})();

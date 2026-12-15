(()=>{
 let busy=false;
 const history=document.getElementById('tenant-messages');
 if(history)history.scrollTop=history.scrollHeight;
 function filterChats(){
  const q=(document.getElementById('tenant-chat-search')?.value||'').trim().toLocaleLowerCase();
  let count=0;
  for(const a of document.querySelectorAll('#tenant-chat-list .tenant-chat')){
   a.hidden=!a.textContent.toLocaleLowerCase().includes(q);
   if(!a.hidden)count++;
  }
  const empty=document.getElementById('tenant-search-empty');
  if(empty)empty.hidden=!q||count>0;
 }
 document.getElementById('tenant-chat-search')?.addEventListener('input',filterChats);
 // Opening a disclosure is local UI state, not a changed server response.
 function normalizedMarkup(node){
  const copy=node.cloneNode(true);
  for(const detail of copy.querySelectorAll('details[open]'))detail.removeAttribute('open');
  return copy.innerHTML;
 }
 function preserveDisclosures(current,next,id){
  if(id==='tenant-chat-actions'){
   const old=current.querySelector('[data-consent-menu]'),fresh=next.querySelector('[data-consent-menu]');
   if(old?.open&&fresh)fresh.open=true;
  }
  if(id==='tenant-messages'){
   const opened=new Map(Array.from(current.querySelectorAll('[data-message-key]'),m=>[m.dataset.messageKey,Array.from(m.querySelectorAll('details'),d=>d.open)]));
   for(const m of next.querySelectorAll('[data-message-key]')){
    const states=opened.get(m.dataset.messageKey);
    if(states)Array.from(m.querySelectorAll('details')).forEach((d,i)=>{if(states[i])d.open=true});
   }
  }
 }
 async function refresh(){
  if(busy||document.hidden)return;
  busy=true;
  try{
   const r=await fetch(location.pathname+location.search,{cache:'no-store'});
   if(!r.ok||r.redirected)return;
   const doc=new DOMParser().parseFromString(await r.text(),'text/html');
   for(const id of ['tenant-chat-list','tenant-messages','tenant-chat-title','tenant-chat-actions','tenant-connection-status','tenant-compose']){
    const current=document.getElementById(id),next=doc.getElementById(id);
    if(!current||!next||current.innerHTML===next.innerHTML)continue;
    if((id==='tenant-chat-actions'||id==='tenant-messages')&&normalizedMarkup(current)===normalizedMarkup(next))continue;
    const bottom=current.scrollHeight-current.scrollTop-current.clientHeight<60;
    if(id==='tenant-compose'){
     const draft=current.querySelector('textarea'),newDraft=next.querySelector('textarea');
     if(draft?.value&&!newDraft){
      for(const button of current.querySelectorAll('button'))button.disabled=true;
      let notice=current.querySelector('[data-compose-blocked]');
      if(!notice){notice=document.createElement('p');notice.dataset.composeBlocked='yes';current.append(notice)}
      notice.textContent=next.textContent.trim();
      continue;
     }
     const value=draft?.value||'',focused=document.activeElement===draft,start=draft?.selectionStart,end=draft?.selectionEnd;
     current.replaceChildren(...Array.from(next.childNodes).map(n=>document.importNode(n,true)));
     const field=current.querySelector('textarea');
     if(field){field.value=value;if(focused){field.focus();field.setSelectionRange(start,end)}}
    }else{
     preserveDisclosures(current,next,id);
     const focused=current.contains(document.activeElement);
     const action=focused?document.activeElement.getAttribute('value'):null;
     const summaryFocused=focused&&document.activeElement.tagName==='SUMMARY';
     current.replaceChildren(...Array.from(next.childNodes).map(n=>document.importNode(n,true)));
     if(id==='tenant-chat-actions'&&focused){
      if(summaryFocused)current.querySelector('[data-consent-menu] summary')?.focus();
      else if(action)Array.from(current.querySelectorAll('button')).find(b=>b.value===action)?.focus();
     }
     if(bottom)current.scrollTop=current.scrollHeight;
    }
   }
   filterChats();
  }catch{}finally{busy=false}
 }
 setInterval(refresh,4000);
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)void refresh()});
})();

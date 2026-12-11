export const inboxScript=String.raw`
(()=>{const $=id=>document.getElementById(id),list=$('chat-list'),history=$('chat-history'),search=$('chat-search');if(!list)return;
let contact=new URL(location.href).searchParams.get('contact')||'',rows=[],signature='',busy=false;
function node(tag,text,cls){const e=document.createElement(tag);e.textContent=text;if(cls)e.className=cls;return e}
function drawList(){list.replaceChildren();const q=search.value.toLowerCase();for(const r of rows){if(!(r.contact_id+' '+r.body).toLowerCase().includes(q))continue;const a=node('a',r.contact_id,'chat-link'+(r.contact_id===contact?' active':''));a.href='/inbox?contact='+encodeURIComponent(r.contact_id);a.append(node('small',r.body.slice(0,90)));list.append(a)}if(!list.children.length)list.append(node('p','No hay chats disponibles.'))}
search.addEventListener('input',drawList);
async function refresh(){if(busy)return;busy=true;try{const r=await fetch('/inbox-data?contact='+encodeURIComponent(contact),{cache:'no-store'});if(!r.ok||!r.headers.get('content-type')?.includes('application/json'))throw Error();const d=await r.json();contact=d.contact;rows=d.rows;drawList();$('chat-title').textContent=contact||'Selecciona un chat';$('sync-state').textContent=(d.connected?'WhatsApp conectado':'WhatsApp desconectado')+' · Actualizado '+new Date().toLocaleTimeString();for(const e of document.querySelectorAll('input[name=contact]'))e.value=contact;$('mode-button').textContent=d.manual?'Reactivar bot':'Pausar bot';$('mode-button').value=d.manual?'auto':'manual';$('mode-button').disabled=!contact;$('send-button').disabled=!contact||!d.connected;
const next=JSON.stringify(d.history);if(next!==signature){const bottom=history.scrollHeight-history.scrollTop-history.clientHeight<80||!signature;history.replaceChildren();for(const m of d.history){const b=node('div',m.body,'bubble '+(m.direction==='out'?'out':''));b.append(node('small',m.source+' · '+new Date(m.created_at).toLocaleString()));history.append(b)}if(!history.children.length)history.append(node('p','Esperando conversaciones de WhatsApp.'));if(bottom)history.scrollTop=history.scrollHeight;signature=next}
}catch{$('sync-state').textContent='Sin actualización · reintentando';$('send-button').disabled=true}finally{busy=false}}
refresh();setInterval(refresh,3000);
})();
`;

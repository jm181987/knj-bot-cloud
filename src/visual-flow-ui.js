(()=>{
'use strict';
const $=id=>document.getElementById(id);
const root=$('vf-editor');if(!root)return;
let state;
try{state=JSON.parse($('vf-bootstrap').value)}catch{return}
let graph=state.draft,selected=graph.nodes.find(n=>n.type==='start')?.id,connecting=null,dirty=false,busy=false,trace=[],zoom=1,proposal=null,proposalBasis=null,undoProposal=null;
const editable=state.editable,canvas=$('vf-canvas'),viewport=$('vf-viewport'),scale=$('vf-scale'),nodesEl=$('vf-nodes'),edges=$('vf-edges'),fields=$('vf-fields');
const titles={start:'Mensaje recibido',condition:'Condición',reply:'Enviar respuesta',fallback:'Reglas e IA'};
const symbols={start:'↳',condition:'◇',reply:'≡',fallback:'✦'};
const modes={contains:'Contiene',exact:'Coincide exactamente',starts:'Comienza con',stage:'Etapa del CRM'};
const stages=['nuevo','contactado','negociacion','ganado','perdido'];
const portNames={next:'Continuar',yes:'Sí',no:'No'};
const get=id=>graph.nodes.find(n=>n.id===id);
const ports=n=>n.type==='start'?['next']:n.type==='condition'?['yes','no']:[];
const el=(tag,cls,text)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(text!==undefined)e.textContent=text;return e};
function button(text,handler,cls='secondary'){const b=el('button',cls,text);b.type='button';b.addEventListener('click',handler);return b}
function feedback(message,error=false){const e=$('vf-feedback');e.hidden=!message;e.textContent=message;e.className=error?'vf-feedback error':'vf-feedback success'}
function refreshStatus(){
 const status=$('vf-state');const pending=state.published&&JSON.stringify(state.draft)!==JSON.stringify(state.published);status.textContent=dirty?'Cambios sin guardar':pending?'Borrador pendiente · publicado activo':state.published?'Publicado':'Sin publicar';status.classList.toggle('is-live',!!state.published&&!dirty&&!pending);
 $('vf-save').disabled=busy||!editable;$('vf-publish').disabled=busy||!editable;$('vf-pause').disabled=busy||!editable||!state.published;
 root.querySelectorAll('[data-vf-add],#vf-reset').forEach(b=>b.disabled=busy||!editable);
 const designDisabled=busy||!editable||!state.aiAvailable;
 ['vf-ai-mode','vf-ai-instruction','vf-ai-context','vf-ai-generate'].forEach(id=>{const item=$(id);if(item)item.disabled=designDisabled});
 if($('vf-ai-apply'))$('vf-ai-apply').disabled=busy||!editable||!proposal;
 if($('vf-ai-discard'))$('vf-ai-discard').disabled=busy;
 if($('vf-ai-undo')){$('vf-ai-undo').disabled=busy||!editable;$('vf-ai-undo').hidden=!undoProposal}

}
function changed(){dirty=true;trace=[];$('vf-test-result').hidden=true;refreshStatus();feedback('')}
const clamp=n=>Math.max(0,Math.min(4000,Math.round(n)));
const summary=n=>n.type==='start'?'Cada mensaje de texto entrante':n.type==='condition'?(modes[n.mode]+': '+(n.value||'Sin configurar')):n.type==='reply'?(n.text||'Escribe una respuesta'):'Continuar con las automatizaciones existentes';
function bounds(){
 const width=Math.max(920,...graph.nodes.map(n=>n.x+265)),height=Math.max(460,...graph.nodes.map(n=>n.y+180));
 canvas.style.width=width+'px';canvas.style.height=height+'px';canvas.style.transform='scale('+zoom+')';scale.style.width=Math.ceil(width*zoom)+'px';scale.style.height=Math.ceil(height*zoom)+'px';
 edges.setAttribute('width',width);edges.setAttribute('height',height);edges.setAttribute('viewBox','0 0 '+width+' '+height);
}
function svg(tag,attrs){const e=document.createElementNS('http://www.w3.org/2000/svg',tag);for(const [k,v] of Object.entries(attrs))e.setAttribute(k,v);return e}
function drawEdges(){
 edges.replaceChildren();
 const defs=svg('defs',{});for(const kind of ['next','yes','no']){const marker=svg('marker',{id:'vf-arrow-'+kind,markerWidth:8,markerHeight:8,refX:7,refY:4,orient:'auto'});marker.append(svg('path',{d:'M0 0 L8 4 L0 8 z',class:'vf-arrow-'+kind}));defs.append(marker)}edges.append(defs);
 for(const n of graph.nodes)for(const port of ports(n)){
  const t=get(n[port]);if(!t)continue;
  const from=nodesEl.querySelector('[data-node="'+n.id+'"] [data-port="'+port+'"]'),dest=nodesEl.querySelector('[data-node="'+t.id+'"] .vf-input-dot');if(!from||!dest)continue;
  const c=canvas.getBoundingClientRect(),a=from.getBoundingClientRect(),b=dest.getBoundingClientRect(),x1=(a.right-c.left)/zoom,y1=(a.top+a.height/2-c.top)/zoom,x2=(b.left+b.width/2-c.left)/zoom,y2=(b.top+b.height/2-c.top)/zoom;
  const d=Math.max(36,Math.abs(x2-x1)*.48);
  edges.append(svg('path',{d:'M '+x1+' '+y1+' C '+(x1+d)+' '+y1+' '+(x2-d)+' '+y2+' '+x2+' '+y2,class:'vf-edge vf-edge-'+port,'marker-end':'url(#vf-arrow-'+port+')'}));
 }
}
function choose(id){
 if(connecting&&editable){
  const origin=get(connecting.id),target=get(id);
  if(origin&&target&&target.type!=='start'&&target.id!==origin.id){
   // Prevent a path back to the source even before the server validates.
   const reaches=(node,seen=new Set())=>!!node&&(node.id===origin.id||(!seen.has(node.id)&&(seen.add(node.id),ports(node).some(p=>reaches(get(node[p]),seen)))));
   if(reaches(target)){feedback('Esa conexión produciría un ciclo.',true);return}
   origin[connecting.port]=id;connecting=null;changed();selected=origin.id;render();return;
  }
  feedback('Selecciona un nodo distinto del inicio y del origen.',true);return;
 }
 selected=id;render();
}
function startConnection(n,port){
 if(!editable||busy)return;
 if(connecting?.id===n.id&&connecting?.port===port)connecting=null;else connecting={id:n.id,port};
 selected=n.id;render();
}
function addNode(type){
 if(!editable||busy)return;
 if(graph.nodes.length>=30){feedback('Máximo 30 nodos.',true);return}
 const id='n'+(globalThis.crypto?.randomUUID?.().replaceAll('-','')||Date.now().toString(36)+Math.random().toString(36).slice(2));
 const n={id,type,x:clamp(viewport.scrollLeft/zoom+36+(graph.nodes.length%3)*30),y:clamp(viewport.scrollTop/zoom+100+(graph.nodes.length%4)*48)};
 while(graph.nodes.some(a=>Math.abs(a.x-n.x)<150&&Math.abs(a.y-n.y)<100)&&n.y<3800)n.y+=140;
 if(type==='condition')Object.assign(n,{mode:'contains',value:'',yes:null,no:null});if(type==='reply')n.text='';
 graph.nodes.push(n);selected=id;connecting=null;changed();render();focusNode(n);
}
function focusNode(n){viewport.scrollLeft=Math.max(0,n.x*zoom-32);viewport.scrollTop=Math.max(0,n.y*zoom-24)}
function nodeCard(n){
 const box=el('article','vf-node vf-'+n.type+(selected===n.id?' is-selected':'')+(trace.includes(n.id)?' is-traced':''));box.dataset.node=n.id;box.style.left=n.x+'px';box.style.top=n.y+'px';
 if(n.type!=='start')box.append(el('span','vf-input-dot'));
 const header=button('',()=>choose(n.id),'vf-node-head');header.setAttribute('aria-label',titles[n.type]+': '+summary(n));header.append(el('span','vf-node-icon',symbols[n.type]),el('strong','',titles[n.type]),el('span','vf-grip','⠿'));box.append(header);
 // Pointer dragging starts on the header; keyboard users can use the position controls.
 if(editable)header.addEventListener('pointerdown',event=>{
  if(busy||connecting||event.button!==0)return;
  const start={x:event.clientX,y:event.clientY,nx:n.x,ny:n.y};let moved=false;
  header.setPointerCapture(event.pointerId);
  const move=e=>{if(!moved&&Math.hypot(e.clientX-start.x,e.clientY-start.y)<5)return;moved=true;n.x=clamp(start.nx+(e.clientX-start.x)/zoom);n.y=clamp(start.ny+(e.clientY-start.y)/zoom);box.style.left=n.x+'px';box.style.top=n.y+'px';bounds();drawEdges()};
  const finish=()=>{header.removeEventListener('pointermove',move);header.removeEventListener('pointerup',finish);header.removeEventListener('pointercancel',finish);if(moved){selected=n.id;changed();header.addEventListener('click',e=>e.stopImmediatePropagation(),{capture:true,once:true});setTimeout(render,0)}};
  header.addEventListener('pointermove',move);header.addEventListener('pointerup',finish);header.addEventListener('pointercancel',finish);
 });
 box.append(el('div','vf-node-description',summary(n)));
 for(const port of ports(n)){const row=el('div','vf-node-port-row');row.append(el('small','',portNames[port]));const b=button(n[port]?'●':'○',()=>startConnection(n,port),'vf-port vf-port-'+port);b.dataset.port=port;b.title=n[port]?'Cambiar conexión':'Conectar salida';b.setAttribute('aria-label',portNames[port]+': '+(n[port]?'cambiar conexión':'conectar'));b.disabled=!editable||busy;b.classList.toggle('is-connecting',connecting?.id===n.id&&connecting?.port===port);row.append(b);box.append(row)}
 return box;
}
function label(text,input){const l=el('label','vf-label');l.append(el('span','',text),input);return l}
function selectControl(options,value,onChange){const s=el('select');for(const [v,t] of options){const o=el('option','',t);o.value=v;s.append(o)}s.value=value;s.disabled=!editable||busy;s.addEventListener('change',()=>onChange(s.value));return s}
function updateNode(n){changed();const box=nodesEl.querySelector('[data-node="'+n.id+'"]');if(box){box.querySelector('.vf-node-description').textContent=summary(n);box.querySelector('.vf-node-head').setAttribute('aria-label',titles[n.type]+': '+summary(n));drawEdges()}}
function inspector(){
 fields.replaceChildren();const n=get(selected);$('vf-selection').textContent=n?titles[n.type]:'Selecciona un nodo';if(!n)return;
 if(n.type==='start')fields.append(el('p','','Este nodo recibe cada nuevo mensaje de texto y lo envía a la primera acción.'));
 if(n.type==='fallback')fields.append(el('p','','Entrega el mensaje a las reglas automáticas y, si no hay coincidencia, al asistente con su prompt actual.'));
 if(n.type==='condition'){
  fields.append(label('Tipo de condición',selectControl(Object.entries(modes),n.mode,v=>{n.mode=v;n.value=v==='stage'?'nuevo':'';changed();render()})));
  if(n.mode==='stage')fields.append(label('Etapa comercial',selectControl(stages.map(s=>[s,s]),n.value,v=>{n.value=v;updateNode(n)})));
  else{const input=el('input');input.value=n.value;input.maxLength=120;input.placeholder='Ej.: precio';input.disabled=!editable||busy;input.addEventListener('input',()=>{n.value=input.value;updateNode(n)});fields.append(label('Palabra o frase',input))}
 }
 if(n.type==='reply'){
  const area=el('textarea');area.rows=6;area.maxLength=4000;area.value=n.text;area.disabled=!editable||busy;area.placeholder='Escribe el mensaje que recibirá el cliente';area.addEventListener('input',()=>{n.text=area.value;updateNode(n)});fields.append(label('Mensaje de respuesta',area));
 }
 if(ports(n).length)fields.append(el('h3','','Conexiones'));
 for(const port of ports(n)){
  const opts=[['','Sin conectar'],...graph.nodes.filter(x=>x.id!==n.id&&x.type!=='start').map(x=>[x.id,titles[x.type]+' · '+summary(x).slice(0,36)])];
  const select=selectControl(opts,n[port]||'',v=>{if(!v){n[port]=null;changed();render();return}connecting={id:n.id,port};choose(v);if(connecting){connecting=null;select.value=n[port]||''}});
  fields.append(label(portNames[port],select));
 }
 if(editable){
  const controls=el('div','vf-move');controls.append(el('span','','Mover nodo'));
  for(const [name,x,y] of [['←',-40,0],['↑',0,-40],['↓',0,40],['→',40,0]]){const b=button(name,()=>{n.x=clamp(n.x+x);n.y=clamp(n.y+y);changed();render();focusNode(n)});b.setAttribute('aria-label','Mover '+name);b.disabled=busy;controls.append(b)}fields.append(controls);
  if(n.type!=='start'){const del=button('Eliminar nodo',()=>{if(busy)return;graph.nodes=graph.nodes.filter(x=>x.id!==n.id);for(const x of graph.nodes)for(const p of ports(x))if(x[p]===n.id)x[p]=null;selected=graph.nodes.find(x=>x.type==='start').id;connecting=null;changed();render()},'vf-delete');del.disabled=busy;fields.append(del)}
 }
}
function render(){nodesEl.replaceChildren(...graph.nodes.map(nodeCard));bounds();drawEdges();inspector();refreshStatus();$('vf-count').textContent=graph.nodes.length+' / 30 nodos';$('vf-connect-hint').textContent=connecting?'Selecciona el nodo de destino · Esc para cancelar':'Arrastra los nodos o selecciona una salida para conectar.'}
async function request(action,extra={}){
 const body=new URLSearchParams({action,csrf:$('vf-csrf').value,revision:String(state.revision),graph:JSON.stringify(graph),...extra});
 const response=await fetch(location.pathname+location.search,{method:'POST',headers:{'Accept':'application/json'},body});
 let result;try{result=await response.json()}catch{throw Error('No se pudo confirmar la operación. Vuelve a iniciar sesión si es necesario.')}
 if(!response.ok)throw Error(result.message||'No se pudo completar la operación.');
 return result;
}
async function persist(action){
 if(busy||!editable)return;
 if(action==='publish'&&!confirm('¿Publicar este flujo y aplicar sus respuestas a los próximos mensajes?'))return;
 if(action==='pause'&&!confirm('¿Pausar el flujo publicado? Volverán a responder las reglas y la IA.'))return;
 busy=true;refreshStatus();inspector();feedback('');
 try{
  const data=await request(action);
  state={...state,...data};if(action!=='pause'){graph=data.draft;dirty=false}
  feedback(action==='publish'?'Flujo publicado. Se aplicará a los próximos mensajes.':action==='pause'?'Flujo pausado. El borrador se conserva.':'Borrador guardado; no se cambió la versión publicada.');
 }catch(e){feedback(e.message,true)}finally{busy=false;render()}
}
function aiProgress(message,error=false){const box=$('vf-ai-progress');box.hidden=!message;box.textContent=message;box.classList.toggle('error',error)}
function showProposal(){
 const section=$('vf-ai-proposal');section.hidden=!proposal;
 const list=$('vf-ai-preview');list.replaceChildren();
 if(!proposal)return;
 const rows=proposal.nodes;
 const names=new Map(rows.map((n,i)=>[n.id,(i+1)+'. '+titles[n.type]]));
 $('vf-ai-summary').textContent=rows.length+' nodos · '+rows.filter(n=>n.type==='condition').length+' condiciones · '+rows.filter(n=>n.type==='reply').length+' respuestas';
 rows.forEach(n=>{
  const item=el('li','vf-ai-node-preview');
  item.append(el('strong','',titles[n.type]),el('p','',summary(n)));
  const links=ports(n).map(p=>portNames[p]+': '+(names.get(n[p])||'Sin conexión'));
  if(links.length)item.append(el('small','',links.join(' · ')));
  list.append(item);
 });
 refreshStatus();
}
$('vf-ai-form').addEventListener('submit',async e=>{
 e.preventDefault();if(busy||!editable||!state.aiAvailable)return;
 const instruction=$('vf-ai-instruction').value.trim();if(!instruction){aiProgress('Describe qué quieres automatizar.',true);return}
 proposal=null;proposalBasis=JSON.stringify(graph);showProposal();
 busy=true;refreshStatus();inspector();aiProgress('La IA está preparando y conectando los nodos…');
 const spinner=$('vf-ai-generate');spinner.textContent='Generando…';
 try{
  const data=await request('design',{instruction,mode:$('vf-ai-mode').value,context:$('vf-ai-context').checked?'yes':'no'});
  if(!data.graph||!Array.isArray(data.graph.nodes))throw Error('No se recibió una propuesta válida.');
  proposal=data.graph;aiProgress('Propuesta lista. Revísala y aplícala si estás de acuerdo.');showProposal();
 }catch(e){aiProgress(e.message,true)}finally{busy=false;spinner.textContent='Generar propuesta';render()}
});
$('vf-ai-apply').addEventListener('click',()=>{
 if(busy||!editable||!proposal)return;
 if(JSON.stringify(graph)!==proposalBasis&&!confirm('Has editado el flujo desde que generaste esta propuesta. ¿Reemplazar el borrador visible?'))return;
 undoProposal={graph,selected};
 graph=proposal;proposal=null;proposalBasis=null;selected=graph.nodes.find(n=>n.type==='start')?.id;connecting=null;zoom=1;
 changed();showProposal();render();viewport.scrollTo(0,0);viewport.scrollIntoView({block:'nearest'});aiProgress('Propuesta aplicada al editor. Puedes editarla, simularla y guardarla. Todavía no está publicada.');
});
$('vf-ai-discard').addEventListener('click',()=>{if(busy)return;proposal=null;proposalBasis=null;showProposal();aiProgress('Propuesta descartada. Tu flujo no cambió.')});
$('vf-ai-undo').addEventListener('click',()=>{
 if(busy||!editable||!undoProposal||!confirm('¿Restaurar el flujo que tenías antes de aplicar la propuesta? Los cambios posteriores del borrador visible se perderán. La versión publicada no se modifica.'))return;
 graph=undoProposal.graph;selected=undoProposal.selected;undoProposal=null;connecting=null;changed();render();aiProgress('Flujo anterior restaurado en el editor. Guarda el borrador si deseas conservarlo.');
});
root.querySelectorAll('[data-vf-add]').forEach(b=>b.addEventListener('click',()=>addNode(b.dataset.vfAdd)));
$('vf-save').addEventListener('click',()=>persist('save'));$('vf-publish').addEventListener('click',()=>persist('publish'));$('vf-pause').addEventListener('click',()=>persist('pause'));
$('vf-reset').addEventListener('click',()=>{if(!editable||busy||!confirm('¿Reemplazar el borrador actual por un flujo vacío? La versión publicada no cambiará.'))return;graph={version:1,nodes:[{id:'start',type:'start',x:40,y:40,next:null}]};selected='start';connecting=null;zoom=1;changed();render();viewport.scrollTo(0,0)});
$('vf-fit').addEventListener('click',()=>{const width=Math.max(...graph.nodes.map(n=>n.x+265)),height=Math.max(...graph.nodes.map(n=>n.y+180));zoom=zoom<.99?1:Math.max(.25,Math.min(1,viewport.clientWidth/width,viewport.clientHeight/height));render();viewport.scrollTo(0,0);$('vf-fit').textContent=zoom<.99?'Ver tamaño real':'Ajustar vista'});
$('vf-test-form').addEventListener('submit',async e=>{
 e.preventDefault();if(busy)return;busy=true;refreshStatus();inspector();const result=$('vf-test-result');result.hidden=false;result.textContent='Evaluando ruta…';
 try{const data=await request('test',{message:$('vf-test-text').value,stage:$('vf-test-stage').value});trace=data.path;result.replaceChildren(el('strong','',data.source==='flow'?'Respuesta del flujo':'Continuar con reglas e IA'),el('p','',data.source==='flow'?data.answer:'El mensaje seguirá el comportamiento automático habitual.'),el('small','','Ruta: '+trace.map(id=>titles[get(id)?.type]||id).join(' → ')))}catch(e){trace=[];result.textContent=e.message}finally{busy=false;render()}
});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&connecting){connecting=null;render()}});
window.addEventListener('beforeunload',e=>{if(dirty){e.preventDefault();e.returnValue=''}});
window.addEventListener('resize',drawEdges);
render();
})();

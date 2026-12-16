// Versioned, bounded, deterministic graph. Drafts may be incomplete; published graphs never are.
export const flowStages=['nuevo','contactado','negociacion','ganado','perdido'];
export const flowKinds=['start','condition','reply','fallback'];
export const flowModes=['contains','exact','starts','stage'];
export const maxNodes=30;
const fail=message=>{const e=new Error(message);e.code='FLOW_INVALID';throw e};
const idPattern=/^[a-zA-Z][a-zA-Z0-9_-]{0,39}$/;
const string=(v,max)=>{if(typeof v!=='string'||v.length>max||v.includes('\0'))fail('Revisa los campos de los nodos.');return v.trim()};
const coord=v=>{if(!Number.isInteger(v)||v<0||v>4000)fail('Posición de nodo inválida.');return v};
const target=v=>{if(v==null||v==='')return null;if(typeof v!=='string'||!idPattern.test(v))fail('Conexión inválida.');return v};
export function defaultFlow(){return {version:1,nodes:[
 {id:'start',type:'start',x:40,y:40,next:'condition'},
 {id:'condition',type:'condition',x:330,y:40,mode:'contains',value:'precio',yes:'reply',no:'fallback'},
 {id:'reply',type:'reply',x:630,y:40,text:'¡Hola! Cuéntame qué producto te interesa y te ayudo con el precio.'},
 {id:'fallback',type:'fallback',x:630,y:245}
]}}
export function outputs(node){return node.type==='start'?['next']:node.type==='condition'?['yes','no']:[]}
export function normalizeFlow(value,{publish=false}={}){
 if(typeof value==='string'){if(Buffer.byteLength(value)>12000)fail('El flujo supera los 12 KB.');try{value=JSON.parse(value)}catch{fail('Formato de flujo inválido.')}}
 if(!value||value.version!==1||!Array.isArray(value.nodes)||value.nodes.length<1||value.nodes.length>maxNodes)fail('El flujo debe tener entre 1 y 30 nodos.');
 const ids=new Set();
 const nodes=value.nodes.map(n=>{
  if(!n||typeof n.id!=='string'||!idPattern.test(n.id)||ids.has(n.id)||!flowKinds.includes(n.type))fail('Nodo inválido o duplicado.');
  ids.add(n.id);
  const node={id:n.id,type:n.type,x:coord(n.x),y:coord(n.y)};
  if(n.type==='start')node.next=target(n.next);
  if(n.type==='condition'){
   if(!flowModes.includes(n.mode))fail('Condición desconocida.');
   node.mode=n.mode;node.value=string(n.value,120);
   if((publish&&!node.value)||(node.mode==='stage'&&node.value&&!flowStages.includes(node.value)))fail('Completa las condiciones antes de publicar.');
   node.yes=target(n.yes);node.no=target(n.no);
  }
  if(n.type==='reply'){node.text=string(n.text,4000);if(publish&&!node.text)fail('Completa el texto de cada respuesta.')}
  return node;
 });
 const starts=nodes.filter(n=>n.type==='start');if(starts.length!==1)fail('Debe existir un único nodo de inicio.');
 const map=new Map(nodes.map(n=>[n.id,n]));
 for(const n of nodes)for(const port of outputs(n)){
  if(n[port]&&(!map.has(n[port])||map.get(n[port]).type==='start'))fail('Hay una conexión a un nodo inexistente o al inicio.');
  if(publish&&!n[port])fail('Conecta todas las salidas antes de publicar.');
 }
 const done=new Set(),visiting=new Set();
 const visit=id=>{if(!id||done.has(id))return;if(visiting.has(id))fail('No se permiten conexiones circulares.');visiting.add(id);const n=map.get(id);for(const port of outputs(n))visit(n[port]);visiting.delete(id);done.add(id)};
 visit(starts[0].id);
 if(publish&&done.size!==nodes.length)fail('Conecta todos los nodos al inicio o elimina los que no uses.');
 for(const n of nodes)visit(n.id);
 const graph={version:1,nodes};if(Buffer.byteLength(JSON.stringify(graph))>12000)fail('El flujo supera los 12 KB.');
 return graph;
}
const normalized=v=>String(v??'').trim().toLocaleLowerCase('es');
export function evaluateFlow(graph,{body='',stage='nuevo'}={}){
 if(!graph)return {source:'fallback',path:[]};
 const validated=normalizeFlow(graph,{publish:true}),map=new Map(validated.nodes.map(n=>[n.id,n]));
 const path=[];let n=validated.nodes.find(n=>n.type==='start');
 while(n&&path.length<maxNodes){
  path.push(n.id);
  if(n.type==='reply')return {source:'flow',answer:n.text,path};
  if(n.type==='fallback')return {source:'fallback',path};
  if(n.type==='start'){n=map.get(n.next);continue}
  const message=normalized(body),value=normalized(n.value);
  const yes=n.mode==='stage'?stage===n.value:n.mode==='exact'?message===value:n.mode==='starts'?message.startsWith(value):message.includes(value);
  n=map.get(yes?n.yes:n.no);
 }
 return {source:'fallback',path};
}
export function flowWriteInput(form){
 const action=form.get('action'),revision=form.get('revision');
 if(!['save','publish','pause'].includes(action)||typeof revision!=='string'||!/^\d{1,10}$/.test(revision)||Number(revision)>2147483646)fail('Revisión o acción inválida.');
 return {action,revision:Number(revision),graph:action==='pause'?null:normalizeFlow(form.get('graph'),{publish:action==='publish'})};
}

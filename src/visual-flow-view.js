import {defaultFlow,flowStages,evaluateFlow,normalizeFlow,flowWriteInput} from './visual-flow.js';
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function flowBotList(bots){return '<div class="vf-header"><div><h1>Constructor de flujos</h1><p>Selecciona la instancia que quieres configurar.</p></div></div><section class="vf-bot-picker">'+bots.filter(b=>b.local_runtime).map(b=>'<a class="card vf-bot-link" href="/visual-flows?bot='+esc(b.id)+'"><div><strong>'+esc(b.name)+'</strong><small>'+esc(b.company_name)+'</small></div><span>Abrir editor →</span></a>').join('')+(!bots.some(b=>b.local_runtime)?'<p>No hay instancias locales. <a href="/managed-bots">Gestionar bots</a></p>':'')+'</section>'}
export function flowEditorView(state,csrf,editable=true){
 const data={draft:state.draft||state.published||defaultFlow(),published:state.published||null,revision:state.revision,editable};
 return '<section id="vf-editor" class="vf-editor"><textarea id="vf-bootstrap" hidden>'+esc(JSON.stringify(data))+'</textarea><input id="vf-csrf" type="hidden" value="'+esc(csrf)+'"><header class="vf-header"><div><small>'+esc(state.company_name)+' / '+esc(state.name)+'</small><h1>Constructor de flujos</h1><p>Diseña las respuestas automáticas de esta instancia.</p></div><div class="vf-actions"><span id="vf-state" class="vf-status" role="status">'+(state.published?'Publicado':'Sin publicar')+'</span><button type="button" class="secondary" id="vf-pause" '+(!editable||!state.published?'disabled':'')+'>Pausar</button><button type="button" class="secondary" id="vf-save" '+(!editable?'disabled':'')+'>Guardar borrador</button><button type="button" id="vf-publish" '+(!editable?'disabled':'')+'>Publicar</button></div></header>'
 +(!editable?'<p class="error">La suscripción permite consultar el flujo, pero no modificarlo.</p>':'')
 +'<div id="vf-feedback" role="status" aria-live="polite" hidden></div><div class="vf-toolbar"><div class="vf-palette" aria-label="Añadir nodo"><span>Añadir</span><button type="button" data-vf-add="condition" '+(!editable?'disabled':'')+'>＋ Condición</button><button type="button" data-vf-add="reply" '+(!editable?'disabled':'')+'>＋ Respuesta</button><button type="button" data-vf-add="fallback" '+(!editable?'disabled':'')+'>＋ Reglas e IA</button></div><div class="vf-tools"><button type="button" class="secondary" id="vf-fit">Ajustar vista</button><button type="button" class="secondary" id="vf-reset" '+(!editable?'disabled':'')+'>Empezar de cero</button></div></div><div class="vf-workspace"><div class="vf-map"><div class="vf-map-head"><strong>Flujo de mensajes</strong><span id="vf-connect-hint">Arrastra los nodos o selecciona una salida para conectar.</span></div><div id="vf-viewport" class="vf-viewport" tabindex="0" aria-label="Lienzo del flujo"><div id="vf-scale"><div id="vf-canvas"><svg id="vf-edges" aria-hidden="true"></svg><div id="vf-nodes"></div></div></div></div><div class="vf-map-foot"><span id="vf-count"></span><span>Se ejecuta en cada mensaje de texto.</span></div></div><aside class="vf-inspector" aria-label="Propiedades del nodo"><div class="vf-inspector-head"><small>Configuración</small><h2 id="vf-selection">Selecciona un nodo</h2></div><div id="vf-fields"></div></aside></div><section class="vf-test card"><div><h2>Simulador de flujo</h2><p>Prueba el borrador sin enviar WhatsApp ni consumir cuota. Si la ruta llega a reglas e IA, solo se mostrará esa decisión.</p></div><form id="vf-test-form"><label>Mensaje de entrada<input id="vf-test-text" maxlength="4000" required placeholder="¿Cuál es el precio?"></label><label>Etapa del contacto<select id="vf-test-stage">'+flowStages.map(s=>'<option>'+esc(s)+'</option>').join('')+'</select></label><button type="submit">Probar ruta</button></form><div id="vf-test-result" role="status" aria-live="polite" hidden></div></section><script src="/assets/visual-flow.js" defer></script></section>';
}
// Route shared by the platform administrator and tenant owners after session/grant verification.
export async function flowRequest({req,res,bot,csrf,actor,editable,readForm,load,write,html,page}){
 const json=(status,value)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(value));return true};
 if(req.method==='GET'){
  const state=await load(bot);if(!state){html(res,404,page('Flujos','Bot no disponible.'));return true}
  html(res,200,page('Constructor de flujos',flowEditorView(state,csrf,editable)));return true;
 }
 if(req.method!=='POST')return json(405,{message:'Método no permitido.'});
 if(req.headers['sec-fetch-site']==='cross-site')return json(403,{message:'Solicitud rechazada.'});
 try{
  const form=await readForm(req);
  if(form.get('csrf')!==csrf)return json(403,{message:'Sesión inválida.'});
  if(!await load(bot))return json(404,{message:'Bot no disponible.'});
  if(form.get('action')==='test'){
   const body=form.get('message'),stage=form.get('stage');
   if(typeof body!=='string'||!body.trim()||body.length>4000||!flowStages.includes(stage))return json(400,{message:'Indica un mensaje y una etapa válidos.'});
   return json(200,evaluateFlow(normalizeFlow(form.get('graph'),{publish:true}),{body,stage}));
  }
  if(!editable)return json(403,{message:'No tienes permiso para modificar este flujo.'});
  const result=await write(bot,flowWriteInput(form),actor);
  return result?json(200,result):json(409,{message:'El flujo cambió en otra sesión. Copia tus cambios si los necesitas y vuelve a cargar el editor.'});
 }catch(e){
  if(e?.code==='FLOW_INVALID')return json(400,{message:e.message});
  console.warn('Visual flow operation failed',String(bot),e?.code||e?.name);
  return json(400,{message:'No se pudo completar la operación. Revisa el flujo y la conexión.'});
 }
}

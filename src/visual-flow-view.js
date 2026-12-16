import {flowDesignInput} from './visual-flow-designer.js';
import {defaultFlow,flowStages,evaluateFlow,normalizeFlow,flowWriteInput} from './visual-flow.js';
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function flowBotList(bots){return '<div class="vf-header"><div><h1>Constructor de flujos</h1><p>Selecciona la instancia que quieres configurar.</p></div></div><section class="vf-bot-picker">'+bots.filter(b=>b.local_runtime).map(b=>'<a class="card vf-bot-link" href="/visual-flows?bot='+esc(b.id)+'"><div><strong>'+esc(b.name)+'</strong><small>'+esc(b.company_name)+'</small></div><span>Abrir editor →</span></a>').join('')+(!bots.some(b=>b.local_runtime)?'<p>No hay instancias locales. <a href="/managed-bots">Gestionar bots</a></p>':'')+'</section>'}
export function flowEditorView(state,csrf,editable=true,aiAvailable=false){
 const data={draft:state.draft||state.published||defaultFlow(),published:state.published||null,revision:state.revision,editable,aiAvailable};
 return '<section id="vf-editor" class="vf-editor"><textarea id="vf-bootstrap" hidden>'+esc(JSON.stringify(data))+'</textarea><input id="vf-csrf" type="hidden" value="'+esc(csrf)+'"><header class="vf-header"><div><small>'+esc(state.company_name)+' / '+esc(state.name)+'</small><h1>Constructor de flujos</h1><p>Diseña las respuestas automáticas de esta instancia.</p></div><div class="vf-actions"><span id="vf-state" class="vf-status" role="status">'+(state.published?'Publicado':'Sin publicar')+'</span><button type="button" class="secondary" id="vf-pause" '+(!editable||!state.published?'disabled':'')+'>Pausar</button><button type="button" class="secondary" id="vf-save" '+(!editable?'disabled':'')+'>Guardar borrador</button><button type="button" id="vf-publish" '+(!editable?'disabled':'')+'>Publicar</button></div></header>'
 +(!editable?'<p class="error">La suscripción permite consultar el flujo, pero no modificarlo.</p>':'')
 +'<div id="vf-feedback" role="status" aria-live="polite" hidden></div><details class="vf-ai card" id="vf-ai-panel"><summary><span class="vf-ai-icon" aria-hidden="true">✦</span><span><strong>Diseñar con IA</strong><small>Crea o mejora el flujo describiendo lo que necesitas.</small></span></summary><form id="vf-ai-form"><div class="vf-ai-inputs"><label>Modo<select id="vf-ai-mode"'+(!editable||!aiAvailable?' disabled':'')+'><option value="new">Crear un flujo nuevo</option><option value="improve">Mejorar el borrador actual</option></select></label><label>¿Qué quieres automatizar?<textarea id="vf-ai-instruction" rows="3" maxlength="2000" required placeholder="Ej.: Si preguntan por precios, solicitar el producto; si preguntan por horarios, usar la información del negocio; cualquier otra consulta pasa a la IA."'+(!editable||!aiAvailable?' disabled':'')+'></textarea></label><label class="vf-ai-context"><input type="checkbox" id="vf-ai-context"'+(!editable||!aiAvailable?' disabled':'')+'> Utilizar el prompt y los conocimientos de este bot como referencia</label><small>Solo al marcarlo se enviará parte de esa configuración al proveedor de IA. Nunca se envían chats ni contactos desde este editor. La generación usa tokens del proveedor, no la cuota de respuestas de WhatsApp.</small></div><div class="vf-ai-actions"><button type="submit" id="vf-ai-generate"'+(!editable||!aiAvailable?' disabled':'')+'>Generar propuesta</button><button type="button" class="secondary" id="vf-ai-undo" hidden>Deshacer propuesta aplicada</button></div></form>'+(!aiAvailable?'<p class="vf-ai-unavailable">Configura y activa el proveedor de IA central para generar propuestas.</p>':'')+'<div id="vf-ai-progress" aria-live="polite" role="status" hidden></div><section id="vf-ai-proposal" class="vf-ai-proposal" hidden><header><div><h3>Propuesta de la IA</h3><p id="vf-ai-summary"></p></div><span>No publicada</span></header><ol id="vf-ai-preview"></ol><div class="vf-ai-actions"><button type="button" id="vf-ai-apply">Aplicar al editor</button><button type="button" class="secondary" id="vf-ai-discard">Descartar</button></div><small>Comprueba las respuestas y las conexiones antes de publicar. Aplicar no guarda ni activa el flujo.</small></section></details><div class="vf-toolbar"><div class="vf-palette" aria-label="Añadir nodo"><span>Añadir</span><button type="button" data-vf-add="condition" '+(!editable?'disabled':'')+'>＋ Condición</button><button type="button" data-vf-add="reply" '+(!editable?'disabled':'')+'>＋ Respuesta</button><button type="button" data-vf-add="fallback" '+(!editable?'disabled':'')+'>＋ Reglas e IA</button></div><div class="vf-tools"><button type="button" class="secondary" id="vf-fit">Ajustar vista</button><button type="button" class="secondary" id="vf-reset" '+(!editable?'disabled':'')+'>Empezar de cero</button></div></div><div class="vf-workspace"><div class="vf-map"><div class="vf-map-head"><strong>Flujo de mensajes</strong><span id="vf-connect-hint">Arrastra los nodos o selecciona una salida para conectar.</span></div><div id="vf-viewport" class="vf-viewport" tabindex="0" aria-label="Lienzo del flujo"><div id="vf-scale"><div id="vf-canvas"><svg id="vf-edges" aria-hidden="true"></svg><div id="vf-nodes"></div></div></div></div><div class="vf-map-foot"><span id="vf-count"></span><span>Se ejecuta en cada mensaje de texto.</span></div></div><aside class="vf-inspector" aria-label="Propiedades del nodo"><div class="vf-inspector-head"><small>Configuración</small><h2 id="vf-selection">Selecciona un nodo</h2></div><div id="vf-fields"></div></aside></div><section class="vf-test card"><div><h2>Simulador de flujo</h2><p>Prueba el borrador sin enviar WhatsApp ni consumir cuota. Si la ruta llega a reglas e IA, solo se mostrará esa decisión.</p></div><form id="vf-test-form"><label>Mensaje de entrada<input id="vf-test-text" maxlength="4000" required placeholder="¿Cuál es el precio?"></label><label>Etapa del contacto<select id="vf-test-stage">'+flowStages.map(s=>'<option>'+esc(s)+'</option>').join('')+'</select></label><button type="submit">Probar ruta</button></form><div id="vf-test-result" role="status" aria-live="polite" hidden></div></section><script src="/assets/visual-flow.js" defer></script></section>';
}
// Route shared by the platform administrator and tenant owners after session/grant verification.
export async function flowRequest({req,res,bot,csrf,actor,editable,readForm,load,write,studio,context,html,page}){
 const json=(status,value)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(value));return true};
 if(req.method==='GET'){
  const state=await load(bot);if(!state){html(res,404,page('Flujos','Bot no disponible.'));return true}
  html(res,200,page('Constructor de flujos',flowEditorView(state,csrf,editable,!!studio?.view?.().enabled&&!!studio?.view?.().hasKey&&typeof studio?.designFlow==='function')));return true;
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
  if(form.get('action')==='design'){
   if(!studio?.view?.().enabled||!studio?.view?.().hasKey||typeof studio?.designFlow!=='function')return json(503,{message:'El proveedor de IA central no está disponible.'});
   const input=flowDesignInput(form),reference=input.includeContext?await context(bot):{};
   if(input.includeContext&&!reference)return json(404,{message:'Bot no disponible.'});
   const graph=await studio.designFlow(bot,input,reference);
   return json(200,{graph:normalizeFlow(graph,{publish:true})});
  }
  const result=await write(bot,flowWriteInput(form),actor);
  return result?json(200,result):json(409,{message:'El flujo cambió en otra sesión. Copia tus cambios si los necesitas y vuelve a cargar el editor.'});
 }catch(e){
  if(['FLOW_INVALID','FLOW_DESIGN_INPUT','FLOW_DESIGN_OUTPUT'].includes(e?.code))return json(400,{message:e.message});
  if(e?.code==='FLOW_DESIGN_BUSY')return json(429,{message:'Hay otra generación en curso o alcanzaste el límite temporal de propuestas. Intenta más tarde.'});
  if(e?.code==='FLOW_DESIGN_UNAVAILABLE')return json(503,{message:'El proveedor de IA central no está disponible.'});
  if(e?.code==='AI_HTTP_429')return json(429,{message:'El proveedor de IA alcanzó su límite de solicitudes. Intenta más tarde.'});
  if(e?.code==='AI_HTTP_401'||e?.code==='AI_HTTP_403')return json(502,{message:'El proveedor rechazó las credenciales de IA. Revisa la configuración central.'});
  if(e?.name==='TimeoutError'||e?.name==='AbortError')return json(504,{message:'El proveedor tardó demasiado en responder. Prueba una descripción más corta.'});
  if(String(e?.code||'').startsWith('AI_'))return json(502,{message:'No se pudo obtener una propuesta del proveedor de IA. Revisa el modelo y la configuración central.'});

  console.warn('Visual flow operation failed',String(bot),e?.code||e?.name);
  return json(400,{message:'No se pudo completar la operación. Revisa el flujo y la conexión.'});
 }
}

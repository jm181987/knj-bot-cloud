// Estado de la IA basado en llamadas reales al gateway (sin health-check
// activo: no gasta cuota ni agrega latencia). En memoria: se pierde al
// reiniciar el proceso, y hasta la primera llamada el indicador muestra
// «sin datos». Nunca guarda la clave: solo código, modelo y origen.
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export const AI_STATUS_STALE_MS=24*60*60*1000;
let lastSuccess=null,lastError=null,listener=null;
// Oyente opcional (alerta Telegram de fallo de IA): recibe cada resultado
// real. Nunca puede romper el flujo del bot: errores se tragan acá.
export function setAiResultListener(fn){listener=typeof fn==='function'?fn:null}
export function recordAiResult({ok,code=null,model='',gateway='',bot=null,at=Date.now()}={}){
 const entry={at,ok:!!ok,code:ok?null:String(code||'AI_ERROR').slice(0,64),model:String(model||'').slice(0,200),gateway:String(gateway||'').slice(0,200),bot:bot==null?null:String(bot).slice(0,64)};
 if(ok)lastSuccess=entry;else lastError=entry;
 try{listener?.(entry)}catch{}
 return entry;
}
export function resetAiStatus(){lastSuccess=null;lastError=null}
export function aiStatus(now=Date.now()){
 const last=[lastSuccess,lastError].filter(Boolean).sort((a,b)=>b.at-a.at)[0]||null;
 const state=!last?'unknown':now-last.at>AI_STATUS_STALE_MS?'stale':last===lastSuccess?'ok':'error';
 return {state,lastSuccess,lastError,last};
}
const fmt=at=>new Date(at).toLocaleString('es-UY',{timeZone:'America/Montevideo',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false});
export function aiStatusIndicator(status=aiStatus()){
 const {state,lastSuccess:ok,lastError:err}=status;
 const meta={ok:['is-ok','IA funcionando'],error:['is-error','IA con error'],stale:['is-stale','IA sin datos recientes'],unknown:['is-unknown','IA sin datos']}[state];
 const detail=[];
 if(err)detail.push('Último error: <strong>'+esc(err.code)+'</strong> · '+esc(fmt(err.at)));
 if(ok)detail.push('Último éxito: '+esc(fmt(ok.at)));
 const ref=err&&state==='error'?err:ok||err;
 if(ref?.model)detail.push('Modelo: '+esc(ref.model)+(ref.gateway?' · '+esc(ref.gateway):''));
 if(state==='unknown')detail.push('Todavía no hubo llamadas a la IA desde que arrancó el servidor. Probala desde AI Studio.');
 return '<section class="card ai-status ai-status--'+meta[0]+'" role="status" aria-label="Estado de la IA"><div class="ai-status-head"><span class="ai-status-dot" aria-hidden="true"></span><strong>'+meta[1]+'</strong></div>'+(detail.length?'<p>'+detail.join('<br>')+'</p>':'')+'</section>';
}

// Estado de la IA basado en llamadas reales al gateway (sin health-check
// activo: no gasta cuota ni agrega latencia). En memoria: se pierde al
// reiniciar el proceso, y hasta la primera llamada el indicador muestra
// «sin datos». Nunca guarda claves: solo códigos, modelos y orígenes.
// Si la principal falla y el respaldo responde, el estado es «degraded»
// (amarillo): los bots responden, pero queda registrado el código de la
// principal y la hora para que el admin sepa que debe renovarla.
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export const AI_STATUS_STALE_MS=24*60*60*1000;
let lastSuccess=null,lastError=null,lastBackupUse=null,listener=null;
// Oyente opcional (alerta Telegram de fallo de IA): recibe cada resultado
// real. Nunca puede romper el flujo del bot: errores se tragan acá.
export function setAiResultListener(fn){listener=typeof fn==='function'?fn:null}
const cleanCode=v=>v==null?null:String(v).slice(0,64);
export function recordAiResult({ok,code=null,model='',gateway='',bot=null,at=Date.now(),viaBackup=false,primaryCode=null,backupCode=null,backupModel='',backupGateway=''}={}){
 const entry={at,ok:!!ok,code:ok?null:String(code||'AI_ERROR').slice(0,64),model:String(model||'').slice(0,200),gateway:String(gateway||'').slice(0,200),bot:bot==null?null:String(bot).slice(0,64),
  viaBackup:!!viaBackup,primaryCode:cleanCode(primaryCode),backupCode:cleanCode(backupCode),
  backupModel:String(backupModel||'').slice(0,200),backupGateway:String(backupGateway||'').slice(0,200)};
 if(ok){lastSuccess=entry;if(entry.viaBackup)lastBackupUse=entry}else lastError=entry;
 try{listener?.(entry)}catch{}
 return entry;
}
export function resetAiStatus(){lastSuccess=null;lastError=null;lastBackupUse=null}
export function aiStatus(now=Date.now()){
 const last=[lastSuccess,lastError].filter(Boolean).sort((a,b)=>b.at-a.at)[0]||null;
 const state=!last?'unknown':now-last.at>AI_STATUS_STALE_MS?'stale':last!==lastSuccess?'error':last.viaBackup?'degraded':'ok';
 return {state,lastSuccess,lastError,lastBackupUse,last};
}
const fmt=at=>new Date(at).toLocaleString('es-UY',{timeZone:'America/Montevideo',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false});
export function aiStatusIndicator(status=aiStatus()){
 const {state,lastSuccess:ok,lastError:err,lastBackupUse:backup}=status;
 const meta={ok:['is-ok','IA funcionando'],degraded:['is-degraded','IA respondiendo con respaldo'],error:['is-error','IA con error'],stale:['is-stale','IA sin datos recientes'],unknown:['is-unknown','IA sin datos']}[state];
 const detail=[];
 if(state==='degraded'&&backup)detail.push('La principal falló: <strong>'+esc(backup.primaryCode||'AI_ERROR')+'</strong> · '+esc(fmt(backup.at))+' — el respaldo respondió. Renová la clave principal en AI Studio.');
 else if(backup&&state==='ok')detail.push('Último uso del respaldo: '+esc(fmt(backup.at))+' (principal: '+esc(backup.primaryCode||'AI_ERROR')+').');
 if(err)detail.push('Último error: <strong>'+esc(err.code)+'</strong>'+(err.backupCode?' · respaldo: <strong>'+esc(err.backupCode)+'</strong>':'')+' · '+esc(fmt(err.at)));
 if(ok)detail.push('Último éxito: '+esc(fmt(ok.at))+(ok.viaBackup?' (con respaldo)':''));
 const ref=err&&state==='error'?err:ok||err;
 if(ref?.model)detail.push('Modelo: '+esc(ref.model)+(ref.gateway?' · '+esc(ref.gateway):'')+(ref.backupModel?' · respaldo: '+esc(ref.backupModel)+(ref.backupGateway?' · '+esc(ref.backupGateway):''):''));
 if(state==='unknown')detail.push('Todavía no hubo llamadas a la IA desde que arrancó el servidor. Probala desde AI Studio.');
 return '<section class="card ai-status ai-status--'+meta[0]+'" role="status" aria-label="Estado de la IA"><div class="ai-status-head"><span class="ai-status-dot" aria-hidden="true"></span><strong>'+meta[1]+'</strong></div>'+(detail.length?'<p>'+detail.join('<br>')+'</p>':'')+'</section>';
}

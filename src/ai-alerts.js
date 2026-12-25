import {telegramConfigured,sendUpgradeTelegram} from './plan-telegram.js';

// Alerta automática al admin cuando la IA deja de responder, por el mismo
// destino Telegram privado ya configurado (alertas de desconexión de
// WhatsApp). Respeta el toggle existente RUNTIME_TELEGRAM_ALERTS y suma uno
// propio, AI_TELEGRAM_ALERTS, ambos activados por defecto: poner cualquiera
// en 'false' apaga estas alertas. Sin canal nuevo ni clave en el mensaje.
// Con respaldo configurado hay tres estados: principal OK (silencio o
// recuperación), principal caída pero respaldo respondiendo (aviso amarillo,
// no es caída total: los bots responden, hay que renovar la principal) y
// caída total (rojo, con ambos códigos si también falló el respaldo).
export const aiTelegramEnabled=env=>String(env.AI_TELEGRAM_ALERTS??'true').trim().toLowerCase()!=='false'
 &&String(env.RUNTIME_TELEGRAM_ALERTS??'true').trim().toLowerCase()!=='false'
 &&telegramConfigured(env);
export const AI_ALERT_REMINDER_MS=60*60*1000;
const AI_ALERT_RETRY_MS=5*60*1000;
const clean=v=>String(v??'').replace(/[\r\n\x00-\x1f]/g,' ').trim().slice(0,200);
const hora=at=>new Date(at).toLocaleString('es-UY',{timeZone:'America/Montevideo',hour12:false});
const hint=code=>({'AI_HTTP_401':'La clave de IA fue rechazada: revisá/renová la API key en AI Studio.',
 'AI_HTTP_403':'El proveedor denegó el acceso: revisá la clave y los permisos en AI Studio.',
 'AI_HTTP_404':'URL o modelo no encontrado: revisá la configuración en AI Studio.',
 'AI_HTTP_429':'Límite de solicitudes o cuota del proveedor.',
 'AI_NETWORK':'No se pudo contactar el gateway de IA (red o timeout).'}[code]
 ||(code.startsWith('AI_HTTP_5')?'Error del proveedor de IA (5xx).':'Revisá el estado de la IA en el panel.'));
export function aiFailureMessage({code,backupCode,model,gateway,backupModel,backupGateway,bot,at,failures,reminder=false}){
 return ['KNJ BOT CLOUD | 🔴 IA sin responder'+(reminder?' (sigue fallando)':''),
  ...(backupCode?['Código principal: '+clean(code),'Código respaldo: '+clean(backupCode)]:['Código: '+clean(code)]),
  ...(bot?['Bot afectado: #'+clean(bot)]:[]),
  ...(model?['Modelo: '+clean(model)+(gateway?' · '+clean(gateway):'')]:[]),
  ...(backupCode&&backupModel?['Respaldo: '+clean(backupModel)+(backupGateway?' · '+clean(backupGateway):'')]:[]),
  ...(failures>1?['Fallos consecutivos: '+failures]:[]),
  'Hora: '+hora(at)+' (Uruguay)',
  'Los bots no están generando respuestas.'+(backupCode?' También falló el respaldo.':'')+' '+hint(code)].join('\n');
}
export function aiBackupMessage({primaryCode,model,gateway,bot,at,uses,reminder=false}){
 const code=clean(primaryCode)||'AI_ERROR';
 return ['KNJ BOT CLOUD | 🟡 IA respondiendo con respaldo'+(reminder?' (la principal sigue caída)':''),
  'Código principal: '+code,
  ...(bot?['Bot afectado: #'+clean(bot)]:[]),
  ...(model?['Respaldo: '+clean(model)+(gateway?' · '+clean(gateway):'')]:[]),
  ...(uses>1?['Respuestas con respaldo: '+uses]:[]),
  'Hora: '+hora(at)+' (Uruguay)',
  'Los bots están respondiendo con la clave de respaldo. '+hint(code)].join('\n');
}
export function aiRecoveryMessage({model,gateway,at,failures,wasBackup=false}){
 return ['KNJ BOT CLOUD | 🟢 IA recuperada',
  ...(model?['Modelo: '+clean(model)+(gateway?' · '+clean(gateway):'')]:[]),
  ...(failures>1?[(wasBackup?'Respuestas con respaldo: ':'Fallos durante la caída: ')+failures]:[]),
  'Hora: '+hora(at)+' (Uruguay)',
  wasBackup?'La clave principal volvió a responder; ya no se usa el respaldo.':'La IA volvió a responder.'].join('\n');
}
// Anti-spam: alerta al cambiar de estado (caída, respaldo en uso, cambio de
// código) y como máximo un recordatorio cada reminderMs mientras el estado
// siga igual. El envío nunca bloquea ni rompe el flujo del bot: corre en su
// propia cola y cualquier fallo de Telegram solo se loguea (con reintento
// acotado en el próximo evento, no en bucle).
export function createAiTelegramAlerter({env=process.env,send=sendUpgradeTelegram,warn=console.warn,reminderMs=AI_ALERT_REMINDER_MS}={}){
 if(!aiTelegramEnabled(env))return ()=>{};
 let alertedKey=null,lastAlertAt=0,lastAttemptAt=0,lastAttemptKey=null,failures=0,backupUses=0,tail=Promise.resolve();
 const enqueue=(text,onSent)=>{
  tail=tail.then(async()=>{
   try{await send(env,text);onSent?.()}
   catch{warn('AI failure Telegram notification failed')}
  }).catch(()=>{});
  return tail;
 };
 return result=>{
  const at=result?.at??Date.now();
  if(result?.ok&&!result?.viaBackup){
   const wasAlerted=alertedKey!==null,wasBackup=alertedKey?.startsWith('backup:')??false,count=wasBackup?backupUses:failures;
   alertedKey=null;lastAlertAt=0;lastAttemptAt=0;lastAttemptKey=null;failures=0;backupUses=0;
   if(wasAlerted)return enqueue(aiRecoveryMessage({...result,at,failures:count,wasBackup}));
   return;
  }
  const viaBackup=!!result?.ok;
  const code=clean(viaBackup?result?.primaryCode:result?.code)||'AI_ERROR';
  const backupCode=viaBackup?null:clean(result?.backupCode)||null;
  const key=(viaBackup?'backup:':'down:')+code+(backupCode?'+'+backupCode:'');
  if(viaBackup){backupUses++;failures=0}else{failures++;backupUses=0}
  const reminder=alertedKey===key&&at-lastAlertAt>=reminderMs;
  if(alertedKey===key&&!reminder)return;
  // Si Telegram falló hace poco para este mismo estado, no martillar:
  // reintentar en el próximo evento pasados unos minutos. Un cambio de
  // estado o de código avisa ya.
  if(lastAttemptKey===key&&lastAttemptAt>lastAlertAt&&at-lastAttemptAt<AI_ALERT_RETRY_MS)return;
  lastAttemptAt=at;lastAttemptKey=key;
  const text=viaBackup
   ?aiBackupMessage({...result,primaryCode:code,at,uses:backupUses,reminder})
   :aiFailureMessage({...result,code,backupCode,at,failures,reminder});
  return enqueue(text,()=>{alertedKey=key;lastAlertAt=at});
 };
}

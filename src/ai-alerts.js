import {telegramConfigured,sendUpgradeTelegram} from './plan-telegram.js';

// Alerta automática al admin cuando la IA deja de responder, por el mismo
// destino Telegram privado ya configurado (alertas de desconexión de
// WhatsApp). Respeta el toggle existente RUNTIME_TELEGRAM_ALERTS y suma uno
// propio, AI_TELEGRAM_ALERTS, ambos activados por defecto: poner cualquiera
// en 'false' apaga estas alertas. Sin canal nuevo ni clave en el mensaje.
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
export function aiFailureMessage({code,model,gateway,bot,at,failures,reminder=false}){
 return ['KNJ BOT CLOUD | 🔴 IA sin responder'+(reminder?' (sigue fallando)':''),
  'Código: '+clean(code),
  ...(bot?['Bot afectado: #'+clean(bot)]:[]),
  ...(model?['Modelo: '+clean(model)+(gateway?' · '+clean(gateway):'')]:[]),
  ...(failures>1?['Fallos consecutivos: '+failures]:[]),
  'Hora: '+hora(at)+' (Uruguay)',
  'Los bots no están generando respuestas. '+hint(code)].join('\n');
}
export function aiRecoveryMessage({model,gateway,at,failures}){
 return ['KNJ BOT CLOUD | 🟢 IA recuperada',
  ...(model?['Modelo: '+clean(model)+(gateway?' · '+clean(gateway):'')]:[]),
  ...(failures>1?['Fallos durante la caída: '+failures]:[]),
  'Hora: '+hora(at)+' (Uruguay)',
  'La IA volvió a responder.'].join('\n');
}
// Anti-spam: alerta al pasar a error, de nuevo si cambia el código, y como
// máximo un recordatorio cada reminderMs mientras siga fallando igual. El
// envío nunca bloquea ni rompe el flujo del bot: corre en su propia cola y
// cualquier fallo de Telegram solo se loguea (con reintento acotado en el
// próximo fallo, no en bucle).
export function createAiTelegramAlerter({env=process.env,send=sendUpgradeTelegram,warn=console.warn,reminderMs=AI_ALERT_REMINDER_MS}={}){
 if(!aiTelegramEnabled(env))return ()=>{};
 let alertedCode=null,lastAlertAt=0,lastAttemptAt=0,failures=0,tail=Promise.resolve();
 const enqueue=(text,onSent)=>{
  tail=tail.then(async()=>{
   try{await send(env,text);onSent?.()}
   catch{warn('AI failure Telegram notification failed')}
  }).catch(()=>{});
  return tail;
 };
 return result=>{
  const at=result?.at??Date.now();
  if(result?.ok){
   const wasAlerted=alertedCode!==null,count=failures;
   alertedCode=null;lastAlertAt=0;lastAttemptAt=0;failures=0;
   if(wasAlerted)return enqueue(aiRecoveryMessage({...result,at,failures:count}));
   return;
  }
  const code=clean(result?.code)||'AI_ERROR';
  failures++;
  const changed=alertedCode!==null&&alertedCode!==code;
  const first=alertedCode===null;
  const reminder=!first&&!changed&&at-lastAlertAt>=reminderMs;
  if(!first&&!changed&&!reminder)return;
  // Si Telegram falló hace poco, no martillar: reintentar en el próximo
  // fallo pasados unos minutos (o ya, si cambió el código).
  if(!changed&&lastAttemptAt&&at-lastAttemptAt<AI_ALERT_RETRY_MS&&at-lastAlertAt>=reminderMs)return;
  lastAttemptAt=at;
  return enqueue(aiFailureMessage({...result,code,at,failures,reminder}),
   ()=>{alertedCode=code;lastAlertAt=at});
 };
}

import {telegramConfigured,sendUpgradeTelegram} from './plan-telegram.js';

// Use the existing private, server-configured Telegram destination.
export const runtimeTelegramEnabled=env=>String(env.RUNTIME_TELEGRAM_ALERTS??'true').trim().toLowerCase()!=='false'&&telegramConfigured(env);

const labels={
 disconnected:['🔴 WhatsApp desconectado','El servicio intentará reconectar automáticamente.'],
 logged_out:['🔴 WhatsApp desvinculado','Se requiere volver a vincular el bot mediante un nuevo QR.'],
 error:['🔴 Error de conexión de WhatsApp','Revisa el estado y las credenciales del bot en el panel.'],
 connected:['🟢 WhatsApp reconectado','El bot vuelve a estar conectado.']
};
const clean=v=>String(v??'').replace(/[\r\n\x00-\x1f]/g,' ').trim().slice(0,160);
export function runtimeTelegramMessage({id,name,company_name,status,code},now=new Date()){
 const [title,action]=labels[status];
 const number=Number(code);
 return ['KNJ BOT CLOUD | '+title,'Bot: '+(clean(name)||'Bot')+' (#'+clean(id)+')',...(company_name?['Empresa: '+clean(company_name)]:[]),...(status!=='connected'&&Number.isInteger(number)&&number>0?['Código Baileys: '+number]:[]),'Hora: '+now.toLocaleString('es-UY',{timeZone:'America/Montevideo',hour12:false})+' (Uruguay)',action].join('\n');
}

// At most one alert for an uninterrupted outage, plus escalation if the
// session is revoked and one recovery. Network calls never run in the socket
// event or reconciliation path. Failed deliveries are logged without secrets.
export function createRuntimeTelegram({env=process.env,send=sendUpgradeTelegram,now=()=>new Date(),warn=console.warn}={}){
 if(!runtimeTelegramEnabled(env))return ()=>{};
 const outages=new Map();
 const enqueue=(state,event)=>{
  const observedAt=now();
  state.tail=state.tail.then(async()=>{
   if(event.status==='connected'&&!state.delivered)return;
   try{await send(env,runtimeTelegramMessage(event,observedAt));if(event.status!=='connected')state.delivered=true}
   catch{warn('Runtime Telegram notification failed',clean(event.id),event.status)}
   finally{if(event.status==='connected')state.delivered=false}
  }).catch(()=>{});
  return state.tail;
 };
 return event=>{
  if(!Object.hasOwn(labels,event.status))return;
  const id=String(event.id),existing=outages.get(id);
  if(event.status==='connected'){
   if(!existing||existing.status==='connected')return;
   existing.status='connected';const tail=enqueue(existing,event);
   void tail.then(()=>{if(existing.status==='connected'&&existing.tail===tail&&outages.get(id)===existing)outages.delete(id)});return tail;
  }
  if(existing){
   if(existing.status===event.status||(existing.status!=='connected'&&event.status==='disconnected'))return;
   existing.status=event.status;return enqueue(existing,event);
  }
  const state={status:event.status,delivered:false,tail:Promise.resolve()};
  // The normal runtime is bounded; also cap historical disconnected entries.
  if(outages.size>=1000)outages.delete(outages.keys().next().value);
  outages.set(id,state);return enqueue(state,event);
 };
}

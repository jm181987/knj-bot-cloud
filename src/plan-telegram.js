import {sleep} from './rate-guard.js';
function clean(v){return String(v??'').trim().replace(/^(["'])(.*)\1$/,'$2').trim()}
export function telegramConfig(env){const token=clean(env.PLAN_TELEGRAM_TOKEN),chat=clean(env.PLAN_TELEGRAM_CHAT_ID);const tokenStatus=!token?'missing':/^\d+:[A-Za-z0-9_-]{20,}$/.test(token)?'valid':'invalid',chatStatus=!chat?'missing':/^-?\d{1,20}$/.test(chat)?'valid':'invalid';return {token,chat,tokenStatus,chatStatus,configured:tokenStatus==='valid'&&chatStatus==='valid'}}
export function telegramConfigured(env){return telegramConfig(env).configured}
export function upgradeMessage({row,usage,email}){return ['KNJ BOT CLOUD | Solicitud de ampliación','Empresa: '+row.company_name,'Bot: '+row.name+' (#'+row.bot_id+')','Usuario solicitante: '+email,'Rol: '+row.role,'Plan: '+row.plan,'Período: '+usage.period,'Consumo: '+usage.used+' / '+usage.limit+' respuestas ('+usage.percent+'%)','Disponibles: '+usage.remaining,'Consumo incluye pruebas y solicitudes reservadas.','Acción: revisar y ampliar cuota desde Superadministración.'].join('\n')}
// All alerts go to ONE configured chat, and Telegram allows roughly
// 1 message/second to the same chat (30/s overall per bot). Per-bot
// dedupe in runtime-telegram does not help when many bots disconnect at
// once (deploy, network cut): 100 bots would fire 100 sendMessage calls
// instantly and collect 429s. Every send through here is therefore
// serialized process-wide with >=1.1s spacing to the chat, a bounded
// queue (excess alerts are dropped, never piled up), and a 429 is retried
// exactly once after Telegram's own parameters.retry_after: a 429 means
// the message was rejected, not delivered, so that single retry cannot
// duplicate it. Network/timeout failures are NOT retried (delivery is
// unknown; a retry could duplicate the alert).
export const telegramSendLimits=Object.freeze({minIntervalMs:1100,maxQueue:100,maxRetryAfterMs:65000});
let telegramTail=Promise.resolve(),telegramQueued=0,telegramLastAt=0,telegramCooldownUntil=0;
export async function sendUpgradeTelegram(env,text,request=fetch,{now=Date.now,wait=sleep,minIntervalMs=telegramSendLimits.minIntervalMs}={}){
 const config=telegramConfig(env);if(!config.configured)throw Error('telegram_unconfigured');
 if(telegramQueued>=telegramSendLimits.maxQueue)throw Error('telegram_queue_full');
 telegramQueued++;
 const run=async()=>{
  try{
   for(let attempt=0;;attempt++){
    const spacing=Math.max(telegramLastAt+minIntervalMs,telegramCooldownUntil)-now();
    if(spacing>0)await wait(spacing);
    telegramLastAt=now();
    let response,result;
    try{
      response=await request('https://api.telegram.org/bot'+config.token+'/sendMessage',{method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),headers:{'Content-Type':'application/json'},body:JSON.stringify({chat_id:config.chat,text})});
      result=await response.json().catch(()=>null);
    }catch{throw Error('telegram_failed')}
    if(response.ok&&result?.ok===true)return;
    const retryAfter=Number(result?.parameters?.retry_after);
    if(response.status===429&&Number.isFinite(retryAfter)&&retryAfter>0){
      telegramCooldownUntil=now()+Math.min(retryAfter*1000,telegramSendLimits.maxRetryAfterMs);
      if(attempt===0)continue; // rejected, not delivered: one safe retry
    }
    throw Error('telegram_failed');
   }
  }finally{telegramQueued--}
 };
 const task=telegramTail.then(run,run);
 telegramTail=task.catch(()=>{});
 return task;
}

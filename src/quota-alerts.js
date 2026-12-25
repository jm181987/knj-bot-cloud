import {telegramConfigured,sendUpgradeTelegram} from './plan-telegram.js';

// Alerta de cuota de uso por cliente SOLO para el admin (Jorge), por el
// mismo destino Telegram privado ya configurado (desconexión de WhatsApp,
// fallo de IA, solicitudes de ampliación). Nunca se envía nada al cliente
// ni al dueño de la empresa por WhatsApp ni otro canal: este módulo solo
// conoce el Telegram de admin.
// Avisa una sola vez por umbral (80% y 100%) por bot, período mensual y
// cuota vigente: la clave (bot, período, cuota, umbral) hace que un nuevo
// mes resetee solo y que subir el límite vuelva a avisar al recruzarlo.
// Respeta RUNTIME_TELEGRAM_ALERTS y suma QUOTA_TELEGRAM_ALERTS, ambos
// activados por defecto: poner cualquiera en 'false' apaga estas alertas.
export const quotaTelegramEnabled=env=>String(env.QUOTA_TELEGRAM_ALERTS??'true').trim().toLowerCase()!=='false'
 &&String(env.RUNTIME_TELEGRAM_ALERTS??'true').trim().toLowerCase()!=='false'
 &&telegramConfigured(env);
export const QUOTA_THRESHOLDS=[80,100];
// Un bot con reply_limit=0 no es ilimitado en esta plataforma: ya tiene las
// respuestas automáticas pausadas (runtimeReserve exige reply_limit>0), así
// que no se avisa. Sin límite positivo no hay umbral que cruzar.
export function quotaThresholdsCrossed(used,limit){
 const u=Number(used),l=Number(limit);
 if(!Number.isFinite(u)||!Number.isFinite(l)||l<=0||u<=0)return [];
 return QUOTA_THRESHOLDS.filter(t=>u*100>=t*l);
}
const clean=v=>String(v??'').replace(/[\r\n\x00-\x1f]/g,' ').trim().slice(0,200);
const num=v=>Number(v||0).toLocaleString('es-UY');
const hora=at=>new Date(at).toLocaleString('es-UY',{timeZone:'America/Montevideo',hour12:false});
export function quotaAlertMessage({threshold,company,bot,botId,used,limit,period,at}){
 const percent=limit>0?Math.min(100,Math.floor(used*100/limit)):100;
 const remaining=Math.max(0,limit-used);
 if(threshold>=100)return ['KNJ BOT CLOUD | 🔴 Cuota mensual agotada (100%)',
  'Empresa: '+clean(company||'—'),
  'Bot: '+clean(bot||'Bot')+' (#'+clean(botId)+')',
  'Uso: '+num(used)+' / '+num(limit)+' respuestas ('+percent+'%) · Período '+clean(period),
  'Hora: '+hora(at)+' (Uruguay)',
  'Las respuestas automáticas de este bot quedan pausadas hasta el próximo período o hasta ampliar la cuota. La recepción y la atención manual siguen disponibles si el bot está conectado y la suscripción activa.'].join('\n');
 return ['KNJ BOT CLOUD | 🟡 Cuota mensual al 80%',
  'Empresa: '+clean(company||'—'),
  'Bot: '+clean(bot||'Bot')+' (#'+clean(botId)+')',
  'Uso: '+num(used)+' / '+num(limit)+' respuestas ('+percent+'%) · Período '+clean(period),
  'Quedan: '+num(remaining)+' respuestas automáticas este período.',
  'Hora: '+hora(at)+' (Uruguay)',
  'Al llegar al 100% las respuestas automáticas se pausan. Revisá si conviene ampliar la cuota.'].join('\n');
}
// Persistencia del aviso (patrón init* + claim/finish de
// knj_plan_upgrade_requests): claim atómico antes de enviar, reintento de
// un envío fallido pasados 30 s y de uno trabado en 'sending' pasados
// 2 min, siempre disparado por un evento nuevo de uso (sin bucles).
export function createQuotaAlertStore(pool){
 return {
  async initQuotaAlerts(){
   await pool.query("CREATE TABLE IF NOT EXISTS public.knj_quota_alerts (bot_id bigint REFERENCES public.knj_managed_bots(id),period text NOT NULL,quota integer NOT NULL,threshold integer NOT NULL,used integer NOT NULL,status text NOT NULL,updated_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(bot_id,period,quota,threshold))");
  },
  async claimQuotaAlert(botId,period,quota,threshold,used){
   return (await pool.query("INSERT INTO public.knj_quota_alerts(bot_id,period,quota,threshold,used,status) VALUES($1,$2,$3,$4,$5,'sending') ON CONFLICT(bot_id,period,quota,threshold) DO UPDATE SET used=excluded.used,status='sending',updated_at=now() WHERE (knj_quota_alerts.status='failed' AND knj_quota_alerts.updated_at<now()-interval '30 seconds') OR (knj_quota_alerts.status='sending' AND knj_quota_alerts.updated_at<now()-interval '2 minutes') RETURNING bot_id",[botId,period,quota,threshold,used])).rowCount>0;
  },
  async finishQuotaAlert(botId,period,quota,threshold,status){
   await pool.query("UPDATE public.knj_quota_alerts SET status=$5,updated_at=now() WHERE bot_id=$1 AND period=$2 AND quota=$3 AND threshold=$4 AND status='sending'",[botId,period,quota,threshold,status]);
  },
  // Estado actual para el chequeo tras una reserva rechazada (cuota ya
  // agotada o límite bajado por debajo del uso): sin esto el 100% nunca
  // avisaría porque ya no hay reservas exitosas que lo disparen.
  async quotaUsage(botId){
   return (await pool.query("SELECT b.name AS bot,c.name AS company,b.reply_limit AS \"limit\",coalesce(u.replies,0) AS used,to_char(now() AT TIME ZONE 'UTC','YYYY-MM') AS period FROM public.knj_managed_bots b JOIN public.knj_companies c ON c.id=b.company_id LEFT JOIN public.knj_runtime_usage u ON u.bot_id=b.id AND u.period=to_char(now() AT TIME ZONE 'UTC','YYYY-MM') WHERE b.id=$1 AND b.local_runtime AND b.deleted_at IS NULL AND c.deleted_at IS NULL",[botId])).rows[0]||null;
  }
 };
}
// Chequeo fire-and-forget: se llama sin await desde el camino de reserva,
// corre en su propia cola y cualquier fallo (Telegram o base) solo se
// loguea; nunca agrega latencia ni rompe la respuesta al cliente.
// check(state) con state conocido tras reserva exitosa; checkUnknown(botId)
// tras reserva rechazada, con throttle en memoria para no consultar la
// base en cada mensaje de un bot ya agotado.
export function createQuotaAlerter({env=process.env,send=sendUpgradeTelegram,store,warn=console.warn,unknownThrottleMs=10*60*1000}={}){
 if(!store||!quotaTelegramEnabled(env))return {check:()=>{},checkUnknown:()=>{}};
 let tail=Promise.resolve();
 const lastUnknown=new Map();
 const enqueue=job=>{tail=tail.then(job).catch(()=>{});return tail};
 async function run(state){
  const used=Number(state?.used),limit=Number(state?.limit);
  const thresholds=quotaThresholdsCrossed(used,limit);
  if(!thresholds.length||!state?.period)return;
  for(const threshold of thresholds){
   let claimed=false;
   try{claimed=await store.claimQuotaAlert(state.botId,state.period,limit,threshold,used)}catch{warn('Quota alert claim failed');return}
   if(!claimed)continue;
   try{
    await send(env,quotaAlertMessage({...state,used,limit,threshold,at:state.at??Date.now()}));
    await store.finishQuotaAlert(state.botId,state.period,limit,threshold,'sent').catch(()=>{});
   }catch{
    warn('Quota Telegram notification failed');
    await store.finishQuotaAlert(state.botId,state.period,limit,threshold,'failed').catch(()=>{});
   }
  }
 }
 return {
  check(state){if(quotaThresholdsCrossed(state?.used,state?.limit).length)enqueue(()=>run(state))},
  checkUnknown(botId,at=Date.now()){
   const last=lastUnknown.get(String(botId))||0;
   if(at-last<unknownThrottleMs)return;
   lastUnknown.set(String(botId),at);
   enqueue(async()=>{
    let state=null;
    try{state=await store.quotaUsage(botId)}catch{warn('Quota usage lookup failed');return}
    if(state)await run({botId,company:state.company,bot:state.bot,used:state.used,limit:state.limit,period:state.period,at});
   });
  }
 };
}

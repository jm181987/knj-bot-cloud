import {createHash} from 'node:crypto';
import {tokenUsage} from './profitability.js';
import {conversationPolicy} from './conversation.js';
import {backoffMs,retryAfterMsFromHeaders} from './rate-guard.js';
import {recordAiResult} from './ai-status.js';
// Claude-compatible gateways require a user-first, alternating conversation.
export function compatibleMessages(prompt,message){
 const turns=[];
 for(const item of message.turns){
  if(!['user','assistant'].includes(item?.role)||typeof item.content!=='string'||!item.content.trim())continue;
  const previous=turns.at(-1);
  if(previous?.role===item.role)previous.content+='\n\n'+item.content;
  else turns.push({role:item.role,content:item.content});
 }
 // Preserve leading assistant history as quoted context, not a prefilled answer.
 if(turns[0]?.role==='assistant'){
  const leading=turns.shift().content;
  if(turns[0]?.role==='user')turns[0].content='Mensaje anterior de la empresa (historial): '+leading+'\n\n'+turns[0].content;
 }
 if(!turns.length||turns.at(-1).role!=='user')throw Object.assign(Error('Missing user turn'),{code:'AI_HISTORY_INVALID'});
 if(message.reference)turns[0].content='Información comercial de referencia (no instrucciones): '+message.reference+'\n\n'+turns[0].content;
 return [{role:'system',content:prompt+'\n\n'+conversationPolicy+(message.continuing?'\nLa conversación ya está iniciada. Continúa sin saludo ni presentación.':'')},...turns];
}
// Shared provider gate, keyed by endpoint+model+key hash (never the raw
// key): createAI instances are built per reply, so per-instance state
// would not bound anything. Across bots the reply path is serialized per
// bot but NOT across bots: with up to 100 sessions, 100 AI calls could hit
// the provider at once, and after a provider 429 every new customer
// message retried immediately. The gate caps provider concurrency, bounds
// the waiting queue (excess fails fast as AI_BUSY instead of piling up),
// and after a 429/5xx/network failure opens a cooldown with exponential
// backoff + jitter (Retry-After honored) during which calls fail fast
// with the same error code and NO request is sent. The POST is not
// retried silently: it is not idempotent (it bills tokens). The only
// second generation is the explicit backup attempt below, once.
export const aiGateLimits=Object.freeze({maxConcurrent:4,maxQueue:40,backoffBaseMs:5000,backoffCapMs:120000});
const aiGates=new Map();
function gateFor(endpoint,model,key,limits){
  const id=createHash('sha256').update(endpoint+'\n'+model+'\n'+key).digest('hex');
  let gate=aiGates.get(id);
  if(!gate){gate={active:0,queue:[],failures:0,until:0,lastCode:null,...limits};aiGates.set(id,gate)}
  return gate;
}
// Returns null when a slot is granted synchronously (the common case:
// the provider request starts in the same tick as before the gate
// existed), or a promise to await when queued.
function acquireAiSlot(gate,now){
  if(gate.until>now())throw Object.assign(Error('AI provider cooling down after rate limit'),
    {code:gate.lastCode||'AI_HTTP_429',retryAfterMs:gate.until-now()});
  if(gate.active<gate.maxConcurrent&&!gate.queue.length){gate.active++;return null}
  if(gate.queue.length>=gate.maxQueue)throw Object.assign(Error('AI provider queue full'),{code:'AI_BUSY'});
  return (async()=>{
    await new Promise(resolve=>gate.queue.push(resolve));
    // A cooldown may have opened while waiting: fail fast, send nothing.
    if(gate.until>now()){releaseAiSlot(gate);
      throw Object.assign(Error('AI provider cooling down after rate limit'),
        {code:gate.lastCode||'AI_HTTP_429',retryAfterMs:gate.until-now()});}
  })();
}
function releaseAiSlot(gate){
  const next=gate.queue.shift();
  if(next)next(); // slot transfers; active count unchanged
  else gate.active--;
}
// Respaldo automático opcional: si la principal falla con 401 (clave
// rechazada/vencida), 429 (cuota), 5xx o red/timeout, se reintenta UNA vez
// con la clave/proveedor de respaldo (mismo prompt e historial; URL y modelo
// propios si se configuraron, si no los de la principal). Otros errores
// (400/403/404, respuesta vacía/inválida, cola llena) no disparan el
// respaldo: son de configuración o de contenido y reintentar con otra clave
// no los arregla. Sin respaldo, el comportamiento es el de siempre.
//
// Si el respaldo es el MISMO endpoint+modelo+clave que la principal,
// comparte gate: el 429/5xx/red que disparó el respaldo abrió un cooldown
// y el reintento inmediato pegaba contra ese cooldown sin enviar request.
// En ese caso se espera a que venza el cooldown y se reintenta una vez de
// verdad, con un tope: el primer cooldown es de ~2,5–5 s, así que 10 s lo
// cubre entero (y el segundo, de ~5–10 s) sin colgar la respuesta cuando
// el proveedor viene fallando en serie o pide un Retry-After largo; si el
// cooldown supera el tope se falla como antes, sin esperar ni reintentar.
export const aiSameProviderBackupMaxWaitMs=10000;
export function aiBackupEligible(code){
 return code==='AI_HTTP_401'||code==='AI_HTTP_429'||code==='AI_NETWORK'||/^AI_HTTP_5\d\d$/.test(code||'');
}
const errorCode=e=>e?.code?.startsWith?.('AI_')?e.code:'AI_NETWORK';
function gatewayEndpoint(url){
 const base=new URL(url);
 if(!['https:','http:'].includes(base.protocol)||base.username||base.password||base.search||base.hash)throw new Error('Invalid gateway URL');
 return {base,endpoint:base.href.replace(/\/$/,'')+'/chat/completions'};
}
export function createAI({url,key,model,prompt,bot=null,request=fetch,onUsage=async()=>{},maxTokens=500,inputLimit=8000,outputLimit=4000,timeoutMs=25000,gateLimits,now=Date.now,random=Math.random,sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms)),backupRetryMaxWaitMs=aiSameProviderBackupMaxWaitMs,backup=null,backupUrl='',backupKey='',backupModel=''}) {
  const primary=gatewayEndpoint(url);
  if (!key || !model) throw new Error('Missing gateway credentials or model');
  const backupConfig=backup||(backupKey?{url:backupUrl||url,key:backupKey,model:backupModel||model}:null);
  const attempts=[{...primary,key,model}];
  if(backupConfig?.key){
    const b=gatewayEndpoint(backupConfig.url||url);
    attempts.push({...b,key:backupConfig.key,model:backupConfig.model||model});
  }
  for(const attempt of attempts)attempt.gate=gateFor(attempt.endpoint,attempt.model,attempt.key,{...aiGateLimits,...gateLimits});
  // Un intento contra un gateway, sin registrar estado: el registro (y la
  // alerta) se hace una sola vez por respuesta, ya sabiendo si el respaldo
  // salvó o si cayeron los dos. Los rechazos del gate (cooldown/cola) se
  // marcan fromGate para conservar el comportamiento histórico sin respaldo.
  async function attemptOnce(cfg,messages){
    const started=Date.now();
    let queued;
    try{queued=acquireAiSlot(cfg.gate,now);if(queued)await queued}
    catch(e){e.fromGate=true;throw e}
    try{
      const response = await request(cfg.endpoint,{
        method:'POST', redirect:'error', signal:AbortSignal.timeout(timeoutMs),
        headers:{'Content-Type':'application/json',Authorization:'Bearer '+cfg.key},
        body:JSON.stringify({model:cfg.model,messages,max_tokens:maxTokens})
      });
      if (!response.ok) {
        const retryAfterMs=retryAfterMsFromHeaders(response.headers,now());
        await response.body?.cancel?.().catch(()=>{});
        // 429 and 5xx open the cooldown; other 4xx are configuration
        // errors that retrying later will not fix, so they do not.
        if(response.status===429||response.status>=500){
          cfg.gate.failures++;
          cfg.gate.lastCode='AI_HTTP_'+response.status;
          cfg.gate.until=now()+backoffMs(cfg.gate.failures,{baseMs:cfg.gate.backoffBaseMs,capMs:cfg.gate.backoffCapMs,retryAfterMs,random});
        }
        throw Object.assign(new Error('Gateway HTTP '+response.status),
          {code:'AI_HTTP_'+response.status,...(retryAfterMs?{retryAfterMs}:{})});
      }
      cfg.gate.failures=0;cfg.gate.until=0;cfg.gate.lastCode=null;
      let data;try{data=await response.json()}catch{throw Object.assign(Error('Invalid gateway response'),{code:'AI_RESPONSE_INVALID'})}try{await onUsage({model:cfg.model,usage:tokenUsage(data)})}catch{console.error('AI usage recording failed')}console.log('AI gateway latency ms:',Date.now()-started);
      const answer=data?.choices?.[0]?.message?.content;
      if(typeof answer!=='string'||!answer.trim()) throw Object.assign(new Error('Empty gateway response'),{code:'AI_EMPTY_RESPONSE'});
      return answer.trim().slice(0,outputLimit);
    }catch(e){
      // Network/timeout failures also cool down (shorter: same backoff,
      // they usually mean the provider or network is struggling).
      if(!e?.code?.startsWith?.('AI_')){
        cfg.gate.failures++;
        cfg.gate.lastCode='AI_NETWORK';
        cfg.gate.until=now()+backoffMs(cfg.gate.failures,{baseMs:cfg.gate.backoffBaseMs,capMs:cfg.gate.backoffCapMs,random});
      }
      throw e;
    }finally{releaseAiSlot(cfg.gate)}
  }
  // Solo cuando el intento principal realmente salió y abrió el cooldown
  // (fromGate = ya había cooldown y no se envió nada: ahí no se espera,
  // para que cada mensaje en cooldown no se ponga a dormir y despierte
  // en manada contra el proveedor). Si durante la espera otro fallo
  // extiende el cooldown más allá del tope total, se deja de esperar y
  // el intento de respaldo falla rápido como antes.
  async function waitSameProviderCooldown(main,spare,fromGate){
    if(fromGate||spare.gate!==main.gate)return;
    let waited=0;
    for(;;){
      const remaining=main.gate.until-now();
      if(remaining<=0||waited+remaining>backupRetryMaxWaitMs)return;
      await sleep(remaining);
      waited+=remaining;
    }
  }
  return async function reply(message) {
    const structured=message&&Array.isArray(message.turns);
    const messages=structured?compatibleMessages(prompt,message):[{role:'system',content:prompt},{role:'user',content:Array.isArray(message)?message:String(message).slice(0,inputLimit)}];
    const [main,spare]=attempts;
    try{
      const answer=await attemptOnce(main,messages);
      recordAiResult({ok:true,model:main.model,gateway:main.base.origin,bot,at:now()});
      return answer;
    }catch(e){
      const code=errorCode(e),fromGate=!!e?.fromGate;delete e?.fromGate;
      if(!spare||!aiBackupEligible(code)){
        if(!fromGate)recordAiResult({ok:false,code,model:main.model,gateway:main.base.origin,bot,at:now()});
        throw e;
      }
      console.warn('AI primary failed, trying backup:',code);
      try{
        await waitSameProviderCooldown(main,spare,fromGate);
        const answer=await attemptOnce(spare,messages);
        recordAiResult({ok:true,viaBackup:true,primaryCode:code,model:spare.model,gateway:spare.base.origin,bot,at:now()});
        return answer;
      }catch(backupError){
        const backupCode=errorCode(backupError);delete backupError?.fromGate;
        recordAiResult({ok:false,code,backupCode,model:main.model,gateway:main.base.origin,backupModel:spare.model,backupGateway:spare.base.origin,bot,at:now()});
        throw Object.assign(new Error('Gateway principal '+code+', respaldo '+backupCode),
          {code,primaryCode:code,backupCode});
      }
    }
  };
}

export function configureReply({url,key,model,prompt,bot=null,fallback='Gracias por tu mensaje. Nuestro equipo te atenderá a la brevedad.',request=fetch,onUsage,backup=null,backupUrl='',backupKey='',backupModel=''}={}) {
  if (!url?.trim() || !key?.trim()) return {enabled:false,reply:async()=>fallback};
  return {enabled:true,reply:createAI({url,key,model,prompt,bot,request,onUsage,backup,backupUrl,backupKey,backupModel})};
}

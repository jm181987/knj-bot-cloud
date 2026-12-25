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
// with the same error code and NO request is sent. The POST itself is
// never retried: it is not idempotent (it bills tokens), so a timeout or
// 5xx must not silently become two generations.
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
export function createAI({url,key,model,prompt,bot=null,request=fetch,onUsage=async()=>{},maxTokens=500,inputLimit=8000,outputLimit=4000,timeoutMs=25000,gateLimits,now=Date.now,random=Math.random}) {
  const base = new URL(url);
  if (!['https:','http:'].includes(base.protocol) || base.username || base.password || base.search || base.hash) throw new Error('Invalid gateway URL');
  if (!key || !model) throw new Error('Missing gateway credentials or model');
  const endpoint = base.href.replace(/\/$/,'') + '/chat/completions';
  const gate=gateFor(endpoint,model,key,{...aiGateLimits,...gateLimits});
  return async function reply(message) {
    const started=Date.now();const structured=message&&Array.isArray(message.turns);
    const messages=structured?compatibleMessages(prompt,message):[{role:'system',content:prompt},{role:'user',content:Array.isArray(message)?message:String(message).slice(0,inputLimit)}];
    const queued=acquireAiSlot(gate,now);if(queued)await queued;
    try{
      const response = await request(endpoint,{
        method:'POST', redirect:'error', signal:AbortSignal.timeout(timeoutMs),
        headers:{'Content-Type':'application/json',Authorization:'Bearer '+key},
        body:JSON.stringify({model,messages,max_tokens:maxTokens})
      });
      if (!response.ok) {
        const retryAfterMs=retryAfterMsFromHeaders(response.headers,now());
        await response.body?.cancel?.().catch(()=>{});
        // 429 and 5xx open the cooldown; other 4xx are configuration
        // errors that retrying later will not fix, so they do not.
        if(response.status===429||response.status>=500){
          gate.failures++;
          gate.lastCode='AI_HTTP_'+response.status;
          gate.until=now()+backoffMs(gate.failures,{baseMs:gate.backoffBaseMs,capMs:gate.backoffCapMs,retryAfterMs,random});
        }
        throw Object.assign(new Error('Gateway HTTP '+response.status),
          {code:'AI_HTTP_'+response.status,...(retryAfterMs?{retryAfterMs}:{})});
      }
      gate.failures=0;gate.until=0;gate.lastCode=null;
      let data;try{data=await response.json()}catch{throw Object.assign(Error('Invalid gateway response'),{code:'AI_RESPONSE_INVALID'})}try{await onUsage({model,usage:tokenUsage(data)})}catch{console.error('AI usage recording failed')}console.log('AI gateway latency ms:',Date.now()-started);
      const answer=data?.choices?.[0]?.message?.content;
      if(typeof answer!=='string'||!answer.trim()) throw Object.assign(new Error('Empty gateway response'),{code:'AI_EMPTY_RESPONSE'});
      recordAiResult({ok:true,model,gateway:base.origin,bot,at:now()});
      return answer.trim().slice(0,outputLimit);
    }catch(e){
      // Network/timeout failures also cool down (shorter: same backoff,
      // they usually mean the provider or network is struggling).
      if(!e?.code?.startsWith?.('AI_')){
        gate.failures++;
        gate.lastCode='AI_NETWORK';
        gate.until=now()+backoffMs(gate.failures,{baseMs:gate.backoffBaseMs,capMs:gate.backoffCapMs,random});
      }
      recordAiResult({ok:false,code:e?.code?.startsWith?.('AI_')?e.code:'AI_NETWORK',model,gateway:base.origin,bot,at:now()});
      throw e;
    }finally{releaseAiSlot(gate)}
  };
}

export function configureReply({url,key,model,prompt,bot=null,fallback='Gracias por tu mensaje. Nuestro equipo te atenderá a la brevedad.',request=fetch,onUsage}={}) {
  if (!url?.trim() || !key?.trim()) return {enabled:false,reply:async()=>fallback};
  return {enabled:true,reply:createAI({url,key,model,prompt,bot,request,onUsage})};
}

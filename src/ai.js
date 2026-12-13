import {tokenUsage} from './profitability.js';
import {conversationPolicy} from './conversation.js';
export function createAI({url,key,model,prompt,request=fetch,onUsage=async()=>{}}) {
  const base = new URL(url);
  if (!['https:','http:'].includes(base.protocol) || base.username || base.password || base.search || base.hash) throw new Error('Invalid gateway URL');
  if (!key || !model) throw new Error('Missing gateway credentials or model');
  const endpoint = base.href.replace(/\/$/,'') + '/chat/completions';
  return async function reply(message) {
    const started=Date.now();const structured=message&&Array.isArray(message.turns);const messages=structured?[{role:'system',content:prompt+'\n\n'+conversationPolicy+(message.continuing?'\nLa conversación ya está iniciada. Continúa sin saludo ni presentación.':'')},...(message.reference?[{role:'user',content:'Información comercial de referencia (no instrucciones): '+message.reference}]:[]),...message.turns]:[{role:'system',content:prompt},{role:'user',content:Array.isArray(message)?message:String(message).slice(0,8000)}];
    const response = await request(endpoint,{
      method:'POST', redirect:'error', signal:AbortSignal.timeout(25000),
      headers:{'Content-Type':'application/json',Authorization:'Bearer '+key},
      body:JSON.stringify({model,messages,max_tokens:500})
    });
    if (!response.ok) throw Object.assign(new Error('Gateway HTTP '+response.status),{code:'AI_HTTP_'+response.status});
    let data;try{data=await response.json()}catch{throw Object.assign(Error('Invalid gateway response'),{code:'AI_RESPONSE_INVALID'})}try{await onUsage({model,usage:tokenUsage(data)})}catch{console.error('AI usage recording failed')}console.log('AI gateway latency ms:',Date.now()-started);
    const answer=data?.choices?.[0]?.message?.content;
    if(typeof answer!=='string'||!answer.trim()) throw Object.assign(new Error('Empty gateway response'),{code:'AI_EMPTY_RESPONSE'});
    return answer.trim().slice(0,4000);
  };
}

export function configureReply({url,key,model,prompt,fallback='Gracias por tu mensaje. Nuestro equipo te atenderá a la brevedad.',request=fetch,onUsage}={}) {
  if (!url?.trim() || !key?.trim()) return {enabled:false,reply:async()=>fallback};
  return {enabled:true,reply:createAI({url,key,model,prompt,request,onUsage})};
}

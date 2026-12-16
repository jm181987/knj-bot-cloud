import {tokenUsage} from './profitability.js';
import {conversationPolicy} from './conversation.js';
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
export function createAI({url,key,model,prompt,request=fetch,onUsage=async()=>{},maxTokens=500,inputLimit=8000,outputLimit=4000,timeoutMs=25000}) {
  const base = new URL(url);
  if (!['https:','http:'].includes(base.protocol) || base.username || base.password || base.search || base.hash) throw new Error('Invalid gateway URL');
  if (!key || !model) throw new Error('Missing gateway credentials or model');
  const endpoint = base.href.replace(/\/$/,'') + '/chat/completions';
  return async function reply(message) {
    const started=Date.now();const structured=message&&Array.isArray(message.turns);
    const messages=structured?compatibleMessages(prompt,message):[{role:'system',content:prompt},{role:'user',content:Array.isArray(message)?message:String(message).slice(0,inputLimit)}];
    const response = await request(endpoint,{
      method:'POST', redirect:'error', signal:AbortSignal.timeout(timeoutMs),
      headers:{'Content-Type':'application/json',Authorization:'Bearer '+key},
      body:JSON.stringify({model,messages,max_tokens:maxTokens})
    });
    if (!response.ok) throw Object.assign(new Error('Gateway HTTP '+response.status),{code:'AI_HTTP_'+response.status});
    let data;try{data=await response.json()}catch{throw Object.assign(Error('Invalid gateway response'),{code:'AI_RESPONSE_INVALID'})}try{await onUsage({model,usage:tokenUsage(data)})}catch{console.error('AI usage recording failed')}console.log('AI gateway latency ms:',Date.now()-started);
    const answer=data?.choices?.[0]?.message?.content;
    if(typeof answer!=='string'||!answer.trim()) throw Object.assign(new Error('Empty gateway response'),{code:'AI_EMPTY_RESPONSE'});
    return answer.trim().slice(0,outputLimit);
  };
}

export function configureReply({url,key,model,prompt,fallback='Gracias por tu mensaje. Nuestro equipo te atenderá a la brevedad.',request=fetch,onUsage}={}) {
  if (!url?.trim() || !key?.trim()) return {enabled:false,reply:async()=>fallback};
  return {enabled:true,reply:createAI({url,key,model,prompt,request,onUsage})};
}

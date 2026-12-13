import {voiceSpeed} from './voice-picker.js';
// Per-contact batching, bounded by time, message count and total characters.
export function createBatcher({delay=3000,maxWait=10000,maxItems=8,maxChars=4000,emit}){
 const pending=new Map();
 function flush(key){const b=pending.get(key);if(!b)return;pending.delete(key);clearTimeout(b.timer);emit(b.items)}
 return {push(key,item,wait=delay){if(!wait){flush(key);emit([item]);return}let b=pending.get(key);if(b&&(b.items.length>=maxItems||b.size+item.body.length>maxChars)){flush(key);b=null}if(!b){b={items:[],size:0,start:Date.now()};pending.set(key,b)}b.items.push(item);b.size+=item.body.length;clearTimeout(b.timer);b.timer=setTimeout(()=>flush(key),Math.max(0,Math.min(wait,maxWait-(Date.now()-b.start))));if(b.items.length>=maxItems)flush(key)},flush,close(){for(const key of [...pending.keys()])flush(key)}};
}
export function enhancementSettings(v={}){
 const wait=Number(v.batchSeconds??0),hours=Number(v.followupHours??24);
 if(!Number.isInteger(wait)||wait<0||wait>10||!Number.isInteger(hours)||hours<24||hours>168)throw Error('Invalid conversation settings');
 const voice=String(v.voice||'alloy');if(!/^[a-zA-Z0-9_-]{1,40}$/.test(voice))throw Error('Invalid voice');
 return {batchSeconds:wait,voiceEnabled:v.voiceEnabled===true,voiceOnlyAudio:v.voiceOnlyAudio===true,voice,voiceSpeed:voiceSpeed(v.voiceSpeed??0.85),memoryEnabled:v.memoryEnabled===true,followupEnabled:v.followupEnabled===true,followupHours:hours};
}
export function memoryReference(rows=[]){return rows.filter(r=>r.direction==='in'&&typeof r.body==='string'&&r.body.trim()).map(r=>r.body.slice(0,350)).join('\n').slice(-3000)}
export const optedOut=text=>/^(?:stop|baja|cancelar|no me (?:escribas|contactes)(?: más)?|no quiero recibir mensajes)[.!\s]*$/i.test(String(text).trim());

// Explicit, standalone authorization; never infer consent from ordinary inquiries.
export const optedIn=text=>/^(?:acepto recibir seguimientos comerciales|autorizo (?:el envío de |los )?seguimientos comerciales|sí,? acepto recibir seguimientos comerciales)[.!\s]*$/iu.test(String(text).trim());

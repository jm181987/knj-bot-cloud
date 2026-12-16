import {validDirectContact} from './wa-reactions.js';
import {waTimestamp} from './wa-edits.js';
export const revokeWindowMs=48*60*60*1000;
export function canRevoke(message,now=Date.now()){
 const sentAt=Number(message?.wa_sent_at??message?.wa_text_sent_at);
 return message?.direction==='out'&&!message.wa_revoked_at&&!!message.external_id&&Number.isSafeInteger(sentAt)&&sentAt>0&&now>=sentAt&&now-sentAt<revokeWindowMs;
}
function change(key,timestamp){
 if(!validDirectContact(key?.remoteJid)||typeof key.id!=='string'||!key.id||key.id.length>256)return null;
 return {contacts:[...new Set([key.remoteJid,key.remoteJidAlt].filter(validDirectContact))],external:key.id,direction:key.fromMe?'out':'in',timestamp:waTimestamp(timestamp)??Date.now()};
}
export function revokeFromUpdate(key,update,stubType=1){
 // Only an explicit REVOKE, never message deletion/clearing for the linked device alone.
 if(update?.messageStubType!==stubType&&update?.messageStubType!=='REVOKE')return null;
 return change(key,update.messageTimestamp);
}
export function revokeFromUpsert(message,content=message?.message,revokeType=0,stubType=1){
 const protocol=content?.protocolMessage;
 if(protocol&&(protocol.type===revokeType||protocol.type==='REVOKE')&&protocol.key?.id)return change({...message.key,id:protocol.key.id},protocol.timestampMs??message.messageTimestamp);
 if(message?.messageStubType===stubType||message?.messageStubType==='REVOKE')return change(message.key,message.messageTimestamp);
 return null;
}

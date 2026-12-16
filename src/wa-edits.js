import {validDirectContact} from './wa-reactions.js';
export const editWindowMs=15*60*1000;
export function waTimestamp(value){
 const n=Number(value);
 if(!Number.isSafeInteger(n)||n<=0)return null;
 const ms=n<100000000000?n*1000:n;
 return ms>=946684800000&&ms<=Date.now()+60000?ms:null;
}
export function plainText(message){
 if(!message||message.viewOnceMessage||message.viewOnceMessageV2||message.viewOnceMessageV2Extension||message.ephemeralMessage)return null;
 const body=message.conversation??message.extendedTextMessage?.text;
 return typeof body==='string'&&body.trim()&&body.length<=8000?body:null;
}
export function canEditText(message,now=Date.now()){
 const sentAt=Number(message?.wa_text_sent_at);
 return message?.direction==='out'&&!message.wa_revoked_at&&!message.attachment_name&&!message.interpretation&&typeof message.body==='string'&&!!message.body.trim()&&!!message.external_id&&Number.isSafeInteger(sentAt)&&sentAt>0&&now>=sentAt&&now-sentAt<editWindowMs;
}
function change(key,message,timestamp){
 if(!validDirectContact(key?.remoteJid)||typeof key.id!=='string'||!key.id||key.id.length>256)return null;
 const body=plainText(message);
 if(!body)return null;
 return {contacts:[...new Set([key.remoteJid,key.remoteJidAlt].filter(validDirectContact))],external:key.id,direction:key.fromMe?'out':'in',body,timestamp:waTimestamp(timestamp)??Date.now()};
}
export function editFromUpdate(key,update){
 const edited=update?.message?.editedMessage?.message;
 return edited?change(key,edited,update.messageTimestamp):null;
}
export function editFromUpsert(message,content=message?.message,editType=14){
 const protocol=content?.protocolMessage;
 if(protocol&&(protocol.type===editType||protocol.type==='MESSAGE_EDIT')&&protocol.editedMessage&&protocol.key?.id){
  // The envelope identifies the sender/chat; the protocol ID identifies the original.
  return change({...message.key,id:protocol.key.id},protocol.editedMessage,protocol.timestampMs??message.messageTimestamp);
 }
 const edited=message?.message?.editedMessage?.message;
 return edited?change(message.key,edited,message.messageTimestamp):null;
}

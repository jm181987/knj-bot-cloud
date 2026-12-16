import {validDirectContact} from './wa-reactions.js';

// Strip device suffixes only for comparing addresses, not for database lookup.
const address=v=>validDirectContact(v)?v.replace(/:[0-9]+@/,'@'):null;
function unwrap(value){
 let v=value;
 for(let i=0;i<4&&v;i++){
  if(v.viewOnceMessage||v.viewOnceMessageV2||v.viewOnceMessageV2Extension)return null;
  const inner=v.ephemeralMessage?.message||v.documentWithCaptionMessage?.message||v.editedMessage?.message;
  if(!inner)break;
  v=inner;
 }
 return v;
}
const kinds={imageMessage:'[Imagen]',audioMessage:'[Audio]',videoMessage:'[Video]',documentMessage:'[Documento]',stickerMessage:'[Sticker]',contactMessage:'[Contacto]',contactsArrayMessage:'[Contactos]',locationMessage:'[Ubicación]',liveLocationMessage:'[Ubicación]'};
function preview(value){
 if(value?.ephemeralMessage||value?.viewOnceMessage||value?.viewOnceMessageV2||value?.viewOnceMessageV2Extension)return 'Contenido no disponible';
 const v=unwrap(value);
 if(!v)return 'Mensaje anterior';
 if(v.imageMessage?.viewOnce||v.videoMessage?.viewOnce||v.audioMessage?.viewOnce)return 'Contenido no disponible';
 const plain=v.conversation||v.extendedTextMessage?.text;
 if(typeof plain==='string'&&plain.trim())return plain.trim().slice(0,180);
 for(const [type,label] of Object.entries(kinds)){
  const part=v[type];if(!part)continue;
  const text=part.caption||part.fileName;
  return (label+(typeof text==='string'&&text.trim()?' '+text.trim():'')).slice(0,180);
 }
 return 'Mensaje anterior';
}
export function extractQuotedReply(message){
 const key=message?.key,contact=key?.remoteJid;
 if(!validDirectContact(contact)||typeof key.id!=='string'||!key.id)return null;
 const content=unwrap(message.message);
 if(!content)return null;
 const supported=['extendedTextMessage',...Object.keys(kinds)];
 for(const type of supported){
  const part=content[type];
  if(!part||part.viewOnce)continue;
  const ctx=part.contextInfo;
  if(!ctx||typeof ctx.stanzaId!=='string'||!ctx.stanzaId||ctx.stanzaId.length>256||ctx.stanzaId===key.id)continue;
  // Never link a reference explicitly addressed to a different chat.
  if(ctx.remoteJid&&![address(contact),address(key.remoteJidAlt)].filter(Boolean).includes(address(ctx.remoteJid)))continue;
  return {external:ctx.stanzaId,preview:preview(ctx.quotedMessage)};
 }
 return null;
}

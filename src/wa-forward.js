const mediaKinds={imageMessage:'image',videoMessage:'video',audioMessage:'audio',documentMessage:'document'};
const privateContent=m=>!!(m?.protocolMessage||m?.reactionMessage||m?.editedMessage||m?.ephemeralMessage||m?.viewOnceMessage||m?.viewOnceMessageV2||m?.viewOnceMessageV2Extension||m?.messageContextInfo?.expiration);
export function forwardDescriptor(message){
 if(!message||privateContent(message))return {kind:'blocked',forwarded:false};
 let m=message;
 if(m.documentWithCaptionMessage)m=m.documentWithCaptionMessage.message;
 if(!m||privateContent(m))return {kind:'blocked',forwarded:false};
 const field=typeof m.conversation==='string'?'conversation':m.extendedTextMessage?'extendedTextMessage':Object.keys(mediaKinds).find(k=>m[k]);
 if(!field)return {kind:'blocked',forwarded:false};
 const part=m[field],context=part?.contextInfo;
 if(part?.viewOnce||context?.expiration)return {kind:'blocked',forwarded:false};
 const forwarded=!!(context?.isForwarded||Number(context?.forwardingScore)>0);
 const kind=mediaKinds[field]||'text';
 if(kind==='text'){
  const text=field==='conversation'?part:part.text;
  if(typeof text!=='string'||!text.trim())return {kind:'blocked',forwarded:false};
  return {kind,forwarded,message:{conversation:text}};
 }
 // Forward only the intended media payload; never pass the original quote, mentions or chat metadata.
 const {contextInfo,...media}=part;
 const native=!!(media.mediaKey&&(media.directPath||media.url));
 return {kind,forwarded,message:{[field]:{...media,...(context?.forwardingScore?{contextInfo:{forwardingScore:context.forwardingScore}}:{})}},native,voice:kind==='audio'&&part.ptt===true};
}
export const canOfferForward=m=>!!m&&!m.wa_revoked_at&&m.wa_forward_kind!=='blocked'&&(
 ['text','image','video','audio','document'].includes(m.wa_forward_kind)||m.attachment_available===true);
export function forwardCaption(body){
 return String(body??'').replace(/^\[(?:audio|nota de voz|documento|archivo|video|vídeo|imagen|foto|sticker)(?::[^\]\r\n]*)?\](?:[ \t]*\r?\n|[ \t]*$)/i,'').trim();
}
export const kindOfPayload=p=>p?.text!==undefined?'text':p?.image?'image':p?.video?'video':p?.audio?'audio':p?.document?'document':'blocked';

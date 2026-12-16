// Baileys reaction events identify the target in event.key and the author in reaction.key.
export const validDirectContact=v=>typeof v==='string'&&/^[0-9]{1,30}(:[0-9]{1,10})?@(s\.whatsapp\.net|lid)$/.test(v);

export function reactionTimestamp(value,fallback=Date.now()){
 const n=Number(value);
 return Number.isSafeInteger(n)&&n>0?n:fallback;
}

export function reactionChange(target,reaction,author=reaction?.key){
 if(!target||!reaction||!author||!validDirectContact(target.remoteJid)||!validDirectContact(author.remoteJid)||typeof target.id!=='string'||!target.id||target.id.length>256)return null;
 const text=reaction.text??'';
 if(typeof text!=='string'||text.length>64)return null;
 const contacts=[...new Set([target.remoteJid,target.remoteJidAlt,author.remoteJid,author.remoteJidAlt].filter(validDirectContact))];
 return {contacts,external:target.id,direction:target.fromMe?'out':'in',own:!!author.fromMe,emoji:text,timestamp:reactionTimestamp(reaction.senderTimestampMs)};
}

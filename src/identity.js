export function canonicalJid(value){if(typeof value!=='string')return null;const s=value.trim();if(/^\d+$/.test(s))return s+'@s.whatsapp.net';const m=s.match(/^(\d+)(?::\d+)?@(s\.whatsapp\.net|c\.us|lid)$/);return m?m[1]+'@'+(m[2]==='c.us'?'s.whatsapp.net':m[2]):null}
export function pairFrom(...values){const ids=values.map(canonicalJid).filter(Boolean),pn=ids.find(x=>x.endsWith('@s.whatsapp.net')),lid=ids.find(x=>x.endsWith('@lid'));return pn&&lid?{pn,lid}:null}
export function cleanName(v){return typeof v==='string'?v.replace(/[\u0000-\u001f\u007f]/g,'').trim().slice(0,160):''}
export function contactRecord(c){const pair=pairFrom(c?.id,c?.lid,c?.phoneNumber),contact=pair?.pn||canonicalJid(c?.id)||canonicalJid(c?.phoneNumber)||canonicalJid(c?.lid);if(!contact)return null;return {contact,pair,savedName:cleanName(c.name),pushName:cleanName(c.notify||c.pushName),verifiedName:cleanName(c.verifiedName)}}
// Baileys may address a direct chat by LID (@lid) and carry the real phone
// JID in remoteJidAlt (newer keys) or senderPn/participantAlt (some forks).
// The internal chat key stays remoteJid (additive change); this only resolves
// the phone/lid pair for API/webhook projection and alias persistence.
// senderPn/participant describe the sender, so they are only trusted for
// incoming messages; remoteJidAlt is the counterpart in both directions.
export function messageIdentity(key={}){
 const values=[key.remoteJid,key.remoteJidAlt];
 if(!key.fromMe)values.push(key.senderPn,key.senderLid,key.participant,key.participantAlt);
 const ids=[...new Set(values.map(canonicalJid).filter(Boolean))];
 const jid=ids.find(x=>x.endsWith('@s.whatsapp.net'))||null;
 const lid=ids.find(x=>x.endsWith('@lid'))||null;
 return {contact:canonicalJid(key.remoteJid),phone:jid?jid.split('@')[0]:null,jid,lid,pair:jid&&lid?{pn:jid,lid}:null};
}
// Projection fields for one stored contact plus any known alias counterpart.
// phone is null when only an unresolved LID is known: LID digits are NOT a
// dialable phone number and must never be presented as one.
export function contactIdentityFields(contact,aliasPn=null,aliasLid=null){
 const own=canonicalJid(contact);
 const jid=(own?.endsWith('@s.whatsapp.net')?own:null)||canonicalJid(aliasPn);
 const lid=(own?.endsWith('@lid')?own:null)||canonicalJid(aliasLid);
 const phone=jid&&jid.endsWith('@s.whatsapp.net')?jid.split('@')[0]:null;
 return {contact:phone||(own?own.split('@')[0]:String(contact??'')),phone,jid:jid?.endsWith('@s.whatsapp.net')?jid:null,lid:lid?.endsWith('@lid')?lid:null};
}

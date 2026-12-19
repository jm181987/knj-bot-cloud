import {validContact} from './customer-inbox.js';
import {messageIdentity,canonicalJid} from './identity.js';
export function cleanName(value){if(typeof value!=='string')return '';const name=value.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g,'').trim().slice(0,120);return !name||/^\+?[\d\s().-]+$/.test(name)||validContact(name)?'':name}
// Names are stored under every known identity (LID and phone JID) so panel,
// API history and webhooks find them whichever key a chat was stored with.
function nameEntries(contacts,pairs){
 const unique=[...new Set(contacts.filter(c=>validContact(c)))];
 return unique.flatMap(contact=>pairs.map(([source,value])=>({contact,source,name:cleanName(value)})).filter(x=>x.name));
}
export function contactNames(c){
 if(!validContact(c?.id))return [];
 const contacts=[c.id,canonicalJid(c.lid),canonicalJid(c.phoneNumber)];
 return nameEntries(contacts,[['saved',c.name],['verified',c.verifiedName],['push',c.notify||c.pushName]]);
}
export function incomingNames(m){
 if(m?.key?.fromMe||!validContact(m?.key?.remoteJid))return [];
 const identity=messageIdentity(m.key);
 return nameEntries([identity.contact,identity.jid,identity.lid],[['verified',m.verifiedBizName||m.verifiedName],['push',m.pushName]]);
}
// Best display name carried by an incoming Baileys message (verified business
// name wins over pushName), or '' when WhatsApp did not send one.
export function incomingContactName(m){
 if(m?.key?.fromMe)return '';
 return cleanName(m?.verifiedBizName||m?.verifiedName)||cleanName(m?.pushName);
}

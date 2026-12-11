import {validContact} from './customer-inbox.js';
export function cleanName(value){if(typeof value!=='string')return '';const name=value.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g,'').trim().slice(0,120);return !name||/^\+?[\d\s().-]+$/.test(name)||validContact(name)?'':name}
export function contactNames(c){if(!validContact(c?.id))return [];return [['saved',c.name],['verified',c.verifiedName],['push',c.notify]].map(([source,value])=>({contact:c.id,source,name:cleanName(value)})).filter(x=>x.name)}
export function incomingNames(m){if(m?.key?.fromMe||!validContact(m?.key?.remoteJid))return [];return [['verified',m.verifiedBizName],['push',m.pushName]].map(([source,value])=>({contact:m.key.remoteJid,source,name:cleanName(value)})).filter(x=>x.name)}

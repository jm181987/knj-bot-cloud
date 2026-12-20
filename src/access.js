import {randomBytes,scrypt,timingSafeEqual} from 'node:crypto';
import {promisify} from 'node:util';
const derive=promisify(scrypt);
export const roles=['agent','viewer'];
export function canAccess(role,path,method){if(role==='owner')return true;if(!roles.includes(role))return false;if(['/logout','/dashboard','/inbox','/inbox-data','/assets/inbox.js','/contacts','/crm','/read-chat','/media','/sales','/crm-export','/crm-tools','/crm-advanced','/quote-pdf'].includes(path)){if(method==='GET')return true;return method==='POST'&&(path==='/logout'||path==='/read-chat'||(role==='agent'&&['/inbox','/crm','/sales','/crm-tools','/crm-advanced'].includes(path)))}return false}
// Contraseña de acceso a la extensión: al guardar y al verificar se recortan
// los espacios extremos y se normaliza Unicode a NFC, para que un espacio al
// pegar o una ñ/acento descompuesto no rechace la contraseña correcta.
export function normalizeAccessPassword(value){return typeof value==='string'?value.trim().normalize('NFC'):value}
export function normalizeEmail(value){const email=String(value||'').trim().toLowerCase();if(email.length>254||!/^\S+@[^\s@]+\.[^\s@]+$/.test(email))throw Error('Invalid email');return email}
export async function hashPassword(password,minLength=16){if(typeof password!=='string'||password.length<minLength||password.length>256)throw Error('Invalid password length');const salt=randomBytes(32);return salt.toString('hex')+':'+(await derive(password,salt,64)).toString('hex')}
export async function verifyPassword(password,hash){if(typeof password!=='string'||password.length>256||!/^([a-f0-9]{64}):([a-f0-9]{128})$/.test(hash||''))return false;const [salt,key]=hash.split(':');return timingSafeEqual(await derive(password,Buffer.from(salt,'hex'),64),Buffer.from(key,'hex'))}

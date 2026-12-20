import {createHash,randomBytes} from 'node:crypto';

// Sesiones propias de la extensión (panel lateral), separadas de la sesión web:
// el token solo sirve para la bandeja del bot indicado y nunca como cookie.
// En el servidor se guarda únicamente el hash SHA-256 del token, nunca el token.
export const extensionSessionTtl=30*24*3600000; // 30 días
export const extensionPasswordMinLength=12;
const hash=token=>createHash('sha256').update(token).digest('hex');

export function createExtensionSessions({now=()=>Date.now(),ttl=extensionSessionTtl,limit=500}={}){
 const sessions=new Map();
 const cleanup=()=>{const at=now();for(const [key,s] of sessions)if(s.expires<=at)sessions.delete(key)};
 return {
  issue({email,bot,role,revision,central=false,kind='account'}){
   cleanup();
   while(sessions.size>=limit)sessions.delete(sessions.keys().next().value);
   const token=randomBytes(32).toString('hex');
   const record={email,bot:String(bot),role,revision:String(revision??''),central:central===true,kind,
    csrf:randomBytes(32).toString('hex'),expires:now()+ttl};
   sessions.set(hash(token),record);
   return {token,expires:record.expires};
  },
  get(token){
   if(typeof token!=='string'||!/^[a-f0-9]{64}$/.test(token))return null;
   const record=sessions.get(hash(token));
   if(!record)return null;
   if(record.expires<=now()){sessions.delete(hash(token));return null}
   return record;
  },
  revoke(token){
   if(typeof token!=='string'||!/^[a-f0-9]{64}$/.test(token))return false;
   return sessions.delete(hash(token));
  },
  // Cambiar o desactivar la contraseña del bot cierra las sesiones que
  // entraron con ella, sin tocar las de cuentas con usuario.
  revokePasswordSessions(bot){
   let revoked=0;
   for(const [key,s] of sessions)if(s.kind==='password'&&s.bot===String(bot)){sessions.delete(key);revoked++}
   return revoked;
  },
  size(){cleanup();return sessions.size}
 };
}

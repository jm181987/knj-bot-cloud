import {createCipheriv,createDecipheriv,randomBytes} from 'node:crypto';
import {configureReply} from './ai.js';
export function createStudio({env=process.env,store,request=fetch,onChange=()=>{}}){
 const raw=env.AI_SETTINGS_KEY||'';
 const encryption= /^[a-fA-F0-9]{64}$/.test(raw)?Buffer.from(raw,'hex'):null;
 const allowed=(env.AI_ALLOWED_GATEWAY_ORIGINS||'').split(',').map(s=>s.trim()).filter(Boolean);
 if(env.AI_GATEWAY_URL){try{allowed.push(new URL(env.AI_GATEWAY_URL).origin)}catch{}}
 const fallback=env.BOT_FALLBACK_MESSAGE||'Gracias por tu mensaje. Nuestro equipo te atenderá a la brevedad.';
 let current={url:env.AI_GATEWAY_URL||'',key:env.AI_GATEWAY_KEY||'',model:env.AI_MODEL||'claude',prompt:env.AI_SYSTEM_PROMPT||'Eres un asistente de atención al cliente. No inventes información.',enabled:!!(env.AI_GATEWAY_URL&&env.AI_GATEWAY_KEY)};
 let ready=false,busy=false;
 function validate(c){
  if(c.url){const u=new URL(c.url);if(u.protocol!=='https:'||u.username||u.password||u.search||u.hash||!allowed.includes(u.origin))throw Error('La URL HTTPS debe pertenecer a un origen autorizado en Coolify.')}
  if(!c.model||c.model.length>200||c.prompt.length>4000||c.key.length>2048||c.url.length>500)throw Error('Configuración inválida.');
  if(c.enabled&&(!c.url||!c.key))throw Error('Introduce URL y clave para activar la IA.');
 }
 function encrypt(key){const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',encryption,iv);return [iv.toString('hex'),cipher.update(key,'utf8','hex')+cipher.final('hex'),cipher.getAuthTag().toString('hex')].join(':')}
 function decrypt(value){const [iv,body,tag]=value.split(':');const d=createDecipheriv('aes-256-gcm',encryption,Buffer.from(iv,'hex'));d.setAuthTag(Buffer.from(tag,'hex'));return d.update(body,'hex','utf8')+d.final('utf8')}
 function apply(c){current=c;onChange(c.enabled?'configured':'disabled')}
 return {
  async init(){if(!encryption)return;const saved=await store.load();if(saved){const c={...saved.config,key:decrypt(saved.secret)};validate(c);apply(c)}ready=true},
  view(){const {key,...c}=current;return {...c,hasKey:!!key,editable:ready,allowed:[...new Set(allowed)]}},
  async save(input){if(!ready)throw Error('Configura AI_SETTINGS_KEY y comprueba PostgreSQL.');if(busy)throw Error('Hay una operación en curso.');busy=true;try{const url=String(input.url||'').trim();const c={url,key:String(input.key||'').trim()||(url===current.url?current.key:''),model:String(input.model||'').trim(),prompt:String(input.prompt||''),enabled:!!input.enabled};if(input.clearKey)c.key='';validate(c);const {key,...config}=c;await store.save(config,encrypt(key));apply(c)}finally{busy=false}},
  async reply(message){const c=current;if(!c.enabled)return fallback;return configureReply({...c,fallback,request}).reply(message)},
  async test(){if(!ready||!current.enabled)throw Error('Guarda y activa la configuración antes de probar.');if(busy)throw Error('Hay una operación en curso.');busy=true;try{return await this.reply('Responde únicamente: conexión correcta.')}finally{busy=false}}
 };
}

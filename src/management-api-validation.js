import {normalizeEmail} from './access.js';
import {plans,states} from './saas.js';
import {enhancementSettings} from './conversation-enhancements.js';
import {PROMPT_MAX_LENGTH} from './prompt-limit.js';

export class ManagementError extends Error {
  constructor(status,code,message){super(message);this.status=status;this.code=code;}
}
export const invalid=(message='Datos inválidos.')=>new ManagementError(400,'invalid_input',message);
export const missing=()=>new ManagementError(404,'not_found','Recurso no encontrado.');
export const conflict=(message='La operación entra en conflicto con el estado actual.')=>new ManagementError(409,'conflict',message);
export function identifier(value,{zero=false}={}){
  if(typeof value==='number'&&Number.isSafeInteger(value))value=String(value);
  if(typeof value!=='string'||!/^\d{1,18}$/.test(value)||(!zero&&BigInt(value)===0n))throw invalid('Identificador inválido.');
  return String(BigInt(value));
}
export function object(value,keys,{empty=false}={}){
  if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(k=>!keys.includes(k))||!empty&&!Object.keys(value).length)throw invalid('Objeto JSON inválido o campos desconocidos.');
  return value;
}
function string(value,key,max,{empty=false}={}){
  if(typeof value!=='string'||value.length>max||value.includes('\0')||(!empty&&!value.trim()))throw invalid('Campo inválido: '+key+'.');
  return value.trim();
}
function oneOf(v,key,values){if(!values.includes(v))throw invalid('Campo inválido: '+key+'.');return v}
function integer(v,key,min,max){if(!Number.isSafeInteger(v)||v<min||v>max)throw invalid('Campo inválido: '+key+'.');return v}
function bool(v,key){if(typeof v!=='boolean')throw invalid('Campo inválido: '+key+'.');return v}
export function email(value){try{return normalizeEmail(string(value,'email',254))}catch{throw invalid('Correo electrónico inválido.')}}
function date(value){if(value===null)return null;if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value)||!Number.isFinite(Date.parse(value+'T00:00:00Z'))||new Date(value+'T00:00:00Z').toISOString().slice(0,10)!==value)throw invalid('Fecha inválida; usa YYYY-MM-DD o null.');return value}
export function companyFields(v,{create=false}={}){
  object(v,['name','slug','plan','status','currency','fee_cents','email']);
  const out=create?{plan:'starter',status:'trial',currency:'USD',fee_cents:0,email:''}:{};
  if(create||Object.hasOwn(v,'name'))out.name=string(v.name,'name',120);
  if(create||Object.hasOwn(v,'slug')){out.slug=string(v.slug,'slug',49).toLowerCase();if(!/^[a-z0-9][a-z0-9-]{1,47}[a-z0-9]$/.test(out.slug))throw invalid('Slug inválido.')}
  if(Object.hasOwn(v,'plan'))out.plan=oneOf(v.plan,'plan',plans);
  if(Object.hasOwn(v,'status'))out.status=oneOf(v.status,'status',states);
  if(Object.hasOwn(v,'currency'))out.currency=oneOf(v.currency,'currency',['USD','UYU']);
  if(Object.hasOwn(v,'fee_cents'))out.fee_cents=integer(v.fee_cents,'fee_cents',0,99999999999);
  if(Object.hasOwn(v,'email'))out.email=v.email===''?'':email(v.email);
  return out;
}
export function botFields(v,{create=false}={}){
  object(v,create?['company_id','name','reply_limit','user_limit','expires','enabled']:['name','reply_limit','user_limit','expires','enabled']);
  const out=create?{company_id:identifier(v.company_id),reply_limit:1000,user_limit:2,expires:null,enabled:true}:{};
  if(create||Object.hasOwn(v,'name'))out.name=string(v.name,'name',100);
  if(Object.hasOwn(v,'reply_limit'))out.reply_limit=integer(v.reply_limit,'reply_limit',0,999999999);
  if(Object.hasOwn(v,'user_limit'))out.user_limit=integer(v.user_limit,'user_limit',0,99999);
  if(Object.hasOwn(v,'expires'))out.expires=date(v.expires);
  if(Object.hasOwn(v,'enabled'))out.enabled=bool(v.enabled,'enabled');
  return out;
}
const booleanSettings=['voiceEnabled','voiceOnlyAudio','memoryEnabled','documentAnalysisEnabled','followupEnabled','followupConsentDefault'];
export function settingsFields(v){
  object(v,['prompt','ai_enabled','conversation_settings']);
  const out={};
  if(Object.hasOwn(v,'prompt'))out.prompt=string(v.prompt,'prompt',PROMPT_MAX_LENGTH,{empty:true});
  if(Object.hasOwn(v,'ai_enabled'))out.ai_enabled=bool(v.ai_enabled,'ai_enabled');
  if(Object.hasOwn(v,'conversation_settings')){
    const c=object(v.conversation_settings,[...booleanSettings,'batchSeconds','voice','voiceSpeed','followupHours','routing_agents','routing_areas','owner_alert']);
    for(const key of booleanSettings)if(Object.hasOwn(c,key))bool(c[key],key);
    if(Object.hasOwn(c,'batchSeconds'))integer(c.batchSeconds,'batchSeconds',0,10);
    if(Object.hasOwn(c,'followupHours'))integer(c.followupHours,'followupHours',24,168);
    if(Object.hasOwn(c,'voice')&&(typeof c.voice!=='string'||!/^[a-zA-Z0-9_-]{1,40}$/.test(c.voice)))throw invalid('Voz inválida.');
    if(Object.hasOwn(c,'voiceSpeed')&&(typeof c.voiceSpeed!=='number'||!Number.isFinite(c.voiceSpeed)||c.voiceSpeed<0.65||c.voiceSpeed>1.25))throw invalid('Velocidad inválida.');
    try{const sanitized=enhancementSettings(c);if(c.routing_agents!==undefined)c.routing_agents=sanitized.routing_agents;if(c.routing_areas!==undefined)c.routing_areas=sanitized.routing_areas;if(c.owner_alert!==undefined)c.owner_alert=sanitized.owner_alert}catch{throw invalid('Configuración de conversación inválida.')}
    out.conversation_settings=c;
  }
  return out;
}
export function accountFields(v,{create=false}={}){
  object(v,create?['email','role','password']:['email','role','password','enabled']);
  const out={};
  if(create||Object.hasOwn(v,'email'))out.email=email(v.email);
  if(create||Object.hasOwn(v,'role'))out.role=oneOf(v.role,'role',['owner','agent','viewer']);
  if(create||Object.hasOwn(v,'password')){
    if(typeof v.password!=='string'||v.password.length<16||v.password.length>256||v.password.includes('\0'))throw invalid('Contraseña: entre 16 y 256 caracteres.');
    out.password=v.password;
  }
  if(Object.hasOwn(v,'enabled'))out.enabled=bool(v.enabled,'enabled');
  return out;
}

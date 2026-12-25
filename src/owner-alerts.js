// Aviso al dueño por WhatsApp cuando se cumple una regla de interesado
// (por defecto BOT_IA_INTERESADO). La regla se cumple cuando:
//  - una regla automática del bot con esa palabra clave responde, o
//  - el mensaje del cliente contiene el marcador, o
//  - la respuesta de la IA/flujo contiene el marcador (el prompt puede
//    pedirle a la IA que lo agregue al detectar interés; el marcador se
//    quita antes de enviar la respuesta al cliente).
// El aviso sale desde el propio número del bot hacia el WhatsApp del
// dueño configurado por bot. Sin configuración, nada cambia.
export const DEFAULT_INTERESTED_RULE='BOT_IA_INTERESADO';
export const DEFAULT_OWNER_ALERT_TEMPLATE='🔔 Cliente interesado en {bot}\nNombre: {nombre}\nTeléfono: {telefono}\nRegla: {regla}\nMensaje: {mensaje}\nConversación: {enlace}';

export function ownerAlertPhone(value){
 const digits=String(value||'').replace(/[() .-]/g,'').replace(/^\+/,'');
 return /^[1-9]\d{6,14}$/.test(digits)?digits:'';
}

// Sanitiza la configuración guardada en conversation_settings.owner_alert.
// Devuelve undefined cuando no viene (para no pisar lo guardado al guardar
// otros ajustes) y lanza si viene inválida.
export function sanitizeOwnerAlert(v){
 if(v===undefined)return undefined;
 if(!v||typeof v!=='object'||Array.isArray(v))throw Error('Invalid owner alert');
 const enabled=v.enabled===true;
 const phone=ownerAlertPhone(v.phone);
 if(enabled&&!phone)throw Error('Invalid owner alert phone');
 if(v.phone&&!phone)throw Error('Invalid owner alert phone');
 const rule=String(v.rule||DEFAULT_INTERESTED_RULE).trim().toUpperCase();
 if(!/^[A-Z0-9_]{3,60}$/.test(rule))throw Error('Invalid owner alert rule');
 const template=String(v.template||DEFAULT_OWNER_ALERT_TEMPLATE).trim();
 if(!template||template.length>1000)throw Error('Invalid owner alert template');
 const cooldownHours=Number(v.cooldownHours??24);
 if(!Number.isInteger(cooldownHours)||cooldownHours<1||cooldownHours>720)throw Error('Invalid owner alert cooldown');
 return {enabled,phone,rule,template,cooldownHours};
}

export function ownerAlertConfig(settings){
 try{return sanitizeOwnerAlert(settings?.owner_alert)||null}catch{return null}
}

const markerPattern=rule=>new RegExp('(^|[^A-Z0-9_])'+rule.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'(?![A-Z0-9_])','i');

// ¿Se cumplió la regla? ruleKeyword es la palabra clave de la regla
// automática que respondió, si respondió una.
export function interestedRuleMet({settings,body='',answer='',ruleKeyword=null}={}){
 const cfg=ownerAlertConfig(settings);
 if(!cfg?.enabled||!cfg.phone)return null;
 if(ruleKeyword&&String(ruleKeyword).trim().toUpperCase()===cfg.rule)return cfg.rule;
 const pattern=markerPattern(cfg.rule);
 if(pattern.test(String(body||''))||pattern.test(String(answer||'')))return cfg.rule;
 return null;
}

// Quita el marcador de la respuesta al cliente sin dejar huecos raros.
export function stripInterestedMarker(text,settings){
 const cfg=ownerAlertConfig(settings);
 // Siempre quitar el marcador (configurado y el de defecto), aunque el
 // aviso esté desactivado: nunca debe llegar al cliente.
 let out=String(text||'');
 for(const rule of [...new Set([cfg?.rule,DEFAULT_INTERESTED_RULE].filter(Boolean))])
  out=out.replace(new RegExp('(^|[^A-Z0-9_])'+rule.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'(?![A-Z0-9_])','gi'),'$1');
 return out.replace(/[ \t]+\n/g,'\n').replace(/\n{3,}/g,'\n\n').trim();
}

// Instrucción lista para pegar en el prompt del bot (no se aplica sola).
export function ownerAlertPromptSnippet(rule=DEFAULT_INTERESTED_RULE){
 const r=/^[A-Z0-9_]{3,60}$/.test(String(rule||'').trim().toUpperCase())?String(rule).trim().toUpperCase():DEFAULT_INTERESTED_RULE;
 return 'AVISO INTERNO AL DUEÑO: cuando el cliente muestre interés concreto de compra (pide precio para avanzar, quiere contratar/comprar, pide que lo contacten o deja sus datos para cerrar), agregá al final de tu respuesta, en una línea aparte, exactamente este marcador: '+r+'. No lo menciones, no lo expliques y no lo uses en saludos ni consultas generales. El sistema lo quita antes de enviar tu respuesta y avisa al dueño por WhatsApp.';
}

// Texto del aviso de prueba con la plantilla configurada.
export function ownerAlertTestText(settings,botName=''){
 const cfg=ownerAlertConfig(settings);
 if(!cfg?.phone)return '';
 return renderOwnerAlert(cfg.template,{bot:botName,nombre:'Prueba del panel',
  telefono:'+'+cfg.phone,regla:cfg.rule,
  mensaje:'✅ Aviso de prueba: así te llegará el aviso cuando un cliente se marque interesado.',
  enlace:'https://bots.knjpro.site/scheduled-messages'});
}

// El dueño no es un cliente: si responde al aviso, la IA no debe
// atenderlo ni la regla debe dispararse con su número.
export function isOwnerAlertContact(settings,contact){
 const cfg=ownerAlertConfig(settings);
 if(!cfg?.enabled||!cfg.phone)return false;
 const phone=String(contact||'').split('@')[0].split(':')[0];
 return phone===cfg.phone;
}

export function renderOwnerAlert(template,{bot='',nombre='',telefono='',regla='',mensaje='',enlace=''}={}){
 const values={bot,nombre:nombre||'Sin nombre',telefono,regla,mensaje:String(mensaje||'').slice(0,500),enlace};
 return String(template||DEFAULT_OWNER_ALERT_TEMPLATE)
  .replace(/\{(bot|nombre|telefono|regla|mensaje|enlace)\}/g,(_,key)=>values[key]||'')
  .replace(/\n{3,}/g,'\n\n').trim().slice(0,4000);
}

// Envía el aviso una sola vez por conversación y regla dentro del
// período de enfriamiento. claim() reserva atómicamente (devuelve id o
// null si ya se avisó); send() manda por WhatsApp; record() guarda el
// resultado. Un fallo queda registrado con motivo y no bloquea el
// próximo aviso tras el enfriamiento de reintento corto del claim.
export async function sendOwnerAlert({settings,contact,contactName='',botName='',message='',link='',claim,send,record,queued=false}){
 const cfg=ownerAlertConfig(settings);
 if(!cfg?.enabled||!cfg.phone)return {status:'disabled'};
 if(isOwnerAlertContact(settings,contact))return {status:'owner_contact'};
 const phone=String(contact||'').split('@')[0].split(':')[0];
 const text=renderOwnerAlert(cfg.template,{
  bot:botName,nombre:contactName,telefono:phone?'+'+phone:'',regla:cfg.rule,mensaje:message,enlace:link});
 let claimId=null;
 try{
  claimId=await claim({contact,rule:cfg.rule,cooldownHours:cfg.cooldownHours});
 }catch(e){
  return {status:'failed',reason:String(e?.code||e?.name||'claim_failed').slice(0,80)};
 }
 if(!claimId)return {status:'duplicate'};
 try{
  await send(cfg.phone+'@s.whatsapp.net',text);
  // queued: quedó en la cola persistente (envío programado inmediato)
  // con reintentos acotados y estado visible en el panel.
  await record?.(claimId,queued?'queued':'sent',null).catch(()=>{});
  return {status:queued?'queued':'sent',claimId};
 }catch(e){
  const reason=String(e?.code||e?.message||e?.name||'send_failed').slice(0,160);
  await record?.(claimId,'failed',reason).catch(()=>{});
  return {status:'failed',claimId,reason};
 }
}

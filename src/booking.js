import {collectAlerts,elapsedWindows,phoneNumber,queueChange,validateAlerts} from './booking-alerts.js';
import {randomUUID} from 'node:crypto';
const day=86400000;
export const defaults={enabled:false,zone:'America/Montevideo',days:'1,2,3,4,5',open:'09:00',close:'17:00',pause:'',holidays:'',services:'Consulta|30|0',staff:'Equipo',capacity:1,approval:true,reminders:false,reminder24:true,reminder1:true,reminder15:false,ownerWhatsApp:'',staffWhatsApp:'',clientWhatsApp:false,crm:false};
const list=s=>s.split(/[,\n]/).map(t=>t.trim()).filter(Boolean);
const minutes=t=>Number(t.slice(0,2))*60+Number(t.slice(3));
const time=n=>String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0');
const services=c=>c.services.split('\n').map(s=>s.split('|').map(t=>t.trim()));
const clock=t=>/^([01]\d|2[0-3]):[0-5]\d$/.test(t);
export function validate(c){
 validateAlerts(c);
 const p=c.pause.split('-');
 if(!/^[1-7](,[1-7])*$/.test(c.days)||!clock(c.open)||!clock(c.close)||c.open>=c.close||
 c.pause&&(p.length!==2||!p.every(clock)||p[0]>=p[1])||!Number.isInteger(c.capacity)||c.capacity<1||c.capacity>30||
 list(c.holidays).some(d=>!/^\d{4}-\d\d-\d\d$/.test(d))||!list(c.staff).length||list(c.staff).length>20||
 services(c).length>15||services(c).some(([name,n,price])=>!name||name.length>50||!Number.isInteger(+n)||+n<10||+n>480||!/^\d{1,8}(\.\d{1,2})?$/.test(price))||
 list(c.staff).some(x=>x.length>40)||new Set(list(c.staff)).size!==list(c.staff).length||!Intl.supportedValuesOf('timeZone').concat('UTC').includes(c.zone))throw Error('settings');
}
export function local(c,ms){
 return new Intl.DateTimeFormat('sv-SE',{timeZone:c.zone,dateStyle:'short',timeStyle:'short',hourCycle:'h23'}).format(ms);
}
function instant(c,date,t){
 const toMs=s=>Date.parse(s.replace(' ','T')+':00Z');
 const guess=toMs(date+' '+t);
 return guess*2-toMs(local(c,guess));
}
export function available(c,rows,date,index,person,now,except){
 if(!/^\d{4}-\d\d-\d\d$/.test(date)||!Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date||date<local(c,now).slice(0,10)||date>local(c,now+90*day).slice(0,10)||!list(c.days).includes(String(new Date(date).getUTCDay()||7))||list(c.holidays).includes(date)||!list(c.staff).includes(person))return [];
 const service=services(c)[index];if(!service)return [];
 const [name,n,price]=service,duration=+n,slots=[],[from,to]=c.pause.split('-');
 for(let i=minutes(c.open);i+duration<=minutes(c.close);i+=duration){
  if(c.pause&&time(i)<to&&time(i+duration)>from)continue;
  const start=instant(c,date,time(i)),end=start+duration*60000;
  if(start<=now||local(c,start)!==date+' '+time(i)||local(c,end)!==date+' '+time(i+duration))continue;
  if(rows.filter(r=>r.id!==except&&r.status!=='cancelada'&&(r.person===person||r.person==='*')&&r.start<end&&r.end>start).length<c.capacity)
   slots.push({start,end,name,price,person,when:date+' '+time(i)});
 }
 return slots;
}
// Agenda <-> CRM sync (appointment.* webhooks out, CRM appointments in).
// Rows written by the CRM carry source:'crm' and are never emitted back,
// so a CRM-originated change cannot loop. A CRM row whose person is not
// configured staff gets person:'*', which available() treats as blocking
// every professional (no double booking against an unassigned CRM slot).
export function appointmentPayload(r){
 const iso=ms=>Number.isFinite(ms)?new Date(ms).toISOString():null;
 return {id:r.id,customer:r.customer||null,phone:r.phone||null,service:r.name||null,
  person:r.person||null,start_at:iso(r.start),end_at:iso(r.end),status:r.status,
  channel:typeof r.who==='string'&&r.who.includes(':')?r.who.split(':')[0]:null};
}
const appointmentDiffFields=['start','end','status','person','customer','name','phone'];
export function appointmentEvents(before=[],after=[]){
 const previous=new Map((before||[]).filter(r=>r?.id).map(r=>[r.id,r]));
 const current=new Set((after||[]).filter(r=>r?.id).map(r=>r.id));
 const events=[];
 for(const r of after||[]){
  if(!r?.id||r.source==='crm')continue;
  const old=previous.get(r.id);
  if(!old){
   events.push({event:r.status==='cancelada'?'appointment.cancelled':'appointment.created',appointment:appointmentPayload(r)});
  }else if(old.source!=='crm'&&appointmentDiffFields.some(k=>old[k]!==r[k])){
   events.push({event:r.status==='cancelada'&&old.status!=='cancelada'?'appointment.cancelled':'appointment.updated',appointment:appointmentPayload(r)});
  }
 }
 // Rows are not deleted today; if one ever disappears, the CRM hears a
 // cancellation instead of keeping a phantom booking.
 for(const old of previous.values())
  if(!current.has(old.id)&&old.source!=='crm'&&old.status!=='cancelada')
   events.push({event:'appointment.cancelled',appointment:appointmentPayload({...old,status:'cancelada'})});
 return events;
}
export function upsertCrmAppointment(data,externalId,fields){
 data.rows??=[];
 const cfg={...defaults,...(data.config||{})};
 if(!Intl.supportedValuesOf('timeZone').concat('UTC').includes(cfg.zone))cfg.zone=defaults.zone;
 const id='crm:'+externalId;
 let row=data.rows.find(r=>r.id===id||(r.source==='crm'&&r.external_id===externalId));
 if(!row){row={id};data.rows.push(row)}
 Object.assign(row,{id,who:id,source:'crm',external_id:externalId,
  customer:fields.customer||'',phone:fields.phone||'',name:fields.service||'Cita CRM',
  person:list(cfg.staff||defaults.staff).includes(fields.person)?fields.person:'*',
  start:fields.start,end:fields.end,when:local(cfg,fields.start),
  status:fields.status==='cancelada'?'cancelada':'confirmada',price:row.price??'0',notify:false});
 // CRM rows never trigger booking alerts/reminders (collectAlerts also skips them).
 delete row.change;delete row.retry;delete row.replaces;delete row.waConsent;delete row.failed;delete row.sent;
 return row;
}
export function cancelCrmAppointment(data,externalId){
 const row=(data.rows||[]).find(r=>r.id==='crm:'+externalId||(r.source==='crm'&&r.external_id===externalId));
 if(!row)return null;
 row.status='cancelada';row.notify=false;delete row.change;delete row.retry;
 return row;
}
const menu=items=>items.map((v,i)=>(i+1)+'. '+v).join('\n');
const summary=r=>r.name+' · '+r.person+' · '+r.when+' · $'+r.price;
// Normalize intent and selections, while retaining the customer's original name.
const normalize=value=>String(value??'').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().trim().replace(/\s+/g,' ');
const appointmentNoun=/\b(?:citas?|turnos?|reservas?|agendamientos?|agendamentos?|consultas?|visitas?|horarios?|horas?|reunion(?:es)?|reuniao|reunioes|encontros?|atenciones?|atendimentos?)\b/;
export function bookingIntent(value){
 const t=normalize(value);
 if(/\b(?:no|nao)\s+(?:quiero|quero|quisiera|preciso|necesito|me gustaria|gostaria de)\b/.test(t))return null;
 if(/\b(?:no|nao)\s+(?:(?:quiero|quero|preciso|necesito|voy a|vou|deseo|desejo|me interesa|es para)\s+)?(?:agendar|reservar|marcar|sacar|pedir|coordinar|programar|cancelar|reprogramar|remarcar)\b/.test(t))return null;
 if(/^(?:cita|turno|reserva|agenda|agendamento)[.!?]*$/.test(t))return 'new';
 // Meeting requests may not contain the word "agendar".
 const wantsMeeting=/\b(?:quiero|queria|quisiera|me gustaria|necesito|tengo que|podemos|puedo|podria|quero|gostaria|preciso|posso|poderia|quando|cuando)\b.*\b(?:reunirme|reunirnos|reunirse|reunir me|me reunir|nos reunir|reunir|encontrarme|encontrarnos|me encontrar|reunion|reuniao|encontro)\b/;
 if(appointmentNoun.test(t)){
  if(/\b(?:cancelar|desmarcar|anular)\b/.test(t))return 'cancel';
  if(/\b(?:reprogramar|remarcar|reagendar|cambiar|alterar)\b/.test(t))return 'move';
  if(/\b(?:mis|minhas|meus)\s+(?:citas?|turnos?|reservas?|agendamentos?|consultas?|horarios?)\b|\b(?:ver|consultar|listar)\b.*\b(?:mis|minhas|meus)\b/.test(t))return 'list';
  if(/\b(?:ver|consultar|listar)\b.*\b(?:citas?|turnos?|reservas?)\b/.test(t))return 'list';
  if(/\b(?:marcar|agendar|reservar|sacar|pedir|coordinar|programar|agendamiento|agendamento|agendame|agende|reservame|reserve)\b/.test(t))return 'new';
  if(/\b(?:quiero|quero|quisiera|gostaria|necesito|preciso|puedo|posso|hay|tem|tienen|t[eê]m)\b.*\b(?:citas?|turnos?|reservas?|disponibilidad|disponibilidade)\b/.test(t))return 'new';
 }
 if(!/\b(?:no|nao)\s+(?:quiero|quero|quisiera|preciso|necesito|me gustaria|gostaria de|puedo|posso)\b/.test(t)&&
    (wantsMeeting.test(t)||/^(?:una |uma )?(?:reunion|reuniao|encontro)\s+(?:con|com)\s+/.test(t)))return 'new';
 if(/\b(?:agendar|reservar|marcar)\s+(?:con|com)\s+[\p{L}]/u.test(t)&&(/\b(?:quiero|quero|quisiera|me gustaria|gostaria de|necesito|preciso|puedo|posso|podria|poderia)\b/.test(t)||/^(?:agendar|reservar|marcar)\s+(?:con|com)\s+/.test(t)))return 'new';
 // Short requests such as "marcar" or "¿Puedo agendar?" are common in chat.
 if(/(?:^|[.!?]\s*|^(?:hola|oi|ola|buenos dias|bom dia)[, ]+)(?:[¿¡]\s*)?(?:(?:quiero|quero|quisiera|me gustaria|gostaria de|preciso|necesito|puedo|posso|podemos|podria|poderia|se puede|da para|como hago para|como faco para)\s+)?(?:agendar|reservar|marcar|agendame|reservame)(?:\s+(?:por favor|pfv|para (?:hoy|hoje|manana|amanha|(?:el |o )?(?:lunes|martes|miercoles|jueves|viernes|sabado|domingo|segunda|terca|quarta|quinta|sexta)(?:-feira)?)(?: a las \d{1,2}(?::\d\d)?| as \d{1,2}(?:h\d\d|:\d\d)?)?))?[.!?]*$/.test(t))return 'new';
 return null;
}
const choice=(t,items)=>{
 const n=t.match(/^(?:(?:opcion|opcao|numero|nro|n)\s*)?([1-9]\d?)[.)]?$/);
 if(n&&items[+n[1]-1]!==undefined)return +n[1]-1;
 return items.findIndex(x=>normalize(x)===t);
};
function selectedDate(c,t,now){
 const clean=t.replace(/^(?:para(?: el| o| a)?|el|dia)\s+/,'');
 if(['hoy','hoje','manana','amanha','pasado manana','depois de amanha'].includes(clean)){
  const offset=['hoy','hoje'].includes(clean)?0:['manana','amanha'].includes(clean)?1:2;
  return new Date(Date.parse(local(c,now).slice(0,10))+offset*day).toISOString().slice(0,10);
 }
 const weekday=['domingo','lunes|segunda(?:-feira)?','martes|terca(?:-feira)?','miercoles|quarta(?:-feira)?','jueves|quinta(?:-feira)?','viernes|sexta(?:-feira)?','sabado'].findIndex(v=>new RegExp('^(?:proximo |proxima )?(?:'+v+')$').test(clean));
 if(weekday>=0){const today=Date.parse(local(c,now).slice(0,10)),offset=(weekday-new Date(today).getUTCDay()+7)%7||7;return new Date(today+offset*day).toISOString().slice(0,10)}
 const d=clean.match(/^(\d{1,2})[/-](\d{1,2})(?:[/-](\d{4}))?$/);
 if(d){const today=local(c,now).slice(0,10),candidate=(d[3]||today.slice(0,4))+'-'+d[2].padStart(2,'0')+'-'+d[1].padStart(2,'0');return !d[3]&&candidate<today?String(+today.slice(0,4)+1)+candidate.slice(4):candidate}
 return clean;
}
function selectedTime(t){
 const clean=t.replace(/^(?:a las|a la|alas|as|para las|para as|para)\s+/,'');
 const m=clean.match(/^(\d{1,2})(?:[:h](\d{2})?|(?:\s+horas?))?(?:\s*(?:hs|h|horas?))?$/);
 if(!m)return clean;
 const result=m[1].padStart(2,'0')+':'+(m[2]||'00');
 return clock(result)?result:clean;
}
// Only choose professionals and services explicitly configured for this company.
// A requested first name is accepted only when it identifies one professional.
function staffIndex(value,staff){
 const t=normalize(value).replace(/^(?:con|com)\s+/,'').replace(/^(?:el|la|o|a)\s+/,'').replace(/[.!?]+$/,'');
 const exact=staff.map(normalize).map((v,i)=>v===t?i:-1).filter(i=>i>=0);
 if(exact.length===1)return exact[0];
 if(exact.length>1)return -1;
 const short=staff.map(normalize).map((v,i)=>v.startsWith(t+' ')?i:-1).filter(i=>i>=0);
 return short.length===1?short[0]:-1;
}
function requestedStaff(t){
 const match=t.match(/\b(?:con|com)\s+(.+)$/);
 if(!match)return '';
 const value=match[1].split(/[,;.!?]|\s+(?:para|por favor|pfv|hoy|hoje|manana|amanha|pasado manana|depois de amanha|el (?:lunes|martes|miercoles|jueves|viernes|sabado|domingo)|(?:a las|as)\s+\d|esta semana|essa semana|na (?:segunda|terca|quarta|quinta|sexta)|\d{1,2}[/-]\d{1,2}|\d{4}-\d\d-\d\d)\b/)[0].trim().replace(/^(?:el|la|o|a)\s+/,'');
 if(/^(?:alguien|ustedes|vos|voces|un asesor|una asesora|um atendente|anticipacion|tiempo|antecedencia)$/.test(value))return '';
 return value;
}
function requestedService(t,c){
 // Match complete configured names within the request, removing the professional suffix.
 const prefix=t.split(/\b(?:con|com)\b/)[0];
 const matches=services(c).map(([name],i)=>{
  const n=normalize(name);
  const exact=(' '+prefix.replace(/[¿?!.,;:]/g,' ')+' ').includes(' '+n+' ');
  const meeting=/^(?:reunion|reuniao|encontro)$/.test(n)&&/\b(?:reunion|reuniao|reunirme|reunirnos|reunir|me reunir|encontro)\b/.test(prefix);
  return exact||meeting?i:-1;
 }).filter(i=>i>=0);
 return matches.length===1?matches[0]:-1;
}
function requestedDate(t,c,now){
 const date=t.match(/\b(?:pasado manana|depois de amanha|hoy|hoje|manana|amanha|\d{4}-\d\d-\d\d|\d{1,2}\/\d{1,2}(?:\/\d{4})?)\b/)?.[0]||
 t.match(/\b(?:para (?:el |a |o )?|el |na |no )((?:proximo |proxima )?(?:lunes|martes|miercoles|jueves|viernes|sabado|domingo|segunda|terca|quarta|quinta|sexta)(?:-feira)?)\b/)?.[1];
 return date?selectedDate(c,date,now):'';
}
const unavailable='La agenda de reservas de esta empresa aún no está activa. Un asesor puede ayudarte a coordinar la cita.';
export function converse(data,who,text,now=Date.now()){
 const {config:c,rows,sessions}=data;
 const t=normalize(text),intent=bookingIntent(text),mine=rows.filter(r=>r.who===who&&r.start>now&&r.status!=='cancelada');
 let s=sessions[who];
 if(!c.enabled)return intent?unavailable:null;
 if(t==='baja whatsapp'&&!who.startsWith('whatsapp:')){
  for(const r of mine){r.waConsent=false;r.retry=r.retry?.filter(j=>j.role!=='cliente')}
  return 'Desactivamos los avisos por WhatsApp de tus citas actuales. Los seguirás recibiendo por este chat.';
 }
 if(s&&s.until<now){delete sessions[who];s=null}
 const staff=list(c.staff),catalog=services(c);
 const finish=msg=>{delete sessions[who];return msg};
 const retry='Elegí una opción válida o escribí SALIR.';
 const options=()=>available(c,rows,s.date,s.index,s.person,now,s.old);
 const serviceMenu=()=>menu(catalog.map(([n,m,p])=>n+' · '+m+' min · $'+p));
 const askService=()=>{
  s.step='service';
  return (s.person?'Para reservar con '+s.person+', elegí el servicio':'Elegí el servicio')+' por número o nombre. Para salir escribí SALIR.\n'+serviceMenu();
 };
 const askStaff=()=>{
  s.step='staff';
  return 'Elegí profesional o equipo por número o nombre.\n'+menu(staff);
 };
 const offerDate=value=>{
  s.date=selectedDate(c,value,now);s.step='date';delete s.times;
  const slots=options();
  if(!slots.length)return 'Sin horarios disponibles con '+s.person+' para esa fecha. Probá otra fecha AAAA-MM-DD dentro de los próximos 90 días o SALIR.';
  s.step='time';s.times=slots.map(r=>r.when.slice(-5));
  return 'Horarios disponibles: '+s.date+' con '+s.person+' ('+c.zone+').\n'+s.times.join(' · ')+'\nRespondé con la hora que preferís (por ejemplo, '+s.times[0]+').';
 };
 const askDate=()=>{
  s.step='date';
  if(s.preferredDate){const date=s.preferredDate;delete s.preferredDate;return offerDate(date)}
  return 'Indicá fecha para '+s.person+' (AAAA-MM-DD, hoy, mañana o día de la semana; '+c.zone+').';
 };
 const start=()=>{
  s=sessions[who]={until:now+1800000,step:'service'};
  const person=requestedStaff(t),service=requestedService(t,c);
  s.preferredDate=requestedDate(t,c,now);
  if(service>=0)s.index=service;
  if(person){
   const found=staffIndex(person,staff);
   if(found<0)return 'No encontré un profesional único con ese nombre en la agenda de esta empresa. Si querés elegir otro, indicá quién; para salir escribí SALIR.\n'+askStaff();
   s.person=staff[found];
  }
  if(s.index===undefined)return askService();
  return s.person?askDate():askStaff();
 };
 if(!s){
  if(intent&&intent!=='new'){
   if(!mine.length)return 'No hay citas próximas en esta conversación.';
   const act=intent,show=menu(mine.map(r=>summary(r)+' · '+r.status));
   if(intent==='list')return show;
   sessions[who]={step:'select',act,ids:mine.map(r=>r.id),until:now+1800000};return 'Elegí la cita por número o escribí SALIR.\n'+show;
  }
  return intent==='new'?start():null;
 }
 if(['salir','sair','cancelar','no','nao'].includes(t))return finish('Operación cancelada. Tus citas anteriores siguen iguales.');
 // A new explicit request with a professional can restart an unfinished booking,
 // but an already confirmed appointment is never altered by this restart.
 if(intent==='new'&&requestedStaff(t)&&!s.old)return start();
 if(s.step==='select'){
  const i=choice(t,s.ids),r=mine.find(r=>r.id===s.ids[i]);if(!r)return retry;
  s.old=r.id;s.customer=r.customer;s.phone=r.phone;
  if(s.act==='move'&&rows.some(x=>x.replaces===r.id&&x.status==='pendiente'))return finish('Ya tenés un cambio pendiente de aprobación.');
  if(s.act==='cancel'){s.step='cancel';return '¿Cancelar '+summary(r)+'? Escribí CONFIRMAR o SALIR.'}
  return askService();
 }
 if(s.step==='service'){
  const i=choice(t,catalog.map(v=>v[0]));
  if(!catalog[i])return retry;s.index=i;
  return s.person?askDate():askStaff();
 }
 if(s.step==='staff'){
  let i=choice(t,staff);if(i<0)i=staffIndex(t,staff);
  if(!staff[i])return 'No encontré un profesional único con ese nombre. '+retry;
  s.person=staff[i];return s.index===undefined?askService():askDate();
 }
 if(s.step==='date')return offerDate(t);
 const offerWhatsApp=()=>c.clientWhatsApp&&!who.startsWith('whatsapp:')&&phoneNumber(s.phone);
 const confirm=()=>{s.step='confirm';return 'Revisá tu cita antes de confirmar:\nServicio: '+s.slot.name+'\nProfesional: '+s.slot.person+'\nFecha y hora: '+s.slot.when+' ('+c.zone+')\nNombre: '+s.customer+'\nTeléfono: '+s.phone+'\nPrecio: $'+s.slot.price+'\n\n'+(c.approval?'Respondé SÍ para enviar la solicitud al equipo. Todavía no estará confirmada.':'Respondé SÍ para confirmar la reserva.')+(offerWhatsApp()?'\nPara recibir también avisos y recordatorios de esta cita en tu WhatsApp '+s.phone+', respondé CONFIRMAR WHATSAPP. Si respondés SÍ solo te avisaremos aquí. Podés escribir BAJA WHATSAPP en este chat.':'')+' Escribí SALIR para cancelar.'};
 if(s.step==='time'){
  const selected=selectedTime(t);
  if(!s.times.includes(selected))return retry;
  s.slot=options().find(r=>r.when.endsWith(' '+selected));if(!s.slot){s.step='date';return 'Horario ocupado. Indicá otra fecha.'}
  if(s.old)return confirm();
  s.step='name';return '¿A nombre de quién?';
 }
 if(s.step==='name'){
  const name=text.trim().replace(/^(?:me llamo|mi nombre es|soy|me chamo|meu nome e|meu nome é|sou)\s*/i,'').trim();
  if(name.length<2||name.length>90)return 'Ingresá tu nombre.';
  s.customer=name;s.step='phone';return 'Indicá tu teléfono con código de país.';
 }
 if(s.step==='phone'){const phone=t.replace(/^(?:(?:mi|meu|o meu)\s+(?:telefono|celular|numero)(?:\s+(?:es|e))?\s*:?\s*)/,'').replace(/[() .-]/g,'');if(!/^\+?\d{7,15}$/.test(phone))return 'Ingresá un teléfono válido.';s.phone=phone;return confirm()}
 const waConsent=!!(s.step==='confirm'&&offerWhatsApp()&&t==='confirmar whatsapp');
 if(!waConsent&&!/^(?:confirmar|confirmo|confirmado|si|sim|si[, ]+confirmo|sim[, ]+confirmo|si[, ]+confirmar|sim[, ]+confirmar|si[, ]+por favor|sim[, ]+por favor|confirmo la cita|confirmo a cita)[.!]*$/.test(t))return 'Escribí CONFIRMAR o SALIR.';
 const old=mine.find(r=>r.id===s.old);
 if(s.old&&!old)return finish('La cita cambió. Consultá tus citas nuevamente.');
 if(s.step==='cancel'){old.status='cancelada';queueChange(old,'cancel');
  for(const child of rows)if(child.replaces===old.id&&child.status==='pendiente'){child.status='cancelada';queueChange(child,'cancel')}
  return finish('Cita cancelada.')}
 // Recompute availability and use the freshly validated configured slot.
 const slot=s.step==='confirm'&&s.slot&&options().find(r=>r.start===s.slot.start);
 if(!slot){s.step='date';return 'Ese horario ya no está libre. Indicá otra fecha.'}
 if(old&&(!c.approval||old.status==='pendiente'))retire(old,slot.person);
 const r={...slot,replaces:old?.status==='confirmada'?old.id:old?.replaces,id:randomUUID(),who,customer:s.customer,phone:s.phone,status:c.approval?'pendiente':'confirmada'};
 r.waConsent=waConsent;queueChange(r,old?'move':'new');
 if(r.status==='confirmada')r.sent=elapsedWindows(r.start,now);
 rows.push(r);return finish((c.approval?'Solicitud recibida: cita pendiente de aprobación. Te avisaremos cuando el equipo confirme.':'Cita confirmada. Tu horario está reservado.')+'\n'+summary(r)+' ('+c.zone+').');
}

function retire(old,person){
 old.status='cancelada';old.notify=false;delete old.change;delete old.retry;
 if(old.person!==person)old.change='reassigned';
}

export function bookingStore(pool,options={}){
 let onAppointment=typeof options==='function'?options:options?.onAppointment;
 async function locked(id,fn,create=false){
  const q=await pool.connect();
  try{
   await q.query('BEGIN');
   if(create)await q.query("INSERT INTO public.knj_agenda(bot_id,data) VALUES($1,$2) ON CONFLICT DO NOTHING",[id,{config:defaults,rows:[],sessions:{}}]);
   const d=(await q.query('SELECT data FROM public.knj_agenda WHERE bot_id=$1 FOR UPDATE',[id])).rows[0]?.data;
   if(!d){await q.query('COMMIT');return null}
   const before=JSON.stringify(d),count=d.rows.length,beforeRows=onAppointment?JSON.parse(JSON.stringify(d.rows||[])):[];
   for(const [key,s] of Object.entries(d.sessions))if(s.until<Date.now())delete d.sessions[key];
   const result=await fn(d,q);
   const changed=before!==JSON.stringify(d);
   if(changed){
    for(const r of d.rows.slice(count)){
     if(d.config.crm&&r.who.startsWith('whatsapp:'))await q.query("INSERT INTO public.knj_tenant_contacts(bot_id,contact,name) VALUES($1,$2,$3) ON CONFLICT DO NOTHING",[id,r.who.slice(9),r.customer]);
    }
    await q.query('UPDATE public.knj_agenda SET data=$2 WHERE bot_id=$1',[id,d]);
   }
   const events=onAppointment&&changed?appointmentEvents(beforeRows,d.rows||[]):[];
   await q.query('COMMIT');
   // Emit only after the commit, fire-and-forget: a slow CRM webhook must
   // never block or fail the booking that produced the event.
   for(const {event,appointment} of events){
    try{const sent=onAppointment(id,event,appointment);if(sent?.catch)sent.catch(()=>{})}catch{}
   }
   return result;
  }catch(e){await q.query('ROLLBACK');throw e}finally{q.release()}
 }
 return {
  setOnAppointment(fn){onAppointment=typeof fn==='function'?fn:null},
  async initAgenda(){await pool.query('CREATE TABLE IF NOT EXISTS public.knj_agenda(bot_id bigint PRIMARY KEY REFERENCES public.knj_managed_bots(id) ON DELETE CASCADE,data jsonb NOT NULL)')},
  async bookingReply(id,who,body){
   const answer=await locked(id,d=>converse(d,who,body))??(bookingIntent(body)?unavailable:null);
   return answer?{answer,source:'rule'}:null;
  },
  async agenda(id,form,owner){
   return locked(id,async(d,q)=>{
    if(!form)return {config:d.config,rows:d.rows};
    const get=k=>String(form.get(k)||'').trim(),act=get('op');
    if(act==='settings'&&owner){
     const c=Object.fromEntries(Object.entries(defaults).map(([k,v])=>[k,typeof v==='boolean'?form.has(k):typeof v==='number'?Number(get(k)):get(k).slice(0,1200)]));
     if(!form.has('alertSettings')&&!form.has('reminder24')&&!form.has('reminder1')&&!form.has('reminder15')){c.reminder24=true;c.reminder1=true}
     if(get('staffWhatsApp').length>1200)throw Error('settings');
     validate(c);d.config=c;d.sessions={};
     for(const row of d.rows)if(row.retry){delete row.retry;row.failed=true}
     return;
    }
    const r=d.rows.find(x=>x.id===get('id')&&x.status!=='cancelada'&&x.start>Date.now());
    if(act==='new'&&d.config.enabled){
     const who=get('who'),[kind,peer]=who.split(':');
     if(!['whatsapp','telegram','webchat','instagram'].includes(kind)||!peer||who!==kind+':'+peer||!get('customer')||!/^\+?[0-9 -]{7,22}$/.test(get('phone')))throw Error('contact');
     if(kind!=='whatsapp'&&d.config.clientWhatsApp&&form.has('waConsent')&&!phoneNumber(get('phone')))throw Error('contact');
     const found=kind==='whatsapp'?await q.query('SELECT 1 FROM public.knj_runtime_messages WHERE bot_id=$1 AND contact=$2 LIMIT 1',[id,peer]):await q.query('SELECT 1 FROM public.knj_channel_threads WHERE bot_id=$1 AND kind=$2 AND id=$3',[id,kind,peer]);
     if(!found.rowCount)throw Error('unknown');
     const slot=available(d.config,d.rows,get('date'),Number(get('service')),get('person'),Date.now()).find(x=>x.when.endsWith(' '+get('hour')));
     if(!slot)throw Error('slot');
     d.rows.push({...slot,id:randomUUID(),who,customer:get('customer').slice(0,90),phone:get('phone'),waConsent:!!(kind!=='whatsapp'&&d.config.clientWhatsApp&&form.has('waConsent')&&phoneNumber(get('phone'))),status:'confirmada',notify:true,change:'new'});
    }else if(r&&['confirmada','cancelada'].includes(act)&&r.status!==act){r.status=act;queueChange(r,act==='confirmada'&&r.replaces?'move':act,true);
     if(act==='confirmada'&&r.replaces){
      const previous=d.rows.find(x=>x.id===r.replaces&&x.who===r.who&&x.status==='confirmada');
      if(previous)retire(previous,r.person);
     }
     if(act==='cancelada')for(const child of d.rows)if(child.replaces===r.id&&child.status==='pendiente'){child.status='cancelada';queueChange(child,'cancel')}}
    else if(r&&act==='move'){
     const i=services(d.config).findIndex(v=>v[0]===r.name);
     const slot=available(d.config,d.rows,get('date'),i,r.person,Date.now(),r.id).find(x=>x.when.endsWith(' '+get('hour')));
     if(!slot)throw Error('slot');
     Object.assign(r,slot,{sent:[]});queueChange(r,'move',true);
    }else throw Error('invalid');
    delete d.sessions[r?.who||get('who')];
   },true);
  },
  async agendaTick(send){
   const ids=await pool.query("SELECT bot_id FROM public.knj_agenda WHERE data->'config'->>'enabled'='true'");
   for(const {bot_id:id} of ids.rows){
    const jobs=await locked(id,d=>collectAlerts(d,Date.now(),summary));
    for(const job of jobs||[]){
     try{
      await send(id,job.who,job.text,job.role);
     }catch(e){
      await locked(id,d=>{
       const r=d.rows.find(x=>x.id===job.rid);
       if(!r||r.start!==job.start||r.change)return;
       if(e?.code==='WA_NOT_CONNECTED'&&job.until>Date.now()+60000){
        (r.retry??=[]).push(job);
       }else r.failed=true;
      });
     }
    }
   }
  }
 };
}

const esc=v=>String(v??'').replace(/[&<>"']/g,x=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[x]));
export function agendaView({config:c,rows},bot,csrf,owner,q,error,now=Date.now(),{tasks=[],taskPanel="",contacts=[],threads=[]}={}){
 const base='/customer-workspace?module=tasks&bot='+encodeURIComponent(bot)+'&agenda=1';
 const today=local(c,now).slice(0,10),shift=(date,n)=>new Date(Date.parse(date)+n*day).toISOString().slice(0,10);
 const validDate=v=>/^\d{4}-\d\d-\d\d$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
 const view=['day','pending','upcoming','history'].includes(q.get('view'))?q.get('view'):(rows.some(r=>r.status==='pendiente'&&r.start>now)?'pending':'upcoming');
 const date=validDate(q.get('date'))&&q.get('date')<'9999-12-01'?q.get('date'):(view==='history'?shift(today,-29):today);
 const span=[1,7,30].includes(+q.get('span'))?+q.get('span'):(view==='history'?30:7);
 const who=q.get('who')||'',catalog=services(c),staff=list(c.staff);
 const params=(values={})=>base+'&'+new URLSearchParams({view,date,span,...(who?{who}:{}),...values}).toString();
 const hidden=(name,value)=>'<input type="hidden" name="'+esc(name)+'" value="'+esc(value)+'">';
 const getForm=(body,includeSpan=true)=>'<form method="get" action="/customer-workspace">'+hidden('module','tasks')+hidden('agenda','1')+hidden('bot',bot)+hidden('view',view)+(includeSpan?hidden('span',span):'')+(who?hidden('who',who):'')+body+'</form>';
 const actionQuery=new URLSearchParams(q);actionQuery.set('agenda','1');actionQuery.set('module','tasks');actionQuery.set('bot',bot);actionQuery.delete('saved');
 const post=body=>'<form method="post" action="/customer-workspace?'+esc(actionQuery.toString())+'">'+hidden('csrf',csrf)+body+'</form>';
 const field=(k,label,type='text',value='',required=true,attrs='')=>'<label>'+label+'<input name="'+k+'" type="'+type+'" value="'+esc(value)+'" '+(required?'required ':'')+attrs+'></label>';
 const select=(name,label,opts,selected)=>'<label>'+label+'<select name="'+name+'" required>'+opts.map(([value,text])=>'<option value="'+esc(value)+'" '+(String(value)===String(selected)?'selected':'')+'>'+esc(text)+'</option>').join('')+'</select></label>';
 const link=(label,href,cls='secondary')=>'<a class="agenda-link '+cls+'" href="'+esc(href)+'">'+esc(label)+'</a>';
 const niceDate=d=>new Intl.DateTimeFormat('es-UY',{weekday:'long',day:'numeric',month:'long',timeZone:'UTC'}).format(new Date(d+'T00:00:00Z'));
 const channel={whatsapp:'WhatsApp',telegram:'Telegram',webchat:'Chat web',instagram:'Instagram'};
 const stateLabel={pendiente:'Por confirmar',confirmada:'Confirmada',cancelada:'Cancelada'};
 const pending=rows.filter(r=>r.status==='pendiente'&&r.start>now);
 const upcoming=rows.filter(r=>r.status==='confirmada'&&r.start>now);
 const history=rows.filter(r=>r.start<=now||r.status==='cancelada');
 const tab=(key,label,count)=>'<a href="'+esc(params({view:key,date:key==='history'?shift(today,-29):today,span:key==='history'?30:7}))+'" '+(view===key?'aria-current="page"':'')+'>'+label+' <b>'+count+'</b></a>';
 const status=r=>'<span class="agenda-status '+esc(r.status)+'">'+esc(stateLabel[r.status]||r.status)+'</span>';
 const row=r=>{
  const [kind,key]=r.who.split(':'),href=(kind==='whatsapp'?'/customer-inbox?contact=':'/channel-inbox?thread=')+encodeURIComponent(key)+'&bot='+encodeURIComponent(bot);
  const active=r.status!=='cancelada'&&r.start>now;
  return '<article class="agenda-appointment"><div class="agenda-time"><strong>'+esc(local(c,r.start).slice(-5))+'</strong><small>hasta '+esc(r.end?local(c,r.end).slice(-5):'—')+'</small></div><div class="agenda-person"><div class="agenda-title"><strong>'+esc(r.customer)+'</strong>'+status(r)+'</div><p>'+esc(r.name)+' · '+esc(r.person)+(Number(r.price)>0?' · $'+esc(r.price):'')+'</p><small>'+esc(r.phone)+' · '+esc(channel[kind]||kind)+'</small>'+(r.replaces&&r.status==='pendiente'?'<p><small>Solicitud de cambio de horario</small></p>':'')+(r.failed?'<p class="error" role="alert">Algún aviso no se pudo enviar. Revisá el canal y la conexión.</p>':'')+'</div><div class="agenda-actions">'+(active&&r.status==='pendiente'?post(hidden('id',r.id)+'<button name="op" value="confirmada">Confirmar cita</button>'):'')+link('Ver conversación',href)+(active?'<details><summary>Más acciones</summary><div class="agenda-more">'+link('Cambiar horario',params({move:r.id,date:local(c,r.start).slice(0,10),preview:'1'}))+post(hidden('id',r.id)+'<details><summary class="agenda-danger">Cancelar cita</summary><p>Se cancelará este horario y se avisará al cliente.</p><button class="secondary agenda-danger" name="op" value="cancelada">Sí, cancelar cita</button></details>')+'</div></details>':'')+'</div></article>';
 };
 const source=view==='day'?rows.filter(r=>r.status!=='cancelada'):view==='pending'?pending:view==='upcoming'?upcoming:history;
 const visible=source.filter(r=>view==='pending'||(local(c,r.start).slice(0,10)>=date&&local(c,r.start).slice(0,10)<shift(date,view==='day'?1:span))).sort((a,b)=>view==='history'?b.start-a.start:a.start-b.start);
 const grouped=new Map();
 for(const r of visible){const d=local(c,r.start).slice(0,10);if(!grouped.has(d))grouped.set(d,[]);grouped.get(d).push(r)}
 const calendar=Array.from(grouped,([d,items])=>'<section class="agenda-day card"><h2>'+esc(niceDate(d))+' <small>'+items.length+(items.length===1?' cita':' citas')+'</small></h2>'+items.map(row).join('')+'</section>').join('');
 const windowFilter=view==='day'?'<h2>'+esc(niceDate(date))+'</h2>':view==='pending'?'<p class="agenda-hint">Todas las solicitudes futuras que esperan tu confirmación.</p>':'<div class="agenda-filter">'+link('‹ Anterior',params({date:shift(date,-span)}))+getForm(field('date','Desde','date',date)+select('span','Período',[[1,'1 día'],[7,'7 días'],[30,'30 días']],span)+'<button class="secondary">Ver fechas</button>',false)+link('Siguiente ›',params({date:shift(date,span)}))+link('Hoy',params({date:today}))+'</div>';
 const settings=owner?'<details id="configurar" class="card agenda-settings" '+(q.has('settings')||error&&!who&&!q.has('move')?'open':'')+'><summary>Configuración de la agenda</summary>'+post(
 '<div class="agenda-checks">'+Object.entries({enabled:'Permitir reservas por chat',approval:'Confirmación manual por el equipo',crm:'Agregar contactos de WhatsApp al CRM'}).map(([k,v])=>'<label><input type="checkbox" name="'+k+'" '+(c[k]?'checked':'')+'>'+v+'</label>').join('')+'</div><h3>Avisos por WhatsApp</h3>'+hidden('alertSettings','1')+
 '<p>Indicá números con código de país. Dejá en blanco los destinatarios que no deban recibir avisos de solicitudes, confirmaciones, cambios y cancelaciones.</p>'+
 field('ownerWhatsApp','WhatsApp del propietario','tel',c.ownerWhatsApp||'',false,'placeholder="+59899123456"')+
 '<label>WhatsApp de profesionales (una línea por profesional, nombre exacto y número)<textarea name="staffWhatsApp" maxlength="1200" placeholder="Maiko|+59899123456">'+esc(c.staffWhatsApp||'')+'</textarea></label>'+
 '<div class="agenda-checks">'+Object.entries({clientWhatsApp:'Ofrecer avisos por WhatsApp al cliente de chat web o Telegram con su autorización',reminders:'Enviar recordatorios a los destinatarios de citas confirmadas',reminder24:'24 horas antes',reminder1:'1 hora antes',reminder15:'15 minutos antes'}).map(([k,v])=>'<label><input type="checkbox" name="'+k+'" '+((c[k]??defaults[k])?'checked':'')+'>'+v+'</label>').join('')+
 '</div><p>Los clientes mantienen los avisos en el canal original. Para enviar por WhatsApp, vinculá la instancia de este bot.</p><h3>Disponibilidad</h3><div class="agenda-fields">'+field('zone','Zona horaria','text',c.zone)+field('days','Días (lunes = 1, domingo = 7)','text',c.days)+field('open','Apertura','time',c.open)+field('close','Cierre','time',c.close)+field('pause','Descanso (HH:MM-HH:MM)','text',c.pause,false)+field('holidays','Fechas cerradas (AAAA-MM-DD)','text',c.holidays,false)+'</div><h3>Profesionales y servicios</h3><div class="agenda-fields">'+field('staff','Profesionales separados por coma','text',c.staff)+field('capacity','Cupos por profesional','number',c.capacity,true,'min="1" max="30"')+'</div><label>Servicios (nombre|minutos|precio, uno por línea)<textarea required name="services">'+esc(c.services)+'</textarea></label><button name="op" value="settings">Guardar configuración</button>')+'</details>':'';
 // A separate availability step prevents typing an occupied time or accidentally submitting another action.
 const moving=rows.find(r=>r.id===q.get('move')&&r.status!=='cancelada'&&r.start>now);
 const create=!!who&&c.enabled&&!moving;
 let editor='';
 if(moving||create){
  const idx=moving?catalog.findIndex(v=>v[0]===moving.name):Number(q.get('service')||0);
  const person=moving?moving.person:(staff.includes(q.get('person'))?q.get('person'):staff[0]);
  const service=Number.isInteger(idx)&&catalog[idx]?idx:-1;
  const bookingDate=date<today?today:date,preview=q.get('preview')==='1'&&service>=0;
  const slots=preview?available(c,rows,bookingDate,service,person,now,moving?.id):[];
  const controls=(moving?hidden('move',moving.id):select('service','Servicio',catalog.map(([n,m,p],i)=>[i,n+' · '+m+' min'+(+p?' · $'+p:'')]),service)+select('person','Profesional',staff.map(n=>[n,n]),person))+field('date','Fecha','date',bookingDate,true,'min="'+today+'" max="'+shift(today,90)+'"')+hidden('preview','1')+'<button class="secondary">Buscar horarios</button>';
  const bookingForm=slots.length?post((moving?hidden('id',moving.id):hidden('who',who)+hidden('service',service)+hidden('person',person)+field('customer','Nombre del cliente')+field('phone','Teléfono con código de país','tel')+(c.clientWhatsApp&&!who.startsWith('whatsapp:')?'<label><input type="checkbox" name="waConsent"> El cliente autorizó recibir avisos de esta cita en su WhatsApp</label>':''))+hidden('date',bookingDate)+select('hour','Horario disponible',[['','Elegí una hora'],...slots.map(x=>[x.when.slice(-5),x.when.slice(-5)])],'')+'<p>'+esc(catalog[service][0]+' · '+person+' · '+niceDate(bookingDate))+'</p><button name="op" value="'+(moving?'move':'new')+'">'+(moving?'Guardar nuevo horario':'Confirmar cita')+'</button>'):'';
  editor='<section class="card agenda-editor"><div class="agenda-head"><h2>'+(moving?'Cambiar horario · '+esc(moving.customer):'Nueva cita desde la conversación')+'</h2>'+link('Cerrar',base+'&view='+view)+'</div>'+(moving?'<p>'+esc(moving.name)+' · '+esc(moving.person)+' · Horario actual: '+esc(local(c,moving.start))+'</p>':'')+'<h3>1. Elegí fecha'+(moving?'':' y profesional')+'</h3>'+getForm(controls)+(preview?'<h3>2. '+(slots.length?'Seleccioná un horario libre':'No hay horarios libres')+'</h3>'+(slots.length?bookingForm:'<p>Elegí otra fecha o profesional y buscá nuevamente.</p>'):(moving&&service<0?'<p class="error">El servicio original ya no está configurado. Revisá la configuración antes de cambiar esta cita.</p>':''))+'</section>';
 }
 const notices={'1':'Tarea guardada.',confirmada:'Cita confirmada. Aviso al cliente pendiente de envío.',cancelada:'Cita cancelada. Aviso al cliente pendiente de envío.',move:'Horario actualizado. Aviso al cliente pendiente de envío.',new:'Cita registrada. Aviso al cliente pendiente de envío.',settings:'Configuración guardada.'};
 const month=date.slice(0,7)+'-01',offset=(new Date(month).getUTCDay()+6)%7;
 const monthName=new Intl.DateTimeFormat('es-UY',{month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(month));
 const marks=new Map();
 function mark(d,type){if(!marks.has(d))marks.set(d,new Set());marks.get(d).add(type)}
 for(const r of rows)if(r.status!=='cancelada')mark(local(c,r.start).slice(0,10),r.status);
 const due=t=>t.due instanceof Date?t.due.toISOString().slice(0,10):String(t.due||'').slice(0,10);
 const openTasks=tasks.filter(t=>!t.done);
 for(const t of openTasks)mark(due(t),'task');
 const dayLink=d=>params({date:d,view:'day',span:1});
 const cells=Array.from({length:42},(_,i)=>{
  const d=shift(month,i-offset),tags=[...(marks.get(d)||[])];
  return '<a href="'+esc(dayLink(d))+'" class="'+(d.slice(0,7)!==month.slice(0,7)?'outside ':'')+(d===today?'today':'')+'" '+(date===d?'aria-current="date"':'')+' aria-label="'+esc(niceDate(d)+' '+tags.map(t=>stateLabel[t]||'Tareas').join(', '))+'">'+Number(d.slice(-2))+'<span>'+tags.map(t=>'<i class="'+esc(t)+'"></i>').join('')+'</span></a>';
 }).join('');
 const picker='<div class="card ag-month"><div class="agenda-head"><a aria-label="Mes anterior" href="'+esc(dayLink(shift(month,-1).slice(0,7)+'-01'))+'">‹</a><strong>'+esc(monthName)+'</strong><a aria-label="Mes siguiente" href="'+esc(dayLink(shift(month,32).slice(0,7)+'-01'))+'">›</a></div><div class="ag-grid">'+[...'LMXJVSD'].map(v=>'<small>'+v+'</small>').join('')+cells+'</div><div class="ag-key"><span><i class="pendiente"></i>Pendiente</span><span><i class="confirmada"></i>Confirmada</span><span><i class="task"></i>Tarea</span></div></div>';
 const peers=[...contacts.filter(x=>/@(s\.whatsapp\.net|lid)$/.test(x.contact)).map(x=>['whatsapp:'+x.contact,'WhatsApp · '+(x.name||x.contact.split('@')[0])]),...threads.map(x=>[x.kind+':'+x.id,(channel[x.kind]||x.kind)+' · '+(x.name||'#'+x.id)])];
 const choose=c.enabled&&!editor?'<details class="card ag-add" '+(q.has('new')?'open':'')+'><summary>＋ Nueva cita</summary>'+(peers.length?getForm(hidden('date',date)+select('who','Conversación del cliente',[['','Elegí un cliente'],...peers],'')+'<button>Continuar</button>'):'<p>No hay conversaciones disponibles para vincular.</p>')+'</details>':'';
 const dayTasks=view==='day'?openTasks.filter(t=>due(t)===date):[];
 const taskList=dayTasks.length?'<div class="card ag-due"><h2>Tareas del día</h2>'+dayTasks.map(t=>'<p>'+esc(t.title)+'</p>').join('')+'</div>':'';
 const flash=error?'<p class="error" role="alert">No se guardó el cambio. Revisá la disponibilidad, los números internacionales y los nombres de profesionales. Si activás recordatorios, elegí al menos un horario.</p>':Object.hasOwn(notices,q.get('saved'))?'<p class="agenda-notice" role="status">'+notices[q.get('saved')]+'</p>':'';
 return '<div class="agenda"><header class="agenda-head"><div><h1>Agenda y tareas</h1><p>'+esc(c.zone)+' · '+(!c.enabled?'Reservas desactivadas':c.approval?'Confirmación manual':'Confirmación automática')+'</p></div>'+link('Hoy',dayLink(today))+'</header>'+flash+
 '<div class="ag-layout"><div class="ag-sidebar">'+choose+picker+(owner&&!c.enabled?'<p>Activá las reservas en la configuración de esta agenda.</p>':'')+'</div><div class="ag-body">'+editor+
 '<nav class="agenda-tabs" aria-label="Filtrar citas">'+tab('pending','Por confirmar',pending.length)+tab('upcoming','Próximas',upcoming.length)+tab('history','Historial',history.length)+'</nav>'+windowFilter+taskList+
 (calendar||'<div class="card agenda-empty"><h2>'+(view==='pending'?'No hay citas pendientes':view==='day'?'Sin citas este día':'Sin citas en estas fechas')+'</h2></div>')+'</div></div>'+
 (taskPanel?'<details id="tareas" class="card ag-tasks" '+(q.has('tasks')?'open':'')+'><summary>Tareas de seguimiento · '+openTasks.length+' pendientes</summary>'+taskPanel+'</details>':'')+settings+'</div><script src="/assets/agenda.js?v=1" defer></script>';
}

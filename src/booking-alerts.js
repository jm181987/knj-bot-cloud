const windows=[24,1,0.25];
export function phoneNumber(value){
 const digits=String(value||'').replace(/[() .-]/g,'').replace(/^\+/,'');
 return /^[1-9]\d{6,14}$/.test(digits)?digits:'';
}
export function staffNumbers(config){
 const result=new Map();
 for(const line of (config.staffWhatsApp||'').split('\n')){
  if(!line.trim())continue;
  const [person,phone,...extra]=line.split('|').map(v=>v.trim());
  if(extra.length||!phoneNumber(phone)||result.has(person)||!config.staff.split(/[,\n]/).map(s=>s.trim()).includes(person))throw Error('settings');
  result.set(person,phoneNumber(phone));
 }
 return result;
}
export function validateAlerts(c){
 if(c.ownerWhatsApp&&!phoneNumber(c.ownerWhatsApp))throw Error('settings');
 staffNumbers(c);
 if(c.reminders&&!windows.some(h=>enabled(c,h)))throw Error('settings');
}
const enabled=(c,h)=>h===24?c.reminder24!==false:h===1?c.reminder1!==false:!!c.reminder15;
export const elapsedWindows=(start,now)=>windows.filter(h=>start-now<=h*3600000);
const toWhatsApp=number=>'whatsapp:'+number+'@s.whatsapp.net';
export function queueChange(r,change,notify=false){
 r.change=change;r.notify=notify;r.failed=false;
 delete r.retry;
}
export function collectAlerts(d,now,summary){
 const c=d.config,staff=staffNumbers(c),jobs=[];
 for(const r of d.rows){
  if(r.source==='crm')continue; // CRM-originated: the CRM owns its notices
  if(r.start<=now)continue;
  const elapsed=elapsedWindows(r.start,now);
  const h=elapsed.at(-1),due=h&&enabled(c,h)&&!r.sent?.includes(h);
  const reminder=c.reminders&&r.status==='confirmada'&&due;
  const event=r.change||r.notify;
  if(!event&&!reminder){
   if(r.retry){
    for(const item of r.retry)if(item.until>now)jobs.push({...item,rid:r.id,start:r.start});else r.failed=true;
    delete r.retry;
   }
   continue;
  }
  const targets=new Map();
  const client=r.who.startsWith('whatsapp:')?r.who:
   c.clientWhatsApp&&r.waConsent&&phoneNumber(r.phone)?toWhatsApp(phoneNumber(r.phone)):null;
  if(r.notify||!event)targets.set(r.who,'cliente');
  if(r.change!=='reassigned'&&client&&client!==r.who)targets.set(client,'cliente');
  function internal(number,role){
   if(!number)return;
   const who=toWhatsApp(number);
   if(who!==client&&who!==r.who&&!targets.has(who))targets.set(who,role);
  }
  if(r.change!=='reassigned')internal(phoneNumber(c.ownerWhatsApp),'propietario');
  internal(staff.get(r.person),'profesional');
  if(r.change==='reassigned'&&staff.get(r.person)===phoneNumber(c.ownerWhatsApp))targets.clear();
  const title=!event?'Recordatorio de cita':r.change==='move'?
   (r.status==='pendiente'?'Cambio pendiente de aprobación':'Cita reprogramada'):
   r.status==='pendiente'?'Nueva solicitud pendiente de aprobación':'Cita '+r.status;
  for(const [who,role] of targets){
   const text=title+'. '+summary(r)+' ('+c.zone+').'+(role==='cliente'?'':'\nCliente: '+r.customer+' · '+r.phone);
   jobs.push({rid:r.id,start:r.start,who,role,text,until:Math.min(r.start,now+10*60000)});
  }
  delete r.change;delete r.retry;r.notify=false;
  if(r.status==='confirmada')r.sent=[...new Set([...(r.sent||[]),...elapsed])];
 }
 return jobs;
}

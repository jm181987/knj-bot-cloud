const alarm='operator-unread';
const title=chrome.runtime.getManifest().action.default_title;
let revision=0;
async function show(count){
 const text=count>999?'999+':count?String(count):'';
 await Promise.all([
  chrome.action.setBadgeBackgroundColor({color:'#C61E40'}),
  chrome.action.setBadgeTextColor({color:'#FFFFFF'}),
  chrome.action.setBadgeText({text}),
  chrome.action.setTitle({title:count?title+' · '+count+(count===1?' mensaje sin leer':' mensajes sin leer'):title})
 ]);
}
async function refresh(){
 const request=++revision;
 try{
  const {origin,bot}=await fetch(chrome.runtime.getURL('config.json')).then(r=>r.json());
  let token='';
  try{
   const saved=(await chrome.storage?.local?.get('knjExtensionSession'))?.knjExtensionSession;
   if(saved?.token&&saved.kind==='password'&&saved.bot===bot&&saved.origin===origin&&(!saved.expiresAt||saved.expiresAt>Date.now()))token=saved.token;
  }catch{}
  if(!token){if(request===revision)await show(0);return}
  const r=await fetch(origin+'/channel-inbox?operator=2&badge=1&bot='+encodeURIComponent(bot),{
   credentials:'omit',cache:'no-store',redirect:'manual',signal:AbortSignal.timeout(15000),
   headers:token?{'X-Extension-Session':token,'X-KNJ-Extension':'1'}:{'X-KNJ-Extension':'1'}
  });
  if(token&&r.status===401){
   // Solo se borra si sigue guardado el token que falló: si el usuario ya
   // volvió a entrar, la sesión nueva no se toca.
   try{
    const current=(await chrome.storage?.local?.get('knjExtensionSession'))?.knjExtensionSession;
    if(current?.token===token)await chrome.storage?.local?.remove('knjExtensionSession');
   }catch{}
  }
  let total=0;
  if(r.ok&&r.headers.get('content-type')?.includes('application/json')){
   total=(await r.json()).unread;
   if(!Number.isSafeInteger(total)||total<0)return;
  }else if(r.status>=500)return;
  if(request===revision)await show(total);
 }catch{/* Keep the last known count during temporary network outages. */}
}
async function initialize(){
 if(!await chrome.alarms.get(alarm)){
  const version=Number(navigator.userAgent.match(/Chrom(?:e|ium)\/(\d+)/)?.[1]);
  await chrome.alarms.create(alarm,{periodInMinutes:version>=120?0.5:1});
 }
 await refresh();
}
chrome.sidePanel.setPanelBehavior({openPanelOnActionClick:true});
chrome.runtime.onInstalled.addListener(initialize);
chrome.runtime.onStartup.addListener(initialize);
chrome.alarms.onAlarm.addListener(event=>{if(event.name===alarm)return refresh()});
chrome.runtime.onMessage.addListener((message,sender,respond)=>{
 if(sender.url!==chrome.runtime.getURL('panel.html')||message?.type!=='operator-badge')return;
 const count=message.count;
 if(count===undefined)refresh().then(()=>respond(true));
 else if(Number.isSafeInteger(count)&&count>=0){revision++;show(count).then(()=>respond(true))}
 else return;
 return true;
});

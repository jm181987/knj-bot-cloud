import {createHmac} from 'node:crypto';
import {channelId} from './channel-runtime.js';
import {validContact,displayContact} from './customer-inbox.js';

async function mergedThreads(bot,actor,runtime,wa){
 // Una fuente caída (WhatsApp, Telegram o chat web) no cierra la bandeja:
 // se muestra con las demás y el fallo queda en el registro del servidor.
 const source=(kind,load)=>Promise.resolve().then(load).catch(e=>{
  console.error('Operator inbox source failed:',kind,e?.code||e?.name||'unknown');return []});
 const [web,telegram,instagram,official,whatsapp]=await Promise.all([
  source('webchat',()=>runtime.operatorThreads(bot,actor,'webchat')),
  source('telegram',()=>runtime.operatorThreads(bot,actor,'telegram')),
  source('instagram',()=>runtime.operatorThreads(bot,actor,'instagram')),
  source('whatsapp_official',()=>runtime.operatorThreads(bot,actor,'whatsapp_official')),
  source('whatsapp',()=>wa.tenant('runtimeOperatorChats',bot,actor))
 ]);
 const tag=(rows,kind)=>rows.map(t=>({...t,kind,id:kind+':'+t.id}));
 return [...tag(web,'webchat'),...tag(telegram,'telegram'),...tag(instagram,'instagram'),...tag(official,'whatsapp_official'),
  ...tag(whatsapp.filter(t=>validContact(t.contact)).map(({contact,...t})=>({...t,name:displayContact(contact,t.name)})),'whatsapp')]
  .sort((a,b)=>Date.parse(b.created_at)-Date.parse(a.created_at));
}

// The parent route validates the account's grant for this bot on every request.
export async function operatorInbox({req,res,bot,actor,csrf,allowed,role,runtime,multibot:wa,readForm,q,passwordAccess=false}){
 const reply=(status,data)=>{
  res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'});
  res.end(JSON.stringify(data));return true;
 };
 if(!actor||!csrf||!allowed||!['owner','agent','viewer'].includes(role)){console.warn('Operator inbox rejected: operator_forbidden');return reply(403,{code:'operator_forbidden',message:'Esta sesión no puede atender la bandeja de este bot.'})}
 const multi=q.get('operator')==='2',key=q.get('thread')||'';
 const [kind,id]=multi&&key?key.split(':'):['webchat',key];
 if(key&&(!channelId(id)||!['whatsapp','telegram','webchat','instagram','whatsapp_official'].includes(kind)||(multi&&key!==kind+':'+id)))return reply(400,{});
 const whatsapp=kind==='whatsapp';
 const list=()=>multi?mergedThreads(bot,actor,runtime,wa):runtime.operatorThreads(bot,actor);
 const token=createHmac('sha256',csrf).update((multi?'operator-v2:':'operator:')+bot).digest('hex');
 const write=role!=='viewer';
 if(req.method==='POST'){
  if(!id||!/^chrome-extension:\/\/[a-p]{32}$/.test(req.headers.origin||'')||req.headers['x-operator-token']!==token){console.warn('Operator inbox rejected: operator_token');return reply(403,{code:'operator_token',message:'La bandeja se desincronizó. Ciérrala y vuelve a abrirla.'})}
 }else if(req.method!=='GET')return reply(405,{});
 try{
  if(req.method==='GET'&&q.get('badge')==='1'){
   const threads=await list();
   return reply(200,{unread:threads.reduce((total,t)=>total+t.unread,0)});
  }
  let thread=null;
  if(id&&whatsapp){
   thread=await wa.tenant('runtimeOperatorContact',bot,id);
   if(!validContact(thread?.contact))return reply(404,{});
  }else if(id){
   try{thread=await runtime.thread(bot,id)}catch{return reply(404,{})}
   if(thread?.kind!==kind||!thread.allowed&&!passwordAccess)return reply(404,{});
  }
  if(req.method==='POST'){
   const form=await readForm(req),action=form.get('action');
   if(action==='read'){
    const through=form.get('through');
    if(!channelId(through))return reply(400,{});
    if(whatsapp)await wa.tenant('runtimeReadThrough',bot,actor,thread.contact,through);
    else await runtime.operatorRead(bot,id,actor,through,kind);
   }else{
    if(!write)return reply(403,{code:'operator_read_only',message:'Tu acceso a esta bandeja es de solo lectura.'});
    if(!thread.enabled)return reply(409,{code:'channel_paused',message:'Este canal está pausado o desconectado. La conversación se puede ver, pero no responder hasta que se reconecte.'});
    if(action==='send'){
     if(whatsapp)await wa.send(bot,thread.contact,form.get('body'));
     else await runtime.send(bot,id,form.get('body'),actor);
    }else if(action==='manual'||action==='auto'){
     if(whatsapp)await wa.setManual(bot,thread.contact,action==='manual');
     else await runtime.mode(bot,id,action==='manual',actor);
    }else return reply(400,{});
   }
   return reply(200,{ok:true});
  }
  const threads=await list();
  let messages=[];
  if(whatsapp){
   thread.name=threads.find(t=>t.id===key)?.name||displayContact(thread.contact);
   thread.manual=await wa.manual(bot,thread.contact);
   messages=(await wa.chat(bot,thread.contact)).map(m=>({
    id:String(m.id),direction:m.direction,created_at:m.created_at,
    body:m.wa_revoked_at?'[Mensaje eliminado]':m.body||m.attachment_name||'[Adjunto]'
   }));
  }else if(thread)messages=await runtime.history(bot,id);
  return reply(200,{token,write,threads,thread:thread&&{id:key,kind,name:thread.name,manual:thread.manual,enabled:thread.enabled,last_inbound_at:thread.last_inbound_at||null},
   messages:messages.map(({id,direction,body,source,created_at})=>({id,direction,body,source,created_at}))});
 }catch(e){return reply(400,{message:String(e.code||'').startsWith('CHANNEL_')?e.message:'No se pudo completar la operación.'})}
}

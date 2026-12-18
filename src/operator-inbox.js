import {createHmac} from 'node:crypto';
import {channelId} from './channel-runtime.js';

// Called only after the portal has resolved the signed-in account and its grant for this bot.
export async function operatorInbox({req,res,bot,actor,csrf,allowed,role,runtime,readForm,q}){
 const reply=(status,data)=>{
  res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'});
  res.end(JSON.stringify(data));return true;
 };
 if(!actor||!csrf||!allowed||!['owner','agent','viewer'].includes(role))return reply(403,{});
 if(req.method==='GET'&&q.get('badge')==='1'){
  const threads=await runtime.operatorThreads(bot,actor);
  return reply(200,{unread:threads.reduce((total,t)=>total+t.unread,0)});
 }
 const token=createHmac('sha256',csrf).update('operator:'+bot).digest('hex');
 const write=role!=='viewer',id=q.get('thread');
 if(id&&!channelId(id))return reply(400,{});
 let thread=null;
 if(id){
  try{thread=await runtime.thread(bot,id)}catch{return reply(404,{})}
  if(thread?.kind!=='webchat'||!thread.allowed)return reply(404,{});
 }
 if(req.method==='POST'){
  if(!thread||!/^chrome-extension:\/\/[a-p]{32}$/.test(req.headers.origin||'')||req.headers['x-operator-token']!==token)return reply(403,{});
  try{
   const form=await readForm(req),action=form.get('action');
   if(action==='read'){
    const through=form.get('through');
    if(!channelId(through))return reply(400,{});
    await runtime.operatorRead(bot,id,actor,through);
   }else{
    if(!write||!thread.enabled)return reply(403,{});
    if(action==='send')await runtime.send(bot,id,form.get('body'),actor);
    else if(action==='manual'||action==='auto')await runtime.mode(bot,id,action==='manual',actor);
    else return reply(400,{});
   }
   return reply(200,{ok:true});
  }catch(e){return reply(400,{message:String(e.code||'').startsWith('CHANNEL_')?e.message:'No se pudo completar la operación.'})}
 }
 if(req.method!=='GET')return reply(405,{});
 const threads=await runtime.operatorThreads(bot,actor);
 const messages=thread?await runtime.history(bot,id):[];
 return reply(200,{token,write,threads,thread:thread&&{id,name:thread.name,manual:thread.manual,enabled:thread.enabled},
  messages:messages.map(({id,direction,body,source,created_at})=>({id,direction,body,source,created_at}))});
}

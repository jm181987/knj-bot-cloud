import {createBot,createProvider,createFlow,addKeyword,MemoryDB,EVENTS} from '@builderbot/bot';
import {BaileysProvider} from '@builderbot/provider-baileys';
import {createServer} from 'node:http';
import {createAdmin} from './admin.js';
import {configureReply} from './ai.js';
import {createDatabase} from './db.js';
const db=createDatabase();
try { await db.init(); } catch { console.error('Database initialization failed; check connectivity, TLS and permissions.'); await db.close(); process.exit(1); }

const {reply,enabled:aiEnabled}=configureReply({url:process.env.AI_GATEWAY_URL,key:process.env.AI_GATEWAY_KEY,model:process.env.AI_MODEL||'claude',prompt:process.env.AI_SYSTEM_PROMPT||'Eres un asistente de atención al cliente. No inventes información.',fallback:process.env.BOT_FALLBACK_MESSAGE||undefined});
console.log(aiEnabled?'AI gateway configured':'AI disabled; using predefined response');
let active=0;
const flow=addKeyword(EVENTS.WELCOME).addAction(async(ctx,{flowDynamic})=>{
  if(typeof ctx.body!=='string'||!ctx.body.trim()) return;
  if(active>=4) return flowDynamic('Estamos atendiendo otras consultas. Intenta nuevamente en un momento.');
  active++;
  try { const answer=await reply(ctx.body); await flowDynamic(answer); try { await db.save(ctx.from,ctx.body,answer); } catch { console.error('Conversation persistence failed'); } }
  catch { await flowDynamic('No puedo responder en este momento. Intenta más tarde.'); }
  finally { active--; }
});
const provider=createProvider(BaileysProvider);
await createBot({flow:createFlow([flow]),provider,database:new MemoryDB()});
const admin=createAdmin({db,aiEnabled});
createServer(async(req,res)=>{
  try {
  if(req.method==='GET'&&req.url==='/'){res.writeHead(303,{Location:'/login','Cache-Control':'no-store'});return res.end();}
  if(await admin(req,res))return;
  if(req.method==='GET'&&req.url==='/health'){
    try { await db.health(); res.writeHead(200,{'Content-Type':'application/json'}); return res.end(JSON.stringify({status:'ok',service:'KNJ BOT CLOUD',database:'ok'})); } catch { res.writeHead(503,{'Content-Type':'application/json'}); return res.end(JSON.stringify({status:'unavailable',database:'unavailable'})); }
  }
  res.writeHead(404);res.end();
  } catch { console.error('HTTP request failed'); if(!res.headersSent)res.writeHead(500,{'Content-Type':'text/plain'});res.end('Error interno'); }
}).listen(Number(process.env.PORT||3000),'0.0.0.0');

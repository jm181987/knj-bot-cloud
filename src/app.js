import {createBot,createProvider,createFlow,addKeyword,MemoryDB,EVENTS} from '@builderbot/bot';
import {BaileysProvider} from '@builderbot/provider-baileys';
import {createServer} from 'node:http';
import {createAI} from './ai.js';

const reply=createAI({url:process.env.AI_GATEWAY_URL,key:process.env.AI_GATEWAY_KEY,model:process.env.AI_MODEL||'claude',prompt:process.env.AI_SYSTEM_PROMPT||'Eres un asistente de atención al cliente. No inventes información.'});
let active=0;
const flow=addKeyword(EVENTS.WELCOME).addAction(async(ctx,{flowDynamic})=>{
  if(typeof ctx.body!=='string'||!ctx.body.trim()) return;
  if(active>=4) return flowDynamic('Estamos atendiendo otras consultas. Intenta nuevamente en un momento.');
  active++;
  try { await flowDynamic(await reply(ctx.body)); }
  catch { await flowDynamic('No puedo responder en este momento. Intenta más tarde.'); }
  finally { active--; }
});
const provider=createProvider(BaileysProvider);
await createBot({flow:createFlow([flow]),provider,database:new MemoryDB()});
createServer((req,res)=>{
  if(req.method==='GET'&&req.url==='/health'){
    res.writeHead(200,{'Content-Type':'application/json'});return res.end(JSON.stringify({status:'ok',service:'KNJ BOT CLOUD'}));
  }
  res.writeHead(404);res.end();
}).listen(Number(process.env.PORT||3000),'0.0.0.0');

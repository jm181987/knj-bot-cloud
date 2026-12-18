import {randomBytes,createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
const page=readFileSync(new URL('./pair.html',import.meta.url));
const links=new Map();
const hash=key=>createHash('sha256').update(key).digest('hex');
const headers={'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY','X-Content-Type-Options':'nosniff','X-Robots-Tag':'noindex, nofollow'};
function json(res,status,data={}){
 res.writeHead(status,{...headers,'Content-Type':'application/json'});res.end(JSON.stringify(data));return true;
}
export function connectedLink(id){
 const link=links.get(String(id));
 if(link&&!link.done){link.done=true;link.expires=Math.min(link.expires,Date.now()+120000)}
}
export function revokeLink(id){links.delete(String(id))}
function clean(){
 for(const [id,link] of links)if(link.expires<=Date.now())links.delete(id);
}
export async function manageLink(req,res,bot,csrf,wa,readForm){
 if(req.method!=='POST'||req.headers['sec-fetch-site']==='cross-site')return json(res,403);
 const form=await readForm(req);
 if(!csrf||form.get('csrf')!==csrf||form.get('bot')!==bot)return json(res,403);
 if(form.get('op')==='revoke'){revokeLink(bot);return json(res,200,{revoked:true})}
 if(form.get('op')!=='create'||!await wa.tenant('runtimeAllowed',bot))return json(res,409);
 const v=await wa.view(bot);
 if(!v||v.status==='connected'||!v.desired_running)return json(res,409);
 clean();
 const key=randomBytes(32).toString('hex');
 links.set(bot,{digest:hash(key),expires:Date.now()+86400000,name:v.name});
 return json(res,200,{link:'/vincular#'+key});
}
export async function publicLink(req,res,wa){
 if(req.method==='GET'){
  res.writeHead(200,{...headers,'Content-Type':'text/html; charset=utf-8','Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self'; img-src data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"});
  res.end(page);return true;
 }
 const key=req.headers['x-pair-link'];
 if(req.method!=='POST'||req.headers['sec-fetch-site']==='cross-site'||!/^[a-f0-9]{64}$/.test(key||''))return json(res,403);
 clean();
 const digest=hash(key);
 const entry=[...links].find(([,v])=>v.digest===digest);
 if(!entry)return json(res,410);
 const [id,link]=entry;
 const valid=()=>links.get(id)===link&&link.expires>Date.now();
 const success=()=>json(res,200,{name:link.name,state:'connected'});
 if(link.done)return success();
 if(!await wa.tenant('runtimeAllowed',id))return json(res,410);
 const v=await wa.view(id);
 if(!valid()||!v)return json(res,410);
 if(v.status==='connected')connectedLink(id);
 if(link.done)return success();
 let qr=null;
 if(v.status==='pairing'&&v.qr){
  const version=hash(v.qr);
  if(link.version!==version){
   const {default:QRCode}=await import('qrcode');
   const png=await QRCode.toDataURL(v.qr,{width:640,margin:4,errorCorrectionLevel:'M'});
   if(!valid())return json(res,410);
   if(link.done)return success();
   link.png=png;link.version=version;
  }
  qr=link.png;
 }
 return json(res,200,{name:v.name,state:qr?'scan':v.status==='pairing_restart'?'verifying':'waiting',qr});
}

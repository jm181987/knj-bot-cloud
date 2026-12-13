import {resolve4} from 'node:dns/promises';
import {request as httpsRequest} from 'node:https';
import {isIP} from 'node:net';
const fail=code=>Object.assign(Error(code),{code});
export function publicIPv4(ip){
 if(isIP(ip)!==4)return false;
 const [a,b,c]=ip.split('.').map(Number);
 return !(a===0||a===10||a===127||a>=224||a===169&&b===254||a===172&&b>=16&&b<=31||a===192&&(b===168||b===0||b===2||b===88&&c===99)||a===100&&b>=64&&b<=127||a===198&&(b===18||b===19||b===51&&c===100)||a===203&&b===0&&c===113);
}
export function gatewayUrl(value){
 let u;try{u=new URL(value)}catch{throw fail('AI_URL_INVALID')}
 const h=u.hostname.toLowerCase();
 if(u.protocol!=='https:'||u.username||u.password||u.search||u.hash||u.port&&u.port!=='443'||isIP(h)||h.startsWith('[')||!h.includes('.')||/\.$|\.(local|internal|localhost|home|lan|test|invalid|onion)$/.test(h))throw fail('AI_ORIGIN_DENIED');
 return u;
}
export function normalizeGateway(value){
 if(!value)return '';
 const u=gatewayUrl(value);
 u.pathname=u.pathname.replace(/\/+$/,'').replace(/\/chat\/completions$/,'')||'/v1';
 return u.href.replace(/\/$/,'');
}
// Resolve and pin a public IPv4 address for each request. No redirects or private network access.
export function createPublicRequest({resolve=resolve4,transport=httpsRequest}={}){
 return async(url,options={})=>{
  const u=gatewayUrl(url);let ips;
  try{ips=await resolve(u.hostname)}catch{throw fail('AI_DNS_FAILED')}
  if(!ips.length||!ips.every(publicIPv4))throw fail('AI_ORIGIN_DENIED');
  const signal=options.signal; if(signal?.aborted)throw signal.reason;
  const prepared=new Request(u,{method:options.method||'POST',headers:options.headers,body:options.body});
  const body=Buffer.from(await prepared.arrayBuffer());
  return new Promise((resolve,reject)=>{
   const req=transport(u,{method:prepared.method,headers:{...Object.fromEntries(prepared.headers),'content-length':body.length},signal,agent:false, family:4,lookup:(_host,opts,cb)=>opts.all?cb(null,[{address:ips[0],family:4}]):cb(null,ips[0],4)},res=>{
    const chunks=[];let size=0;
    res.on('data',chunk=>{size+=chunk.length;if(size>4*1024*1024){req.destroy(fail('AI_RESPONSE_TOO_LARGE'));return}chunks.push(chunk)});
    res.on('error',reject);res.on('end',()=>{try{resolve(new Response([204,205,304].includes(res.statusCode)?null:Buffer.concat(chunks),{status:res.statusCode,headers:res.headers}))}catch(e){reject(e)}});
   });
   req.on('error',reject);req.end(body);
  });
 };
}

import {inlineAttachmentMime} from './chat-attachments.js';

const MAX_PREVIEW=256*1024,MAX_IMAGE=2*1024*1024;
export function profilePhotoURL(value){
 try{
  const u=new URL(value),host=u.hostname.toLowerCase();
  // Only WhatsApp's image CDN, never a URL supplied by the web client.
  if(u.protocol!=='https:'||u.username||u.password||u.port||u.hash||!(host==='pps.whatsapp.net'||host.endsWith('.cdn.whatsapp.net')))return null;
  return u;
 }catch{return null}
}
export async function downloadProfilePhoto(value,size='preview',fetchImpl=fetch){
 const url=profilePhotoURL(value);if(!url)return null;
 const limit=size==='image'?MAX_IMAGE:MAX_PREVIEW;
 const response=await fetchImpl(url,{redirect:'error',signal:AbortSignal.timeout(6500),headers:{Accept:'image/jpeg,image/png,image/webp'}});
 if(!response.ok||!response.body){await response.body?.cancel().catch(()=>{});return null}
 const declared=String(response.headers.get('content-type')||'').split(';')[0].trim().toLowerCase(),length=Number(response.headers.get('content-length'));
 if(!['image/jpeg','image/png','image/webp','application/octet-stream',''].includes(declared)||length>limit){await response.body.cancel().catch(()=>{});return null}
 const reader=response.body.getReader();let total=0;const parts=[];
 try{
  for(;;){const {done,value:chunk}=await reader.read();if(done)break;total+=chunk.byteLength;if(total>limit){await reader.cancel();return null}parts.push(Buffer.from(chunk))}
 }finally{reader.releaseLock()}
 const bytes=Buffer.concat(parts,total),mime=(declared==='application/octet-stream'||!declared?['image/jpeg','image/png','image/webp']:[declared]).find(type=>inlineAttachmentMime(bytes,'image',type));
 return mime?{content:bytes,mime}:null;
}
export function createProfilePhotos({download=downloadProfilePhoto,clock=Date.now,maxActive=4,maxPending=100,maxEntries=512,maxBytes=12*1024*1024}={}){
 const cache=new Map(),pending=new Map(),queue=[];let active=0,bytes=0;
 const remove=key=>{const old=cache.get(key);if(old){bytes-=old.photo?.content.length||0;cache.delete(key)}};
 function store(key,photo){
  remove(key);const length=photo?.content.length||0;if(length>maxBytes)return;
  cache.set(key,{photo,until:clock()+(photo?5*60*1000:90*1000)});bytes+=length;
  while(cache.size>maxEntries||bytes>maxBytes)remove(cache.keys().next().value);
 }
 function drain(){
  while(active<maxActive&&queue.length){
   const job=queue.shift();if(job.cancelled){job.resolve(null);continue}
   active++;
   void (async()=>{
    let photo=null;
    try{
     if(job.current()){
      // Baileys also receives a bounded query timeout. Race is a final guard.
      let timer;const url=await Promise.race([Promise.resolve().then(job.lookup),new Promise(resolve=>{timer=setTimeout(()=>resolve(null),7500)})]).finally(()=>clearTimeout(timer));
      if(url&&job.current()&&!job.cancelled)photo=await download(url,job.size);
     }
    }catch{}
    if(job.cancelled||!job.current())photo=null;
    else store(job.key,photo);
    if(pending.get(job.key)===job)pending.delete(job.key);
    job.resolve(photo);active--;drain();
   })();
  }
 }
 return {
  get(session,contact,size,lookup,current=()=>true){
   if(!current())return Promise.resolve(null);
   const key=JSON.stringify([session,contact,size]),old=cache.get(key);
   if(old&&old.until>clock()){cache.delete(key);cache.set(key,old);return Promise.resolve(old.photo)}
   remove(key);
   if(pending.has(key))return pending.get(key).promise;
   if(pending.size>=maxPending||queue.length>=maxPending)return Promise.resolve(null);
   let resolve;const promise=new Promise(r=>{resolve=r});const job={key,size,lookup,current,promise,resolve,cancelled:false};
   pending.set(key,job);queue.push(job);drain();return promise;
  },
  invalidate(session,contact){
   const match=key=>{const [s,c]=JSON.parse(key);return s===session&&(contact===undefined||contact===c)};
   for(const key of cache.keys())if(match(key))remove(key);
   for(const [key,job] of pending)if(match(key)){job.cancelled=true;pending.delete(key);job.resolve(null)}
  }
 };
}

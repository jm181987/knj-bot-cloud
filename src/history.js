import {canonicalJid,pairFrom,contactRecord,cleanName} from './identity.js';
export function identityPair(key={}){return pairFrom(key.remoteJid,key.remoteJidAlt)}
export function normalizeMessage(raw){
 const k=raw?.key||{},jid=identityPair(k)?.pn||canonicalJid(k.remoteJid);
 if(typeof jid!=='string'||!/^\d+@(s\.whatsapp\.net|lid)$/.test(jid)||!k.id)return null;
 const m=raw.message?.ephemeralMessage?.message||raw.message||{};
 if(m.viewOnceMessage||m.viewOnceMessageV2||m.viewOnceMessageV2Extension)return null;
 const text=m.conversation||m.extendedTextMessage?.text||m.imageMessage?.caption||m.videoMessage?.caption||m.documentMessage?.caption;
 const body=typeof text==='string'&&text.trim()?text:m.imageMessage?'[Imagen]':m.videoMessage?'[Video]':m.audioMessage?'[Audio]':m.documentMessage?'[Documento]':m.stickerMessage?'[Sticker]':null;
 if(!body)return null;
 const t=Number(raw.messageTimestamp),date=t>0&&t<8640000000000?new Date(t*1000):new Date();
 return {contact:jid,direction:k.fromMe?'out':'in',body,id:'wa:'+jid+':'+k.id,date};
}
export function attachHistory(provider,save,onLive=()=>{},link=async()=>{},resolve=async c=>c,profile=async()=>{}){
 const seen=new WeakSet();
 const observe=()=>{const socket=provider.vendor;if(!socket?.ev||seen.has(socket))return;seen.add(socket);
 const ingest=async(messages,source)=>{let count=0;for(const raw of messages||[]){const m=normalizeMessage(raw);if(m){try{const pair=identityPair(raw.key);if(pair)await link(pair);else if(m.contact.endsWith('@lid')){let pn;try{pn=await socket.signalRepository?.lidMapping?.getPNForLID?.(m.contact)}catch{}if(typeof pn==='string'&&/^\d+@s\.whatsapp\.net$/.test(pn))await link({lid:m.contact,pn})}m.contact=await resolve(m.contact);if(!raw.key.fromMe&&cleanName(raw.pushName))await profile({contact:m.contact,pushName:cleanName(raw.pushName)}).catch(()=>console.warn('Contact name write failed'));if(await save(m,source)){count++;if(source==='live')void Promise.resolve(onLive(m,raw)).catch(()=>console.error('Live processing failed'))}}catch(e){console.error('Chat synchronization write failed:',e?.code||e?.name||'unknown')}}}if(source==='history')console.log('WhatsApp history imported:',count)};
 const contacts=async(items)=>{for(const item of items||[]){try{const r=contactRecord(item);if(!r)continue;if(r.pair)await link(r.pair);r.contact=await resolve(r.contact);await profile(r)}catch(e){console.warn('Contact sync failed:',e?.code||e?.name||'unknown')}}};
 socket.ev.on('contacts.upsert',items=>{void contacts(items)});
 socket.ev.on('contacts.update',items=>{void contacts(items)});
 socket.ev.on('lid-mapping.update',data=>{const pair=pairFrom(data?.lid,data?.pn);if(pair)void link(pair).catch(()=>console.warn('Identity mapping failed'))});
 socket.ev.on('messaging-history.set',data=>{void contacts(data.contacts);void ingest(data.messages,'history')});
 socket.ev.on('messages.upsert',data=>{void ingest(data.messages,data.type==='notify'?'live':'whatsapp')});
 };
 // Attach as soon as the vendor is assigned, before history events can arrive.
 const descriptor=Object.getOwnPropertyDescriptor(provider,'vendor');
 if(!descriptor||descriptor.configurable){let vendor=provider.vendor;Object.defineProperty(provider,'vendor',{configurable:true,enumerable:true,get:()=>vendor,set:v=>{vendor=v;observe()}})}
 observe();const timer=setInterval(observe,500);timer.unref();return ()=>clearInterval(timer);
}

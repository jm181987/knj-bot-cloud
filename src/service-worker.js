const CACHE='knj-pwa-public-v2';
const PUBLIC=['/pwa/offline','/pwa/offline.css','/pwa/icon-192.png','/pwa/icon-512.png','/pwa/maskable-512.png','/pwa/icon-180.png'];
self.addEventListener('install',event=>event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(PUBLIC.map(url=>new Request(url,{cache:'reload'}))))));
self.addEventListener('activate',event=>event.waitUntil((async()=>{for(const key of await caches.keys())if(key.startsWith('knj-pwa-public-')&&key!==CACHE)await caches.delete(key);await self.clients.claim()})()));
self.addEventListener('message',event=>{if(event.data?.type==='SKIP_WAITING')self.skipWaiting()});
self.addEventListener('fetch',event=>{const req=event.request,url=new URL(req.url);if(req.method!=='GET'||url.origin!==self.location.origin)return;if(req.mode==='navigate'){event.respondWith(fetch(req).catch(()=>caches.match('/pwa/offline').then(r=>r||new Response('Sin conexión',{status:503,headers:{'Content-Type':'text/plain; charset=utf-8'}}))));return}if(PUBLIC.includes(url.pathname)){event.respondWith((async()=>{try{const response=await fetch(req,{cache:'no-cache'});if(response.ok){const cache=await caches.open(CACHE);await cache.put(url.pathname,response.clone())}return response}catch{return await caches.match(url.pathname)||Response.error()}})())}});
// No authenticated HTML, API responses, QR codes, media, POSTs or customer records are cached.

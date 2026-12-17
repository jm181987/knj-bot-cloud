import test from 'node:test';import assert from 'node:assert/strict';import {analyzeTenantMedia,mediaInfo,createMediaLimiter} from '../src/tenant-media.js';
test('image and audio use tenant prompt and shared provider',async()=>{const calls=[];const studio={view:()=>({mediaEnabled:true,enabled:true,hasKey:true}),vision:async(b,m,c,p)=>{calls.push(p);return 'imagen'},replyFor:async(p,m)=>{calls.push(p);return 'respuesta'},transcribe:async()=> 'hola'};const opts={studio,prompt:'tenant-only',downloadFile:async()=>Buffer.from('x'),info:{kind:'image',name:'image',mime:'image/jpeg'},interpretFile:async(i,b,s)=>s.vision(b,i.mime,'')};assert.equal(await analyzeTenantMedia(opts),'imagen');let transcript;assert.equal(await analyzeTenantMedia({...opts,info:{kind:'audio',name:'audio'},interpretFile:async()=> 'hola',saveTranscript:async v=>{transcript=v}}),'respuesta');assert.equal(transcript,'hola');assert.deepEqual(calls,['tenant-only','tenant-only'])});
test('wrapped documents supported and view once excluded',()=>{assert.equal(mediaInfo({message:{documentWithCaptionMessage:{message:{documentMessage:{mimetype:'application/pdf'}}}}}).kind,'document');assert.equal(mediaInfo({message:{viewOnceMessage:{message:{imageMessage:{}}}}}),null);assert.equal(mediaInfo({message:{imageMessage:{fileLength:11000000}}}),null)});
test('media limiter serializes jobs',async()=>{const limit=createMediaLimiter(1,2);let active=0,peak=0;await Promise.all([1,2,3].map(()=>limit(async()=>{peak=Math.max(peak,++active);await Promise.resolve();active--})));assert.equal(peak,1)});

test('audio transcript is offered to the booking flow before the generic AI reply',async()=>{
 const handled=[];
 const studio={view:()=>({enabled:true,hasKey:true,audioEnabled:true}),replyFor:async()=>assert.fail('the booking result must be returned directly')};
 const result=await analyzeTenantMedia({studio,prompt:'tenant',info:{kind:'audio',name:'audio'},downloadFile:async()=>Buffer.from('x'),interpretFile:async()=> 'Quiero marcar una hora',saveTranscript:async v=>handled.push('saved:'+v),transcriptReply:async v=>{handled.push('booking:'+v);return 'Elegí el servicio por número.'}});
 assert.equal(result,'Elegí el servicio por número.');
 assert.deepEqual(handled,['saved:Quiero marcar una hora','booking:Quiero marcar una hora']);
});

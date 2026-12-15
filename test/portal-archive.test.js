import test from 'node:test';
import assert from 'node:assert/strict';
import {page,pageContext} from '../src/layout.js';
import {portalView} from '../src/customer-portal.js';
import {inboxView} from '../src/customer-inbox.js';
import {archiveMediaInfo,inlineAttachmentMime,attachmentRange} from '../src/chat-attachments.js';

test('portal hosts bot-scoped consumption and no full-width duplicated alert',()=>{
 const row={bot_id:7,name:'Demo',company_name:'Empresa',plan:'starter',role:'owner',local_runtime:true,runtime_status:'connected',allowed:true};
 const html=pageContext.run({portalHome:true,path:'/customer-portal',customerAlerts:true,csrf:'token'},()=>page('Mis bots',portalView([row],'token')));
 assert.match(html,/portal-home-page/);assert.match(html,/class="portal-bot-grid"/);assert.match(html,/data-portal-bot="7"/);
 assert.equal((html.match(/id="plan-alerts"/g)||[]).length,1);assert.equal((html.match(/data-plan-alerts/g)||[]).length,1);
 assert.match(html,/Abrir conversaciones/);assert.match(html,/WhatsApp e IA/);
 assert.equal((html.match(/Cerrar sesión/g)||[]).length,1);
});
test('download link is scoped to the actual bot, contact and message; expired file keeps reference',()=>{
 const args={bot:'7',role:'viewer',contacts:[],messages:[],contact:'123@lid',csrf:'x',connected:true,allowed:true};const m={id:'10',body:'hola',created_at:new Date(),direction:'in',attachment_name:'<foto>.jpg',attachment_size:123,attachment_available:true};
 const html=inboxView({...args,messages:[m]});assert.match(html,/customer-attachment\?bot=7&amp;contact=123%40lid&amp;message=10/);assert.match(html,/&lt;foto&gt;.jpg/);
 const expired=inboxView({...args,messages:[{...m,attachment_available:false,attachment_expired:true}]});assert.doesNotMatch(expired,/customer-attachment\?/);assert.match(expired,/Archivo caducado/);
 assert.doesNotMatch(inboxView({...args,central:true,messages:[m]}),/customer-attachment\?/);
});
test('archive capture excludes ephemeral and one-time media, supports ordinary documents',()=>{
 const imageMessage={fileLength:12,mimetype:'image/jpeg'};
 assert.equal(archiveMediaInfo({message:{imageMessage}}).kind,'image');
 assert.equal(archiveMediaInfo({message:{viewOnceMessageV2:{message:{imageMessage}}}}),null);
 assert.equal(archiveMediaInfo({message:{ephemeralMessage:{message:{imageMessage}}}}),null);
 assert.equal(archiveMediaInfo({message:{imageMessage:{...imageMessage,viewOnce:true}}}),null);
 assert.equal(archiveMediaInfo({message:{imageMessage:{...imageMessage,contextInfo:{expiration:86400}}}}),null);
 assert.equal(archiveMediaInfo({message:{imageMessage:{...imageMessage,fileLength:17*1024*1024}}}),null);
 assert.equal(archiveMediaInfo({message:{documentWithCaptionMessage:{message:{documentMessage:{fileName:'../../factura.pdf',mimetype:'application/pdf'}}}}}).name,'factura.pdf');
});

test('safe previews for playable media and documents, with download fallback for active content',()=>{
 const args={bot:'7',role:'agent',contacts:[],messages:[],contact:'123@lid',csrf:'x',connected:true,allowed:true};
 const messages=['image/png','audio/ogg','video/mp4','application/pdf','text/plain; charset=utf-8','application/octet-stream'].map((mime,i)=>({id:i+1,body:'file',created_at:new Date(),direction:'in',attachment_name:'archivo-'+i,attachment_mime:mime,attachment_size:123,attachment_available:true}));
 const html=inboxView({...args,messages});assert.match(html,/<img class="archive-image"/);assert.match(html,/<audio class="archive-audio" controls preload="none"/);assert.match(html,/<video class="archive-video" controls playsinline/);assert.equal((html.match(/<iframe class="archive-document"/g)||[]).length,2);
 assert.equal(inlineAttachmentMime(Buffer.from('<svg/>'),'image','image/svg+xml'),null);
 assert.equal(inlineAttachmentMime(Buffer.from('OggSvoice'),'audio','audio/ogg'),'audio/ogg');
 assert.equal(inlineAttachmentMime(Buffer.from('%PDF-1.4'),'document','application/pdf'),'application/pdf');
 assert.equal(inlineAttachmentMime(Buffer.from('<script>evil</script>'),'document','text/html'),null);
 assert.deepEqual(attachmentRange('bytes=1-3',10),{start:1,end:3});assert.deepEqual(attachmentRange('bytes=-3',10),{start:7,end:9});assert.equal(attachmentRange('bytes=12-',10),false);assert.equal(attachmentRange('bytes=0-1,2-3',10),false);
});

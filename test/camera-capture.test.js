import test from 'node:test';
import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {readChatAttachment,prepareChatAttachment,encodeCameraVideo} from '../src/chat-attachments.js';
import {inboxView} from '../src/customer-inbox.js';

const jpeg=Buffer.from([255,216,255,0,1,2]),webm=Buffer.from([0x1a,0x45,0xdf,0xa3,1,2]),mp4=Buffer.from('0000ftypisom00000000');
async function parseCapture(capture,voice='0'){
 const form=new FormData();form.append('file',new Blob([jpeg],{type:'image/jpeg'}),'photo.jpg');form.append('capture',capture);form.append('voice',voice);
 const req=new Request('http://localhost',{method:'POST',body:form}),stream=Readable.from([Buffer.from(await req.arrayBuffer())]);stream.headers={'content-type':req.headers.get('content-type')};return readChatAttachment(stream);
}
test('camera capture is explicit and cannot be confused with a voice note or invalid photo',async()=>{
 const input=await parseCapture('photo');assert.equal(input.capture,'photo');assert.equal((await prepareChatAttachment(input)).payload.image,input.bytes);
 await assert.rejects(parseCapture('bad'),/invalid_attachment/);await assert.rejects(parseCapture('photo','1'),/invalid_attachment/);
 await assert.rejects(prepareChatAttachment({bytes:webm,mime:'image/jpeg',capture:'photo'}),/invalid_photo/);
 await assert.rejects(prepareChatAttachment({bytes:Buffer.from('not a video'),mime:'video/webm',capture:'video'}),/invalid_video/);
 const converted=await prepareChatAttachment({bytes:webm,mime:'video/webm',capture:'video',name:'camera.webm',caption:'Hola'},{convertVideo:async b=>{assert.equal(b,webm);return mp4}});
 assert.deepEqual(converted.payload,{video:mp4,mimetype:'video/mp4',caption:'Hola'});assert.equal(converted.archive.kind,'video');assert.equal(converted.archive.name,'camera.mp4');
});
test('real WebM with audio is converted to a playable H264/AAC MP4',async t=>{
 if(spawnSync('ffmpeg',['-version']).status!==0)return t.skip('ffmpeg unavailable');
 const source=spawnSync('ffmpeg',['-v','error','-threads','1','-f','lavfi','-i','testsrc=size=160x120:rate=15:duration=0.4','-f','lavfi','-i','sine=frequency=650:duration=0.4','-c:v','libvpx','-threads','1','-pix_fmt','yuv420p','-c:a','libopus','-f','webm','pipe:1']);
 assert.equal(source.status,0,source.stderr.toString());
 const prepared=await prepareChatAttachment({bytes:source.stdout,mime:'video/webm',capture:'video',name:'clip.webm'});
 assert.equal(prepared.archive.name,'clip.mp4');assert.equal(prepared.payload.video.subarray(4,8).toString(),'ftyp');
 const probe=spawnSync('ffprobe',['-v','error','-show_entries','stream=codec_name','-of','json','pipe:0'],{input:prepared.payload.video});
 assert.equal(probe.status,0,probe.stderr.toString());assert.deepEqual(JSON.parse(probe.stdout).streams.map(s=>s.codec_name),['h264','aac']);
 await assert.rejects(encodeCameraVideo(source.stdout,{maxSeconds:0.1}),/invalid_video/);
 const mov=spawnSync('ffmpeg',['-v','error','-threads','1','-f','lavfi','-i','color=c=blue:size=160x120:rate=15:duration=0.4','-c:v','libx264','-threads','1','-pix_fmt','yuv420p','-movflags','frag_keyframe+empty_moov','-f','mov','pipe:1']);
 assert.equal(mov.status,0,mov.stderr.toString());
 const converted=await prepareChatAttachment({bytes:mov.stdout,mime:'video/quicktime',name:'clip.mov',capture:'video'});
 assert.equal(converted.archive.mime,'video/mp4');assert.equal(converted.archive.name,'clip.mp4');
});
test('camera is available only to connected senders, with native photo and video fallback',()=>{
 const args={bot:'1',role:'agent',contacts:[],messages:[],contact:'123@lid',csrf:'x',connected:true,allowed:true};
 const html=inboxView(args);
 assert.match(html,/data-camera aria-label="Abrir cámara"/);
 assert.match(html,/data-camera-photo accept="image\/\*" capture="environment"/);
 assert.match(html,/data-camera-video accept="video\/\*" capture="environment"/);
 assert.match(html,/data-camera-preview autoplay muted playsinline/);
 assert.match(html,/data-camera-mode="photo"/);assert.match(html,/data-camera-mode="video"/);
 for(const extra of [{role:'viewer'},{connected:false},{allowed:false},{contact:''}])assert.doesNotMatch(inboxView({...args,...extra}),/data-camera-dialog|data-camera aria-label/);
});
test('camera lifecycle captures photo and video, preserves draft, and stops tracks on cancel',async()=>{
 const create=(tag='')=>({tagName:tag.toUpperCase(),hidden:false,disabled:false,value:'',textContent:'',children:[],dataset:{},style:{},classList:{toggle(){},add(){},remove(){}},setAttribute(k,v){this[k]=v},getAttribute(k){return this[k]},addEventListener(){},replaceChildren(){this.children=[]},append(...nodes){this.children.push(...nodes)},prepend(node){this.children.unshift(node)},focus(){}});
 const form=create('form'),lookup={};for(const s of ['[data-attachment-tools]','[data-record]','[data-attach]','[data-camera]','textarea','button[value="send"]','[data-attachment-file]','[data-attachment-preview]','[data-attachment-status]','[data-camera-dialog]','[name="csrf"]'])lookup[s]=create();
 lookup.textarea.value='Mi descripción';lookup['[name="csrf"]'].value='x';const dialog=lookup['[data-camera-dialog]'],preview=lookup['[data-attachment-preview]'];
 const cam={};for(const s of ['[data-camera-preview]','[data-camera-status]','[data-camera-flip]','[data-camera-native]','[data-camera-shutter]','[data-camera-indicator]','[data-camera-close]'])cam[s]=create();
 cam['[data-camera-preview]'].videoWidth=640;cam['[data-camera-preview]'].videoHeight=480;cam['[data-camera-preview]'].play=async()=>{};
 const modes=[create(),create()];modes[0].dataset.cameraMode='photo';modes[1].dataset.cameraMode='video';
 dialog.querySelector=s=>cam[s];dialog.querySelectorAll=s=>s==='[data-camera-mode]'?modes:[];
 dialog.showModal=()=>{dialog.open=true};dialog.close=()=>{dialog.open=false;dialog.onclose?.()};
 form.querySelector=s=>lookup[s]||null;form.matches=s=>s==='.tenant-reply-form';
 const handlers={},streams=[],requests=[];
 const doc={querySelector:s=>s==='.tenant-reply-form'?form:null,querySelectorAll:()=>[],getElementById:()=>null,addEventListener:(name,fn)=>(handlers[name]??=[]).push(fn),createElement:tag=>tag==='canvas'?{getContext:()=>({drawImage(){}}),toBlob:fn=>fn(new Blob([jpeg],{type:'image/jpeg'}))}:create(tag)};
 let resolvePending=null,delayPermission=false;
 const navigator={mediaDevices:{getUserMedia:async options=>{
  const track={stopped:false,stop(){this.stopped=true},addEventListener(){}};
  const s={options,track,getTracks:()=>[track],getVideoTracks:()=>[track]};streams.push(s);
  if(delayPermission)await new Promise(resolve=>{resolvePending=resolve});return s;
 }}};
 class Recorder{static isTypeSupported(t){return t.startsWith('video/webm')}constructor(s,options){this.mimeType=options?.mimeType||'video/webm';this.state='inactive'}start(){this.state='recording'}stop(){this.state='inactive';this.ondataavailable?.({data:new Blob([webm],{type:'video/webm'})});this.onstop?.()}}
 const url={createObjectURL:()=> 'blob:fake',revokeObjectURL(){}};
 const fetch=async(path,options)=>{if(options.method==='POST'){requests.push(options.body);return {ok:true,json:async()=>({sent:true})}}return {ok:false}};
 runInNewContext(readFileSync(new URL('../src/customer-inbox-ui.js',import.meta.url),'utf8'),{document:doc,window:{MediaRecorder:Recorder,addEventListener(){}},navigator,URL:url,File,Blob,FormData,fetch,location:{pathname:'/customer-inbox',search:'?bot=1'},setTimeout(){return 1},clearTimeout(){},setInterval(){return 1},clearInterval(){}});
 const click=handlers.click.find(fn=>fn.toString().includes("openCamera()")),selectCamera=()=>click({target:{closest:s=>s.includes('[data-camera]')?{}:null}});
 const submit=handlers.submit.find(fn=>fn.toString().includes("Preserve the existing normal text POST"));
 selectCamera();await new Promise(setImmediate);
 assert.equal(dialog.open,true);assert.equal(streams[0].options.audio,false);assert.equal(lookup['button[value="send"]'].disabled,true);
 cam['[data-camera-shutter]'].onclick();await new Promise(setImmediate);
 assert.equal(streams[0].track.stopped,true);assert.equal(dialog.open,false);assert.equal(preview.hidden,false);assert.equal(lookup.textarea.value,'Mi descripción');
 await submit({target:form,preventDefault(){}});assert.equal(requests[0].get('capture'),'photo');assert.equal(requests[0].get('body'),'Mi descripción');
 selectCamera();await new Promise(setImmediate);modes[1].onclick();await new Promise(setImmediate);
 assert.equal(streams[1].track.stopped,true);assert.equal(streams[2].options.audio,true);
 cam['[data-camera-shutter]'].onclick();assert.equal(cam['[data-camera-shutter]'].textContent,'Detener video');
 cam['[data-camera-shutter]'].onclick();assert.equal(streams[2].track.stopped,true);
 await submit({target:form,preventDefault(){}});assert.equal(requests[1].get('capture'),'video');assert.equal(requests[1].get('file').type,'video/webm');
 delayPermission=true;selectCamera();cam['[data-camera-close]'].onclick();resolvePending();await new Promise(setImmediate);
 assert.equal(streams[3].track.stopped,true);assert.equal(dialog.open,false);
});

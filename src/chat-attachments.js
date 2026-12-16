import {createHash} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

export const attachmentLimit=16*1024*1024;
export const voiceLimit=8*1024*1024;
const requestLimit=attachmentLimit+65536;
const fail=code=>Object.assign(Error(code),{code});
export const safeAttachmentName=name=>String(name||'archivo').split(/[\\/]/).at(-1).replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g,'').trim().slice(0,180)||'archivo';
const allowedDocuments=new Set(['application/pdf','text/plain','text/csv','application/zip','application/msword','application/vnd.ms-excel','application/vnd.openxmlformats-officedocument.wordprocessingml.document','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','application/vnd.openxmlformats-officedocument.presentationml.presentation','audio/mpeg','audio/ogg','audio/wav','audio/mp4']);
const audioModes=new Set(['mp3','ptt','document']);
const mimeOf=value=>String(value||'').split(';')[0].trim().toLowerCase();

export async function readChatAttachment(req){
 const type=String(req.headers['content-type']||'');
 if(!/^multipart\/form-data\s*;/i.test(type))throw fail('invalid_attachment');
 const length=Number(req.headers['content-length']);
 if(Number.isFinite(length)&&length>requestLimit)throw fail('attachment_too_large');
 const chunks=[];let size=0;
 for await(const chunk of req){size+=chunk.length;if(size>requestLimit)throw fail('attachment_too_large');chunks.push(Buffer.from(chunk))}
 let form;
 try{form=await new Response(Buffer.concat(chunks),{headers:{'content-type':type}}).formData()}catch{throw fail('invalid_attachment')}
 const file=form.get('file'),caption=form.get('body')??'',voice=form.get('voice')==='1',audioMode=form.get('audioMode')??'mp3',quoteId=form.get('quoteId'),capture=form.get('capture');
 if(form.getAll('quoteId').length>1||(quoteId!==null&&(typeof quoteId!=='string'||!/^\d{1,19}$/.test(quoteId)||BigInt(quoteId)<1n||BigInt(quoteId)>9223372036854775807n)))throw fail('invalid_chat');
 if((capture!==null&&(!['photo','video'].includes(capture)||voice))||form.getAll('capture').length>1||!audioModes.has(audioMode)||form.getAll('audioMode').length>1||form.getAll('file').length!==1||!file||typeof file.arrayBuffer!=='function'||!file.size||typeof caption!=='string'||caption.length>1000)throw fail('invalid_attachment');
 if(file.size>(voice?voiceLimit:attachmentLimit))throw fail('attachment_too_large');
 return {bytes:Buffer.from(await file.arrayBuffer()),name:safeAttachmentName(file.name),mime:mimeOf(file.type),caption:caption.trim(),voice,audioMode,...(capture!==null?{capture}:{}),...(quoteId!==null?{quoteId}:{})};
}

const exec=promisify(execFile);
export async function encodeVoice(bytes,{run=exec,maxSeconds=120,format='ogg'}={}){
 const dir=await mkdtemp(join(tmpdir(),'knj-chat-voice-'));
 try{
  const mp3=format==='mp3',input=join(dir,'input'),output=join(dir,mp3?'voice.mp3':'voice.ogg');
  await writeFile(input,bytes,{mode:0o600});
  // Limit input protocols, CPU, duration and output size; never interpret a file as a remote URL.
  await run('ffmpeg',['-nostdin','-v','error','-threads','1','-protocol_whitelist','file,pipe','-f',voiceFormat(bytes),'-i',input,'-map','0:a:0','-map_metadata','-1','-map_chapters','-1','-t',String(maxSeconds+1),'-vn','-ac','1',...(mp3?['-ar','44100','-c:a','libmp3lame','-b:a','64k']:['-ar','48000','-c:a','libopus','-application','voip','-frame_duration','20','-b:a','16k','-vbr','on','-compression_level','10','-page_duration','20000']),'-fs',String(voiceLimit),'-f',mp3?'mp3':'ogg',output],{timeout:20000,maxBuffer:65536});
  const result=await readFile(output);
  if(result.length<32||result.length>voiceLimit||(!mp3&&result.subarray(0,4).toString()!=='OggS'))throw fail('invalid_voice');
  // Check the produced stream, rather than relying on WhatsApp to infer its duration.
  const {stdout}=await run('ffprobe',['-v','error','-select_streams','a:0','-show_entries','stream=codec_name,channels,duration,sample_rate','-of','json',output],{timeout:5000,maxBuffer:65536});
  const audio=JSON.parse(stdout).streams?.[0],duration=Number(audio?.duration);
  if(audio?.codec_name!==(mp3?'mp3':'opus')||audio.channels!==1||Number(audio.sample_rate)!==(mp3?44100:48000)||!Number.isFinite(duration)||duration<0.1||duration>maxSeconds+0.12)throw fail('invalid_voice');
  let waveform;if(!mp3){const {stdout:pcm}=await run('ffmpeg',['-nostdin','-v','error','-i',output,'-map','0:a:0','-ac','1','-ar','8000','-f','s16le','pipe:1'],{encoding:'buffer',timeout:10000,maxBuffer:Math.ceil((maxSeconds+2)*16000)});const samples=Math.floor(pcm.length/2),levels=Array.from({length:64},(_,i)=>{const start=Math.floor(i*samples/64),end=Math.floor((i+1)*samples/64);let sum=0;for(let j=start;j<end;j++)sum+=Math.abs(pcm.readInt16LE(j*2));return sum/Math.max(1,end-start)}),peak=Math.max(1,...levels);waveform=Uint8Array.from(levels,v=>Math.round(100*v/peak));}return {bytes:result,seconds:Math.max(1,Math.ceil(duration-0.02)),...(waveform?{waveform}:{})};
 }catch{throw fail('invalid_voice')}finally{await rm(dir,{recursive:true,force:true})}
}
function voiceFormat(bytes){
 if(bytes.subarray(0,4).toString()==='OggS')return 'ogg';
 if(bytes.subarray(0,4).equals(Buffer.from([0x1a,0x45,0xdf,0xa3])))return 'matroska';
 if(bytes.subarray(4,8).toString()==='ftyp')return 'mov';
 if(bytes.subarray(0,4).toString()==='RIFF'&&bytes.subarray(8,12).toString()==='WAVE')return 'wav';
 if(bytes.subarray(0,3).toString()==='ID3'||bytes[0]===255&&(bytes[1]&224)===224)return 'mp3';
 throw fail('invalid_voice');
}

// Camera recordings are normalized to H.264/AAC MP4, including WebM/MOV/HEVC inputs.
function videoFormat(bytes){
 if(bytes.subarray(0,4).equals(Buffer.from([0x1a,0x45,0xdf,0xa3])))return 'matroska';
 if(bytes.length>12&&bytes.subarray(4,8).toString()==='ftyp')return 'mov';
 throw fail('invalid_video');
}
export async function encodeCameraVideo(bytes,{run=exec,maxSeconds=120}={}){
 if(!Buffer.isBuffer(bytes)||!bytes.length||bytes.length>attachmentLimit)throw fail('invalid_video');
 const format=videoFormat(bytes),dir=await mkdtemp(join(tmpdir(),'knj-chat-video-'));
 try{
  const input=join(dir,'input'),output=join(dir,'video.mp4');
  await writeFile(input,bytes,{mode:0o600});
  const {stdout:sourceProbe}=await run('ffprobe',['-v','error','-protocol_whitelist','file,pipe','-f',format,'-select_streams','v:0','-show_entries','stream=width,height:format=duration','-of','json',input],{timeout:5000,maxBuffer:65536});
  const source=JSON.parse(sourceProbe),dimensions=source.streams?.[0],sourceDuration=Number(source.format?.duration);
  if(!dimensions||!Number.isInteger(dimensions.width)||!Number.isInteger(dimensions.height)||dimensions.width<2||dimensions.height<2||dimensions.width>4096||dimensions.height>4096||dimensions.width*dimensions.height>16777216||Number.isFinite(sourceDuration)&&sourceDuration>maxSeconds+0.12)throw fail('invalid_video');
  // Bound time, resolution, streams, protocols and encoder CPU. Do not pass URLs to FFmpeg.
  await run('ffmpeg',['-nostdin','-v','error','-threads','1','-filter_threads','1','-protocol_whitelist','file,pipe','-f',format,'-i',input,
   '-map','0:v:0','-map','0:a:0?','-map_metadata','-1','-map_chapters','-1','-t',String(maxSeconds+1),
   '-vf',"scale=w='min(1280,iw)':h='min(1280,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1",
   '-c:v','libx264','-threads','1','-preset','veryfast','-pix_fmt','yuv420p','-r','30','-b:v','800k','-maxrate','900k','-bufsize','1800k',
   '-c:a','aac','-b:a','96k','-ac','2','-ar','44100','-movflags','+faststart','-fs',String(attachmentLimit),'-f','mp4',output],{timeout:60000,maxBuffer:65536});
  const result=await readFile(output);
  if(result.length<32||result.length>=attachmentLimit-65536||result.subarray(4,8).toString()!=='ftyp')throw fail('invalid_video');
  const {stdout}=await run('ffprobe',['-v','error','-protocol_whitelist','file,pipe','-f','mov','-show_entries','stream=codec_type,codec_name,width,height:format=duration','-of','json',output],{timeout:5000,maxBuffer:65536});
  const info=JSON.parse(stdout),video=info.streams?.find(s=>s.codec_type==='video'),audio=info.streams?.find(s=>s.codec_type==='audio'),duration=Number(info.format?.duration);
  if(video?.codec_name!=='h264'||video.width<2||video.height<2||video.width>1280||video.height>1280||(audio&&audio.codec_name!=='aac')||!Number.isFinite(duration)||duration<0.03||duration>maxSeconds+0.12)throw fail('invalid_video');
  return result;
 }catch{throw fail('invalid_video')}finally{await rm(dir,{recursive:true,force:true})}
}
export async function prepareChatAttachment(input,{convert=encodeVoice,convertVideo=encodeCameraVideo}={}){
 const {bytes,voice=false,audioMode='mp3',capture=null}=input||{},name=safeAttachmentName(input?.name),caption=String(input?.caption||'').trim(),mime=mimeOf(input?.mime);
 if((capture!==null&&(!['photo','video'].includes(capture)||voice))||!audioModes.has(audioMode)||!Buffer.isBuffer(bytes)||!bytes.length||caption.length>1000)throw fail('invalid_attachment');
 if(bytes.length>(voice?voiceLimit:attachmentLimit))throw fail('attachment_too_large');
 if(capture===null&&(voice||mime.startsWith('audio/'))){
  if(caption)throw fail('voice_caption');
  voiceFormat(bytes);
  const ptt=audioMode==='ptt',document=audioMode==='document',format=ptt?'ogg':'mp3';
  const {bytes:audio,seconds,waveform}=await convert(bytes,{maxSeconds:voice?120:600,format});
  const filename=(voice?'nota-de-voz':name.replace(/\.[^.]+$/,''))+'.'+format,mimetype=ptt?'audio/ogg; codecs=opus':'audio/mpeg';
  const payload=document?{document:audio,mimetype,fileName:filename}:{audio,mimetype,ptt,seconds,...(ptt&&waveform?.length===64?{waveform}:{})};
  return {payload,history:voice?'[Nota de voz]':'[Audio: '+name+']',archive:{bytes:audio,name:filename,mime:mimeOf(mimetype),kind:'audio'}};
 }
 const jpeg=bytes.length>3&&bytes[0]===0xff&&bytes[1]===0xd8&&bytes[2]===0xff;
 const png=bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
 const mp4=bytes.length>12&&bytes.subarray(4,8).toString()==='ftyp';
 if(capture==='photo'&&!((mime==='image/jpeg'&&jpeg)||(mime==='image/png'&&png)))throw fail('invalid_photo');
 if(capture==='video'||['video/webm','video/quicktime','video/3gpp','video/x-matroska'].includes(mime)){
  videoFormat(bytes);
  const video=await convertVideo(bytes);
  if(!Buffer.isBuffer(video)||video.length>attachmentLimit||video.subarray(4,8).toString()!=='ftyp')throw fail('invalid_video');
  const filename=safeAttachmentName(name.replace(/\.[^.]+$/,'')+'.mp4');
  return {payload:{video,mimetype:'video/mp4',...(caption?{caption}:{})},history:'[Video: '+filename+']'+(caption?'\n'+caption:''),archive:{bytes:video,name:filename,mime:'video/mp4',kind:'video'}};
 }
 let payload,label;
 if((mime==='image/jpeg'&&jpeg)||(mime==='image/png'&&png)){payload={image:bytes,mimetype:mime};label='Imagen'}
 else if(mime==='video/mp4'&&mp4){payload={video:bytes,mimetype:mime};label='Video'}
 else{payload={document:bytes,mimetype:allowedDocuments.has(mime)?mime:'application/octet-stream',fileName:name};label='Archivo'}
 if(caption)payload.caption=caption;
 return {payload,history:'['+label+': '+name+']'+(caption?'\n'+caption:''),archive:{bytes,name,mime,kind:label==='Imagen'?'image':label==='Video'?'video':'document'}};
}


// Archive only ordinary new media. Do not persist disappearing or view-once content.
export function archiveMediaInfo(raw){
 let m=raw?.message;
 for(let i=0;i<4&&m;i++){
  if(m.ephemeralMessage||m.viewOnceMessage||m.viewOnceMessageV2||m.viewOnceMessageV2Extension)return null;
  if(!m.documentWithCaptionMessage)break;
  m=m.documentWithCaptionMessage.message;
 }
 if(!m||m.ephemeralMessage||m.viewOnceMessage||m.viewOnceMessageV2||m.viewOnceMessageV2Extension)return null;
 for(const [field,kind,extension] of [['imageMessage','image','jpg'],['videoMessage','video','mp4'],['audioMessage','audio','ogg'],['documentMessage','document','bin']]){
  const a=m[field];if(!a)continue;
  const size=a.fileLength==null?null:Number(a.fileLength),mime=mimeOf(a.mimetype)||'application/octet-stream';
  if(a.viewOnce||a.contextInfo?.expiration||size!==null&&(!Number.isFinite(size)||size<1||size>attachmentLimit))return null;
  const ext=({'image/png':'png','image/webp':'webp','audio/mpeg':'mp3','audio/mp4':'m4a','video/3gpp':'3gp','application/pdf':'pdf'})[mime]||extension;
  return {kind,mime,name:safeAttachmentName(a.fileName||kind+'.'+ext),size,raw:{...raw,message:m}};
 }
 return null;
}

// Only serve recognized formats inline; unknown/untrusted documents stay downloadable.
export function inlineAttachmentMime(bytes,kind,declared){
 if(!Buffer.isBuffer(bytes)||!bytes.length)return null;
 const mime=mimeOf(declared),text=(start,end)=>bytes.subarray(start,end).toString('ascii');
 if(kind==='image'||kind==='document'){
  if(mime==='image/jpeg'&&bytes[0]===255&&bytes[1]===216&&bytes[2]===255)return mime;
  if(mime==='image/png'&&bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))return mime;
  if(mime==='image/webp'&&text(0,4)==='RIFF'&&text(8,12)==='WEBP')return mime;
 }
 if(kind==='audio'||kind==='document'){
  if(mime==='audio/ogg'&&text(0,4)==='OggS')return mime;
  if(mime==='audio/mpeg'&&(text(0,3)==='ID3'||bytes[0]===255&&(bytes[1]&224)===224))return mime;
  if(['audio/wav','audio/x-wav'].includes(mime)&&text(0,4)==='RIFF'&&text(8,12)==='WAVE')return 'audio/wav';
  if(mime==='audio/mp4'&&text(4,8)==='ftyp')return mime;
 }
 if((kind==='video'||kind==='document')&&['video/mp4','video/3gpp'].includes(mime)&&text(4,8)==='ftyp')return mime;
 if(kind==='document'){
  if(mime==='application/pdf'&&text(0,5)==='%PDF-')return mime;
  if(['text/plain','text/csv'].includes(mime)&&!bytes.includes(0))return 'text/plain; charset=utf-8';
 }
 return null;
}
// Parse a single byte range for native audio/video seeking; reject invalid ranges.
export function attachmentRange(value,length){
 if(value==null)return null;
 const match=/^bytes=(\d*)-(\d*)$/.exec(String(value));
 if(!match||(!match[1]&&!match[2])||!Number.isSafeInteger(length)||length<1)return false;
 const first=match[1]?Number(match[1]):null,last=match[2]?Number(match[2]):null;
 if(first!==null&&!Number.isSafeInteger(first)||last!==null&&!Number.isSafeInteger(last))return false;
 let start,end;
 if(first===null){if(!last)return false;start=Math.max(0,length-last);end=length-1}
 else{start=first;end=last===null?length-1:Math.min(last,length-1)}
 return start>=0&&start<length&&end>=start?{start,end}:false;
}

// Validate the actual message's uploaded media, not just its local copy.
// Baileys checks the encrypted stream MAC; compare plaintext SHA-256 as well.
export async function verifySentAudio(sent,bytes,download,{timeoutMs=8000}={}){
 if(typeof download!=='function'||!sent?.message||!Buffer.isBuffer(bytes)||!bytes.length)return false;
 const signal=AbortSignal.timeout(timeoutMs);
 let stream,abort;
 try{
  const check=async()=>{
   stream=await download(sent,'stream',{options:{signal,timeout:timeoutMs}});
   if(signal.aborted){stream.destroy?.();return false}
   const hash=createHash('sha256');let size=0;
   for await(const part of stream){size+=part.length;if(size>bytes.length){stream.destroy?.();return false}hash.update(part)}
   return size===bytes.length&&hash.digest().equals(createHash('sha256').update(bytes).digest());
  };
  const timedOut=new Promise(resolve=>{abort=()=>{stream?.destroy?.();resolve(false)};signal.addEventListener('abort',abort,{once:true})});
  return await Promise.race([check(),timedOut]);
 }catch{return false}finally{signal.removeEventListener('abort',abort);stream?.destroy?.()}
}

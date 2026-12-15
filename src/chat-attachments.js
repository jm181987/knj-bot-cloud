import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

export const attachmentLimit=16*1024*1024;
export const voiceLimit=8*1024*1024;
const requestLimit=attachmentLimit+65536;
const fail=code=>Object.assign(Error(code),{code});
const safeName=name=>String(name||'archivo').split(/[\\/]/).at(-1).replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g,'').trim().slice(0,180)||'archivo';
const allowedDocuments=new Set(['application/pdf','text/plain','text/csv','application/zip','application/msword','application/vnd.ms-excel','application/vnd.openxmlformats-officedocument.wordprocessingml.document','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','application/vnd.openxmlformats-officedocument.presentationml.presentation','audio/mpeg','audio/ogg','audio/wav','audio/mp4']);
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
 const file=form.get('file'),caption=form.get('body')??'',voice=form.get('voice')==='1';
 if(form.getAll('file').length!==1||!file||typeof file.arrayBuffer!=='function'||!file.size||typeof caption!=='string'||caption.length>1000)throw fail('invalid_attachment');
 if(file.size>(voice?voiceLimit:attachmentLimit))throw fail('attachment_too_large');
 return {bytes:Buffer.from(await file.arrayBuffer()),name:safeName(file.name),mime:mimeOf(file.type),caption:caption.trim(),voice};
}

const exec=promisify(execFile);
export async function encodeVoice(bytes,{run=exec}={}){
 const dir=await mkdtemp(join(tmpdir(),'knj-chat-voice-'));
 try{
  const input=join(dir,'input'),output=join(dir,'voice.ogg');
  await writeFile(input,bytes,{mode:0o600});
  // Limit input protocols, CPU, duration and output size; never interpret a file as a remote URL.
  await run('ffmpeg',['-nostdin','-v','error','-threads','1','-protocol_whitelist','file,pipe','-f',voiceFormat(bytes),'-i',input,'-map','0:a:0','-t','120','-vn','-ac','1','-ar','48000','-c:a','libopus','-b:a','48k','-fs',String(voiceLimit),'-f','ogg',output],{timeout:20000,maxBuffer:65536});
  const result=await readFile(output);
  if(result.length<32||result.length>voiceLimit||result.subarray(0,4).toString()!=='OggS')throw fail('invalid_voice');
  return result;
 }catch{throw fail('invalid_voice')}finally{await rm(dir,{recursive:true,force:true})}
}
function voiceFormat(bytes){
 if(bytes.subarray(0,4).toString()==='OggS')return 'ogg';
 if(bytes.subarray(0,4).equals(Buffer.from([0x1a,0x45,0xdf,0xa3])))return 'matroska';
 if(bytes.subarray(4,8).toString()==='ftyp')return 'mov';
 throw fail('invalid_voice');
}

export async function prepareChatAttachment(input,{convert=encodeVoice}={}){
 const {bytes,voice=false}=input||{},name=safeName(input?.name),caption=String(input?.caption||'').trim(),mime=mimeOf(input?.mime);
 if(!Buffer.isBuffer(bytes)||!bytes.length||caption.length>1000)throw fail('invalid_attachment');
 if(bytes.length>(voice?voiceLimit:attachmentLimit))throw fail('attachment_too_large');
 if(voice){
  if(caption)throw fail('voice_caption');
  voiceFormat(bytes);
  const audio=await convert(bytes);
  return {payload:{audio,mimetype:'audio/ogg; codecs=opus',ptt:true},history:'[Nota de voz]'};
 }
 const jpeg=bytes.length>3&&bytes[0]===0xff&&bytes[1]===0xd8&&bytes[2]===0xff;
 const png=bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
 const mp4=bytes.length>12&&bytes.subarray(4,8).toString()==='ftyp';
 let payload,label;
 if((mime==='image/jpeg'&&jpeg)||(mime==='image/png'&&png)){payload={image:bytes,mimetype:mime};label='Imagen'}
 else if(mime==='video/mp4'&&mp4){payload={video:bytes,mimetype:mime};label='Video'}
 else{payload={document:bytes,mimetype:allowedDocuments.has(mime)?mime:'application/octet-stream',fileName:name};label='Archivo'}
 if(caption)payload.caption=caption;
 return {payload,history:'['+label+': '+name+']'+(caption?'\n'+caption:'')};
}

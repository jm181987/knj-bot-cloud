import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
const exec=promisify(execFile);
let tail=Promise.resolve(),pending=0;
const fail=code=>Object.assign(Error(code),{code});
export function localTranscribe(buffer,{run=exec}={}){
 if(!Buffer.isBuffer(buffer)||!buffer.length||buffer.length>10*1024*1024)return Promise.reject(fail('AI_AUDIO_SIZE'));
 if(pending>=4)return Promise.reject(fail('AI_TRANSCRIPTION_BUSY'));
 pending++;
 const task=tail.then(async()=>{
  const dir=await mkdtemp(join(tmpdir(),'knj-whisper-'));
  try{
   const input=join(dir,'audio.mp3');await writeFile(input,buffer,{mode:0o600});
   const {stdout}=await run('/opt/whisper/bin/python',[fileURLToPath(new URL('./whisper-local.py',import.meta.url)),input],{timeout:240000,maxBuffer:65536,env:{...process.env,HF_HUB_OFFLINE:'1',OMP_NUM_THREADS:'2'}});
   let data;try{data=JSON.parse(stdout)}catch{throw fail('AI_TRANSCRIPTION_INVALID')}
   if(typeof data.text!=='string'||!data.text.trim())throw fail('AI_TRANSCRIPTION_EMPTY');
   return data.text.trim().slice(0,8000);
  }finally{await rm(dir,{recursive:true,force:true})}
 });
 tail=task.catch(()=>{});return task.finally(()=>{pending--});
}

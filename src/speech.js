import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const exec=promisify(execFile);
export async function localSpeech(text,voice='alloy',{run=exec}={}){
 const dir=await mkdtemp(join(tmpdir(),'knj-speech-'));
 try{
  const input=join(dir,'input.txt'),wav=join(dir,'speech.wav'),ogg=join(dir,'speech.ogg');
  const value=String(text).trim().slice(0,4000);if(!value)throw Error('Empty speech');
  await writeFile(input,value,{mode:0o600});
  const speaker=['onyx','echo','fable','neural-male'].includes(voice)?1:0;
  await run('/opt/piper/bin/piper',['-m','/opt/piper-voices/es_ES-sharvard-medium.onnx','--speaker',String(speaker),'--input-file',input,'-f',wav],{timeout:60000,maxBuffer:65536,env:{...process.env,OMP_NUM_THREADS:'2'}});
  await run('ffmpeg',['-nostdin','-v','error','-i',wav,'-ac','1','-ar','48000','-c:a','libopus','-b:a','48k','-f','ogg',ogg],{timeout:15000,maxBuffer:65536});
  const audio=await readFile(ogg);if(audio.length<4||audio.length>4*1024*1024||audio.subarray(0,4).toString()!=='OggS')throw Error('Invalid local audio');
  return audio;
 }finally{await rm(dir,{recursive:true,force:true})}
}
export async function speechWithFallback(remote,local,onFallback=()=>{}){
 try{return await remote()}catch(e){onFallback(e?.code||e?.name||'unknown');return local()}
}

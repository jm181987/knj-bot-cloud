import {voices,voiceSpeed} from './voice-picker.js';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const exec=promisify(execFile);
export async function localSpeech(text,voice='alloy',{run=exec,speed=0.85}={}){
 const dir=await mkdtemp(join(tmpdir(),'knj-speech-'));
 try{
  const input=join(dir,'input.txt'),wav=join(dir,'speech.wav'),ogg=join(dir,'speech.ogg');
  const value=String(text).trim().slice(0,4000);if(!value)throw Error('Empty speech');
  await writeFile(input,value,{mode:0o600});
  const selected=voices.find(v=>v.id===voice&&v.model)||voices[['onyx','echo','fable','neural-male'].includes(voice)?1:0];const speaker=selected.speaker;const rate=voiceSpeed(speed);
  await run('/opt/piper/bin/piper',['-m','/opt/piper-voices/'+selected.model+'.onnx','--speaker',String(speaker),'--input-file',input,'-f',wav],{timeout:60000,maxBuffer:65536,env:{...process.env,OMP_NUM_THREADS:'2'}});
  await run('ffmpeg',['-nostdin','-v','error','-i',wav,'-af','atempo='+rate,'-ac','1','-ar','48000','-c:a','libopus','-b:a','48k','-f','ogg',ogg],{timeout:15000,maxBuffer:65536});
  const audio=await readFile(ogg);if(audio.length<4||audio.length>4*1024*1024||audio.subarray(0,4).toString()!=='OggS')throw Error('Invalid local audio');
  return audio;
 }finally{await rm(dir,{recursive:true,force:true})}
}
export async function speechWithFallback(remote,local,onFallback=()=>{}){
 try{return await remote()}catch(e){onFallback(e?.code||e?.name||'unknown');return local()}
}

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
  const localVoice=({alloy:'es',nova:'es+f3',shimmer:'es+f2',onyx:'es+m3',echo:'es+m2',fable:'es+m1'})[voice]||'es';
  await run('espeak-ng',['-v',localVoice,'-s','155','-f',input,'-w',wav],{timeout:12000,maxBuffer:65536});
  await run('ffmpeg',['-nostdin','-v','error','-i',wav,'-ac','1','-ar','48000','-c:a','libopus','-b:a','24k','-f','ogg',ogg],{timeout:15000,maxBuffer:65536});
  const audio=await readFile(ogg);if(audio.length<4||audio.length>4*1024*1024||audio.subarray(0,4).toString()!=='OggS')throw Error('Invalid local audio');
  return audio;
 }finally{await rm(dir,{recursive:true,force:true})}
}
export async function speechWithFallback(remote,local,onFallback=()=>{}){
 try{return await remote()}catch(e){onFallback(e?.code||e?.name||'unknown');return local()}
}

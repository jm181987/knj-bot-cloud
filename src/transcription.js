export function transcriptionConfig(env,current){
 if(env.AI_TRANSCRIPTION_PROVIDER==='local')return {configured:true,local:true,separate:false,model:env.WHISPER_MODEL||'base'};
 const separate=String(env.AI_TRANSCRIPTION_URL||'').trim(),model=String(env.AI_TRANSCRIPTION_MODEL||'').trim();
 const url=separate||current.url,key=separate?String(env.AI_TRANSCRIPTION_KEY||'').trim():current.key;
 return {url,key,model,configured:!!(url&&key&&model),separate:!!separate};
}
export async function transcribeAudio({config,buffer,mime='audio/mpeg',request=fetch,onUsage=async()=>{}}){
 if(!config.configured)throw Object.assign(Error('Transcription unavailable'),{code:'AI_TRANSCRIPTION_NOT_CONFIGURED'});
 if(config.local){const r=await request('http://speech:8090/transcribe',{method:'POST',headers:{'Content-Type':'audio/mpeg'},body:buffer,redirect:'error',signal:AbortSignal.timeout(240000)});if(!r.ok)throw Object.assign(Error('Local transcription failed'),{code:'AI_LOCAL_TRANSCRIPTION_HTTP_'+r.status});const d=await r.json();await onUsage();if(typeof d.text!=='string'||!d.text.trim())throw Object.assign(Error('Empty transcription'),{code:'AI_TRANSCRIPTION_EMPTY'});return d.text.trim().slice(0,8000)}
 const url=new URL(config.url);if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash)throw Object.assign(Error('Invalid transcription URL'),{code:'AI_TRANSCRIPTION_URL'});
 const endpoint=url.href.replace(/\/$/,'').replace(/\/audio\/transcriptions$/,'')+'/audio/transcriptions';
 const form=new FormData();const ext=({'audio/ogg':'ogg','audio/mpeg':'mp3','audio/mp4':'m4a','audio/wav':'wav','audio/x-wav':'wav'})[mime]||'mp3';
 form.append('file',new Blob([buffer],{type:mime}),'audio.'+ext);form.append('model',config.model);
 const response=await request(endpoint,{method:'POST',headers:{Authorization:'Bearer '+config.key},body:form,redirect:'error',signal:AbortSignal.timeout(60000)});
 if(!response.ok)throw Object.assign(Error('Transcription rejected'),{code:'AI_TRANSCRIPTION_HTTP_'+response.status});
 const data=await response.json();await onUsage();if(typeof data.text!=='string'||!data.text.trim())throw Object.assign(Error('Empty transcription'),{code:'AI_TRANSCRIPTION_EMPTY'});
 return data.text.trim().slice(0,8000)
}

import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {localTranscribe} from '../src/whisper-local.js';
import {aiInput} from '../src/tenant-workspace.js';
import {analyzeTenantMedia} from '../src/tenant-media.js';
test('local Whisper reads isolated audio and returns transcript',async()=>{
 let input;
 const text=await localTranscribe(Buffer.from('audio'),{run:async(command,args)=>{assert.equal(command,'/opt/whisper/bin/python');input=args[1];assert.equal((await readFile(input)).toString(),'audio');return {stdout:JSON.stringify({text:' Hola, quiero información. '})}}});
 assert.equal(text,'Hola, quiero información.');
 await assert.rejects(readFile(input),{code:'ENOENT'});
});
test('silent audio rejected and temporary file cleaned',async()=>{
 await assert.rejects(localTranscribe(Buffer.from('audio'),{run:async()=>({stdout:'{"text":""}'})}),{code:'AI_TRANSCRIPTION_EMPTY'});
});
test('audio works with multimedia disabled and uses transcript plus memory',async()=>{
 let transcript;
 const studio={view:()=>({enabled:true,hasKey:true,mediaEnabled:false,audioEnabled:true}),replyFor:async(prompt,input)=>{assert.match(input.reference,/preferencia/);assert.equal(input.turns.at(-1).content,'¿Hay stock?');return 'Sí'}};
 const answer=await analyzeTenantMedia({info:{kind:'audio'},studio,prompt:'test',memory:'preferencia',downloadFile:async()=>Buffer.from('audio'),interpretFile:async()=> '¿Hay stock?',saveTranscript:async t=>transcript=t});
 assert.equal(transcript,'¿Hay stock?');assert.equal(answer,'Sí');
});
test('audio transcript used in later conversation',()=>{
 assert.equal(aiInput('','otra pregunta',[{direction:'in',body:'[Audio]',interpretation:'quiero zapatos'}]).turns[0].content,'quiero zapatos');
});

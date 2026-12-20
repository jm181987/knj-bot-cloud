import test from 'node:test';
import assert from 'node:assert/strict';
import {createBatcher,enhancementSettings,memoryReference,optedOut} from '../src/conversation-enhancements.js';
import {tenantTextReply} from '../src/tenant-reply.js';
test('batching is isolated per contact and flushes once',()=>{
 const batches=[],b=createBatcher({emit:items=>batches.push(items.map(x=>x.body))});
 b.push('a',{body:'hola'});b.push('b',{body:'otro'});b.push('a',{body:'precio'});b.flush('a');b.close();
 assert.deepEqual(batches,[['hola','precio'],['otro']]);
});
test('enhancements default off and enforce limits',()=>{
 assert.deepEqual(enhancementSettings(),{batchSeconds:0,voiceEnabled:false,voiceOnlyAudio:false,voice:'alloy',voiceSpeed:0.85,memoryEnabled:false,followupEnabled:false,followupConsentDefault:false,followupHours:24});
 assert.equal(enhancementSettings({followupConsentDefault:true}).followupConsentDefault,true);assert.equal(enhancementSettings({followupConsentDefault:'true'}).followupConsentDefault,false);
 assert.throws(()=>enhancementSettings({batchSeconds:11}));assert.throws(()=>enhancementSettings({followupHours:1}));
 assert.equal(optedOut('BAJA'),true);assert.equal(optedOut('precio'),false);
 assert.equal(memoryReference([{direction:'in',body:'prefiere azul'},{direction:'out',body:'inventado'}]),'prefiere azul');
});
test('memory reads only requested bot and contact',async()=>{
 const db={tenantRules:async()=>[],runtimeReserve:async()=>true,tenantKnowledge:async()=>'',contactMemory:async(id,contact)=>{assert.equal(id,2);assert.equal(contact,'123@lid');return [{direction:'in',body:'prefiere azul'}]}};
 const studio={view:()=>({enabled:true,hasKey:true}),replyFor:async(p,input)=>{assert.match(input.reference,/prefiere azul/);return 'ok'}};
 assert.equal((await tenantTextReply({db,id:2,contact:'123@lid',cfg:{conversation_settings:{memoryEnabled:true}},body:'hola',studio})).answer,'ok');
});
test('voice-only-audio alone answers audios with voice and text with text',async()=>{
 const {shouldReplyWithVoice,voiceReplyPayload}=await import('../src/conversation-enhancements.js');
 const settings={voiceEnabled:false,voiceOnlyAudio:true,voice:'neural-female',voiceSpeed:0.85};
 assert.equal(enhancementSettings(settings).voiceEnabled,true);
 assert.equal(shouldReplyWithVoice(settings,'audio'),true);
 assert.equal(shouldReplyWithVoice(settings,'text'),false);
 assert.equal(shouldReplyWithVoice({voiceEnabled:true,voiceOnlyAudio:false},'text'),true);
 assert.equal(shouldReplyWithVoice({voiceEnabled:false,voiceOnlyAudio:false},'audio'),false);
 const speak=async()=>Buffer.from('OggSvoice');
 assert.deepEqual(await voiceReplyPayload({settings,kind:'audio',text:'hola',speak,bot:3}),{audio:Buffer.from('OggSvoice'),mimetype:'audio/ogg; codecs=opus',ptt:true});
 assert.deepEqual(await voiceReplyPayload({settings,kind:'text',text:'hola',speak,bot:3}),{text:'hola'});
 let reason;
 const fallback=await voiceReplyPayload({settings,kind:'audio',text:'hola',bot:3,speak:async()=>{throw Object.assign(Error('piper missing'),{code:'ENOENT'})},onError:e=>{reason=e}});
 assert.deepEqual(fallback,{text:'hola'});assert.equal(reason.code,'ENOENT');
});

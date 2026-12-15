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

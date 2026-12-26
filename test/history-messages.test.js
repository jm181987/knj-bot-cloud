import test from 'node:test';import assert from 'node:assert/strict';
import {aiInput} from '../src/tenant-workspace.js';
import {enhancementSettings,historyMessagesSetting,DEFAULT_HISTORY_MESSAGES} from '../src/conversation-enhancements.js';
import {tenantTextReply} from '../src/tenant-reply.js';
import {settingsFields} from '../src/management-api-validation.js';
import {copiedConversationSettings} from '../src/bot-duplication.js';

const history=Array.from({length:20},(_,i)=>({direction:i%2?'out':'in',body:'m'+i}));

test('aiInput default keeps last 12 history messages plus current',()=>{
 const v=aiInput('','actual',history);
 assert.equal(v.turns.length,13);
 assert.equal(v.turns[0].content,'m8');
 assert.equal(v.turns.at(-1).content,'actual');
 assert.equal(v.continuing,true);
});

test('aiInput limit 3 and 0',()=>{
 const v3=aiInput('','actual',history,3);
 assert.deepEqual(v3.turns.map(t=>t.content),['m17','m18','m19','actual']);
 const v0=aiInput('','actual',history,0);
 assert.deepEqual(v0.turns.map(t=>t.content),['actual']);
 assert.equal(v0.continuing,false);
 // invalid limit falls back to default 12
 assert.equal(aiInput('','actual',history,99).turns.length,13);
 assert.equal(aiInput('','actual',history,-1).turns.length,13);
});

test('historyMessagesSetting default and validation',()=>{
 assert.equal(DEFAULT_HISTORY_MESSAGES,12);
 assert.equal(historyMessagesSetting(undefined),12);
 assert.equal(historyMessagesSetting({}),12);
 assert.equal(historyMessagesSetting({historyMessages:3}),3);
 assert.equal(historyMessagesSetting({historyMessages:0}),0);
 assert.equal(historyMessagesSetting({historyMessages:20}),20);
 assert.equal(historyMessagesSetting({historyMessages:21}),12);
 assert.equal(historyMessagesSetting({historyMessages:'x'}),12);
 // only stored when explicitly provided, like owner_alert
 assert.equal('historyMessages' in enhancementSettings(),false);
 assert.equal(enhancementSettings({historyMessages:3}).historyMessages,3);
 assert.equal(enhancementSettings({historyMessages:'6'}).historyMessages,6);
 assert.throws(()=>enhancementSettings({historyMessages:21}));
 assert.throws(()=>enhancementSettings({historyMessages:-1}));
 assert.throws(()=>enhancementSettings({historyMessages:2.5}));
});

test('tenantTextReply applies per-bot history setting',async()=>{
 let seen=null;
 const db={tenantRules:async()=>[],tenantKnowledge:async()=>'',runtimeReserve:async()=>true};
 const studio={view:()=>({enabled:true,hasKey:true}),replyFor:async(prompt,input)=>{seen=input;return 'ok'}};
 const cfg={name:'Bot',conversation_settings:{historyMessages:3}};
 const r=await tenantTextReply({db,id:1,cfg,body:'actual',history,studio});
 assert.equal(r.answer,'ok');
 assert.deepEqual(seen.turns.map(t=>t.content),['m17','m18','m19','actual']);
 // without setting: default 12
 const cfg2={name:'Bot',conversation_settings:{}};
 await tenantTextReply({db,id:1,cfg:cfg2,body:'actual',history,studio});
 assert.equal(seen.turns.length,13);
});

test('management API accepts valid and rejects invalid historyMessages',()=>{
 assert.equal(settingsFields({conversation_settings:{historyMessages:3}}).conversation_settings.historyMessages,3);
 assert.throws(()=>settingsFields({conversation_settings:{historyMessages:21}}));
 assert.throws(()=>settingsFields({conversation_settings:{historyMessages:-1}}));
 assert.throws(()=>settingsFields({conversation_settings:{historyMessages:'3'}}));
});

test('bot duplication copies historyMessages',()=>{
 assert.equal(copiedConversationSettings({historyMessages:3}).historyMessages,3);
});

test('panel shows history select with saved value selected',async()=>{
 const {runtimeView}=await import('../src/runtime-view.js');
 const html=await runtimeView({id:5,name:'Nally',status:'connected',conversation_settings:{historyMessages:3},prompt:'',ai_enabled:true,configured:true},[],'csrf',true,null);
 assert.match(html,/Mensajes de historial que lee la IA/);
 assert.match(html,/<option value="3" selected>3<\/option>/);
 assert.match(html,/solo el mensaje actual/);
 const htmlDefault=await runtimeView({id:5,name:'Nally',status:'connected',conversation_settings:{},prompt:'',ai_enabled:true,configured:true},[],'csrf',true,null);
 assert.match(htmlDefault,/<option value="12" selected>12 · actual por defecto<\/option>/);
});

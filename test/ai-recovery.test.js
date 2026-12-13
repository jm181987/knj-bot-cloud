import test from 'node:test';
import assert from 'node:assert/strict';
import {createStudio} from '../src/studio.js';
const oldEnv={AI_SETTINGS_KEY:'a'.repeat(64),AI_GATEWAY_URL:'https://old.example/v1',AI_GATEWAY_KEY:'old-secret',AI_MODEL:'old-model'};
async function fixture(){let saved;const store={load:async()=>saved,save:async(config,secret)=>{saved={config,secret}}};const old=createStudio({env:oldEnv,store});await old.init();await old.save({url:oldEnv.AI_GATEWAY_URL,key:'old-secret',model:'old-model',prompt:'Prompt maestro original',enabled:true});return store}
for(const rotated of [true,false])test('recover provider change with '+(rotated?'rotated':'unchanged')+' encryption key',async()=>{
 const store=await fixture(),before=await store.load();
 const env={AI_SETTINGS_KEY:(rotated?'b':'a').repeat(64),AI_GATEWAY_URL:'https://new.example/v1',AI_GATEWAY_KEY:'environment-secret',AI_MODEL:'new-model'};
 const studio=createStudio({env,store});await studio.init();
 assert.equal(studio.view().editable,true);
 assert.equal(studio.view().recovery,rotated?'AI_DECRYPT_FAILED':'AI_ORIGIN_DENIED');
 assert.equal(studio.view().prompt,'Prompt maestro original');
 assert.equal(studio.view().url,env.AI_GATEWAY_URL);
 assert.deepEqual(await store.load(),before);
 await assert.rejects(studio.savePrompt('changed'),{code:'AI_RECOVERY_REQUIRED'});
 const input={url:env.AI_GATEWAY_URL,model:'new-model',prompt:studio.view().prompt,enabled:true};
 await assert.rejects(studio.save(input),{code:'AI_RECOVERY_KEY_REQUIRED'});
 await assert.rejects(studio.save({...input,url:'https://unauthorized.example',key:'new-secret'}),{code:'AI_ORIGIN_DENIED'});
 await studio.save({...input,key:'new-secret'});
 assert.equal(studio.view().recovery,null);
 assert.ok(!JSON.stringify(await store.load()).includes('new-secret'));
 const restored=createStudio({env,store});await restored.init();
 assert.equal(restored.view().recovery,null);assert.equal(restored.view().prompt,'Prompt maestro original');
});
test('invalid encryption key and unavailable storage remain locked',async()=>{
 const invalid=createStudio({env:{AI_SETTINGS_KEY:'invalid'},store:{}});await invalid.init();
 assert.equal(invalid.view().editable,false);assert.equal(invalid.view().storageError,'AI_SETTINGS_KEY_INVALID');
 const broken=createStudio({env:oldEnv,store:{load:async()=>{throw Error('offline')}}});
 await assert.rejects(broken.init(),{code:'AI_STORAGE_READ'});
 assert.equal(broken.view().editable,false);
});

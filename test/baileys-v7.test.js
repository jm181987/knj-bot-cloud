import test from 'node:test';
import assert from 'node:assert/strict';
import {createAuthStore,vault} from '../src/multibot.js';
test('v7 session store preserves LID, device and token keys and hydrates app state',async()=>{
 const rows=new Map(),db={runtimeSecret:async(id,label)=>rows.get(label),runtimeSecrets:async(id,changes)=>{for(const {label,value} of changes){if(value===null)rows.delete(label);else rows.set(label,value)}}};
 const lib={BufferJSON:{replacer:(k,v)=>v,reviver:(k,v)=>v},initAuthCreds:()=>({registered:true}),proto:{Message:{AppStateSyncKeyData:{create:v=>({...v,hydrated:true})}}}};
 const open=createAuthStore(db,1,lib,vault('a'.repeat(64),1));
 const auth=await open();await auth.saveCreds();
 await auth.state.keys.set({'lid-mapping':{'123':'456'},'device-list':{'123':[1,2]},tctoken:{'123':{token:'abc'}},'app-state-sync-key':{x:{keyData:'data'}}});
 const restored=await open();assert.equal(restored.state.creds.registered,true);
 assert.deepEqual(await restored.state.keys.get('lid-mapping',['123']),{'123':'456'});
 assert.deepEqual(await restored.state.keys.get('device-list',['123']),{'123':[1,2]});
 assert.deepEqual(await restored.state.keys.get('tctoken',['123']),{'123':{token:'abc'}});
 assert.deepEqual(await restored.state.keys.get('app-state-sync-key',['x']),{x:{keyData:'data',hydrated:true}});
});

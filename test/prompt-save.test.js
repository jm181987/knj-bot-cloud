import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {createAdmin} from '../src/admin.js';
import {createMultiBot} from '../src/multibot.js';
import {hashPassword} from '../src/access.js';

test('both owner editors save, verify and reload a full multiline prompt',async t=>{
 const email='admin@example.invalid',client='owner@example.invalid',password='local-example-password';
 const row={id:'7',bot_id:'7',name:'Bot',local_runtime:true,allowed:true,role:'owner',revision:'1',enabled:true,ai_enabled:true,prompt:'old'};
 const hash=await hashPassword(password);
 const commercial={ready:()=>true,managedBots:async()=>[row],portalCandidates:async()=>[{...row,email:client,password_hash:hash}],portalBots:async()=>[row]};
 const db={runtimeConfig:async()=>({...row}),runtimeSave:async(id,prompt,secret,enabled)=>{
  assert.equal(id,'7');return Object.assign(row,{prompt,ai_enabled:enabled});
 }};
 const multibot=createMultiBot({db,key:'a'.repeat(64),sharedAI:{view:()=>({hasKey:false})}});
 multibot.chats=async()=>[];
 const admin=createAdmin({db,commercial,multibot,env:{SAAS_ADMIN_ENABLED:'true',ADMIN_EMAIL:email,ADMIN_PASSWORD:password}});
 const server=createServer(async(req,res)=>{try{await admin(req,res)}catch(e){console.error(e);res.writeHead(500);res.end()}});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(()=>server.close());
 const base='http://127.0.0.1:'+server.address().port;
 for(const [account,path,letter] of [[email,'/runtime-admin','A'],[client,'/customer-bot','B']]){
  const login=await fetch(base+'/login',{method:'POST',body:new URLSearchParams({email:account,password}),redirect:'manual'});
  const headers={cookie:login.headers.get('set-cookie').split(';')[0]};
  const url=base+path+'?bot=7';
  const html=await (await fetch(url,{headers})).text();
  const csrf=html.match(/name="csrf" value="([a-f0-9]{64})"/)[1];
  const prompt=letter+'\r\n'+'ñ'.repeat(19998);
  const post=value=>fetch(url,{headers,method:'POST',body:new URLSearchParams({bot:'7',csrf,action:'save',enabled:'yes',prompt:value}),redirect:'manual'});
  const saved=await post(prompt);
  assert.equal(saved.status,303);
  const next=await (await fetch(base+saved.headers.get('location'),{headers})).text();
  assert.ok(next.includes(prompt.replace('\r\n','\n')+'</textarea>'));
  assert.match(next,/Prompt guardado y verificado/);
  assert.equal(row.ai_enabled,true);
  const fail=await post(prompt+'X');
  assert.equal(fail.status,400);
  assert.ok((await fail.text()).includes('ñX</textarea>'));
  assert.equal(row.prompt.length,20000);
 }
 row.ai_enabled=false;
 assert.equal((await multibot.save('7',{prompt:'new',enabled:true})).activationBlocked,true);
 assert.equal(row.prompt,'new');assert.equal(row.ai_enabled,false);
});

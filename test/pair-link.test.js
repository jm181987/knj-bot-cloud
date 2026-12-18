import test from 'node:test';
import assert from 'node:assert/strict';
import {manageLink,publicLink,connectedLink} from '../src/pair-link.js';
test('private QR links replace, expire, revoke and stop serving QR after connection',async()=>{
 let qr='first',now=Date.now(),status='starting',allowed=true;
 const wa={tenant:async()=>allowed,view:async()=>({name:'Atlas',status,desired_running:true,ai_secret:'private',qr:status==='pairing'?qr:null})};
 const result=()=>({writeHead(code){this.code=code},end(raw){this.data=JSON.parse(raw)}});
 async function issue(op='create',csrf='valid'){
  const res=result();
  await manageLink({method:'POST',headers:{}},res,'7','valid',wa,async()=>new URLSearchParams({bot:'7',csrf,op}));
  return res.data.link?.split('#')[1]||res.code;
 }
 async function poll(key){
  const res=result();
  await publicLink({method:'POST',headers:{'x-pair-link':key}},res,wa);
  return res;
 }
 assert.equal(await issue('create','wrong'),403);
 const first=await issue(),second=await issue();
 assert.equal((await poll(first)).code,410);
 assert.deepEqual((await poll(second)).data,{name:'Atlas',state:'waiting',qr:null});
 allowed=false;assert.equal((await poll(second)).code,410);allowed=true;
 await issue('revoke');assert.equal((await poll(second)).code,410);
 const third=await issue();
 const clock=Date.now;
 try{Date.now=()=>now+86401000;assert.equal((await poll(third)).code,410)}finally{Date.now=clock}
 const last=await issue();
 status='pairing';const scan=(await poll(last)).data;assert.match(scan.qr,/^data:image\/png/);qr='second';assert.notEqual((await poll(last)).data.qr,scan.qr);
 connectedLink('7');
 assert.deepEqual((await poll(last)).data,{name:'Atlas',state:'connected'});
 status='connected';assert.equal(await issue(),409);
});

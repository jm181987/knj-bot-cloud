import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {createHash} from 'node:crypto';
import {createManagementApi,createManagementRateLimiter,managementRateLimits,managementScopes,parseManagementKeys} from '../src/management-api.js';
import {companyFields,botFields,settingsFields,accountFields,missing,conflict} from '../src/management-api-validation.js';
import {verifyPassword} from '../src/access.js';

const base='/api/v1/admin';
const globalToken='a'.repeat(64),readToken='b'.repeat(64),tenantToken='c'.repeat(64);
const hash=v=>createHash('sha256').update(v).digest('hex');
const config=[
 {id:'global',token_hash:hash(globalToken),scopes:managementScopes},
 {id:'reader',token_hash:hash(readToken),scopes:['companies:read','bots:read','instances:read']},
 {id:'tenant',token_hash:hash(tenantToken),company_id:'1',scopes:managementScopes}
];
function fixture(){
 const companies=new Map([['1',{id:'1',name:'Empresa A'}],['2',{id:'2',name:'Empresa B'}]]);
 const bots=new Map([['10',{id:'10',company_id:'1',name:'Bot A',local_runtime:true,allowed:true,enabled:true,desired_running:true}],['20',{id:'20',company_id:'2',name:'Bot B',local_runtime:true,allowed:true,enabled:true,desired_running:true}],['99',{id:'99',company_id:'1',name:'Externo',local_runtime:false}]]);
 const accounts=new Map(),audit=[],actions=[],scans=[],settings={id:'10',prompt:'original',ai_enabled:false,conversation_settings:{}};
 const get=(map,id,scope)=>{const v=map.get(id);return v&&(scope===null||(v.company_id??v.id)===scope)?v:null};
 const scoped=(map,scope,after,limit)=>[...map.values()].filter(x=>(scope===null||(x.company_id??x.id)===scope)&&BigInt(x.id)>BigInt(after)).slice(0,limit);
 const store={
  listCompanies:(scope,after,limit)=>scoped(companies,scope,after,limit),
  company:(id,scope)=>get(companies,id,scope),
  createCompany(v,actor){audit.push([actor,'company.create']);const c={...v,id:'3'};companies.set(c.id,c);return c},
  patchCompany(id,scope,v){const c=get(companies,id,scope);if(!c)throw missing();Object.assign(c,v);return c},
  listBots:(scope,filter,after,limit,local)=>scoped(bots,scope,after,100).filter(b=>(!filter||b.company_id===filter)&&(!local||b.local_runtime)).slice(0,limit),
  bot:(id,scope)=>get(bots,id,scope),
  createBot(v,scope){if(!get(companies,v.company_id,scope))throw missing();const b={...v,id:'30',local_runtime:true};bots.set(b.id,b);return b},
  patchBot(id,scope,v){const b=get(bots,id,scope);if(!b)throw missing();Object.assign(b,v);return b},
  settings:(id,scope)=>get(bots,id,scope)?.local_runtime?settings:null,
  patchSettings(id,scope,v,actor,aiAvailable){if(!get(bots,id,scope))throw missing();if(v.ai_enabled&&!aiAvailable)throw conflict();Object.assign(settings,v);return settings},
  listAccounts:(id,scope)=>{if(!get(bots,id,scope))throw missing();return [...accounts.values()]},
  account:(id,scope,address)=>get(bots,id,scope)?accounts.get(address):null,
  async createAccount(id,scope,v,passwordHash){assert.ok(!Object.hasOwn(v,'password'));assert.ok(await verifyPassword('long-secret-password',passwordHash));const a={...v,enabled:true};accounts.set(a.email,a);return a},
  patchAccount(id,scope,previous,v){const a=accounts.get(previous);if(!a)throw missing();Object.assign(a,v);return a},
  audit:(...v)=>audit.push(v)
 };
 const runtime={ready:()=>true,resumePendingForBot:async(id,opts)=>{scans.push([id,opts]);return{status:'ok',scanned:2,queued:1}},view:id=>({status:id==='10'?'pairing':'connected',qr:id==='10'?'PRIVATE-QR':null,configured:true,ai_secret:'NEVER-RETURN',prompt:'private prompt',documentAnalysisEnabled:true}),action:async(...v)=>actions.push(v)};
 return {store,runtime,companies,bots,accounts,audit,actions,scans,settings};
}
async function system(t,options={}){
 const f=fixture(),env={SAAS_ADMIN_ENABLED:'true',SAAS_MANAGEMENT_API_KEYS:JSON.stringify(config),...options.env};
 const api=createManagementApi({env,ready:()=>true,getStore:()=>f.store,runtime:f.runtime,aiAvailable:()=>true,renderQr:async code=>{assert.equal(code,'PRIVATE-QR');return Buffer.from([137,80,78,71])},...options});
 const server=createServer(async(req,res)=>{if(!await api.handle(req,res,new URL(req.url,'http://localhost').pathname)){res.writeHead(418);res.end()}});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections()}));
 const call=async(path,{method='GET',token=globalToken,body,headers={}}={})=>{
  const r=await fetch('http://127.0.0.1:'+server.address().port+path,{method,headers:{...(token?{Authorization:'Bearer '+token}:{}),...(body!==undefined?{'Content-Type':'application/json'}:{}),...headers},...(body===undefined?{}:{body:JSON.stringify(body)})});
  const content=r.headers.get('content-type')||'';
  return {status:r.status,headers:r.headers,body:content.includes('json')?await r.json():Buffer.from(await r.arrayBuffer())};
 };
 return {...f,call,api};
}
test('API is opt-in, rejects malformed or duplicate keys, uses hashed secrets and requires Bearer',async t=>{
 assert.throws(()=>parseManagementKeys(JSON.stringify([config[0],config[0]])));
 assert.throws(()=>parseManagementKeys(JSON.stringify([{...config[0],scopes:['*']}])));
 assert.equal(parseManagementKeys(JSON.stringify(config))[2].company_id,'1');
 const disabled=await system(t,{env:{SAAS_ADMIN_ENABLED:'false'}});
 assert.equal((await disabled.call(base)).status,404);
 const invalid=await system(t,{env:{SAAS_MANAGEMENT_API_KEYS:'invalid'}});
 assert.equal((await invalid.call(base)).status,404);
 const f=await system(t);
 assert.equal((await f.call(base,{token:null})).status,401);
 assert.equal((await f.call(base,{token:hash(globalToken)})).status,401);
 assert.equal((await f.call(base,{headers:{'X-Forwarded-Proto':'http'}})).status,403);
 assert.equal((await f.call('/api/v1/contacts')).status,418);
 const spec=await f.call(base+'/openapi.json');assert.equal(spec.body.openapi,'3.1.0');assert.ok(spec.body.paths['/instances/{id}/qr']);
 const meta=await f.call(base+'/',{token:tenantToken});
 assert.equal(meta.body.data.company_id,'1');assert.ok(!JSON.stringify(meta.body).includes(hash(tenantToken)));
});
test('company and bot CRUD, partial edits, pagination and tenant isolation',async t=>{
 const f=await system(t);
 const first=await f.call(base+'/companies?limit=1');assert.equal(first.body.data.length,1);assert.equal(first.body.pagination.next_after,'1');
 assert.equal((await f.call(base+'/companies?after=1')).body.data[0].id,'2');
 assert.equal((await f.call(base+'/companies',{token:tenantToken})).body.data.length,1);
 assert.equal((await f.call(base+'/companies/2',{token:tenantToken})).status,404);
 assert.equal((await f.call(base+'/companies/2',{method:'PATCH',token:tenantToken,body:{name:'x'}})).status,404);
 assert.equal((await f.call(base+'/companies',{method:'POST',token:tenantToken,body:{name:'Test',slug:'test'}})).status,403);
 assert.equal((await f.call(base+'/companies',{method:'POST',token:readToken,body:{name:'Test',slug:'test'}})).status,403);
 const created=await f.call(base+'/companies',{method:'POST',body:{name:'Test',slug:'test',fee_cents:1500}});
 assert.equal(created.status,201);assert.equal(created.headers.get('location'),base+'/companies/3');assert.equal(created.body.data.fee_cents,1500);
 const modified=await f.call(base+'/companies/3',{method:'PATCH',body:{status:'active'}});assert.equal(modified.body.data.name,'Test');assert.equal(modified.body.data.status,'active');
 assert.equal((await f.call(base+'/bots?company_id=2',{token:tenantToken})).body.data.length,0);
 assert.equal((await f.call(base+'/bots',{method:'POST',token:tenantToken,body:{company_id:'2',name:'Cross'}})).status,404);
 const b=await f.call(base+'/bots',{method:'POST',token:tenantToken,body:{company_id:'1',name:'New',expires:null}});
 assert.equal(b.status,201);assert.equal(b.body.data.local_runtime,true);
 assert.equal((await f.call(base+'/bots/10',{method:'PATCH',body:{company_id:'2'}})).status,400);
 assert.equal((await f.call(base+'/bots/20',{method:'PATCH',token:tenantToken,body:{enabled:false}})).status,404);
 assert.equal((await f.call(base+'/bots/10',{method:'PATCH',body:{name:'Updated'}})).body.data.name,'Updated');
 assert.equal((await f.call(base+'/bots/10',{method:'DELETE'})).status,405);
});
test('settings validate, account operations hash credentials, auth and errors are scoped',async t=>{
 const f=await system(t);
 assert.equal((await f.call(base+'/bots/10/settings',{token:readToken})).status,403);
 assert.equal((await f.call(base+'/bots/20/settings',{token:tenantToken})).status,404);
 const s=await f.call(base+'/bots/10/settings',{method:'PATCH',body:{prompt:'New',ai_enabled:true,conversation_settings:{documentAnalysisEnabled:true}}});
 assert.equal(s.status,200);assert.equal(s.body.data.prompt,'New');
 assert.equal((await f.call(base+'/bots/10/settings',{method:'PATCH',body:{ai_secret:'secret'}})).status,400);
 const a=await f.call(base+'/bots/10/accounts',{method:'POST',body:{email:'OWNER@example.com',role:'owner',password:'long-secret-password'}});
 assert.equal(a.status,201);assert.equal(a.body.data.email,'owner@example.com');assert.doesNotMatch(JSON.stringify(a.body),/password/);
 assert.equal((await f.call(base+'/bots/10/accounts/owner%40example.com')).status,200);
 assert.equal((await f.call(base+'/bots/10/accounts/owner%40example.com',{method:'PATCH',body:{enabled:false}})).body.data.enabled,false);
 assert.equal((await f.call(base+'/bots/20/accounts',{token:tenantToken})).status,404);
});
test('instance actions are scoped, QR is isolated and only returned through QR endpoint',async t=>{
 const f=await system(t);
 const list=await f.call(base+'/instances',{token:tenantToken});assert.equal(list.body.data.length,1);
 const v=await f.call(base+'/instances/10',{token:readToken});assert.equal(v.status,200);assert.ok(v.body.data.qr_available);assert.doesNotMatch(JSON.stringify(v.body),/PRIVATE-QR|NEVER-RETURN|private prompt/);
 assert.equal((await f.call(base+'/instances/10/qr',{token:readToken})).status,403);
 assert.equal((await f.call(base+'/instances/20/qr',{token:tenantToken})).status,404);
 const q=await f.call(base+'/instances/10/qr',{token:tenantToken});assert.equal(q.body.data.qr,'PRIVATE-QR');assert.match(q.headers.get('cache-control'),/no-store/);
 const png=await f.call(base+'/instances/10/qr?format=png');assert.equal(png.headers.get('content-type'),'image/png');assert.equal(png.body[0],137);
 assert.equal((await f.call(base+'/instances/20/qr?format=png')).status,409);
 assert.equal((await f.call(base+'/instances/99')).status,404);
 assert.equal((await f.call(base+'/instances/10/actions',{method:'POST',body:{action:'relink'}})).status,400);
 assert.equal((await f.call(base+'/instances/20/actions',{method:'POST',body:{action:'relink',confirm:true}})).status,409);
 assert.equal((await f.call(base+'/instances/20/actions',{method:'POST',token:tenantToken,body:{action:'stop'}})).status,404);
 const r=await f.call(base+'/instances/10/actions',{method:'POST',body:{action:'start'}});assert.equal(r.status,202);assert.equal(r.body.data.accepted,true);assert.deepEqual(f.actions,[['10','start']]);
 assert.ok(f.audit.some(a=>a[1]==='instance.qr.read'));
 f.bots.get('10').allowed=false;
 assert.equal((await f.call(base+'/instances/10/qr')).body.data.qr,null);
 assert.equal((await f.call(base+'/instances/10/actions',{method:'POST',body:{action:'start'}})).status,409);
});
test('validation, payload limits, rate limit and readiness return safe errors',async t=>{
 assert.throws(()=>companyFields({name:'x',slug:'x'},{create:true}));
 assert.throws(()=>botFields({company_id:'1',name:'x',expires:'2026-02-30'},{create:true}));
 assert.throws(()=>settingsFields({conversation_settings:{voiceSpeed:'1'}}));
 assert.throws(()=>accountFields({password:'short'}));
 let time=1700000000000;
 const f=await system(t,{now:()=>time});
 assert.equal((await f.call(base+'/companies?limit=999')).status,400);
 assert.equal((await f.call(base+'/companies?after=1&after=2')).status,400);
 assert.equal((await f.call(base+'/companies',{method:'POST',body:{name:'x'.repeat(140000)}})).status,413);
 assert.equal((await f.call(base+'/companies',{method:'POST',body:{name:'x'},headers:{'Content-Type':'text/plain'}})).status,415);
 // A key without messages:* keeps the strict admin quota: 120/min.
 let last;
 for(let i=0;i<120;i++){last=await f.call(base,{token:readToken});assert.equal(last.status,200)}
 assert.equal(last.headers.get('x-ratelimit-limit'),'120');
 assert.equal(last.headers.get('x-ratelimit-remaining'),'0');
 assert.equal(last.headers.get('x-ratelimit-reset'),String((time+60000)/1000));
 const limitedResponse=await f.call(base,{token:readToken});
 assert.equal(limitedResponse.status,429);assert.equal(limitedResponse.body.error.code,'rate_limited');
 assert.equal(limitedResponse.headers.get('retry-after'),'60');
 assert.equal(limitedResponse.headers.get('x-ratelimit-remaining'),'0');
 // Retry-After tracks the real time left in the window, then it resets.
 time+=45000;
 assert.equal((await f.call(base,{token:readToken})).headers.get('retry-after'),'15');
 time+=15000;
 assert.equal((await f.call(base,{token:readToken})).status,200);
 const down=await system(t,{ready:()=>false});assert.equal((await down.call(base+'/bots')).status,503);
});

test('panel-managed keys authenticate without environment configuration, edit and revoke immediately',async t=>{
 const token='e'.repeat(64),newToken='f'.repeat(64),logs=[];
 let currentHash=hash(token),scopes=['companies:read'],revoked=false;
 const keyStore={lookup:async digest=>!revoked&&digest===currentHash?{id:'panel-test',company_id:'1',scopes}:null,envRevoked:async()=>false,logRequest:async v=>logs.push(v)};
 const f=await system(t,{env:{SAAS_ADMIN_ENABLED:'true',SAAS_MANAGEMENT_API_KEYS:''},getKeyStore:()=>keyStore});
 const meta=await f.call(base,{token});assert.equal(meta.status,200);assert.equal(meta.body.data.company_id,'1');
 assert.equal((await f.call(base+'/companies/1',{token})).status,200);
 assert.equal((await f.call(base+'/companies/2',{token})).status,404);
 assert.equal((await f.call(base+'/companies/1',{method:'PATCH',token,body:{name:'Changed'}})).status,403);
 scopes=['companies:read','companies:write'];
 assert.equal((await f.call(base+'/companies/1',{method:'PATCH',token,body:{name:'Changed'}})).status,200);
 currentHash=hash(newToken);
 assert.equal((await f.call(base,{token})).status,401);
 assert.equal((await f.call(base,{token:newToken})).status,200);
 revoked=true;
 assert.equal((await f.call(base,{token:newToken})).status,401);
 assert.ok(logs.some(l=>l.route==='/companies/{id}'&&l.status===403&&l.source==='panel'));
 assert.doesNotMatch(JSON.stringify(logs),new RegExp(token+'|'+newToken+'|Changed'));
});
test('revoking an environment key persists in the authentication gate and rejects unavailable key store',async t=>{
 let revoke=false;
 const logs=[],keyStore={envRevoked:async digest=>revoke&&digest===hash(globalToken),lookup:async()=>null,logRequest:async v=>logs.push(v)};
 const f=await system(t,{getKeyStore:()=>keyStore});
 assert.equal((await f.call(base)).status,200);
 revoke=true;
 assert.equal((await f.call(base)).status,401);
 assert.equal((await f.call(base,{token:tenantToken})).status,200);
 await f.call(base+'/bots/10/accounts/secret%40example.com',{token:tenantToken});
 assert.ok(logs.some(l=>l.route==='/bots/{id}/accounts/{email}'));
 assert.doesNotMatch(JSON.stringify(logs),/secret|example\.com/);
 const unavailable=await system(t,{getKeyStore:()=>null});
 assert.equal((await unavailable.call(base)).status,503);
});

test('messaging keys get a higher bounded quota and concurrency, admin-only keys stay strict',()=>{
 assert.deepEqual(managementRateLimits.standard,{perMinute:120,concurrent:2});
 assert.deepEqual(managementRateLimits.messaging,{perMinute:600,concurrent:8});
 let time=1700000000000;
 const limiter=createManagementRateLimiter(()=>time);
 const crm={id:'crm',source:'panel',scopes:new Set(['messages:read','messages:write','instances:read','settings:read'])};
 const admin={id:'admin',source:'environment',scopes:new Set(['companies:read','companies:write'])};
 const webhooksOnly={id:'hooks',source:'panel',scopes:new Set(['webhooks:read','webhooks:write'])};
 const throws429=fn=>{try{fn()}catch(e){assert.equal(e.status,429);assert.equal(e.code,'rate_limited');return e}assert.fail('expected 429')};
 // Concurrency: 8 simultaneous for the CRM key, the 9th is limited with a
 // short Retry-After (a slot frees when a request finishes, not in 60s).
 const held=Array.from({length:8},()=>limiter.acquire(crm));
 assert.equal(held[0].rateLimit.limit,600);
 assert.ok([1,2,3].includes(throws429(()=>limiter.acquire(crm)).retryAfter)); // concurrency: 1-3s jitter
 held.pop().release();
 limiter.acquire(crm).release();
 for(const slot of held)slot.release();
 // Minute quota: a history sync well past the old 120 cap fits, 600 is the cap.
 for(let i=9;i<600;i++)limiter.acquire(crm).release();
 time+=45000;
 const quota=throws429(()=>limiter.acquire(crm));
 assert.equal(quota.retryAfter,15);assert.equal(quota.rateLimit.remaining,0);
 assert.equal(quota.rateLimit.reset,(1700000000000+60000)/1000);
 time+=15000;
 assert.equal(limiter.acquire(crm).rateLimit.remaining,599);
 // Admin-only and webhooks-only keys keep 120/min and 2 concurrent.
 for(const key of [admin,webhooksOnly]){
  const slots=[limiter.acquire(key),limiter.acquire(key)];
  assert.equal(slots[0].rateLimit.limit,120);
  assert.ok([1,2,3].includes(throws429(()=>limiter.acquire(key)).retryAfter));
  for(const slot of slots)slot.release();
  for(let i=2;i<120;i++)limiter.acquire(key).release();
  assert.equal(throws429(()=>limiter.acquire(key)).rateLimit.remaining,0);
 }
});
test('global and authentication concurrency stay bounded above the per-key messaging limit',()=>{
 const limiter=createManagementRateLimiter(()=>1700000000000);
 const key=id=>({id,source:'panel',scopes:new Set(['messages:read'])});
 const held=[...Array.from({length:8},()=>limiter.acquire(key('crm-a'))),...Array.from({length:8},()=>limiter.acquire(key('crm-b')))];
 assert.equal(held.length,managementRateLimits.globalConcurrent);
 assert.throws(()=>limiter.acquire(key('crm-c')),e=>e.status===429&&e.retryAfter>=1&&e.retryAfter<=3);
 held.pop().release();
 limiter.acquire(key('crm-c')).release();
 for(const slot of held)slot.release();
 const auth=Array.from({length:managementRateLimits.authConcurrent},()=>limiter.acquireAuth());
 assert.throws(()=>limiter.acquireAuth(),e=>e.status===429&&e.retryAfter>=1&&e.retryAfter<=3);
 auth.pop()();
 limiter.acquireAuth()();
 for(const release of auth)release();
});
test('messaging key syncs past the old 120/min cap over HTTP with rate-limit headers',async t=>{
 const time=1700000000000;
 const f=await system(t,{now:()=>time});
 // globalToken holds every scope, including messages:*: a CRM-style burst of
 // history/state/settings/send calls must not hit the old admin cap.
 let last;
 for(let i=0;i<130;i++){last=await f.call(base);assert.equal(last.status,200)}
 assert.equal(last.headers.get('x-ratelimit-limit'),'600');
 assert.equal(last.headers.get('x-ratelimit-remaining'),'470');
 assert.equal(last.headers.get('x-ratelimit-reset'),String((time+60000)/1000));
 // Throughput is not access: scope checks still apply to the same key.
 assert.equal((await f.call(base+'/bots/10/settings',{token:readToken})).status,403);
});
test('activity-log insert does not hold the rate-limit slot; counts include 429 and 401',async t=>{
 // Slot release: reader is a standard key (2 concurrent). With the
 // activity-log insert hanging, a third request must still be admitted;
 // before, the slot was held during the insert and this returned 429.
 let logCalls=0;
 const hangingKeyStore={envRevoked:async()=>false,lookup:async()=>null,logRequest:()=>{logCalls++;return new Promise(()=>{})}};
 const f=await system(t,{getKeyStore:()=>hangingKeyStore,statsIntervalMs:0});
 assert.equal((await f.call(base+'/companies',{token:readToken})).status,200);
 assert.equal((await f.call(base+'/companies',{token:readToken})).status,200);
 for(let i=0;i<50&&logCalls<2;i++)await new Promise(r=>setTimeout(r,10));
 assert.equal(logCalls,2);
 assert.equal((await f.call(base+'/companies',{token:readToken})).status,200);
 assert.equal(f.api.stats()['reader|GET|/companies|200'],3);
 // Counts: concurrency 429s and unauthenticated 401s never reached the DB
 // activity log; the per-key/route/status summary must still see them.
 let releaseStore;const gate=new Promise(r=>releaseStore=r);
 const g=await system(t,{statsIntervalMs:0,getStore:()=>({listCompanies:async()=>{await gate;return []}})});
 const first=g.call(base+'/companies',{token:readToken});
 const second=g.call(base+'/companies',{token:readToken});
 await new Promise(r=>setTimeout(r,50));
 assert.equal((await g.call(base+'/companies',{token:readToken})).status,429);
 assert.equal((await g.call(base+'/companies',{token:null})).status,401);
 releaseStore();
 assert.equal((await first).status,200);assert.equal((await second).status,200);
 assert.deepEqual(g.api.stats(),{
  'reader|GET|/companies|429':1,
  'unauthenticated|GET|/companies|401':1,
  'reader|GET|/companies|200':2
 });
});
test('company-scoped keys share quota and concurrency; other companies keep progressing',()=>{
 const limiter=createManagementRateLimiter(()=>1700000000000);
 const messaging=(id,company_id)=>({id,source:'panel',company_id,scopes:new Set(['messages:read','messages:write'])});
 const a1=messaging('a1','1'),a2=messaging('a2','1'),b1=messaging('b1','2');
 const throws429=fn=>{try{fn()}catch(e){assert.equal(e.status,429);return e}assert.fail('expected 429')};
 // Concurrency: company 1 fills its shared 8 slots across two keys (each
 // key alone is under its own cap); company 2 still acquires.
 const held=[...Array.from({length:4},()=>limiter.acquire(a1)),...Array.from({length:4},()=>limiter.acquire(a2))];
 assert.ok([1,2,3].includes(throws429(()=>limiter.acquire(a2)).retryAfter));
 const other=limiter.acquire(b1);other.release();
 for(const slot of held)slot.release();
 // Minute quota: 600 shared across company 1 keys, company 2 unaffected,
 // and company 1 standard-tier keys keep their separate 120 bucket.
 for(let i=0;i<296;i++){limiter.acquire(a1).release();limiter.acquire(a2).release()} // +8 from the concurrency phase = 600
 assert.equal(throws429(()=>limiter.acquire(a1)).rateLimit.remaining,0);
 assert.equal(limiter.acquire(b1).rateLimit.remaining,598); // 1 from the concurrency phase + this one
 const standard={id:'a-admin',source:'panel',company_id:'1',scopes:new Set(['companies:read'])};
 assert.equal(limiter.acquire(standard).rateLimit.limit,120);
 // Global keys (no company) are not bound by any company bucket.
 const global={id:'root',source:'environment',company_id:null,scopes:new Set(['messages:read'])};
 assert.equal(limiter.acquire(global).rateLimit.remaining,599);
});

test('settings re-sync with ai_enabled:true does not rescan pending; only the transition does',async t=>{
 const f=await system(t);
 // false -> true: one bounded scan, reported additively.
 const on=await f.call(base+'/bots/10/settings',{method:'PATCH',body:{ai_enabled:true}});
 assert.equal(on.status,200);
 assert.deepEqual(on.body.data.pending_replies,{status:'ok',scanned:2,queued:1});
 assert.equal(f.scans.length,1);
 // Area/settings re-sync while already on: no new scan (and no clearing
 // of manual pauses), response shape unchanged without pending_replies.
 const sync=await f.call(base+'/bots/10/settings',{method:'PATCH',body:{ai_enabled:true,conversation_settings:{routing_areas:['Bazar']}}});
 assert.equal(sync.status,200);
 assert.equal(sync.body.data.pending_replies,undefined);
 assert.equal(f.scans.length,1);
 // Turning off and on again is a new transition: scans again.
 await f.call(base+'/bots/10/settings',{method:'PATCH',body:{ai_enabled:false}});
 await f.call(base+'/bots/10/settings',{method:'PATCH',body:{ai_enabled:true}});
 assert.equal(f.scans.length,2);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {createHash} from 'node:crypto';
import {createManagementApi,createManagementRateLimiter,managementScopes} from '../src/management-api.js';
import {createManagementStore} from '../src/management-api-store.js';
import {managementPanelView} from '../src/management-panel.js';
import {missing} from '../src/management-api-validation.js';

// Global (platform-wide) API key: a multi-company CRM such as Zarko holds one
// key and reads/edits configuration of any company (e.g. Mathias bot 3 in
// company 2, Barão bot 4 in company 5), while a company-limited key stays
// isolated to its own company.
const base='/api/v1/admin';
const globalToken='a'.repeat(64),tenantToken='c'.repeat(64),stdAToken='d'.repeat(64),stdBToken='e'.repeat(64);
const hash=v=>createHash('sha256').update(v).digest('hex');
const config=[
 {id:'zarko-crm',token_hash:hash(globalToken),scopes:managementScopes},
 {id:'tenant-zarko',token_hash:hash(tenantToken),company_id:'2',scopes:managementScopes},
 {id:'std-a',token_hash:hash(stdAToken),scopes:['companies:read','bots:read']},
 {id:'std-b',token_hash:hash(stdBToken),scopes:['companies:read','bots:read']}
];
function fixture(){
 const companies=new Map([['2',{id:'2',name:'Zarko'}],['5',{id:'5',name:'Barão'}]]);
 const bots=new Map([
  ['3',{id:'3',company_id:'2',name:'Mathias',local_runtime:true,allowed:true,enabled:true,desired_running:true}],
  ['4',{id:'4',company_id:'5',name:'Barão',local_runtime:true,allowed:true,enabled:true,desired_running:true}]
 ]);
 const settings=new Map([['3',{id:'3',prompt:'Mathias prompt',ai_enabled:true,conversation_settings:{}}],['4',{id:'4',prompt:'Barão prompt',ai_enabled:false,conversation_settings:{}}]]);
 const audit=[],logs=[];
 const get=(map,id,scope)=>{const v=map.get(id);return v&&(scope===null||(v.company_id??v.id)===scope)?v:null};
 const scoped=(map,scope,after,limit)=>[...map.values()].filter(x=>(scope===null||(x.company_id??x.id)===scope)&&BigInt(x.id)>BigInt(after)).slice(0,limit);
 const store={
  listCompanies:(scope,after,limit)=>scoped(companies,scope,after,limit),
  company:(id,scope)=>get(companies,id,scope),
  createCompany(v,actor){audit.push([actor,'company.create']);const c={...v,id:'9'};companies.set(c.id,c);return c},
  patchCompany(id,scope,v,actor){const c=get(companies,id,scope);if(!c)throw missing();audit.push([actor,'company.update']);Object.assign(c,v);return c},
  listBots:(scope,filter,after,limit,local)=>scoped(bots,scope,after,100).filter(b=>(!filter||b.company_id===filter)&&(!local||b.local_runtime)).slice(0,limit),
  bot:(id,scope)=>get(bots,id,scope),
  createBot(v,scope,actor){if(!get(companies,v.company_id,scope))throw missing();audit.push([actor,'bot.create']);const b={...v,id:'30',local_runtime:true};bots.set(b.id,b);return b},
  patchBot(id,scope,v,actor){const b=get(bots,id,scope);if(!b)throw missing();audit.push([actor,'bot.update']);Object.assign(b,v);return b},
  settings:(id,scope)=>get(bots,id,scope)?.local_runtime?settings.get(id):null,
  patchSettings(id,scope,v,actor){if(!get(bots,id,scope))throw missing();audit.push([actor,'bot.settings.update']);Object.assign(settings.get(id),v);return settings.get(id)},
  audit:(...v)=>audit.push(v)
 };
 const runtime={ready:()=>true,view:id=>({status:'pairing',qr:'QR-'+id,configured:true}),action:async()=>{}};
 const keyStore={envRevoked:async()=>false,lookup:async()=>null,logRequest:async v=>logs.push(v)};
 return {store,runtime,keyStore,companies,bots,settings,audit,logs};
}
async function system(t,options={}){
 const f=fixture();
 const api=createManagementApi({env:{SAAS_ADMIN_ENABLED:'true',SAAS_MANAGEMENT_API_KEYS:JSON.stringify(config)},ready:()=>true,getStore:()=>f.store,getKeyStore:()=>f.keyStore,runtime:f.runtime,aiAvailable:()=>true,...options});
 const server=createServer(async(req,res)=>{if(!await api.handle(req,res,new URL(req.url,'http://localhost').pathname)){res.writeHead(418);res.end()}});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections()}));
 const call=async(path,{method='GET',token=globalToken,body}={})=>{
  const r=await fetch('http://127.0.0.1:'+server.address().port+path,{method,headers:{Authorization:'Bearer '+token,...(body!==undefined?{'Content-Type':'application/json'}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});
  return {status:r.status,headers:r.headers,body:await r.json()};
 };
 return {...f,call};
}

test('global key lists every company, bot and instance; limited key only its own',async t=>{
 const f=await system(t);
 const meta=await f.call(base);assert.equal(meta.body.data.key_id,'zarko-crm');assert.equal(meta.body.data.company_id,null);
 assert.deepEqual((await f.call(base+'/companies')).body.data.map(c=>c.name),['Zarko','Barão']);
 assert.deepEqual((await f.call(base+'/bots')).body.data.map(b=>b.id),['3','4']);
 assert.deepEqual((await f.call(base+'/bots?company_id=5')).body.data.map(b=>b.id),['4']);
 assert.deepEqual((await f.call(base+'/instances')).body.data.map(b=>b.id),['3','4']);
 assert.equal((await f.call(base+'/bots/4/settings')).body.data.prompt,'Barão prompt');
 assert.equal((await f.call(base+'/bots/3/settings')).body.data.prompt,'Mathias prompt');
 // Limited to Zarko (company 2): Barão is invisible, not just forbidden.
 assert.deepEqual((await f.call(base+'/companies',{token:tenantToken})).body.data.map(c=>c.id),['2']);
 assert.deepEqual((await f.call(base+'/bots',{token:tenantToken})).body.data.map(b=>b.id),['3']);
 assert.deepEqual((await f.call(base+'/instances',{token:tenantToken})).body.data.map(b=>b.id),['3']);
 assert.equal((await f.call(base+'/bots?company_id=5',{token:tenantToken})).body.data.length,0);
 assert.equal((await f.call(base+'/companies/5',{token:tenantToken})).status,404);
 assert.equal((await f.call(base+'/bots/4',{token:tenantToken})).status,404);
 assert.equal((await f.call(base+'/bots/4/settings',{token:tenantToken})).status,404);
 assert.equal((await f.call(base+'/instances/4',{token:tenantToken})).status,404);
 assert.equal((await f.call(base+'/instances/4/qr',{token:tenantToken})).status,404);
});

test('global key creates/edits companies, bots and settings in any company; limited key cannot cross',async t=>{
 const f=await system(t);
 const created=await f.call(base+'/companies',{method:'POST',body:{name:'Nueva',slug:'nueva-empresa',plan:'pro',status:'active'}});
 assert.equal(created.status,201);assert.equal(created.body.data.id,'9');
 assert.equal((await f.call(base+'/companies/5',{method:'PATCH',body:{status:'active'}})).body.data.name,'Barão');
 const bot=await f.call(base+'/bots',{method:'POST',body:{company_id:'5',name:'Barão ventas'}});
 assert.equal(bot.status,201);assert.equal(bot.body.data.company_id,'5');
 assert.equal((await f.call(base+'/bots/4',{method:'PATCH',body:{name:'Barão soporte'}})).body.data.name,'Barão soporte');
 const settings=await f.call(base+'/bots/4/settings',{method:'PATCH',body:{prompt:'Nuevo prompt Barão',ai_enabled:true}});
 assert.equal(settings.status,200);assert.equal(settings.body.data.prompt,'Nuevo prompt Barão');
 // Validation still applies to the global key.
 assert.equal((await f.call(base+'/companies',{method:'POST',body:{name:'x',slug:'x'}})).status,400);
 assert.equal((await f.call(base+'/bots/4',{method:'PATCH',body:{company_id:'2'}})).status,400);
 // Limited key: full write inside Zarko, nothing outside it.
 assert.equal((await f.call(base+'/companies',{method:'POST',token:tenantToken,body:{name:'Test',slug:'test-empresa'}})).status,403);
 assert.equal((await f.call(base+'/companies/5',{method:'PATCH',token:tenantToken,body:{name:'Hack'}})).status,404);
 assert.equal((await f.call(base+'/bots',{method:'POST',token:tenantToken,body:{company_id:'5',name:'Cross'}})).status,404);
 assert.equal((await f.call(base+'/bots/4',{method:'PATCH',token:tenantToken,body:{enabled:false}})).status,404);
 assert.equal((await f.call(base+'/bots/4/settings',{method:'PATCH',token:tenantToken,body:{prompt:'Hack'}})).status,404);
 assert.equal((await f.call(base+'/bots/3/settings',{method:'PATCH',token:tenantToken,body:{prompt:'Mathias nuevo'}})).status,200);
 assert.equal(f.bots.get('4').enabled,true);assert.equal(f.settings.get('4').prompt,'Nuevo prompt Barão');
 // Audit actor marks the global key; the limited key is unmarked. No token.
 assert.ok(f.audit.some(a=>a[0]==='zarko-crm:global'&&a[1]==='company.create'));
 assert.ok(f.audit.some(a=>a[0]==='zarko-crm:global'&&a[1]==='bot.settings.update'));
 assert.ok(f.audit.some(a=>a[0]==='tenant-zarko'&&a[1]==='bot.settings.update'));
 assert.doesNotMatch(JSON.stringify(f.audit),new RegExp(globalToken+'|'+tenantToken));
 // Activity log attributes the destination company, platform-wide = null.
 await f.call(base+'/companies');
 await f.call(base+'/instances/4/qr');
 assert.ok(f.logs.some(l=>l.route==='/companies/{id}'&&l.company_id==='5'));
 assert.ok(f.logs.some(l=>l.route==='/bots/{id}/settings'&&l.company_id==='5'));
 assert.ok(f.logs.some(l=>l.route==='/companies'&&l.company_id===null));
 assert.ok(f.audit.some(a=>a[1]==='instance.qr.read'&&a[2]==='company:5/bot:4'));
 assert.doesNotMatch(JSON.stringify(f.logs),new RegExp(globalToken+'|QR-4|Nuevo prompt'));
});

test('destination-company bucket is shared with scoped keys and isolates other companies',()=>{
 const throws429=fn=>{try{fn()}catch(e){assert.equal(e.status,429);return e}assert.fail('expected 429')};
 const global={id:'zarko-crm',source:'panel',company_id:null,scopes:new Set(['messages:read','messages:write'])};
 const scoped2={id:'tenant-2',source:'panel',company_id:'2',scopes:new Set(['messages:read'])};
 const scoped5={id:'tenant-5',source:'panel',company_id:'5',scopes:new Set(['messages:read'])};
 // Scoped charges count toward the destination bucket a global key sees,
 // and acquireDestination never double-counts a scoped key.
 let limiter=createManagementRateLimiter(()=>1700000000000);
 limiter.acquire(scoped2).release();
 assert.equal(limiter.acquireDestination(scoped2,'2').rateLimit,null);
 assert.equal(limiter.acquireDestination(global,'2').rateLimit.remaining,598);
 // Exhausting company 2's destination quota (600 messaging/min) limits the
 // global key toward company 2 and company 2's own keys, not company 5.
 limiter=createManagementRateLimiter(()=>1700000000000);
 for(let i=0;i<600;i++)limiter.acquireDestination(global,'2').release();
 assert.equal(throws429(()=>limiter.acquireDestination(global,'2')).rateLimit.remaining,0);
 assert.equal(throws429(()=>limiter.acquire(scoped2)).rateLimit.remaining,0);
 assert.equal(limiter.acquireDestination(global,'5').rateLimit.remaining,599);
 limiter.acquire(scoped5).release();
 // Destination concurrency: 8 shared slots toward one company across
 // global keys; another company still acquires.
 limiter=createManagementRateLimiter(()=>1700000000000);
 const other={...global,id:'global-2'};
 const held=[...Array.from({length:4},()=>limiter.acquireDestination(global,'2')),...Array.from({length:4},()=>limiter.acquireDestination(other,'2'))];
 assert.ok([1,2,3].includes(throws429(()=>limiter.acquireDestination(other,'2')).retryAfter));
 limiter.acquireDestination(other,'5').release();
 held.pop().release();
 limiter.acquireDestination(other,'2').release();
 for(const slot of held)slot.release();
});

test('HTTP: one global key exhausting a destination company does not starve another company',async t=>{
 const time=1700000000000;
 const f=await system(t,{now:()=>time});
 let last;
 for(let i=0;i<120;i++){last=await f.call(base+'/companies/2',{token:stdAToken});assert.equal(last.status,200)}
 assert.equal(last.headers.get('x-ratelimit-remaining'),'0');
 // A different global key toward the same destination company is limited by
 // the shared destination bucket, even though its own key quota is fresh...
 const limited=await f.call(base+'/companies/2',{token:stdBToken});
 assert.equal(limited.status,429);assert.equal(limited.headers.get('retry-after'),'60');
 // ...while the same key toward Barão (company 5) still progresses.
 const other=await f.call(base+'/companies/5',{token:stdBToken});
 assert.equal(other.status,200);assert.equal(other.body.data.name,'Barão');
});

test('store audit records who, destination company and changed field names, never values',async()=>{
 const audits=[];
 const botRow={id:'4',company_id:'5',name:'Barão',local_runtime:true,allowed:true,enabled:true,desired_running:true};
 const query=async(sql,args=[])=>{
  if(['BEGIN','COMMIT','ROLLBACK'].includes(sql))return {rows:[]};
  if(sql.startsWith('INSERT INTO public.knj_audit')){audits.push(args);return {rows:[]}}
  if(sql.startsWith('UPDATE public.'))return {rows:[]};
  if(sql.includes('FROM public.knj_companies c WHERE c.id=$1'))
   return {rows:[{id:'5',name:'Barão',slug:'barao',plan:'pro',status:'active',currency:'USD',fee_cents:'0',email:''}]};
  if(sql.includes('FROM public.knj_managed_bots b JOIN'))return {rows:[botRow]};
  if(sql.startsWith('SELECT prompt,ai_enabled'))return {rows:[{prompt:'old',ai_enabled:false,conversation_settings:{}}]};
  if(sql.startsWith('SELECT id::text AS id,prompt'))return {rows:[{id:'4',prompt:'SECRET PROMPT',ai_enabled:true,prompt_updated_at:null,conversation_settings:{memoryEnabled:true}}]};
  throw Error('Unexpected SQL: '+sql.slice(0,120));
 };
 const pool={query,connect:async()=>({query,release(){}})};
 const store=createManagementStore(pool);
 await store.patchCompany('5',null,{status:'active'},'zarko-crm:global');
 await store.patchBot('4',null,{enabled:false},'zarko-crm:global');
 await store.patchSettings('4',null,{prompt:'SECRET PROMPT',ai_enabled:true,conversation_settings:{memoryEnabled:true}},'zarko-crm:global',true);
 assert.deepEqual(audits,[
  ['api:zarko-crm:global','api.company.update','company:5 fields:status'],
  ['api:zarko-crm:global','api.bot.update','company:5/bot:4 fields:enabled'],
  ['api:zarko-crm:global','api.bot.settings.update','company:5/bot:4 fields:ai_enabled,conversation_settings.memoryEnabled,prompt']
 ]);
 assert.doesNotMatch(JSON.stringify(audits),/SECRET PROMPT/);
});

test('panel warns about the global scope and shows destination company in activity',()=>{
 const keys=managementPanelView({keys:[],companies:[{id:'5',name:'Barão'}],csrf:'x'});
 assert.match(keys,/Toda la plataforma \(administración central\)/);
 assert.match(keys,/servidores de confianza/);
 const history=managementPanelView({tab:'history',requests:[{key_id:'zarko-crm',source:'panel',company_id:'5',method:'PATCH',route:'/bots/{id}/settings',status:200,duration_ms:9,request_id:'r1',created_at:new Date()}],audits:[{actor:'api:zarko-crm:global',action:'api.bot.settings.update',target:'company:5/bot:4 fields:prompt',created_at:new Date()}]});
 assert.match(history,/Empresa destino/);assert.match(history,/#5/);
 assert.match(history,/api:zarko-crm:global/);assert.match(history,/company:5\/bot:4 fields:prompt/);
});

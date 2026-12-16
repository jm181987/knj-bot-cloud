import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {createAdmin} from '../src/admin.js';
import {page,pageContext} from '../src/layout.js';
import {managementPanelView,managementIssuedView,panelKeyInput,environmentKeyData} from '../src/management-panel.js';

const id='panel-'+'1'.repeat(24),token='a'.repeat(64),envToken='b'.repeat(64),hash=createHash('sha256').update(envToken).digest('hex');
const password='demo-admin-password',email='root@example.invalid';
const env={SAAS_ADMIN_ENABLED:'true',ADMIN_EMAIL:email,ADMIN_PASSWORD:password,SAAS_MANAGEMENT_API_KEYS:JSON.stringify([{id:'coolify-key',token_hash:hash,scopes:['companies:read']}])};
const key={id,name:'CRM <script>',company_id:'1',company_name:'Company & One',status:'active',scopes:['bots:read'],created_at:new Date(),expires_at:null};
const companies=[{id:'1',name:'Company & One'}];
test('central navigation, tabs, key permissions and sensitive data display',()=>{
 const data=managementPanelView({keys:[{...key,token_hash:'DO-NOT-SHOW'}],companies,csrf:'x',environment:environmentKeyData(env.SAAS_MANAGEMENT_API_KEYS)});
 assert.match(data,/CRM &lt;script&gt;/);assert.doesNotMatch(data,/CRM <script>|DO-NOT-SHOW/);
 assert.match(data,/name="scope" value="instances:qr"/);assert.match(data,/name="admin_password" type="password"/);
 assert.match(data,/Revocar/);assert.match(data,/Rotar token/);assert.match(data,/Coolify/);assert.doesNotMatch(data,new RegExp(hash+'|'+envToken));
 for(const tab of ['docs','test','history'])assert.match(managementPanelView({tab}),/aria-current="page"/);
 const docs=managementPanelView({tab:'docs'});assert.match(docs,/\/api\/v1\/admin\/instances\/\{id\}\/qr/);assert.match(docs,/Copiar cURL/);
 const tester=managementPanelView({tab:'test',op:'POST /instances/{id}/actions'});assert.match(tester,/api-test-token" type="password"/);assert.doesNotMatch(tester,/name="token"|name="password"/);
 const owner=pageContext.run({central:true,role:'owner',path:'/management-api'},()=>page('API e Integraciones',''));
 assert.match(owner,/href="\/management-api"[^>]*aria-current="page"/);
 const portal=pageContext.run({portal:true,role:'owner',bot:'1',path:'/customer-portal'},()=>page('Mi empresa',''));
 assert.doesNotMatch(portal,/href="\/management-api"/);
 const issued=managementIssuedView({key,token});assert.match(issued,new RegExp(token));assert.match(issued,/única vez/);assert.doesNotMatch(data,new RegExp(token));
 const css=readFileSync(new URL('../src/app.css',import.meta.url),'utf8');assert.match(css,/\.api-key-layout\{display:grid/);assert.match(css,/@container\(max-width:830px\)/);
});
test('key validation requires explicit scope, valid expiry and selected permissions',()=>{
 const f=new URLSearchParams({name:'CRM',company_id:'1',expiry:'90'});f.append('scope','bots:read');
 assert.deepEqual(panelKeyInput(f),{name:'CRM',company_id:'1',expiryDays:90,scopes:['bots:read']});
 f.append('scope','*');assert.throws(()=>panelKeyInput(f));f.delete('scope');assert.throws(()=>panelKeyInput(f));
 f.append('scope','accounts:write');f.set('company_id','');assert.throws(()=>panelKeyInput(f));
 f.set('company_id','global');assert.equal(panelKeyInput(f).company_id,null);
 f.set('expiry','keep');assert.throws(()=>panelKeyInput(f));assert.equal(panelKeyInput(f,{edit:true}).expiryDays,undefined);
});
async function serverFor(t,{central=true}={}){
 const calls=[],revoked=new Set();let current=[key];
 const store={listKeys:async()=>current,envRevocations:async()=>revoked,listRequests:async()=>[{key_id:id,method:'GET',route:'/bots',status:200,duration_ms:12,request_id:'example',source:'panel',created_at:new Date()}],listAudits:async()=>[],
  async create(v,actor){calls.push(['create',v,actor]);return {key,token}},
  async edit(...v){calls.push(['edit',...v]);return key},
  async rotate(...v){calls.push(['rotate',...v]);return {key,token}},
  async revoke(...v){calls.push(['revoke',...v]);current=[{...key,status:'revoked'}]},
  async revokeEnv(id,hash,actor){calls.push(['revoke_env',id,hash,actor]);revoked.add(hash)}
 };
 const admin=createAdmin({db:{},env:{...env,SAAS_ADMIN_ENABLED:central?'true':'false'},commercial:{ready:()=>true,companies:async()=>companies},managementKeys:()=>store});
 const srv=createServer(async(req,res)=>{if(!await admin(req,res)){res.writeHead(404);res.end()}});
 await new Promise(resolve=>srv.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>{srv.close(resolve);srv.closeAllConnections()}));
 const base='http://127.0.0.1:'+srv.address().port;
 const login=await fetch(base+'/login',{method:'POST',body:new URLSearchParams({email,password}),redirect:'manual'});
 const cookie=login.headers.get('set-cookie').split(';')[0];
 const call=async(path,body,auth=true,headers={})=>{const r=await fetch(base+path,{method:body?'POST':'GET',...(body?{body:new URLSearchParams(body)}:{}),headers:{...(auth?{Cookie:cookie}:{}),...headers},redirect:'manual'});return {status:r.status,headers:r.headers,text:await r.text()}};
 return {calls,call};
}
test('panel mutations require authenticated central owner, CSRF, password and explicit revocation',async t=>{
 const {call,calls}=await serverFor(t);
 assert.equal((await call('/management-api',null,false)).status,303);
 const r=await call('/management-api');assert.equal(r.status,200);assert.match(r.text,/Nueva clave API/);
 const csrf=r.text.match(/name="csrf" value="([a-f0-9]{64})"/)[1];
 const create={csrf,action:'create',name:'Demo',company_id:'global',expiry:'90',scope:'bots:read',admin_password:password};
 assert.equal((await call('/management-api',{...create,csrf:'bad'})).status,403);
 assert.equal((await call('/management-api',{...create,admin_password:'bad'})).status,403);
 assert.equal((await call('/management-api',create,true,{'Sec-Fetch-Site':'cross-site'})).status,403);
 assert.equal(calls.length,0);
 const issued=await call('/management-api',create);assert.equal(issued.status,201);assert.match(issued.text,new RegExp(token));assert.match(issued.headers.get('cache-control'),/no-store/);assert.doesNotMatch(issued.text,new RegExp(password));
 assert.equal(calls[0][0],'create');assert.equal(calls[0][2],email);
 assert.doesNotMatch((await call('/management-api')).text,new RegExp(token+'|'+hash));
 assert.equal((await call('/management-api',{csrf,action:'rotate',id,admin_password:password})).status,400);
 assert.equal((await call('/management-api',{csrf,action:'rotate',id,admin_password:password,confirm:'yes'})).status,201);
 assert.equal((await call('/management-api',{...create,action:'edit',id,expiry:'keep'})).status,303);
 assert.equal((await call('/management-api',{csrf,action:'revoke_env',id:'coolify-key',admin_password:password,confirm:'yes'})).status,303);
 const after=await call('/management-api');assert.match(after.text,/Revocada/);assert.doesNotMatch(after.text,new RegExp(hash));
 assert.equal((await call('/management-api',{csrf,action:'revoke',id,admin_password:password,confirm:'yes'})).status,303);
 assert.equal((await call('/management-api?tab=history')).status,200);assert.match((await call('/management-api?tab=history')).text,/Solicitudes recientes/);
 const spec=await call('/management-api?download=openapi');assert.equal(spec.status,200);assert.equal(JSON.parse(spec.text).openapi,'3.1.0');
 const disabled=await serverFor(t,{central:false});assert.equal((await disabled.call('/management-api')).status,403);
});

test('request explorer confines bearer to the same management API and confirms writes',async()=>{
 const {runInNewContext}=await import('node:vm');
 const handlers=new Map(),nodes={},requests=[];let confirmed=false;
 const node=id=>nodes[id]??(nodes[id]={value:'',hidden:false,disabled:false,textContent:'',selectedOptions:[],addEventListener(name,fn){handlers.set(id+':'+name,fn)},removeAttribute(){},setAttribute(){}});
 for(const id of ['api-tester','api-operation','api-test-method','api-test-path','api-test-token','api-test-body','api-body-label','api-result-status','api-result','api-result-image','api-send','api-clear'])node(id);
 nodes['api-test-method'].value='GET';nodes['api-test-token'].value=token;
 const document={querySelector:s=>node(s.slice(1)),querySelectorAll:()=>[],getElementById:node};
 const window={location:{origin:'https://bots.example.invalid'},confirm:()=>confirmed,addEventListener(){}};
 runInNewContext(readFileSync(new URL('../src/management-panel-ui.js',import.meta.url),'utf8'),{document,window,URL,AbortController,fetch:async(url,options)=>{requests.push({url,options});return {status:200,headers:{get:()=>null},text:async()=>JSON.stringify({data:{ok:true}})}}});
 const submit=()=>handlers.get('api-tester:submit')({preventDefault(){}});
 for(const bad of ['https://other.invalid/api/v1/admin','/api/v1/admin/../../../login','/api/v1/admin/bots/{id}']){
  nodes['api-test-path'].value=bad;await submit();assert.equal(requests.length,0);
 }
 nodes['api-test-path'].value='/api/v1/admin/bots';await submit();assert.equal(requests.length,1);
 assert.equal(requests[0].options.credentials,'omit');assert.equal(requests[0].options.redirect,'error');assert.equal(requests[0].options.headers.Authorization,'Bearer '+token);assert.match(nodes['api-result'].textContent,/"ok": true/);
 nodes['api-test-method'].value='PATCH';nodes['api-test-body'].value='{"enabled":false}';await submit();assert.equal(requests.length,1);
 confirmed=true;await submit();assert.equal(requests.length,2);assert.equal(requests[1].options.body,'{"enabled":false}');
 handlers.get('api-clear:click')();assert.equal(nodes['api-test-token'].value,'');assert.equal(nodes['api-test-body'].value,'');
});

test('an authenticated customer owner cannot open the central key manager',async t=>{
 const {hashPassword}=await import('../src/access.js');
 const customerPassword='client-unique-password';
 const admin=createAdmin({db:{},env,commercial:{ready:()=>true,portalCandidates:async()=>[{bot_id:'1',email:'client@example.invalid',role:'owner',enabled:true,revision:'1',password_hash:await hashPassword(customerPassword)}]},managementKeys:()=>{throw Error('A tenant must never reach the key store')}});
 const srv=createServer(async(req,res)=>{if(!await admin(req,res)){res.writeHead(404);res.end()}});
 await new Promise(resolve=>srv.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>{srv.close(resolve);srv.closeAllConnections()}));
 const base='http://127.0.0.1:'+srv.address().port;
 const login=await fetch(base+'/login',{method:'POST',body:new URLSearchParams({email:'client@example.invalid',password:customerPassword}),redirect:'manual'});
 assert.equal(login.headers.get('location'),'/customer-portal');
 const cookie=login.headers.get('set-cookie').split(';')[0];
 const r=await fetch(base+'/management-api',{headers:{Cookie:cookie},redirect:'manual'});
 assert.equal(r.status,303);assert.equal(r.headers.get('location'),'/customer-portal');
});

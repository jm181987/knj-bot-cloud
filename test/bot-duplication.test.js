import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {botDuplicateControl,duplicationInput,copiedConversationSettings,duplicateManagedBot} from '../src/bot-duplication.js';
import {botsView} from '../src/entitlements.js';
import {superView} from '../src/superadmin.js';
import {runtimeView} from '../src/runtime-view.js';
import {pageContext} from '../src/layout.js';
import {createAdmin} from '../src/admin.js';
import {hashPassword} from '../src/access.js';

const bot={id:'7',company_id:'1',company_name:'Empresa',name:'Asistente <privado>',local_runtime:true,enabled:true,reply_limit:500,user_limit:3,used:4,expires:null,runtime_status:'connected'};
const company={id:'1',name:'Empresa',slug:'empresa',email:'admin@example.invalid',plan:'pro',status:'active',currency:'USD',fee_cents:0};
test('duplicate form validates name and ID, describes independent session, and escapes text',()=>{
 assert.deepEqual(duplicationInput(new URLSearchParams({id:'007',name:' Copia '})),{id:'7',name:'Copia'});
 for(const data of [{id:'0',name:'Copia'},{id:'abc',name:'Copia'},{id:'7',name:' '},{id:'7',name:'x'.repeat(101)}])assert.throws(()=>duplicationInput(new URLSearchParams(data)));
 const view=botDuplicateControl(bot,'x&y');assert.match(view,/action="\/managed-bots"/);assert.match(view,/value="Asistente &lt;privado&gt; \(copia\)"/);assert.match(view,/name="csrf" value="x&amp;y"/);assert.match(view,/value="duplicate"/);assert.match(view,/No copia chats, contactos, usuarios, credenciales, QR/);assert.doesNotMatch(view,/<privado>|name="company"/);
 assert.equal(botDuplicateControl({...bot,local_runtime:false},'x'),'');
});
test('configuration copy keeps conversation behavior but resets default consent and ignores unknown fields',()=>{
 const source={batchSeconds:5,voiceEnabled:true,voiceOnlyAudio:true,voice:'br-faber',voiceSpeed:1.1,memoryEnabled:true,documentAnalysisEnabled:true,followupEnabled:true,followupHours:72,followupConsentDefault:true,token:'private'};
 const result=copiedConversationSettings(source);
 assert.deepEqual(result,{batchSeconds:5,voiceEnabled:true,voiceOnlyAudio:true,voice:'br-faber',voiceSpeed:1.1,memoryEnabled:true,documentAnalysisEnabled:true,followupEnabled:true,followupHours:72,followupConsentDefault:false});
 assert.equal(source.followupConsentDefault,true);
});
test('duplicate control appears in central bot list, detail and instance, never customer instance',async()=>{
 const html=botsView([company],[bot], 'csrf','',bot.id);
 assert.match(html,/id="bot-7"/);assert.match(html,/Copia creada: Asistente &lt;privado&gt;/);assert.match(html,/Gestionar instancia y QR/);assert.match(html,/Crear acceso/);
 assert.match(superView({companies:[company],bots:[bot],payments:[],applications:[],csrf:'x',selected:'1'}),/Duplicar bot/);
 const row={...bot,status:'connected'};
 assert.match(await pageContext.run({central:true},()=>runtimeView(row,[],'x',true)),/Duplicar bot/);
 assert.doesNotMatch(await pageContext.run({portal:true},()=>runtimeView(row,[],'x',true)),/Duplicar bot/);
});
test('transaction rolls back when a copied config table fails and releases connection',async()=>{
 const calls=[];let released=false;
 const c={async query(sql,args){calls.push([sql,args]);if(sql.startsWith('SELECT b.id'))return {rows:[{id:'7',company_id:'1',reply_limit:5,user_limit:2,expires:null,enabled:true,prompt:'Test',prompt_updated_at:null,ai_enabled:true,conversation_settings:{}}]};if(sql.startsWith('INSERT INTO public.knj_managed_bots'))return {rows:[{id:'9',company_id:'1',name:'Copia'}]};if(sql.startsWith('INSERT INTO public.knj_tenant_rules'))throw Error('simulated insert failure');return {rows:[]}},release(){released=true}};
 await assert.rejects(duplicateManagedBot({connect:async()=>c},{id:'7',name:'Copia'},'admin'),/simulated insert failure/);
 assert.equal(calls[0][0],'BEGIN ISOLATION LEVEL REPEATABLE READ');assert.ok(calls.some(([sql])=>sql==='ROLLBACK'));assert.ok(!calls.some(([sql])=>sql==='COMMIT'));assert.equal(released,true);
});
test('real admin route requires owner session and CSRF, duplicates once and redirects to the fresh ID',async t=>{
 const adminEmail='root@example.invalid',password='local-admin-password',clientPassword='local-client-password',email='client@example.invalid',calls=[],rows=[bot];
 const env={SAAS_ADMIN_ENABLED:'true',ADMIN_EMAIL:adminEmail,ADMIN_PASSWORD:password};
 const clientHash=await hashPassword(clientPassword);
 const commercial={ready:()=>true,companies:async()=>[company],managedBots:async()=>rows,portalCandidates:async value=>value===email?[{bot_id:'7',role:'owner',enabled:true,revision:'1',password_hash:clientHash,email}]:[],
  async managedBotDuplicate(v,actor){calls.push({v,actor});const b={...bot,id:'9',name:v.name,runtime_status:'stopped',used:0};rows.push(b);return b}};
 const admin=createAdmin({db:{},env,commercial});
 const server=createServer(async(req,res)=>{if(!await admin(req,res)){res.writeHead(404);res.end()}});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections()}));
 const base='http://127.0.0.1:'+server.address().port;
 const call=(path,{cookie,body,headers={}}={})=>fetch(base+path,{method:body?'POST':'GET',redirect:'manual',...(body?{body:new URLSearchParams(body)}:{}),headers:{...(cookie?{Cookie:cookie}:{}),...headers}});
 const ownerLogin=await call('/login',{body:{email:adminEmail,password}});const cookie=ownerLogin.headers.get('set-cookie').split(';')[0];
 const tenantLogin=await call('/login',{body:{email,password:clientPassword}});const customerCookie=tenantLogin.headers.get('set-cookie').split(';')[0];
 const page=await call('/managed-bots',{cookie});const csrf=(await page.text()).match(/name="csrf" value="([a-f0-9]{64})"/)[1];
 const body={action:'duplicate',id:'7',name:'Bot copia',csrf};
 assert.equal((await call('/managed-bots',{body})).status,303);
 assert.equal((await call('/managed-bots',{cookie:customerCookie,body})).headers.get('location'),'/customer-portal');
 assert.equal((await call('/managed-bots',{cookie,body:{...body,csrf:'invalid'}})).status,400);
 assert.equal((await call('/managed-bots',{cookie,body,headers:{'Sec-Fetch-Site':'cross-site'}})).status,400);
 assert.equal(calls.length,0);
 const response=await call('/managed-bots',{cookie,body});assert.equal(response.status,303);assert.equal(response.headers.get('location'),'/managed-bots?duplicated=9#bot-9');
 assert.deepEqual(calls,[{v:{id:'7',name:'Bot copia'},actor:adminEmail}]);
 const copied=await call('/managed-bots?duplicated=9',{cookie});assert.match(await copied.text(),/Copia creada: Bot copia/);assert.equal(calls.length,1);
});

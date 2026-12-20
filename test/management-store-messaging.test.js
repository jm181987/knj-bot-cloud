import test from 'node:test';
import assert from 'node:assert/strict';
import {createManagementStore} from '../src/management-api-store.js';

// Fake-pool tests for the messaging projections: LID->phone resolution, name,
// origin, merged conversations and alias-aware AI pause persistence. Real SQL
// execution needs PostgreSQL; here we pin the mapping and statements issued.
function fixture(){
 const calls=[];
 const botRow={id:'10',company_id:'1',name:'Bot',local_runtime:true,allowed:true,enabled:true,desired_running:true};
 const query=async(sql,args=[])=>{
  calls.push([sql,args]);
  if(/^(CREATE|ALTER)/.test(sql))return {rows:[]};
  if(sql.includes('b.ai_enabled AS global_ai_enabled')&&!sql.includes('DISTINCT ON'))
   return {rows:[{global_ai_enabled:true,lid:'123456@lid',manual:true,paused_until:null,updated_at:'2026-12-18T10:05:00.000Z',contact_name:'María'}]};
  if(sql.startsWith('SELECT lid FROM public.knj_runtime_contact_aliases'))
   return {rows:[{lid:'123456@lid'}]};
  if(sql.startsWith('INSERT INTO public.knj_runtime_chat_modes'))return {rows:[]};
  if(sql.startsWith('INSERT INTO public.knj_audit'))return {rows:[]};
  if(sql.includes('DISTINCT ON (canonical)'))
   return {rows:[{contact:'123456@lid',alias_pn:'59894920949@s.whatsapp.net',alias_lid:'123456@lid',last_body:'gracias',last_direction:'out',last_origin:'bot',last_at:'2026-12-18T10:03:00.000Z',cursor:'3',global_ai_enabled:true,contact_name:'María',manual:true,paused_until:null}]};
  if(sql.includes('CASE WHEN a.expires_at>now()')){
   const mid=args[2];
   if(mid==='AUD1')return {rows:[{filename:'nota.ogg',mime:'audio/ogg',kind:'audio',content:Buffer.from('OggS1234'),expired:false}]};
   if(mid==='OLD1')return {rows:[{filename:'nota.ogg',mime:'audio/ogg',kind:'audio',content:null,expired:true}]};
   if(mid==='QUOTA1')return {rows:[{filename:'nota.ogg',mime:'audio/ogg',kind:'audio',content:null,expired:false}]};
   if(mid==='TEXT1')return {rows:[{filename:null,mime:null,kind:null,content:null,expired:null}]};
   return {rows:[]};
  }
  if(sql.includes('m.external_id AS id'))
   return {rows:[{id:'MSG3',contact:'123456@lid',direction:'out',body:'gracias',created_at:'2026-12-18T10:03:00.000Z',wa_status:4,origin:'bot',type:'text',media_mime:null,media_filename:null,alias_pn:'59894920949@s.whatsapp.net',alias_lid:'123456@lid',contact_name:'María',cursor:'3'}]};
  if(sql.includes('FROM public.knj_managed_bots b JOIN public.knj_companies'))
   return {rows:args[0]==='10'&&(args[1]===null||args[1]==='1')?[botRow]:[]};
  if(['BEGIN','COMMIT','ROLLBACK'].includes(sql))return {rows:[]};
  throw Error('Unexpected SQL: '+sql.slice(0,120));
 };
 const pool={query,connect:async()=>({query,release(){}})};
 return {store:createManagementStore(pool),calls};
}

test('message projection resolves phone, name and origin from a LID chat',async()=>{
 const {store,calls}=fixture();
 const message=await store.getMessage('10','1','MSG3');
 assert.equal(message.phone,'59894920949');
 assert.equal(message.jid,'59894920949@s.whatsapp.net');
 assert.equal(message.lid,'123456@lid');
 assert.equal(message.contact,'59894920949');
 assert.equal(message.contact_name,'María');
 assert.equal(message.origin,'bot');
 assert.equal(message.direction,'out');assert.equal(message.from_me,true);
 assert.equal(message.sender_type,'bot');assert.equal(message.sender_name,null,'contact_name is the customer, never the bot sender');
 assert.equal(message.status,'read');
 const select=calls.find(([sql])=>sql.includes('m.external_id AS id'))[0];
 assert.match(select,/knj_runtime_contact_aliases/);
 assert.match(select,/knj_tenant_names/);
});

test('conversation list merges alias threads and exposes AI pause state',async()=>{
 const {store}=fixture();
 const rows=await store.listConversations('10','1',null,50);
 assert.equal(rows.length,1);
 assert.equal(rows[0].phone,'59894920949');
 assert.equal(rows[0].contact_name,'María');
 assert.equal(rows[0].last_origin,'bot');assert.equal(rows[0].last_from_me,true);
 assert.equal(rows[0].last_sender_type,'bot');assert.equal(rows[0].last_sender_name,null);
 assert.equal(rows[0].ai_enabled,false);
 assert.equal(rows[0].manual,true);
 assert.equal(rows[0].effective_ai_enabled,false);
 assert.equal(rows[0].cursor,'3');
});

test('setConversationAi pauses phone and LID identities and audits',async()=>{
 const {store,calls}=fixture();
 const state=await store.setConversationAi('10','1','59894920949',{ai_enabled:false,paused_until:null},'crm-key');
 assert.equal(state.ai_enabled,false);
 assert.equal(state.phone,'59894920949');
 assert.equal(state.lid,'123456@lid');
 assert.equal(state.contact_name,'María');
 const inserts=calls.filter(([sql])=>sql.startsWith('INSERT INTO public.knj_runtime_chat_modes'));
 assert.deepEqual(inserts.map(([,args])=>args[1]),['59894920949@s.whatsapp.net','123456@lid']);
 assert.ok(inserts.every(([,args])=>args[2]===true&&args[3]===null));
 const audit=calls.find(([sql])=>sql.startsWith('INSERT INTO public.knj_audit'));
 assert.equal(audit[1][1],'api.conversation.ai.pause');
 // tenant isolation: bot outside scope -> 404, no writes
 await assert.rejects(()=>store.getConversationAi('99','2','59894920949'),e=>e.status===404||/no encontrado/i.test(e.message));
});

test('conversation AI state uses latest write across phone/LID identities',async()=>{
 const {store,calls}=fixture();
 await store.getConversationAi('10','1','59894920949');
 const select=calls.find(([sql])=>sql.includes('b.ai_enabled AS global_ai_enabled')&&!sql.includes('DISTINCT ON'))[0];
 assert.match(select,/ORDER BY updated_at DESC,manual ASC LIMIT 1/);
 assert.doesNotMatch(select,/bool_or\(manual/);
});

test('message attachment lookup is company-scoped, alias-aware and expiry-aware',async()=>{
 const {store,calls}=fixture();
 const file=await store.getMessageAttachment('10','1','59894920949@s.whatsapp.net','AUD1');
 assert.equal(file.kind,'audio');
 assert.equal(file.mime,'audio/ogg');
 assert.deepEqual(file.content,Buffer.from('OggS1234'));
 assert.deepEqual(await store.getMessageAttachment('10','1','59894920949@s.whatsapp.net','OLD1'),{expired:true});
 assert.deepEqual(await store.getMessageAttachment('10','1','59894920949@s.whatsapp.net','QUOTA1'),{unavailable:true});
 // Message without an archive row, and unknown message: both null.
 assert.equal(await store.getMessageAttachment('10','1','59894920949@s.whatsapp.net','TEXT1'),null);
 assert.equal(await store.getMessageAttachment('10','1','59894920949@s.whatsapp.net','NOPE'),null);
 const [select,args]=calls.find(([sql])=>sql.includes('CASE WHEN a.expires_at>now()'));
 assert.deepEqual(args,['10','1','AUD1','59894920949@s.whatsapp.net']);
 // Company scope is a predicate of the query itself ($2), not only a prior lookup.
 assert.match(select,/\(\$2::bigint IS NULL OR b\.company_id=\$2\)/);
 assert.match(select,/b\.deleted_at IS NULL AND c\.deleted_at IS NULL/);
 // Conversation match covers phone JID and LID alias; revoked never serves.
 assert.match(select,/knj_runtime_contact_aliases/);
 assert.match(select,/m\.contact=\$4 OR al\.pn=\$4 OR al\.lid=\$4/);
 assert.match(select,/m\.wa_revoked_at IS NULL/);
 assert.match(select,/m\.external_id=\$3/);
 // Expired content is not even selected out of the database.
 assert.match(select,/CASE WHEN a\.expires_at>now\(\) THEN a\.content END/);
});

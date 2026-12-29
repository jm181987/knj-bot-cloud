import test from 'node:test';
import assert from 'node:assert/strict';
import {
 normalizeDataSourceInput,buildSqlQuery,sealDataSourceSecret,
 openDataSourceSecret,assertRestUrlAllowed,isPrivateAddress,mapRestRows,
 detectProductIntent,extractProductQuery,formatDataSourceContext,
 createDataSourceStore,createDataSourceAlerter,dataSourcesView,
 dataSourcesRequest,defaultAdapters,zarkoDataSourcePreset,
 zarkoKeyHint,findZarkoConnection
} from '../src/data-sources.js';
import {tenantTextReply} from '../src/tenant-reply.js';
import {createServer} from 'node:http';
import {createAdmin} from '../src/admin.js';
import {hashPassword} from '../src/access.js';
import {pageContext,page} from '../src/layout.js';

const KEY='a'.repeat(64);
const pgInput=(over={})=>normalizeDataSourceInput({
 name:'Stock tienda',type:'postgres',enabled:'yes',host:'db.ejemplo.com',
 port:'5432',database:'tienda',user:'knj_lectura',table:'knj_productos',
 ssl:'require',secret:'clave-secreta-123',botIds:['10'],
 map_product:'producto',map_sku:'sku',map_price:'precio',
 map_stock:'stock',map_currency:'moneda',map_url:'url',map_image:'imagen',
 ...over});

// Pool fake con la misma semántica de alcance que el SQL real:
// company_id en el WHERE, asignación solo a bots de la misma empresa
// y rollback real (snapshot) para probar atomicidad.
function fakePool(){
 const state={
  companies:[{id:1,name:'Empresa A'},{id:2,name:'Empresa B'}],
  bots:[{id:10,company_id:1},{id:11,company_id:1},{id:20,company_id:2}],
  sources:[],links:[],audits:[],nextId:1,snapshot:null
 };
 const scoped=(id,ids)=>state.sources.find(s=>String(s.id)===String(id)&&
  ids.map(String).includes(String(s.company_id)));
 async function query(sql,params=[]){
  const q=sql.replace(/\s+/g,' ');
  if(q==='BEGIN'){state.snapshot=structuredClone(
   {sources:state.sources,links:state.links,audits:state.audits,nextId:state.nextId});
   return {rows:[],rowCount:0}}
  if(q==='COMMIT'){state.snapshot=null;return {rows:[],rowCount:0}}
  if(q==='ROLLBACK'){if(state.snapshot)Object.assign(state,state.snapshot);
   state.snapshot=null;return {rows:[],rowCount:0}}
  if(q.startsWith('CREATE'))return {rows:[],rowCount:0};
  if(q.includes('count(*)::int AS n FROM public.knj_data_sources'))
   return {rows:[{n:state.sources.filter(s=>String(s.company_id)===String(params[0])).length}],rowCount:1};
  if(q.startsWith('INSERT INTO public.knj_data_sources')){
   const [companyId,name,type,enabled,config,cipher,actor]=params;
   if(!state.companies.some(c=>String(c.id)===String(companyId)))
    return {rows:[],rowCount:0};
   const row={id:state.nextId++,company_id:Number(companyId),name,type,enabled,
    config:JSON.parse(config),secret_cipher:cipher,last_status:'unknown',
    last_error:null,last_checked_at:null,created_by:actor};
   state.sources.push(row);
   return {rows:[row],rowCount:1};
  }
  if(q.startsWith('UPDATE public.knj_data_sources SET name=')){
   const [id,ids,name,type,enabled,config,cipher]=params;
   const row=scoped(id,ids);
   if(!row)return {rows:[],rowCount:0};
   Object.assign(row,{name,type,enabled,config:JSON.parse(config),secret_cipher:cipher});
   return {rows:[row],rowCount:1};
  }
  if(q.startsWith('UPDATE public.knj_data_sources SET enabled=')){
   const row=scoped(params[0],params[1]);
   if(!row)return {rows:[],rowCount:0};
   row.enabled=params[2];
   return {rows:[row],rowCount:1};
  }
  if(q.includes('SET last_status=')){
   const row=state.sources.find(s=>String(s.id)===String(params[0]));
   if(row){row.last_status=params[1];row.last_error=params[2];
    row.last_checked_at=new Date()}
   return {rows:[],rowCount:row?1:0};
  }
  if(q.startsWith('DELETE FROM public.knj_data_source_bots')){
   state.links=state.links.filter(l=>String(l.source_id)!==String(params[0]));
   return {rows:[],rowCount:1};
  }
  if(q.startsWith('INSERT INTO public.knj_data_source_bots')){
   const [sourceId,botIds,companyId]=params;
   let inserted=0;
   for(const botId of botIds){
    const bot=state.bots.find(b=>String(b.id)===String(botId)&&
     String(b.company_id)===String(companyId));
    if(bot&&!state.links.some(l=>String(l.source_id)===String(sourceId)&&
       String(l.bot_id)===String(botId))){
     state.links.push({source_id:Number(sourceId),bot_id:Number(botId)});
     inserted++;
    }
   }
   return {rows:[],rowCount:inserted};
  }
  if(q.includes('AS bot_ids')){
   const ids=params[0].map(String);
   const rows=state.sources.filter(s=>ids.includes(String(s.company_id)))
    .map(s=>({...s,bot_ids:state.links
     .filter(l=>l.source_id===s.id).map(l=>l.bot_id)}));
   return {rows,rowCount:rows.length};
  }
  if(q.includes('sb.bot_id=$1')){
   const bot=state.bots.find(b=>String(b.id)===String(params[0]));
   const rows=state.sources.filter(s=>s.enabled&&bot&&
    s.company_id===bot.company_id&&
    state.links.some(l=>l.source_id===s.id&&String(l.bot_id)===String(params[0])));
   return {rows,rowCount:rows.length};
  }
  if(q.startsWith('SELECT * FROM public.knj_data_sources')){
   const row=scoped(params[0],params[1]);
   return {rows:row?[row]:[],rowCount:row?1:0};
  }
  if(q.startsWith('DELETE FROM public.knj_data_sources')){
   const row=scoped(params[0],params[1]);
   if(!row)return {rows:[],rowCount:0};
   state.sources=state.sources.filter(s=>s.id!==row.id);
   state.links=state.links.filter(l=>l.source_id!==row.id);
   return {rows:[{id:row.id}],rowCount:1};
  }
  if(q.startsWith('INSERT INTO public.knj_data_source_audit')){
   state.audits.push({company_id:params[0],source_id:params[1],
    actor:params[2],action:params[3],detail:JSON.parse(params[4])});
   return {rows:[],rowCount:1};
  }
  throw Error('fake pool: SQL no soportado: '+q.slice(0,120));
 }
 return {state,query,connect:async()=>({query,release(){}})};
}

const fakeAlerter=()=>({failures:[],successes:[],
 failure(v){this.failures.push(v)},success(v){this.successes.push(v)}});

test('input válido y rechazos: mapeo/tabla/host/URL con inyección',()=>{
 const ok=pgInput();
 assert.equal(ok.config.table,'knj_productos');
 assert.deepEqual(ok.botIds,['10']);
 assert.throws(()=>pgInput({map_product:'producto; DROP TABLE x'}),
  /invalid_mapping/);
 assert.throws(()=>pgInput({table:'productos;DELETE'}),/invalid_table/);
 assert.throws(()=>pgInput({table:'a.b.c'}),/invalid_table/);
 assert.throws(()=>pgInput({host:'169.254.169.254'}),/invalid_host/);
 assert.throws(()=>pgInput({map_product:''}),/invalid_mapping/);
 const rest=normalizeDataSourceInput({name:'Web',type:'rest',
  baseUrl:'https://tienda.ejemplo.com/',path:'/productos?q={q}',
  jsonPath:'data',authType:'bearer',secret:'tok',allowPrivate:'yes',
  map_product:'nombre'});
 assert.equal(rest.config.baseUrl,'https://tienda.ejemplo.com');
 // allowPrivate solo lo habilita el admin global.
 assert.equal(rest.config.allowPrivate,false);
 const restAdmin=normalizeDataSourceInput({name:'Web',type:'rest',
  baseUrl:'http://192.168.1.10:3000',path:'/p?q={q}',authType:'none',
  allowPrivate:'yes',map_product:'nombre'},{canAllowPrivate:true});
 assert.equal(restAdmin.config.allowPrivate,true);
 assert.throws(()=>normalizeDataSourceInput({name:'Web',type:'rest',
  baseUrl:'javascript:alert(1)',map_product:'nombre'}),/invalid_url/);
});

test('SQL parametrizado, identificadores citados y LIMIT',()=>{
 const {config}=pgInput();
 const pg=buildSqlQuery('postgres',config,"remera' OR 1=1 --",5);
 assert.match(pg.text,/"producto" AS "product"/);
 assert.match(pg.text,/ILIKE \$1/);
 assert.match(pg.text,/LIMIT 5$/);
 assert.ok(!pg.text.includes('OR 1=1'));
 assert.deepEqual(pg.params,["%remera' OR 1=1 --%"]);
 const my=buildSqlQuery('mysql',config,'100%_x',8);
 assert.match(my.text,/`producto` AS `product`/);
 assert.match(my.text,/LIKE \?/);
 assert.deepEqual(my.params,['%100\\%\\_x%']);
});

test('secreto cifrado: roundtrip, no aparece en claro, otra empresa no abre',()=>{
 const sealed=sealDataSourceSecret(KEY,1,'clave-secreta-123');
 assert.ok(!sealed.includes('clave-secreta-123'));
 assert.equal(openDataSourceSecret(KEY,1,sealed),'clave-secreta-123');
 assert.throws(()=>openDataSourceSecret(KEY,2,sealed),
  e=>e.code==='DS_SECRET_INVALID');
 assert.throws(()=>sealDataSourceSecret('',1,'x'),
  e=>e.code==='DS_KEY_MISSING');
});

test('SSRF: privados y metadata bloqueados, público ok, allowPrivate ok',async()=>{
 assert.equal(isPrivateAddress('10.0.0.5'),true);
 assert.equal(isPrivateAddress('172.16.1.1'),true);
 assert.equal(isPrivateAddress('8.8.8.8'),false);
 const lookupPublic=async()=>[{address:'93.184.216.34',family:4}];
 const lookupPrivate=async()=>[{address:'192.168.1.5',family:4}];
 await assert.rejects(assertRestUrlAllowed('http://127.0.0.1/admin'),
  e=>e.code==='DS_SSRF_BLOCKED');
 await assert.rejects(assertRestUrlAllowed('http://169.254.169.254/latest'),
  e=>e.code==='DS_SSRF_BLOCKED');
 await assert.rejects(assertRestUrlAllowed('https://interno.ejemplo.com/x',
  {lookupFn:lookupPrivate}),e=>e.code==='DS_SSRF_BLOCKED');
 const ok=await assertRestUrlAllowed('https://tienda.ejemplo.com/x',
  {lookupFn:lookupPublic});
 assert.equal(ok.hostname,'tienda.ejemplo.com');
 const internal=await assertRestUrlAllowed('http://192.168.1.10:3000/x',
  {allowPrivate:true});
 assert.equal(internal.hostname,'192.168.1.10');
});

test('REST: dot-path, mapeo, filtro, auth y límite de tamaño',async()=>{
 const config={baseUrl:'https://tienda.ejemplo.com',path:'/p?q={q}',
  jsonPath:'data.items',authType:'header',headerName:'X-Api-Key',
  allowPrivate:false,
  mapping:{product:'nombre',sku:'sku',price:'precio.valor',stock:'stock',
   currency:'',url:'link',image:''}};
 const payload={data:{items:[
  {nombre:'Remera básica',sku:'REM-1',precio:{valor:499},stock:12,link:'https://x/1'},
  {nombre:'Pantalón',sku:'PAN-1',precio:{valor:999},stock:0,link:'https://x/2'}]}};
 const rows=mapRestRows(payload,config,'remera',8);
 assert.equal(rows.length,1);
 assert.equal(rows[0].price,499);

 let seenHeaders,seenUrl;
 const fetchImpl=async(url,opts)=>{
  seenUrl=String(url);seenHeaders=opts.headers;
  return new Response(JSON.stringify(payload),
   {status:200,headers:{'content-type':'application/json'}});
 };
 const found=await defaultAdapters.rest(config,'token-secreto','pantalón',8,
  {fetchImpl,lookupFn:async()=>[{address:'93.184.216.34',family:4}]});
 assert.equal(found.length,1);
 assert.equal(seenHeaders['X-Api-Key'],'token-secreto');
 assert.ok(seenUrl.includes('q=pantal%C3%B3n'));
 await assert.rejects(defaultAdapters.rest(config,'','x',8,{
  fetchImpl:async()=>new Response('x'.repeat(1024*1024+1),{status:200}),
  lookupFn:async()=>[{address:'93.184.216.34',family:4}]}),
  e=>e.code==='DS_REST_TOO_LARGE');
 await assert.rejects(defaultAdapters.rest(config,'','x',8,{
  fetchImpl:async()=>new Response('no', {status:503}),
  lookupFn:async()=>[{address:'93.184.216.34',family:4}]}),
  e=>e.code==='DS_REST_HTTP_503');
});

test('store: aislamiento A/B, asignación cruzada rechazada, secreto oculto',async()=>{
 const pool=fakePool();
 const store=createDataSourceStore(pool,{key:KEY,alerter:fakeAlerter(),
  adapters:{postgres:async()=>[{product:'Remera',sku:'R1',price:10,stock:3}]}});
 const created=await store.dataSourceCreate('1',pgInput(),'dueno@a.com');
 assert.equal(created.hasSecret,true);
 assert.ok(!JSON.stringify(created).includes('clave-secreta-123'));
 assert.ok(!JSON.stringify(created).includes('secret_cipher'));
 // La empresa B no la ve ni la toca.
 assert.deepEqual(await store.dataSourceList(['2']),[]);
 await assert.rejects(store.dataSourceUpdate(['2'],created.id,pgInput(),'x@b.com'),
  e=>e.code==='not_found');
 await assert.rejects(store.dataSourceDelete(['2'],created.id,'x@b.com'),
  e=>e.code==='not_found');
 await assert.rejects(store.dataSourceTest(['2'],created.id,'x@b.com'),
  e=>e.code==='not_found');
 // Asignar un bot de otra empresa: rechazo y rollback (no queda creada).
 await assert.rejects(
  store.dataSourceCreate('1',pgInput({botIds:['20']}),'dueno@a.com'),
  e=>e.code==='forbidden_bot');
 assert.equal((await store.dataSourceList(['1'])).length,1);
 // Auditoría sin secretos.
 assert.ok(pool.state.audits.some(a=>a.action==='create'));
 assert.ok(!JSON.stringify(pool.state.audits).includes('clave-secreta-123'));
});

test('probar conexión: vista previa de 5, semáforo y alerta en falla',async()=>{
 const pool=fakePool();
 const alerter=fakeAlerter();
 let fail=false,seenSecret='';
 const store=createDataSourceStore(pool,{key:KEY,alerter,adapters:{
  postgres:async(config,secret)=>{
   seenSecret=secret;
   if(fail)throw Object.assign(Error('x'),{code:'DS_AUTH_FAILED'});
   return Array.from({length:10},(_,i)=>({product:'P'+i,sku:'S'+i,price:i,stock:i}));
  }}});
 const created=await store.dataSourceCreate('1',pgInput(),'dueno@a.com');
 const {rows}=await store.dataSourceTest(['1'],created.id,'dueno@a.com');
 assert.equal(rows.length,5);
 assert.equal(seenSecret,'clave-secreta-123');
 let listed=(await store.dataSourceList(['1']))[0];
 assert.equal(listed.last_status,'ok');
 fail=true;
 await assert.rejects(store.dataSourceTest(['1'],created.id,'dueno@a.com'),
  e=>e.code==='DS_AUTH_FAILED');
 listed=(await store.dataSourceList(['1']))[0];
 assert.equal(listed.last_status,'error');
 assert.equal(listed.last_error,'DS_AUTH_FAILED');
 assert.equal(alerter.failures.length,1);
});

test('bot solo usa fuentes propias asignadas y habilitadas',async()=>{
 const pool=fakePool();
 const calls=[];
 const store=createDataSourceStore(pool,{key:KEY,alerter:fakeAlerter(),adapters:{
  postgres:async(config,secret,query)=>{
   calls.push(config.database);
   return [{product:'De '+config.database,sku:'X',price:1,stock:1}];
  }}});
 await store.dataSourceCreate('1',pgInput({database:'a',botIds:['10']}),'a@a.com');
 await store.dataSourceCreate('2',pgInput({database:'b',botIds:['20']}),'b@b.com');
 const disabled=await store.dataSourceCreate('1',
  pgInput({database:'a-off',botIds:['10'],enabled:'no'}),'a@a.com');
 assert.equal(disabled.enabled,false);
 // Asignación cruzada metida a mano: igual no se usa (JOIN por empresa).
 pool.state.links.push({source_id:1,bot_id:20});
 const mine=await store.dataSourceSearchForBot('10','remera');
 assert.deepEqual(mine.results.map(r=>r.product),['De a']);
 const other=await store.dataSourceSearchForBot('20','remera');
 assert.deepEqual(other.results.map(r=>r.product),['De b']);
 assert.deepEqual(calls,['a','b']);
});

test('IA: intención es/pt, contexto con datos y fallback sin inventar',async()=>{
 assert.equal(detectProductIntent('¿Cuánto cuesta la remera?'),true);
 assert.equal(detectProductIntent('Vocês têm estoque da camiseta?'),true);
 assert.equal(detectProductIntent('Hola, ¿cómo están?'),false);
 assert.equal(extractProductQuery('¿Tienen stock de remera básica?'),
  'remera basica');
 const ctx=formatDataSourceContext({results:[{product:'Remera',sku:'R1',
  price:499,stock:0,currency:'UYU',url:'',source:'Stock'}],failures:[]});
 assert.match(ctx,/sin stock/);
 assert.match(ctx,/no inventes/);
 const fallback=formatDataSourceContext({results:[],
  failures:[{code:'DS_TIMEOUT'}],query:'remera'});
 assert.match(fallback,/No inventes precio ni stock/);

 const pool=fakePool();
 const alerter=fakeAlerter();
 const store=createDataSourceStore(pool,{key:KEY,alerter,adapters:{
  postgres:async()=>{throw Object.assign(Error('x'),{code:'DS_TIMEOUT'})}}});
 await store.dataSourceCreate('1',pgInput(),'a@a.com');
 assert.equal(await store.dataSourceContext('10','Hola, gracias'),'' );
 const context=await store.dataSourceContext('10','¿Hay stock de remera?');
 assert.match(context,/No inventes/);
 assert.equal(alerter.failures.length,1);
 // Bot sin fuentes: sin contexto, la IA sigue como siempre.
 assert.equal(await store.dataSourceContext('11','¿Hay stock?'),'');
});

test('tenant-reply inyecta el contexto de la fuente en la referencia',async()=>{
 let captured;
 const studio={view:()=>({enabled:true,hasKey:true}),
  replyFor:async(prompt,input)=>{captured=input;return 'Respuesta'}};
 const db={tenantRules:async()=>[],runtimeReserve:async()=>true,
  tenantKnowledge:async()=>'',
  dataSourceContext:async()=>'DATOS VERIFICADOS: Remera stock 3'};
 const out=await tenantTextReply({db,id:'10',cfg:{prompt:'x'},
  body:'¿Hay stock de remera?',studio});
 assert.equal(out.answer,'Respuesta');
 assert.match(captured.reference,/DATOS VERIFICADOS/);
});

test('panel: pasos 1/2/3, sin secreto, handler crea y rechaza otra empresa',async()=>{
 const view=dataSourcesView({
  companies:[{id:'1',name:'Empresa A',canManage:true}],
  bots:[{id:'10',name:'Bot A',company_id:'1',company_name:'Empresa A'}],
  sources:[{id:1,company_id:1,name:'Stock',type:'postgres',enabled:true,
   hasSecret:true,last_status:'ok',last_checked_at:new Date(),botIds:['10']}],
  csrf:'csrf-token'});
 assert.match(view,/Paso 1 · Conexión/);
 assert.match(view,/Paso 2 · Mapeo/);
 assert.match(view,/Paso 3 · Bots asignados/);
 assert.match(view,/¿Cómo debo usarlo\?/);
 assert.match(view,/Probar conexión/);
 assert.ok(!view.includes('clave-secreta'));

 const pool=fakePool();
 const store=createDataSourceStore(pool,{key:KEY,alerter:fakeAlerter(),
  adapters:{postgres:async()=>[{product:'Remera',sku:'R1',price:1,stock:2}]}});
 const formData=new Map(Object.entries({
  csrf:'csrf-token',action:'create',company:'2',name:'Stock',type:'postgres',
  enabled:'yes',host:'db.ejemplo.com',port:'5432',database:'tienda',
  user:'knj_lectura',table:'knj_productos',ssl:'require',secret:'s3cret',
  map_product:'producto',map_sku:'sku',map_price:'precio',map_stock:'stock'}));
 const makeReqRes=()=>({req:{method:'POST',url:'/data-sources'},
  res:{},status:null,body:'',redirected:''});
 const run=async ctx=>dataSourcesRequest({
  req:ctx.req,res:ctx.res,csrf:'csrf-token',actor:'dueno@a.com',store,
  companies:[{id:'1',name:'Empresa A',canManage:true}],
  bots:[{id:'10',name:'Bot A',company_id:'1',company_name:'Empresa A'}],
  readForm:async()=>({get:k=>formData.get(k)??null,
   getAll:k=>k==='botIds'?['10']:[]}),
  html:(res,status,body)=>{ctx.status=status;ctx.body=body},
  page:(title,body)=>body,
  redirect:(res,url)=>{ctx.redirected=url}});
 // Empresa ajena (2) con alcance solo A: 403 y nada creado.
 let ctx=makeReqRes();
 await run(ctx);
 assert.equal(ctx.status,403);
 assert.equal(pool.state.sources.length,0);
 // Empresa propia: crea y redirige; el secreto no vuelve en el HTML.
 formData.set('company','1');
 ctx=makeReqRes();
 await run(ctx);
 assert.equal(ctx.redirected,'/data-sources?saved=1');
 assert.equal(pool.state.sources.length,1);
 assert.ok(!JSON.stringify(pool.state.sources[0].config).includes('s3cret'));
});

test('preset Zarko (CRM): precarga exacta, guarda REST válida y la clave no vuelve',async()=>{
 // Valores exactos del preset (sin credencial precargada).
 assert.deepEqual(zarkoDataSourcePreset,{
  name:'Zarko stock',type:'rest',enabled:true,
  config:{baseUrl:'https://www.grupozarko.com.br',
   path:'/api/knj/inventory?q={q}',jsonPath:'data',authType:'header',
   headerName:'X-Api-Key',allowPrivate:false,
   mapping:{product:'producto',sku:'sku',price:'precio',stock:'stock',
    currency:'moneda',url:'',image:'imagen'}}});
 assert.ok(!JSON.stringify(zarkoDataSourcePreset).includes('secret'));

 const pool=fakePool();
 let seenConfig,seenSecret;
 const store=createDataSourceStore(pool,{key:KEY,alerter:fakeAlerter(),
  adapters:{rest:async(config,secret)=>{
   seenConfig=config;seenSecret=secret;
   return [{product:'TV 43',sku:'TV43',price:19990,stock:4,currency:'UYU',
    image:'https://www.grupozarko.com.br/tv.jpg'}];
  }}});
 const companies=[{id:'1',name:'Zarko',canManage:true}];
 const bots=[{id:'10',name:'Mathias',company_id:'1',company_name:'Zarko'}];
 const run=async(req,formData)=> {
  const ctx={status:null,body:'',redirected:''};
  await dataSourcesRequest({req,res:{},csrf:'c',actor:'jorge@knj.example',
   store,companies,bots,
   readForm:async()=>({get:k=>formData.get(k)??null,
    getAll:k=>k==='botIds'?['10']:[]}),
   html:(res,status,body)=>{ctx.status=status;ctx.body=body},
   page:(title,body)=>body,redirect:(res,url)=>{ctx.redirected=url}});
  return ctx;
 };

 // Botón al crear (no al editar) y formulario precargado editable.
 const blank=dataSourcesView({companies,bots,sources:[],csrf:'c'});
 assert.match(blank,/href="\/data-sources\?preset=zarko">Zarko \(CRM\)</);
 const editing=dataSourcesView({companies,bots,sources:[],csrf:'c',
  editingId:1,values:{name:'X',type:'rest',config:{mapping:{}}}});
 assert.ok(!editing.includes('preset=zarko'));
 let ctx=await run({method:'GET',url:'/data-sources?preset=zarko'},new Map());
 assert.equal(ctx.status,200);
 for(const snippet of ['value="Zarko stock"','value="https://www.grupozarko.com.br"',
  'value="/api/knj/inventory?q={q}"','value="data"','value="X-Api-Key"',
  'value="producto"','value="sku"','value="precio"','value="stock"',
  'value="moneda"','value="imagen"','Preset Zarko (CRM) aplicado'])
  assert.ok(ctx.body.includes(snippet),snippet);
 assert.match(ctx.body,/<option value="rest" selected>/);
 assert.match(ctx.body,/<option value="header" selected>/);
 assert.match(ctx.body,/name="map_url" value=""/);
 assert.match(ctx.body,/name="secret"[^>]*autofocus/);

 // Guardar con el preset + clave pegada + bot Mathias: fuente REST válida.
 const formData=new Map(Object.entries({csrf:'c',action:'create',company:'1',
  name:zarkoDataSourcePreset.name,type:zarkoDataSourcePreset.type,enabled:'yes',
  baseUrl:zarkoDataSourcePreset.config.baseUrl,
  path:zarkoDataSourcePreset.config.path,
  jsonPath:zarkoDataSourcePreset.config.jsonPath,
  authType:zarkoDataSourcePreset.config.authType,
  headerName:zarkoDataSourcePreset.config.headerName,
  secret:'clave-zarko-secreta',
  map_product:'producto',map_sku:'sku',map_price:'precio',map_stock:'stock',
  map_currency:'moneda',map_url:'',map_image:'imagen'}));
 ctx=await run({method:'POST',url:'/data-sources'},formData);
 assert.equal(ctx.redirected,'/data-sources?saved=1');
 assert.equal(pool.state.sources.length,1);
 const saved=pool.state.sources[0];
 assert.equal(saved.type,'rest');
 assert.deepEqual(saved.config,zarkoDataSourcePreset.config);
 assert.deepEqual(pool.state.links,[{source_id:saved.id,bot_id:10}]);
 assert.ok(!JSON.stringify(saved.config).includes('clave-zarko-secreta'));
 assert.ok(!JSON.stringify(pool.state.audits).includes('clave-zarko-secreta'));

 // La clave no se muestra de vuelta: ni en el listado público ni al editar.
 const listed=await store.dataSourceList(['1']);
 assert.equal(listed[0].hasSecret,true);
 assert.ok(!JSON.stringify(listed).includes('clave-zarko-secreta'));
 assert.ok(!JSON.stringify(listed).includes('secret_cipher'));
 ctx=await run({method:'GET',url:'/data-sources?edit='+saved.id},new Map());
 assert.equal(ctx.status,200);
 assert.ok(!ctx.body.includes('clave-zarko-secreta'));
 assert.match(ctx.body,/Guardada — dejá vacío para conservarla/);

 // Probar conexión usa la clave solo en backend y muestra la vista previa.
 formData.set('action','test');formData.set('id',String(saved.id));
 ctx=await run({method:'POST',url:'/data-sources'},formData);
 assert.equal(ctx.status,200);
 assert.match(ctx.body,/Vista previa · Zarko stock/);
 assert.match(ctx.body,/TV 43/);
 assert.ok(!ctx.body.includes('clave-zarko-secreta'));
 assert.equal(seenSecret,'clave-zarko-secreta');
 assert.deepEqual(seenConfig,zarkoDataSourcePreset.config);
});

test('alerter anti-spam: primera falla, silencio, recuperación',async()=>{
 const sent=[];
 let at=Date.now();
 const env={PLAN_TELEGRAM_TOKEN:'123456:'+'A'.repeat(30),
  PLAN_TELEGRAM_CHAT_ID:'999'};
 const alerter=createDataSourceAlerter({env,now:()=>at,
  send:async(env2,text)=>{sent.push(text)}});
 const source={id:7,name:'Stock',company_id:1};
 alerter.failure({source,botId:'10',code:'DS_TIMEOUT'});
 alerter.failure({source,botId:'10',code:'DS_TIMEOUT'});
 await new Promise(r=>setTimeout(r,10));
 assert.equal(sent.length,1);
 assert.match(sent[0],/DS_TIMEOUT/);
 assert.ok(!sent[0].includes('clave'));
 at+=61*60*1000;
 alerter.failure({source,botId:'10',code:'DS_TIMEOUT'});
 await new Promise(r=>setTimeout(r,10));
 assert.equal(sent.length,2);
 alerter.success({source});
 await new Promise(r=>setTimeout(r,10));
 assert.equal(sent.length,3);
 assert.match(sent[2],/recuperada/);
});

test('handler: editar conserva secreto, probar muestra preview, borrar exige confirmación',async()=>{
 const pool=fakePool();
 const store=createDataSourceStore(pool,{key:KEY,alerter:fakeAlerter(),
  adapters:{postgres:async(config,secret)=>[{product:'Remera '+secret,sku:'R1',price:1,stock:2}]}});
 const created=await store.dataSourceCreate('1',pgInput(),'a@a.com');
 const formData=new Map();
 const run=async()=>{
  const ctx={status:null,body:'',redirected:''};
  await dataSourcesRequest({
   req:{method:'POST',url:'/data-sources'},res:{},csrf:'c',actor:'a@a.com',store,
   companies:[{id:'1',name:'Empresa A',canManage:true}],
   bots:[{id:'10',name:'Bot A',company_id:'1',company_name:'Empresa A'}],
   readForm:async()=>({get:k=>formData.get(k)??null,
    getAll:k=>k==='botIds'?['10']:[]}),
   html:(res,status,body)=>{ctx.status=status;ctx.body=body},
   page:(title,body)=>body,redirect:(res,url)=>{ctx.redirected=url}});
  return ctx;
 };
 // Editar sin cargar secreto: se conserva el guardado.
 for(const [k,v] of Object.entries({csrf:'c',action:'update',id:String(created.id),
  company:'1',name:'Stock editado',type:'postgres',enabled:'yes',
  host:'db.ejemplo.com',port:'5432',database:'tienda',user:'knj_lectura',
  table:'knj_productos',ssl:'require',secret:'',map_product:'producto',
  map_sku:'sku',map_price:'precio',map_stock:'stock'}))formData.set(k,v);
 let ctx=await run();
 assert.equal(ctx.redirected,'/data-sources?saved=1');
 // Probar: preview con el secreto conservado descifrado solo en backend.
 formData.set('action','test');
 ctx=await run();
 assert.equal(ctx.status,200);
 assert.match(ctx.body,/Vista previa/);
 assert.match(ctx.body,/Remera clave-secreta-123/);
 // Borrar sin confirmación: no borra. Con confirmación: borra.
 formData.set('action','delete');
 ctx=await run();
 assert.equal(ctx.status,400);
 assert.equal(pool.state.sources.length,1);
 formData.set('confirm','yes');
 ctx=await run();
 assert.equal(ctx.redirected,'/data-sources?deleted=1');
 assert.equal(pool.state.sources.length,0);
});

test('ruta /data-sources registrada: sin sesión redirige a login y con owner muestra el panel',async t=>{
 // Regresión #93: la ruta existía en admin.js pero faltaba en la lista de
 // rutas conocidas, así que el handler devolvía false y app.js daba 404.
 const adminEmail='root@example.invalid',password='long-admin-password-123';
 const clientEmail='empresa@example.invalid',clientPw='local-client-password';
 const row={id:'10',bot_id:'10',company_id:'1',company_name:'Grupo Zarko',name:'Mathias',local_runtime:true,allowed:true,role:'owner',revision:'1',enabled:true};
 const commercial={ready:()=>true,
  companies:async()=>[{id:1,name:'Grupo Zarko'}],
  managedBots:async()=>[{id:10,name:'Mathias',company_id:1,company_name:'Grupo Zarko',local_runtime:true}],
  portalCandidates:async email=>email===clientEmail?[{...row,email,password_hash:await hashPassword(clientPw)}]:[],
  portalBots:async()=>[row],
  dataSourceList:async()=>[]};
 const admin=createAdmin({db:{},env:{SAAS_ADMIN_ENABLED:'true',ADMIN_EMAIL:adminEmail,ADMIN_PASSWORD:password},commercial});
 const server=createServer(async(req,res)=>{if(!await admin(req,res)){res.writeHead(404);res.end('Página no encontrada')}});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections()}));
 const base='http://127.0.0.1:'+server.address().port;
 const anon=await fetch(base+'/data-sources',{redirect:'manual'});
 assert.equal(anon.status,303);
 assert.equal(anon.headers.get('location'),'/login');
 const login=await fetch(base+'/login',{method:'POST',redirect:'manual',
  body:new URLSearchParams({email:adminEmail,password})});
 const cookie=login.headers.get('set-cookie').split(';')[0];
 const panel=await fetch(base+'/data-sources',{headers:{Cookie:cookie}});
 assert.equal(panel.status,200);
 const panelHtml=await panel.text();
 assert.match(panelHtml,/Fuentes de datos/);
 assert.match(panelHtml,/Conectar Zarko/);
 // Menú: superadmin lo ve en Configuración central; empresa no lo ve.
 await pageContext.run({central:true,role:'owner',path:'/data-sources'},async()=>{
  const nav=page('Fuentes de datos','');
  assert.ok(nav.indexOf('Configuración central')<nav.indexOf('href="/data-sources"'));
  assert.equal(nav.split('href="/data-sources"').length-1,3); // desktop+móvil+fallback
 });
 await pageContext.run({portal:true,role:'owner',bot:'10',path:'/customer-portal'},async()=>{
  assert.doesNotMatch(page('Mis bots',''),/href="\/data-sources"/);
 });
 // Admin de empresa: URL directa y POST dan 403, sin panel ni acciones.
 const clientLogin=await fetch(base+'/login',{method:'POST',redirect:'manual',
  body:new URLSearchParams({email:clientEmail,password:clientPw})});
 const clientCookie=clientLogin.headers.get('set-cookie').split(';')[0];
 const denied=await fetch(base+'/data-sources',{headers:{Cookie:clientCookie}});
 assert.equal(denied.status,403);
 assert.match(await denied.text(),/solo el superadministrador/);
 const deniedPost=await fetch(base+'/data-sources',{method:'POST',
  headers:{Cookie:clientCookie},
  body:new URLSearchParams({action:'connect-zarko',zarkoSecret:'knj_'+'A'.repeat(43)})});
 assert.equal(deniedPost.status,403);
});

test('conectar Zarko en un paso: solo pegar la clave, todo automático',async()=>{
 const pool=fakePool();
 let fail=false,seenSecret='';
 const store=createDataSourceStore(pool,{key:KEY,alerter:fakeAlerter(),
  adapters:{rest:async(config,secret)=>{
   seenSecret=secret;
   if(fail)throw Object.assign(Error('DS_REST_HTTP_401'),{code:'DS_REST_HTTP_401'});
   return [{product:'TV 43',sku:'TV43',price:19990,stock:4,currency:'UYU'}];
  }}});
 const companies=[{id:'1',name:'Grupo Zarko',canManage:true},
  {id:'2',name:'Otra',canManage:true}];
 const bots=[{id:'10',name:'Mathias',company_name:'Grupo Zarko'}];
 const run=async(formData)=>{
  const ctx={status:null,body:'',redirected:''};
  await dataSourcesRequest({req:{method:'POST',url:'/data-sources'},res:{},
   csrf:'c',actor:'jorge@knj.example',store,companies,bots,
   readForm:async()=>({get:k=>formData.get(k)??null,getAll:()=>[]}),
   html:(res,status,body)=>{ctx.status=status;ctx.body=body},
   page:(title,body)=>body,redirect:(res,url)=>{ctx.redirected=url}});
  return ctx;
 };
 // Tarjeta de un solo campo, sin formulario completo que completar.
 const view=dataSourcesView({companies,bots,sources:[],csrf:'c'});
 assert.match(view,/Conectar Zarko/);
 assert.match(view,/Pegá la clave de Zarko/);
 assert.match(view,/name="zarkoSecret"/);
 // Sin clave: error exacto, nada creado.
 let ctx=await run(new Map([['csrf','c'],['action','connect-zarko'],['zarkoSecret','']]));
 assert.equal(ctx.status,400);
 assert.match(ctx.body,/Pegá la clave de Zarko para conectar/);
 assert.equal(pool.state.sources.length,0);
 // Solo la clave: crea preset, asigna Mathias, prueba y muestra preview.
 ctx=await run(new Map([['csrf','c'],['action','connect-zarko'],
  ['zarkoSecret','knj_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA']]));
 assert.equal(ctx.status,200);
 assert.match(ctx.body,/Zarko conectado/);
 assert.match(ctx.body,/Vista previa · Zarko stock/);
 assert.match(ctx.body,/TV 43/);
 assert.ok(!ctx.body.includes('knj_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'));
 assert.equal(seenSecret,'knj_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA');
 assert.equal(pool.state.sources.length,1);
 assert.equal(pool.state.sources[0].company_id,1);
 assert.deepEqual(pool.state.sources[0].config,zarkoDataSourcePreset.config);
 assert.deepEqual(pool.state.links,[{source_id:pool.state.sources[0].id,bot_id:10}]);
 assert.equal(pool.state.sources[0].last_status,'ok');
 // Ya conectado: estado + Probar/Reconectar; clave mala muestra su huella
 // sin re-exponer la clave completa ni duplicar la conexión.
 const connected=dataSourcesView({companies,bots,
  sources:await store.dataSourceList(['1','2']),csrf:'c'});
 assert.match(connected,/Reconectar Zarko/);
 assert.match(connected,/● Conectada/);
 fail=true;
 ctx=await run(new Map([['csrf','c'],['action','connect-zarko'],
  ['zarkoSecret','knj_BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB']]));
 assert.equal(ctx.status,400);
 assert.match(ctx.body,/la prueba falló/);
 assert.match(ctx.body,/rechazó la clave \(HTTP 401\)/);
 assert.match(ctx.body,/Regenerar clave/);
 assert.match(ctx.body,/47 caracteres, termina en …BBBB, huella [a-f0-9]{6}/);
 assert.ok(!ctx.body.includes('knj_'+'B'.repeat(43)));
 assert.equal(pool.state.sources.length,1);
 assert.equal(pool.state.sources[0].last_status,'error');
 // Clave truncada al copiar (401 en vivo 2026-12-29): no se guarda,
 // error exacto con la longitud recibida.
 ctx=await run(new Map([['csrf','c'],['action','connect-zarko'],
  ['zarkoSecret','knj_'+'D'.repeat(30)]]));
 assert.equal(ctx.status,400);
 assert.match(ctx.body,/tiene 34 caracteres y debe tener 47/);
 assert.equal(pool.state.sources.length,1);
 // Reconectar con clave buena reutiliza la misma conexión.
 fail=false;
 ctx=await run(new Map([['csrf','c'],['action','connect-zarko'],
  ['zarkoSecret','  knj_CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC  ']]));
 assert.equal(ctx.status,200);
 assert.equal(pool.state.sources.length,1);
 assert.equal(seenSecret,'knj_CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC');
 assert.equal(pool.state.sources[0].last_status,'ok');
});

test('Zarko: huella siempre visible y Mathias queda solo con la REST',async()=>{
 const pool=fakePool();
 let fail=false;
 const store=createDataSourceStore(pool,{key:KEY,alerter:fakeAlerter(),
  adapters:{
   postgres:async()=>{throw Object.assign(Error('DS_AUTH_FAILED'),
    {code:'DS_AUTH_FAILED'})},
   rest:async()=>{
    if(fail)throw Object.assign(Error('DS_REST_HTTP_401'),
     {code:'DS_REST_HTTP_401'});
    return [{product:'TV 43',sku:'TV43',price:19990,stock:4,currency:'UYU'}];
   }}});
 const companies=[{id:'1',name:'Grupo Zarko',canManage:true}];
 const bots=[{id:'10',name:'Mathias',company_name:'Grupo Zarko'}];
 const run=async(formData)=>{
  const ctx={status:null,body:'',redirected:''};
  await dataSourcesRequest({req:{method:'POST',url:'/data-sources'},res:{},
   csrf:'c',actor:'jorge@knj.example',store,companies,bots,
   readForm:async()=>({get:k=>formData.get(k)??null,getAll:()=>[]}),
   html:(res,status,body)=>{ctx.status=status;ctx.body=body},
   page:(title,body)=>body,redirect:(res,url)=>{ctx.redirected=url}});
  return ctx;
 };
 // La conexión vieja: «stock Zarko» PostgreSQL activa, asignada a
 // Mathias y con DS_AUTH_FAILED, como la que quedó en producción.
 const old=await store.dataSourceCreate('1',
  pgInput({name:'stock Zarko'}),'jorge@knj.example');
 Object.assign(pool.state.sources[0],
  {last_status:'error',last_error:'DS_AUTH_FAILED'});
 const oldConfig=structuredClone(pool.state.sources[0].config);
 // La tarjeta avisa y ofrece desactivarla ahí mismo, sin borrarla.
 let view=dataSourcesView({companies,bots,
  sources:await store.dataSourceList(['1']),csrf:'c'});
 assert.match(view,/otra conexión de stock activa/);
 assert.match(view,/«stock Zarko» \(PostgreSQL \/ Supabase, error DS_AUTH_FAILED\)/);
 assert.match(view,/Desactivar «stock Zarko» ahora/);
 // Solo cuentan duplicadas activas, de la empresa, de stock/Zarko y
 // asignadas a Mathias.
 const zc=findZarkoConnection(companies,bots,[
  {id:1,company_id:1,name:'stock Zarko',type:'postgres',enabled:true,botIds:['10']},
  {id:2,company_id:1,name:'stock Zarko',type:'postgres',enabled:false,botIds:['10']},
  {id:3,company_id:1,name:'stock Zarko',type:'postgres',enabled:true,botIds:[]},
  {id:4,company_id:1,name:'Precios web',type:'rest',enabled:true,botIds:['10'],
   config:{baseUrl:'https://ejemplo.com'}}]);
 assert.deepEqual(zc.duplicates.map(d=>d.id),[1]);
 // Conectar en un paso desactiva la vieja en el mismo paso y el
 // aviso trae huella + últimos 4 de la clave guardada.
 const keyA='knj_'+'A'.repeat(43),hintA=zarkoKeyHint(keyA);
 let ctx=await run(new Map([['csrf','c'],['action','connect-zarko'],
  ['zarkoSecret',keyA]]));
 assert.equal(ctx.status,200);
 assert.match(ctx.body,/Se desactivó «stock Zarko» \(sin borrar su configuración\)/);
 assert.match(ctx.body,new RegExp('Clave guardada: 47 caracteres, termina en …AAAA, huella '+hintA.fingerprint));
 assert.ok(!ctx.body.includes(keyA));
 assert.equal(pool.state.sources.length,2);
 const oldRow=pool.state.sources.find(s=>s.id===old.id);
 const restRow=pool.state.sources.find(s=>s.id!==old.id);
 assert.equal(oldRow.enabled,false);
 assert.deepEqual(oldRow.config,oldConfig);
 assert.equal(restRow.enabled,true);
 assert.deepEqual((await store.dataSourcesForBot('10')).map(s=>s.id),
  [restRow.id]);
 // La tarjeta muestra SIEMPRE la huella guardada (sin la clave) y ya
 // no avisa duplicada; la PostgreSQL no expone huella de su clave.
 const listed=await store.dataSourceList(['1']);
 assert.deepEqual(listed.find(s=>s.id===restRow.id).secretHint,hintA);
 assert.equal(listed.find(s=>s.id===old.id).secretHint,undefined);
 assert.ok(!JSON.stringify(listed).includes(keyA));
 view=dataSourcesView({companies,bots,sources:listed,csrf:'c'});
 assert.match(view,new RegExp('Clave guardada: 47 caracteres, termina en …AAAA, huella '+hintA.fingerprint));
 assert.ok(!view.includes(keyA));
 assert.doesNotMatch(view,/otra conexión de stock activa/);
 // Probar conexión con 401: el error trae la huella guardada.
 fail=true;
 ctx=await run(new Map([['csrf','c'],['action','test'],
  ['id',String(restRow.id)]]));
 assert.equal(ctx.status,400);
 assert.match(ctx.body,new RegExp('Clave guardada: 47 caracteres, termina en …AAAA, huella '+hintA.fingerprint));
 // Reconectar con clave rechazada: error y tarjeta con huella de la
 // pegada/guardada nueva, sin exponerla completa.
 const keyB='knj_'+'B'.repeat(43),hintB=zarkoKeyHint(keyB);
 ctx=await run(new Map([['csrf','c'],['action','connect-zarko'],
  ['zarkoSecret',keyB]]));
 assert.equal(ctx.status,400);
 assert.match(ctx.body,/rechazó la clave \(HTTP 401\)/);
 assert.match(ctx.body,new RegExp('Clave guardada: 47 caracteres, termina en …BBBB, huella '+hintB.fingerprint));
 assert.match(ctx.body,new RegExp('Clave pegada: 47 caracteres, termina en …BBBB, huella '+hintB.fingerprint));
 assert.ok(!ctx.body.includes(keyB));
 assert.equal(oldRow.enabled,false);
 // Clave truncada: también huella + últimos 4 de lo pegado.
 const keyD='knj_'+'D'.repeat(30),hintD=zarkoKeyHint(keyD);
 ctx=await run(new Map([['csrf','c'],['action','connect-zarko'],
  ['zarkoSecret',keyD]]));
 assert.equal(ctx.status,400);
 assert.match(ctx.body,/tiene 34 caracteres y debe tener 47/);
 assert.match(ctx.body,new RegExp('Clave pegada: 34 caracteres, termina en …DDDD, huella '+hintD.fingerprint));
 assert.ok(!ctx.body.includes(keyD));
 // Si la vieja se reactiva, el botón de la tarjeta la desactiva.
 await store.dataSourceToggle(['1'],old.id,true,'jorge@knj.example');
 view=dataSourcesView({companies,bots,
  sources:await store.dataSourceList(['1']),csrf:'c'});
 assert.match(view,/Desactivar «stock Zarko» ahora/);
 ctx=await run(new Map([['csrf','c'],['action','disable'],
  ['id',String(old.id)]]));
 assert.equal(ctx.redirected,'/data-sources?saved=1');
 assert.equal(oldRow.enabled,false);
 assert.deepEqual(oldRow.config,oldConfig);
});

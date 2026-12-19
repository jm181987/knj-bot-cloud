import {readFileSync} from 'node:fs';
import {managementScopes,parseManagementKeys} from './management-api.js';
import {identifier,invalid} from './management-api-validation.js';

const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const contract=readFileSync(new URL('./management-openapi.json',import.meta.url),'utf8');
export const managementContract=contract;
const spec=JSON.parse(contract);
const prefix='/api/v1/admin';
const tabs=[['keys','Claves API'],['docs','Endpoints'],['test','Probar API'],['history','Actividad']];
const scopeLabels={
 'companies:read':'Consultar empresas','companies:write':'Crear y editar empresas',
 'bots:read':'Consultar bots','bots:write':'Crear y editar bots',
 'settings:read':'Consultar configuración','settings:write':'Modificar IA y conversación',
 'instances:read':'Consultar instancias','instances:write':'Gestionar conexión',
 'instances:qr':'Obtener QR de WhatsApp','accounts:read':'Consultar usuarios','accounts:write':'Crear y editar accesos',
 'messages:read':'Consultar mensajes y conversaciones','messages:write':'Enviar mensajes de WhatsApp',
 'webhooks:read':'Consultar webhook de mensajería','webhooks:write':'Configurar webhook de mensajería'
};
const groups=[['Empresas','companies'],['Bots','bots'],['IA y configuración','settings'],['WhatsApp','instances'],['Usuarios','accounts'],['Mensajes','messages'],['Webhooks','webhooks']];
const samples={
 'POST /companies':{name:'Nombre de empresa',slug:'reemplaza-slug',plan:'pro',status:'trial',currency:'USD',fee_cents:0},
 'PATCH /companies/{id}':{status:'active'},
 'POST /bots':{company_id:'REEMPLAZAR_ID',name:'Asistente',reply_limit:1000,user_limit:2,expires:null},
 'PATCH /bots/{id}':{name:'Nuevo nombre',enabled:true},
 'PATCH /bots/{id}/settings':{prompt:'Eres un asistente de atención al cliente.',conversation_settings:{documentAnalysisEnabled:true}},
 'POST /bots/{id}/accounts':{email:'usuario@example.invalid',role:'agent',password:'CAMBIAR'},
 'PATCH /bots/{id}/accounts/{email}':{enabled:false},
 'POST /instances/{id}/actions':{action:'start'},
 'POST /instances/{id}/messages':{to:'59894920949',type:'text',text:'Hola'},
 'PUT /instances/{id}/webhook':{url:'https://example.com/knj-webhook',secret:'CAMBIAR-ESTE-SECRETO',events:['message.received','message.sent','message.status','message.reaction','message.edited','message.deleted'],enabled:true}
};
const endpoints=Object.entries(spec.paths).flatMap(([path,operations])=>Object.entries(operations).map(([method,v])=>({method:method.toUpperCase(),path:path==='/'?prefix:prefix+path,key:method.toUpperCase()+' '+path,summary:v.summary,permission:v.description?.replace(/^Permiso: /,'').replace(/\.$/,'')||'Cualquier clave',body:samples[method.toUpperCase()+' '+path]||null})));
export const validManagementTab=v=>tabs.some(t=>t[0]===v)?v:'keys';
export function environmentKeyData(raw,revocations=new Set()){
 try{return {invalid:false,keys:parseManagementKeys(raw).map(k=>({id:k.id,name:k.id,company_id:k.company_id,scopes:[...k.scopes],status:revocations.has(k.hash.toString('hex'))?'revoked':'active',source:'environment'}))}}
 catch{return {invalid:true,keys:[]}}
}
export function environmentKey(raw,id){try{return parseManagementKeys(raw).find(k=>k.id===id)||null}catch{return null}}
export function panelKeyInput(form,{edit=false}={}){
 const name=String(form.get('name')||'').trim();
 if(!name||name.length>100||name.includes('\0'))throw invalid('Escribe un nombre de hasta 100 caracteres.');
 const company=form.get('company_id');
 const company_id=company==='global'?null:identifier(company);
 const scopes=form.getAll('scope');
 if(!scopes.length||scopes.length>managementScopes.length||new Set(scopes).size!==scopes.length||scopes.some(s=>!managementScopes.includes(s)))throw invalid('Selecciona permisos válidos.');
 const expiry=form.get('expiry');
 if(!['0','30','90','365',...(edit?['keep']:[])].includes(expiry))throw invalid('Vencimiento inválido.');
 return {name,company_id,scopes,expiryDays:expiry==='keep'?undefined:Number(expiry)};
}
export function panelKeyId(value){if(!/^panel-[a-f0-9]{24}$/.test(value||''))throw invalid('Clave inválida.');return value}
const csrfField=csrf=>'<input type="hidden" name="csrf" value="'+esc(csrf)+'">';
const hidden=(name,value)=>'<input type="hidden" name="'+esc(name)+'" value="'+esc(value)+'">';
const confirmation='<label>Confirma tu contraseña de administrador<input name="admin_password" type="password" autocomplete="current-password" maxlength="256" required></label>';
const date=v=>{if(!v)return '—';const d=new Date(v);return Number.isFinite(d.getTime())?d.toISOString().slice(0,16).replace('T',' ')+' UTC':'—'};
const statusName={active:'Activa',revoked:'Revocada',expired:'Vencida',unavailable:'Empresa no disponible'};
const badge=(text,tone='neutral')=>'<span class="api-badge api-badge--'+tone+'">'+esc(text)+'</span>';
const state=k=>badge(statusName[k.status]||'Desconocida',k.status==='active'?'good':k.status==='revoked'?'muted':'warn');
const permissionPills=list=>'<div class="api-scope-tags">'+list.map(s=>badge(s)).join('')+'</div>';
const scopeTitle=k=>k.company_id===null?'Toda la plataforma':(k.company_name||'Empresa #'+k.company_id);
function chrome(tab,body,notice=''){
 return '<div class="api-console"><header class="api-heading"><div><h1>API e Integraciones</h1><p>Conecta sistemas externos con la administración de KNJ BOT CLOUD.</p></div><a class="api-outline" href="/management-api?download=openapi">Descargar OpenAPI</a></header>'+
 '<nav class="api-tabs" aria-label="Administración API">'+tabs.map(([id,label])=>'<a href="/management-api?tab='+id+'"'+(tab===id?' aria-current="page"':'')+'>'+esc(label)+'</a>').join('')+'</nav>'+
 (notice?'<div class="api-notice" role="status">'+esc(notice)+'</div>':'')+body+'<script src="/assets/management-panel.js?v=1" defer></script></div>';
}
function scopesField(selected){
 return '<fieldset class="api-permissions"><legend>Permisos de la clave</legend><div class="api-preset-actions"><button class="secondary" type="button" data-api-scope-preset="read">Solo lectura</button><button class="secondary" type="button" data-api-scope-preset="all">Todos los permisos</button></div>'+
 groups.map(([name,group])=>'<div class="api-scope-group"><strong>'+esc(name)+'</strong>'+managementScopes.filter(s=>s.startsWith(group+':')).map(s=>'<label class="api-check"><input type="checkbox" name="scope" value="'+esc(s)+'"'+(selected.includes(s)?' checked':'')+'><span>'+esc(scopeLabels[s])+(s==='instances:qr'?'<small>Sensible: permite vincular una cuenta de WhatsApp.</small>':s==='accounts:write'?'<small>Permite crear o modificar credenciales de clientes.</small>':'')+'</span></label>').join('')+'</div>').join('')+'</fieldset>';
}
function keyFields(companies,k){
 const edit=!!k,selected=k?(k.company_id===null?'global':String(k.company_id)):'';
 let items=companies.map(c=>({id:String(c.id),name:c.name}));
 if(edit&&k.company_id!==null&&!items.some(c=>c.id===selected))items=[{id:selected,name:k.company_name||'Empresa #'+selected},...items];
 return '<label>Nombre de la integración<input name="name" required maxlength="100" placeholder="Ej. CRM comercial" value="'+esc(k?.name)+'"></label>'+
 '<label>Ámbito<select name="company_id" required><option value=""'+(selected===''?' selected':'')+' disabled>Selecciona el ámbito</option><option value="global"'+(selected==='global'?' selected':'')+'>Toda la plataforma (administración central)</option>'+items.map(c=>'<option value="'+esc(c.id)+'"'+(selected===c.id?' selected':'')+'>'+esc(c.name)+' · #'+esc(c.id)+'</option>').join('')+'</select><small>Una clave limitada a una empresa no accede a otras empresas. Toda la plataforma accede a todas las empresas según los permisos: úsala solo en servidores de confianza, con vencimiento y permisos mínimos.</small></label>'+
 '<label>Vencimiento<select name="expiry">'+(edit?'<option value="keep" selected>Conservar el vencimiento actual</option>':'')+'<option value="30">30 días</option><option value="90"'+(!edit?' selected':'')+'>90 días</option><option value="365">365 días</option><option value="0">Sin vencimiento</option></select></label>'+
 scopesField(edit?k.scopes:['companies:read','bots:read','instances:read']);
}
function mutationForm(csrf,action,k,label,description){
 return '<details class="api-key-action"><summary>'+esc(label)+'</summary><form method="post" action="/management-api">'+csrfField(csrf)+hidden('action',action)+hidden('id',k.id)+'<p>'+esc(description)+'</p>'+confirmation+'<label class="api-check"><input name="confirm" type="checkbox" value="yes" required><span>Confirmo esta operación.</span></label><button type="submit" class="'+(action.includes('revoke')?'api-danger':'secondary')+'">'+esc(label)+'</button></form></details>';
}
function keyCard(k,companies,csrf){
 const env=k.source==='environment';
 return '<article class="api-key-card"><div class="api-key-top"><div class="api-key-main"><h3>'+esc(k.name)+'</h3><div class="api-id">'+esc(k.id)+'</div></div>'+state(k)+'</div><div class="api-key-meta"><div><small>Ámbito</small><strong>'+esc(scopeTitle(k))+'</strong></div><div><small>Origen</small><strong>'+esc(env?'Coolify':'Panel')+'</strong></div><div><small>Vencimiento</small><strong>'+esc(env?'Gestionado externamente':k.expires_at?date(k.expires_at):'Sin vencimiento')+'</strong></div></div>'+
 '<details class="api-scope-details"><summary>'+k.scopes.length+' permisos</summary>'+permissionPills(k.scopes)+'</details>'+
 (k.status==='active'?'<div class="api-key-actions">'+(!env?'<details class="api-key-action"><summary>Editar permisos</summary><form method="post" action="/management-api">'+csrfField(csrf)+hidden('action','edit')+hidden('id',k.id)+keyFields(companies,k)+'<p>Los cambios de alcance se aplicarán también a quien tenga el token existente.</p>'+confirmation+'<button>Guardar cambios</button></form></details>'+mutationForm(csrf,'rotate',k,'Rotar token','El token anterior dejará de funcionar al generar el nuevo. Guarda el nuevo token antes de cerrar esta pantalla.'):'')+
 mutationForm(csrf,env?'revoke_env':'revoke',k,'Revocar',env?'Bloquea esta clave de Coolify en la base de datos sin necesidad de redesplegar. Para volver a crear acceso, genera una clave nueva.':'El token dejará de autenticar nuevas solicitudes. Esta acción no puede deshacerse.')+'</div>':!env&&k.status!=='revoked'?'<div class="api-key-actions">'+mutationForm(csrf,'revoke',k,'Revocar','Revoca definitivamente esta clave.')+'</div>':'')+'</article>';
}
function keysPage({keys=[],environment={keys:[],invalid:false},companies=[],csrf}){
 const all=[...keys.map(k=>({...k,source:'panel'})),...environment.keys],active=all.filter(k=>k.status==='active');
 const stats='<div class="api-metrics"><div><small>Claves activas</small><strong>'+active.length+'</strong></div><div><small>Gestionadas desde el panel</small><strong>'+keys.filter(k=>k.status==='active').length+'</strong></div><div><small>Revocadas o vencidas</small><strong>'+all.filter(k=>k.status!=='active').length+'</strong></div></div>';
 return stats+(environment.invalid?'<p class="api-notice">La configuración de claves de Coolify es inválida. Las claves creadas desde el panel se gestionan por separado.</p>':'')+
 '<div class="api-key-layout"><section class="card api-card"><header class="api-card-title"><h2>Claves de acceso</h2><small>'+all.length+' registros</small></header><p class="api-muted">Por seguridad no se conservan tokens en texto claro. Puedes rotar una clave si pierdes el token.</p>'+
 (all.length?all.map(k=>keyCard(k,companies,csrf)).join(''):'<div class="api-empty"><strong>No hay claves registradas</strong><p>Crea una clave y selecciona los permisos necesarios.</p></div>')+
 '</section><section class="card api-card"><h2>Nueva clave API</h2><form method="post" action="/management-api">'+csrfField(csrf)+hidden('action','create')+keyFields(companies,null)+confirmation+'<button>Generar clave</button></form></section></div>';
}
function command(e){
 const method=e.method==='GET'?'':' -X '+e.method;
 const body=e.body?" -H 'Content-Type: application/json' -d '"+JSON.stringify(e.body).replaceAll("'","'\\''")+"'":'';
 return 'curl -sS'+method+' -H "Authorization: Bearer $TOKEN"'+body+' "$BASE'+e.path.slice(prefix.length)+'"';
}
function docsPage(){
 return '<section class="card api-card"><h2>Conexión</h2><div class="api-code-line"><code>BASE=https://TU-DOMINIO'+prefix+'</code><button type="button" class="secondary" data-api-copy="BASE=https://TU-DOMINIO'+prefix+'">Copiar</button></div><p class="api-muted">Envía el token original en la cabecera <code>Authorization: Bearer TU_TOKEN</code>. Las creaciones no son idempotentes; los cambios se aplican a datos reales.</p><a class="api-outline" href="/management-api?download=openapi">Importar contrato OpenAPI en Postman</a></section>'+
 '<section class="card api-card"><header class="api-card-title"><h2>Endpoints disponibles</h2><small>'+endpoints.length+' operaciones</small></header><div class="api-endpoint-list">'+endpoints.map(e=>'<article class="api-endpoint"><div class="api-endpoint-main">'+badge(e.method,e.method==='GET'?'good':e.method==='POST'?'accent':'warn')+'<code>'+esc(e.path)+'</code><strong>'+esc(e.summary)+'</strong><small>Permiso: '+esc(e.permission)+'</small></div><div class="api-endpoint-actions"><button class="secondary" type="button" data-api-copy="'+esc(command(e))+'">Copiar cURL</button><a class="api-outline" href="/management-api?tab=test&amp;op='+encodeURIComponent(e.key)+'">Probar</a></div></article>').join('')+'</div></section>';
}
function testerPage(op){
 const e=endpoints.find(e=>e.key===op)||endpoints[0];
 return '<section class="card api-card"><h2>Explorador de solicitudes</h2><p>Introduce el token original de una clave. No se guarda en el servidor ni en el navegador. Las solicitudes de escritura afectan datos reales.</p><form id="api-tester" method="post" autocomplete="off"><label>Operación<select id="api-operation">'+endpoints.map(x=>'<option value="'+esc(x.key)+'" data-method="'+x.method+'" data-path="'+esc(x.path)+'" data-body="'+esc(x.body?JSON.stringify(x.body,null,2):'')+'"'+(x.key===e.key?' selected':'')+'>'+esc(x.method+' '+x.path.slice(prefix.length)+' · '+x.summary)+'</option>').join('')+'</select></label>'+
 '<label>Token Bearer<input id="api-test-token" type="password" autocomplete="off" spellcheck="false" required maxlength="64" placeholder="Token de 64 caracteres hexadecimales"></label>'+
 '<div class="api-request-line"><label>Método<select id="api-test-method">'+['GET','POST','PATCH'].map(m=>'<option'+(m===e.method?' selected':'')+'>'+m+'</option>').join('')+'</select></label><label>Ruta<input id="api-test-path" required value="'+esc(e.path)+'" spellcheck="false" autocomplete="off"></label></div>'+
 '<label id="api-body-label"'+(e.method==='GET'?' hidden':'')+'>Cuerpo JSON<textarea id="api-test-body" spellcheck="false" rows="9"'+(e.method==='GET'?' disabled':'')+'>'+esc(e.body?JSON.stringify(e.body,null,2):'')+'</textarea></label>'+
 '<div class="api-test-actions"><button id="api-send" type="submit">Enviar solicitud</button><button class="secondary" type="button" id="api-clear">Limpiar token y respuesta</button></div></form><noscript>Activa JavaScript para probar la API. No se envía el token por formularios HTML.</noscript></section>'+
 '<section class="card api-card"><header class="api-card-title"><h2>Respuesta</h2><span id="api-result-status" role="status">Sin solicitudes</span></header><pre id="api-result" class="api-response" tabindex="0">La respuesta aparecerá aquí.</pre><img id="api-result-image" alt="Código QR de vinculación" hidden></section>';
}
function table(head,rows){return '<div class="api-scroll"><table class="api-table"><thead><tr>'+head.map(h=>'<th scope="col">'+esc(h)+'</th>').join('')+'</tr></thead><tbody>'+rows.join('')+'</tbody></table></div>'}
function historyPage({requests=[],audits=[]}){
 const cells=values=>'<tr>'+values.map(v=>'<td>'+esc(v)+'</td>').join('')+'</tr>';
 const recent=requests.length?table(['Fecha (UTC)','Clave','Empresa destino','Método / ruta','HTTP','Duración','Solicitud'],requests.map(r=>cells([date(r.created_at),r.key_id+' · '+(r.source==='panel'?'Panel':'Coolify'),r.company_id?'#'+r.company_id:'Toda la plataforma',r.method+' '+r.route,r.status,r.duration_ms+' ms',r.request_id]))):'<div class="api-empty">Aún no hay solicitudes autenticadas.</div>';
 const audit=audits.length?table(['Fecha (UTC)','Actor','Acción','Recurso'],audits.map(a=>cells([date(a.created_at),a.actor,a.action,a.target]))):'<div class="api-empty">No se registraron cambios.</div>';
 return '<section class="card api-card"><header class="api-card-title"><h2>Solicitudes recientes</h2><a class="api-outline" href="/management-api?tab=history">Actualizar</a></header><p class="api-muted">Últimas 100 solicitudes autenticadas admitidas por el limitador; se conservan hasta 30 días y se recortan a unas 10.000 entradas. No se guardan cabeceras, tokens, cuerpos, correos de rutas ni valores de QR.</p>'+recent+'</section><section class="card api-card"><h2>Auditoría de cambios y acceso a QR</h2>'+audit+'</section>';
}
export function managementPanelView({tab='keys',notice='',...data}){
 tab=validManagementTab(tab);
 return chrome(tab,tab==='docs'?docsPage():tab==='test'?testerPage(data.op):tab==='history'?historyPage(data):keysPage(data),notice);
}
export function managementIssuedView(result){
 const k=result.key;
 return chrome('keys','<section class="card api-card api-issued"><div class="api-issued-heading">'+badge('Token generado','good')+'<h2>'+esc(k.name)+'</h2><p>Esta es la única vez que se muestra el token original. Cópialo en un gestor de secretos. No lo compartas.</p></div><label>Token de acceso<input type="password" data-api-secret id="api-issued-token" readonly autocomplete="off" spellcheck="false" value="'+esc(result.token)+'"></label><div class="api-test-actions"><button type="button" data-api-copy-secret="api-issued-token">Copiar token</button><button type="button" class="secondary" data-api-toggle-secret="api-issued-token">Mostrar</button></div><p id="api-copy-feedback" role="status"></p><div class="api-key-meta"><div><small>Identificador</small><strong>'+esc(k.id)+'</strong></div><div><small>Ámbito</small><strong>'+esc(scopeTitle(k))+'</strong></div></div>'+permissionPills(k.scopes)+'<a class="api-outline" href="/management-api">Volver a claves</a></section>');
}

import {esc,editAccountFields} from './central-accounts.js';
import {planUsage} from './plan-usage.js';
import {validDirectContact} from './wa-reactions.js';
import {recentChats} from './recent-chats.js';

const count=v=>Number.isFinite(Number(v))&&v!==null&&v!==undefined?Number(v).toLocaleString('es-UY'):'—';
const arr=v=>Array.isArray(v)?v:[];
const roleNames={owner:'Administrador',agent:'Agente',viewer:'Consulta'};
const matchNames={contains:'Contiene la frase',exact:'Coincidencia exacta',starts:'Comienza con la frase'};
const moduleNames={dashboard:'Panel general',contacts:'Contactos',tasks:'Agenda',knowledge:'Conocimientos',rules:'Automatizaciones',simulator:'Simulador IA',team:'Equipo',subscription:'Suscripción',audit:'Auditoría',data:'Datos y baja'};
const actionNames={'contacts:save':'Contacto actualizado','tasks:create':'Tarea creada','tasks:done':'Tarea completada','tasks:reopen':'Tarea reabierta','knowledge:save':'Conocimientos guardados','rules:create':'Regla creada','rules:pause':'Regla pausada','rules:enable':'Regla activada','rules:delete':'Regla eliminada','team:save':'Usuario guardado','team:edit':'Usuario actualizado','team:disable':'Usuario desactivado','simulator:test':'Prueba de IA'};
const statuses={connected:['Conectado','good'],pairing:['Pendiente de QR','warn'],starting:['Iniciando','warn'],stopped:['Detenido','neutral'],disconnected:['Reconectando','warn'],logged_out:['Sesión cerrada','warn'],error:['Error de conexión','bad'],capacity_wait:['Esperando capacidad','warn']};
const dateFormat=new Intl.DateTimeFormat('es-UY',{dateStyle:'medium',timeZone:'UTC'});
const monthFormat=new Intl.DateTimeFormat('es-UY',{month:'short',timeZone:'UTC'});
const auditFormat=new Intl.DateTimeFormat('es-UY',{dateStyle:'medium',timeStyle:'short',timeZone:'America/Montevideo'});
const link=(bot,mod)=>'/customer-workspace?'+new URLSearchParams({bot:String(bot),module:mod}).toString();
const inbox=(bot,contact='')=>'/customer-inbox?'+new URLSearchParams({bot:String(bot),...(contact?{contact}:{})}).toString();
const botLink=bot=>'/customer-bot?bot='+encodeURIComponent(bot);
const actionLink=(href,label,primary=false)=>'<a class="ws-link'+(primary?' ws-link-primary':'')+'" href="'+esc(href)+'">'+esc(label)+'</a>';
const pill=(label,tone='neutral')=>'<span class="ws-pill ws-pill--'+tone+'">'+esc(label)+'</span>';
const card=(title,content,action='')=>'<section class="card ws-card"><div class="ws-card-head"><h2>'+esc(title)+'</h2>'+action+'</div>'+content+'</section>';
const createCard=(title,content,hasDraft=false)=>'<section class="card ws-card ws-create-card"><details open data-ws-create'+(hasDraft?' data-ws-create-draft':'')+'><summary><h2>'+esc(title)+'</h2><span aria-hidden="true">＋</span></summary><div class="ws-create-body">'+content+'</div></details></section>';
const empty=(title,message)=>'<div class="ws-empty"><strong>'+esc(title)+'</strong><p>'+esc(message)+'</p></div>';
const field=(label,name,value='',type='text',extra='')=>'<label>'+esc(label)+'<input name="'+name+'" type="'+type+'" value="'+esc(value)+'" '+extra+'></label>';
const area=(label,name,value='',max=4000,rows=5,placeholder='')=>'<label>'+esc(label)+'<textarea name="'+name+'" rows="'+rows+'" maxlength="'+max+'" placeholder="'+esc(placeholder)+'">'+esc(value)+'</textarea></label>';
const select=(label,name,values,value)=>'<label>'+esc(label)+'<select name="'+name+'">'+values.map(([v,l])=>'<option value="'+esc(v)+'"'+(String(v)===String(value)?' selected':'')+'>'+esc(l)+'</option>').join('')+'</select></label>';
const dateOnly=v=>{const x=String(v||'').slice(0,10);if(!/^\d{4}-\d{2}-\d{2}$/.test(x))return '';const d=new Date(x+'T00:00:00Z');return Number.isFinite(d.getTime())?d.toISOString().slice(0,10)===x?x:'':''};
const shortDate=v=>{const x=dateOnly(v);return x?dateFormat.format(new Date(x+'T00:00:00Z')):'—'};
export function workspaceToday(now=new Date()){const p=new Intl.DateTimeFormat('en',{year:'numeric',month:'2-digit',day:'2-digit',timeZone:'America/Montevideo'}).formatToParts(now);return ['year','month','day'].map(k=>p.find(x=>x.type===k)?.value||'').join('-')}
const eventDate=v=>{const d=new Date(v);return v&&Number.isFinite(d.getTime())?'<time datetime="'+d.toISOString()+'">'+esc(auditFormat.format(d))+'</time>':'—'};
function contactName(contact,names){if(!contact)return 'Sin contacto asociado';const n=names.get(contact);if(n)return n;return contact.endsWith('@lid')?'ID WhatsApp · '+contact.split('@')[0]:contact.endsWith('@s.whatsapp.net')?'+'+contact.split('@')[0].split(':')[0]:contact}
function nameMap(contacts){return new Map(arr(contacts).filter(c=>validDirectContact(c.contact)).map(c=>[c.contact,String(c.name||'').trim()]))}
const metrics=(items)=>'<div class="ws-metrics ws-metrics--'+items.length+'">'+items.map(([label,value,tone,href,detail])=>{const tag=href?'a':'div';return '<'+tag+' class="ws-metric ws-metric--'+(tone||'neutral')+'"'+(href?' href="'+esc(href)+'"':'')+'><span>'+esc(label)+'</span><strong>'+esc(count(value))+'</strong>'+(detail?'<small>'+esc(detail)+'</small>':'')+'</'+tag+'>'}).join('')+'</div>';
const filterTools=(placeholder,filters=[])=>'<div class="ws-tools" data-ws-tools><label>Buscar<input type="search" data-ws-search placeholder="'+esc(placeholder)+'" autocomplete="off"></label>'+filters.map(([key,label,options])=>'<label>'+esc(label)+'<select data-ws-filter="'+key+'">'+options.map(([v,l])=>'<option value="'+esc(v)+'">'+esc(l)+'</option>').join('')+'</select></label>').join('')+'<button type="button" class="secondary ws-clear" data-ws-clear hidden>Limpiar</button></div>';
const results=(n)=>'<div class="ws-results" data-ws-count role="status" aria-live="polite">'+n+' resultado'+(n===1?'':'s')+'</div>';
const list=(rows,render,placeholder,filters,emptyTitle,emptyText)=>'<div data-ws-directory>'+filterTools(placeholder,filters)+results(rows.length)+'<div class="ws-list" data-ws-list>'+rows.map(render).join('')+'</div>'+(!rows.length?empty(emptyTitle,emptyText):'<div data-ws-empty hidden>'+empty('Sin coincidencias','Prueba otra búsqueda o cambia los filtros.')+'</div>')+'</div>';
const rowAttrs=(text,attrs={})=>' data-ws-row data-ws-text="'+esc(text)+'"'+Object.entries(attrs).map(([key,value])=>' data-ws-'+key+'="'+esc(value)+'"').join('');
function formFactory(csrf){
 const h='<input type="hidden" name="csrf" value="'+esc(csrf)+'">';
 return (body,action,label,{secondary=false,confirm='',className='',dirty=false}={})=>'<form method="post" class="ws-form '+className+'"'+(dirty?' data-ws-dirty':'')+(confirm?' data-ws-confirm="'+esc(confirm)+'"':'')+'>'+h+body+'<div class="ws-form-actions"><button type="submit" name="action" value="'+esc(action)+'"'+(secondary?' class="secondary"':'')+'>'+esc(label)+'</button></div></form>';
}
const hiddenId=id=>'<input type="hidden" name="id" value="'+esc(id)+'">';
const hiddenEmail=email=>'<input type="hidden" name="email" value="'+esc(email)+'">';
function taskStatus(t,today){if(t.done)return ['done','Completada','good'];const due=dateOnly(t.due);return due&&due<today?['overdue','Vencida','bad']:due===today?['today','Para hoy','warn']:['pending','Pendiente','neutral']}
function taskRow(t,{bot,names,today,edit,form,compact=false}){
 const [status,label,tone]=taskStatus(t,today),name=contactName(t.contact,names),due=shortDate(t.due);
 return '<article class="ws-list-row ws-task-row'+(t.done?' ws-task-done':'')+'"'+rowAttrs([t.title,name,t.contact,due].join(' '),{status:status+(t.done?'':' open')})+'><div class="ws-date-tile"><strong>'+esc(dateOnly(t.due).slice(-2)||'—')+'</strong><small>'+esc(dateOnly(t.due)?monthFormat.format(new Date(dateOnly(t.due)+'T00:00:00Z')):'Sin fecha')+'</small></div><div class="ws-row-main"><h3>'+esc(t.title)+'</h3><div class="ws-row-meta">'+pill(label,tone)+'<span>'+esc(due)+'</span></div>'+(t.contact?'<p>'+esc(name)+'</p>':'')+'</div><div class="ws-row-actions">'+(validDirectContact(t.contact)?actionLink(inbox(bot,t.contact),'Chat'):'')+(!compact&&edit?form(hiddenId(t.id),t.done?'reopen':'done',t.done?'Reabrir':'Completar',{secondary:!!t.done,className:'ws-inline-form'}):'')+'</div></article>';
}
function dashboard(d,ctx){
 const {bot,role,extras,today}=ctx,stats=d||{},[label,tone]=(Object.hasOwn(statuses,stats.runtime_status)?statuses[stats.runtime_status]:['Sin estado','neutral']);
 const inbound=Math.max(0,Number(stats.incoming)||0),outbound=Math.max(0,Number(stats.outgoing)||0),total=inbound+outbound,pct=total?Math.round(inbound*100/total):0;
 const hero='<section class="card ws-dashboard-hero"><div><h2>'+esc(stats.company_name||stats.name||'Mi empresa')+'</h2><p>'+esc(stats.name||'Bot')+' · Plan '+esc(stats.plan||'—')+'</p><div class="ws-row-meta">'+pill('WhatsApp: '+label,tone)+(!ctx.allowed?pill('Suscripción inactiva','bad'):'')+'</div></div><div class="ws-hero-actions">'+actionLink(inbox(bot),'Abrir conversaciones',true)+(role==='owner'?actionLink(botLink(bot),'WhatsApp e IA'):'')+'</div></section>';
 const kpis=metrics([['Contactos',stats.contacts,'violet',link(bot,'contacts')],['Mensajes recibidos',stats.incoming,'blue',inbox(bot)],['Mensajes enviados',stats.outgoing,'good',inbox(bot)],['Tareas pendientes',stats.tasks,'warn',link(bot,'tasks')]]);
 const activity=card('Mensajes registrados','<p class="ws-muted">Distribución del historial de este bot</p><div class="ws-activity-total"><strong>'+esc(count(total))+'</strong><span> mensajes</span></div>'+(total?'<div class="ws-distribution" role="img" aria-label="'+pct+' por ciento recibidos y '+(100-pct)+' por ciento enviados"><span style="width:'+pct+'%"></span><span style="width:'+(100-pct)+'%"></span></div>':'<div class="ws-distribution ws-distribution-empty"></div>')+'<div class="ws-legend"><div><i></i><span>Recibidos</span><strong>'+esc(count(inbound))+'</strong></div><div><i></i><span>Enviados</span><strong>'+esc(count(outbound))+'</strong></div></div>');
 const tasks=arr(extras.tasks).filter(t=>!t.done).slice(0,4),names=nameMap(extras.recent);
 const upcoming=card('Próximas tareas',tasks.length?'<div class="ws-list">'+tasks.map(t=>taskRow(t,{bot,names,today,compact:true})).join('')+'</div>':(Array.isArray(extras.tasks)?empty('Sin tareas pendientes','Consulta la agenda para organizar el seguimiento.'):empty('Agenda no disponible','Abre la agenda para consultar las tareas.')),actionLink(link(bot,'tasks'),'Ver agenda'));
 const recent=Array.isArray(extras.recent)?recentChats(extras.recent,bot):card('Conversaciones recientes',empty('Historial no disponible','Puedes abrir directamente las conversaciones.'),actionLink(inbox(bot),'Abrir chats'));
 return hero+kpis+'<div class="ws-dashboard-grid">'+activity+upcoming+'</div>'+recent;
}
function tasks(d,ctx){
 const rows=arr(d),{bot,extras,today,edit,form,draft}=ctx,names=nameMap(extras.contacts),open=rows.filter(t=>!t.done),late=open.filter(t=>dateOnly(t.due)&&dateOnly(t.due)<today).length,todayCount=open.filter(t=>dateOnly(t.due)===today).length;
 const kpis=metrics([['Pendientes',open.length,'blue'],['Vencidas',late,'bad'],['Para hoy',todayCount,'warn'],['Completadas',rows.length-open.length,'good']]);
 const content=list(rows,t=>taskRow(t,{bot,names,today,edit,form}),'Tarea, contacto o fecha',[['status','Estado',[['','Todos'],['open','Pendientes'],['overdue','Vencidas'],['today','Para hoy'],['done','Completadas']]]],'Aún no hay tareas',edit?'Crea una tarea para organizar tu seguimiento.':'Las tareas que cree tu equipo aparecerán aquí.');
 const directory=card('Agenda de seguimiento',content);
 const contacts=arr(extras.contacts).filter(c=>validDirectContact(c.contact));
 const create=edit?createCard('Nueva tarea',form(field('Título de la tarea','title',draft.title,'text','required maxlength="200" placeholder="Ej. Enviar propuesta"')+field('Fecha límite','due',draft.due||today,'date','required')+'<label>Contacto (opcional)<input name="contact" list="ws-task-contacts" value="'+esc(draft.contact||'')+'" maxlength="128" placeholder="Buscar contacto reciente o pegar ID"><datalist id="ws-task-contacts">'+contacts.map(c=>'<option value="'+esc(c.contact)+'" label="'+esc(contactName(c.contact,names))+'"></option>').join('')+'</datalist><small>Déjalo vacío si la tarea no está vinculada a un chat.</small></label>','create','Crear tarea'),!!draft.title||!!draft.contact):'';
 return kpis+'<div class="ws-split">'+directory+create+'</div>';
}
function knowledge(d,ctx){
 const value=String(ctx.draft.knowledge??d??''),n=value.length;
 const editor=ctx.edit?ctx.form('<label>Contenido de la base<textarea name="knowledge" rows="17" maxlength="12000" data-ws-counter="knowledge" placeholder="Describe tus servicios, horarios, políticas y preguntas frecuentes…">'+esc(value)+'</textarea></label><div class="ws-counter"><progress max="12000" value="'+Math.min(n,12000)+'" data-ws-progress="knowledge" aria-label="Capacidad de conocimientos"></progress><span data-ws-count-for="knowledge">'+count(n)+' / 12.000 caracteres</span></div>','save','Guardar conocimientos',{dirty:true}):'<div class="ws-knowledge-readonly">'+esc(value||'No hay conocimientos guardados.')+'</div>';
 const guide='<div class="ws-info-stack"><div><h3>Información útil</h3><ul><li>Productos, servicios y precios vigentes.</li><li>Horarios, ubicación y medios de contacto.</li><li>Políticas de entrega, devoluciones y reservas.</li><li>Preguntas frecuentes con respuestas concretas.</li></ul></div><div class="ws-note"><strong>Privacidad</strong><p>El contenido es privado de este bot y sirve como referencia para sus respuestas. No incluyas contraseñas ni claves de acceso.</p></div>'+(ctx.edit?'<button type="button" class="secondary" data-ws-template hidden>Añadir estructura de ejemplo</button>':'')+'</div>';
 return '<div class="ws-split ws-split-editor">'+card('Editor de conocimientos',editor)+card('Cómo organizar el contenido',guide)+'</div>';
}
function rules(d,ctx){
 const rows=arr(d),{edit,form,draft}=ctx,active=rows.filter(r=>r.enabled).length;
 const kpis=metrics([['Reglas activas',active,'good'],['Reglas pausadas',rows.length-active,'neutral']]);
 const render=r=>'<article class="ws-list-row ws-rule-row"'+rowAttrs([r.keyword,r.answer,matchNames[r.match]||r.match,r.priority].join(' '),{status:r.enabled?'active':'paused'})+'><div class="ws-row-main"><div class="ws-rule-title"><h3>'+esc(r.keyword)+'</h3>'+pill(r.enabled?'Activa':'Pausada',r.enabled?'good':'neutral')+'</div><div class="ws-row-meta"><span>'+esc(matchNames[r.match]||r.match)+'</span><span>Prioridad '+esc(r.priority)+'</span></div><p class="ws-rule-answer">'+esc(r.answer)+'</p></div>'+(edit?'<div class="ws-row-actions">'+form(hiddenId(r.id),r.enabled?'pause':'enable',r.enabled?'Pausar':'Activar',{secondary:!!r.enabled,className:'ws-inline-form'})+form(hiddenId(r.id),'delete','Eliminar',{secondary:true,confirm:'¿Eliminar esta regla de forma definitiva?',className:'ws-inline-form ws-danger-action'})+'</div>':'')+'</article>';
 const directory=card('Reglas automáticas',list(rows,render,'Frase o respuesta',[['status','Estado',[['','Todas'],['active','Activas'],['paused','Pausadas']]]],'No hay reglas','Las reglas activas se evalúan por prioridad antes de la IA.'));
 const create=edit?createCard('Crear regla',form(field('Palabra o frase','keyword',draft.keyword,'text','required maxlength="120" placeholder="Ej. horario"')+select('Tipo de coincidencia','match',Object.entries(matchNames),draft.match||'contains')+field('Prioridad','priority',draft.priority||100,'number','required min="1" max="999" step="1"')+'<small>Un número menor se evalúa primero.</small>'+area('Respuesta automática','answer',draft.answer,4000,6,'Escribe la respuesta que debe recibir el contacto…'),'create','Crear regla'),!!draft.keyword||!!draft.answer):'';
 return '<div class="ws-note ws-module-note"><strong>Orden de ejecución</strong><p>La primera regla activa que coincide responde antes de la IA. Respeta el modo humano y el límite de respuestas.</p></div>'+kpis+'<div class="ws-split">'+directory+create+'</div>';
}
function simulator(d,ctx){
 const value=d?.message||ctx.draft.message||'';
 const compose=ctx.edit?ctx.form(area('Mensaje del cliente','message',value,4000,8,'Escribe un mensaje como si fueras un cliente…'),'test','Probar respuesta',{className:'ws-simulator-form'}):'<p>El simulador no está disponible con la suscripción actual.</p>';
 const response=d?.answer?'<div class="ws-sim-thread"><div class="ws-sim-bubble ws-sim-user"><small>Cliente</small><p>'+esc(value)+'</p></div><div class="ws-sim-bubble ws-sim-bot"><small>Asistente IA</small><p>'+esc(d.answer)+'</p></div></div>':empty('Todavía no hay respuesta','Escribe un mensaje de prueba para ver qué respondería tu asistente.');
 return '<div class="ws-note ws-module-note">'+pill('Entorno de prueba','blue')+'<p>No se envía ningún mensaje a WhatsApp. Cada prueba consume una respuesta de la cuota del bot.</p></div><div class="ws-split ws-sim-layout">'+card('Mensaje de prueba',compose)+card('Vista de la conversación',response)+'</div>';
}
function team(d,ctx){
 const rows=arr(d),{edit,form,extras,draft}=ctx,active=rows.filter(u=>u.enabled&&u.role!=='owner').length,limit=extras.subscription?.user_limit;
 const kpis=metrics([['Cuentas adicionales activas',active,'blue',null,limit!=null?'Límite: '+count(limit):''],['Agentes activos',rows.filter(u=>u.enabled&&u.role==='agent').length,'good'],['Usuarios de consulta activos',rows.filter(u=>u.enabled&&u.role==='viewer').length,'violet']]);
 const render=u=>'<article class="ws-list-row ws-user-row"'+rowAttrs([u.email,roleNames[u.role]||u.role].join(' '),{status:u.enabled?'active':'disabled',role:u.role})+'><div class="ws-user-avatar" aria-hidden="true">'+esc(String(u.email||'?').slice(0,2).toUpperCase())+'</div><div class="ws-row-main"><h3>'+esc(u.email)+'</h3><div class="ws-row-meta">'+pill(roleNames[u.role]||u.role,'neutral')+pill(u.enabled?'Activo':'Desactivado',u.enabled?'good':'neutral')+'</div></div><div class="ws-row-actions">'+(u.role==='owner'?'<small>Titular protegido</small>':edit?'<details class="ws-user-edit"><summary>Editar usuario</summary>'+form(editAccountFields(u,['agent','viewer']),'edit','Guardar cambios')+'</details>'+(u.enabled?form(hiddenEmail(u.email),'disable','Desactivar',{secondary:true,confirm:'¿Desactivar este usuario? Perderá el acceso al bot.',className:'ws-inline-form'}):'<small>Reactiva desde el formulario de acceso.</small>'):'')+'</div></article>';
 const directory=card('Miembros del equipo',list(rows,render,'Correo o permiso',[['role','Rol',[['','Todos'],['owner','Administrador'],['agent','Agente'],['viewer','Consulta']]],['status','Estado',[['','Todos'],['active','Activos'],['disabled','Desactivados']]]],'No hay usuarios','Los usuarios autorizados aparecerán aquí.'));
 const create=edit?createCard('Crear o restablecer acceso',form(field('Correo electrónico','email',draft.email,'email','required maxlength="254" autocomplete="email"')+field('Contraseña nueva','password','','password','required minlength="16" maxlength="256" autocomplete="new-password"')+select('Permisos','role',[['agent','Agente — conversaciones y CRM'],['viewer','Consulta — solo lectura']],'agent')+'<small>Si el correo ya existe, se restablecerá el acceso y se cerrarán sus sesiones anteriores. No se puede modificar el titular.</small>','save','Guardar usuario'),!!draft.email):'';
 return kpis+'<div class="ws-split">'+directory+create+'</div>';
}
function subscription(d,ctx){
 const v=d||{},u=planUsage({...v,id:ctx.bot}),companyState={active:['Activa','good'],suspended:['Suspendida','bad'],cancelled:['Cancelada','bad'],pending:['Pendiente','warn'],expired:['Vencida','bad']};
 const [status,tone]=!ctx.allowed?['No autorizada o vencida','bad']:companyState[v.company_status]||[String(v.company_status||'Sin estado'),'neutral'];
 const hero='<section class="card ws-dashboard-hero ws-plan-hero"><div><span class="ws-muted">Plan contratado</span><h2>'+esc(v.plan||'—')+'</h2><div class="ws-row-meta">'+pill(status,tone)+'<span>Vencimiento: '+esc(v.expires?shortDate(v.expires):'Sin vencimiento registrado')+'</span></div></div><div class="ws-plan-capacity"><span>Usuarios adicionales incluidos</span><strong>'+esc(count(v.user_limit))+'</strong></div></section>';
 const usage='<div class="ws-usage"><div class="ws-usage-head"><strong>'+esc(u.percent)+'%</strong>'+pill(u.level==='exhausted'?'Límite alcanzado':u.level==='critical'?'Consumo crítico':u.level==='warning'?'Cerca del límite':'Consumo normal',u.level==='exhausted'?'bad':u.level==='critical'||u.level==='warning'?'warn':'good')+'</div><progress max="100" value="'+u.percent+'" aria-label="Consumo mensual del plan" class="ws-usage-progress ws-usage-'+u.level+'"></progress><div class="ws-usage-values"><div><small>Utilizadas</small><strong>'+esc(count(u.used))+'</strong></div><div><small>Disponibles</small><strong>'+esc(count(u.remaining))+'</strong></div><div><small>Límite mensual</small><strong>'+esc(count(u.limit))+'</strong></div></div><p>El contador se reinicia el primer día del mes a las 00:00 UTC.</p>'+(u.level==='exhausted'?'<div class="ws-note"><strong>Respuestas automáticas pausadas</strong><p>La atención manual sigue disponible si el bot está conectado y la suscripción activa.</p></div>':'')+'</div>';
 return hero+'<div class="ws-split ws-plan-grid">'+card('Consumo mensual',usage)+card('Gestión del plan','<div class="ws-info-stack"><div><h3>Renovación o cambio de plan</h3><p>El cobro es manual: no hay renovación automática ni débitos sin tu pago. Contacta con KNJ BOT CLOUD para renovar o actualizar la suscripción; al vencimiento sin renovación acordada, el servicio se pausa.</p><p><a href="/customer-workspace?bot='+encodeURIComponent(ctx.bot)+'&module=data">Exportar tus datos o dar de baja</a></p></div><div class="ws-note"><strong>Qué consume la cuota</strong><p>Las respuestas automáticas reservadas y las pruebas del simulador se incluyen en el consumo mensual.</p></div>'+actionLink(link(ctx.bot,'dashboard'),'Volver al panel')+'</div>')+'</div>';
}
function audit(d,ctx){
 const rows=arr(d);
 const render=a=>{const raw=String(a.action||''),module=raw.split(':')[0],label=Object.hasOwn(actionNames,raw)?actionNames[raw]:raw;return '<article class="ws-list-row ws-audit-row"'+rowAttrs([a.actor,label,raw,moduleNames[module]||module,a.created_at].join(' '),{module})+'><div class="ws-audit-dot" aria-hidden="true"></div><div class="ws-row-main"><h3>'+esc(label||'Actividad registrada')+'</h3><p>'+esc(a.actor||'—')+'</p><div class="ws-row-meta">'+pill(Object.hasOwn(moduleNames,module)?moduleNames[module]:module||'Otro')+'</div></div><div class="ws-audit-time">'+eventDate(a.created_at)+'</div></article>'};
 const options=[['','Todos'],...Array.from(new Set(rows.map(a=>String(a.action||'').split(':')[0]).filter(Boolean))).map(m=>[m,Object.hasOwn(moduleNames,m)?moduleNames[m]:m])];
 return card('Actividad reciente',list(rows,render,'Usuario o acción',[['module','Módulo',options]],'No hay actividad registrada','Los cambios realizados en el espacio de trabajo aparecerán aquí.'),'<small>Hasta 200 registros</small>');
}

function dataPanel(d,ctx){
 const v=d||{};
 const exportCard=card('Exportar tus datos','<div class="ws-info-stack"><p>Descargá un archivo JSON con contactos, agenda, conocimientos, reglas y conversaciones de este bot (sin contraseñas ni credenciales; adjuntos binarios se conservan 30 días y se descargan desde la bandeja).</p>'
  +actionLink('/customer-export?bot='+encodeURIComponent(ctx.bot),'Descargar exportación JSON')+'</div>');
 const baja=card('Dar de baja este bot','<div class="ws-info-stack"><p>La baja detiene el bot y bloquea el acceso de todo el equipo. Los datos pasan a papelera y se <strong>borran de forma permanente a los 30 días</strong>, incluidas conversaciones, adjuntos y credenciales. Exportá antes si querés conservarlos. El cobro es manual: no hay renovación automática ni débitos sin tu pago.</p>'
  +'<p>Plan actual: '+esc(v.plan||'—')+' · Vencimiento: '+esc(v.expires?shortDate(v.expires):'sin vencimiento registrado')+'</p>'
  +ctx.form(field('Escribe BAJA para confirmar','confirm','','text','required maxlength="10" autocomplete="off"'),'baja','Dar de baja ahora')
  +'<small>También podés pedir la baja o la eliminación de datos por correo a jorgitom18@gmail.com. Ver <a href="/privacidad">Política de privacidad</a> y <a href="/eliminacion-de-datos">Eliminación de datos</a>.</small></div>');
 return '<div class="ws-split">'+exportCard+baja+'</div>';
}
const views={dashboard,tasks,knowledge,rules,simulator,team,subscription,audit,data:dataPanel};
export function workspacePanel({mod,bot,role,csrf,data,edit,allowed,extras={},draft={},now}){
 if(!Object.hasOwn(views,mod))return '';
 return '<div class="workspace-suite" data-workspace-suite>'+views[mod](data,{bot,role,edit,allowed,extras,draft,today:workspaceToday(now),form:formFactory(csrf)})+'</div><script src="/assets/workspace-panels.js?v=1" defer></script>';
}

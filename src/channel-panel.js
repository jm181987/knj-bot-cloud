import {operatorInbox} from './operator-inbox.js';
import {chatExtension,extensionIcon} from './channel-extension.js';
import {widgetEditor,widgetSettings} from './widget-settings.js';
import {channelId,channelKinds} from './channel-runtime.js';
import {flowStages} from './visual-flow.js';
import {esc} from './central-accounts.js';
const H=v=>esc(v);
const labels={telegram:'Telegram',webchat:'Chat web',instagram:'Instagram',whatsapp_official:'WhatsApp oficial'};
const glyph={telegram:'✈',webchat:'▤',instagram:'◎',whatsapp_official:'W'};
const iconClass=kind=>kind==='telegram'?'tg':kind==='instagram'?'ig':kind==='whatsapp_official'?'wa':'web';
const windowLabel=t=>{if(!['instagram','whatsapp_official'].includes(t?.kind))return '';const at=Date.parse(t.last_inbound_at||'');if(!Number.isFinite(at))return ' · Sin ventana de respuesta';const left=at+24*60*60*1000-Date.now();return left>0?' · Ventana 24 h: quedan '+Math.max(1,Math.round(left/3600000))+' h':' · Fuera de la ventana de 24 h'};
const statusLabels={queued:'En cola',processing:'Procesando',sent:'Enviada',delivered:'Entregada',read:'Leída',failed:'Falló la entrega',window:'Fuera de ventana 24 h: hace falta plantilla',manual:'Atención humana',inactive:'Canal inactivo',bot_disabled:'IA pausada',quota:'Cuota agotada',gateway_disabled:'IA no configurada',skipped:'Configuración cambió',error:'Error de envío',uncertain:'Entrega no confirmada'};
const hidden=(name,value)=>'<input type="hidden" name="'+H(name)+'" value="'+H(value)+'">';
const urlFor=(path,bot,params={})=>path+'?'+new URLSearchParams({bot,...params}).toString();
const date=v=>{const d=new Date(v);return Number.isNaN(d.getTime())?'':d.toLocaleString('es',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'})};
const stateChip=active=>'<span class="channel-chip '+(active?'is-active':'')+'">'+(active?'Activo':'Pausado')+'</span>';
export function channelBotPicker(bots,path){
 return '<div class="channel-heading"><div><h1>'+(path==='/channels'?'Canales de comunicación':'Bandeja multicanal')+'</h1><p>Selecciona una instancia.</p></div></div><div class="channel-bot-grid">'+bots.filter(b=>b.local_runtime).map(b=>'<a class="card channel-bot" href="'+H(urlFor(path,b.id))+'"><strong>'+H(b.name)+'</strong><small>'+H(b.company_name)+'</small><span>Abrir →</span></a>').join('')+'</div><link rel="stylesheet" href="/assets/channel.css">';
}
const guideButton=(kind,label)=>'<button class="secondary channel-guide-trigger" type="button" data-channel-guide-open="'+kind+'" aria-haspopup="dialog" aria-controls="channel-guide-'+kind+'" aria-label="Cómo conectar '+label+'"><span aria-hidden="true">?</span> Cómo conectar</button>';
function guideDialog(kind,label,icon,steps,note,action){
 const dialogId='channel-guide-'+kind;
 return '<dialog id="'+dialogId+'" class="channel-guide" aria-labelledby="'+dialogId+'-title"><div class="channel-guide-inner"><header class="channel-guide-head"><span class="channel-icon '+kind+'" aria-hidden="true">'+icon+'</span><div><small>Guía de conexión</small><h2 id="'+dialogId+'-title">Conectar '+label+'</h2></div><button type="button" class="secondary channel-guide-close" data-channel-guide-close aria-label="Cerrar guía" autofocus>×</button></header><div class="channel-guide-content"><ol class="channel-guide-steps">'+steps.map(([title,body])=>'<li><div><strong>'+title+'</strong><p>'+body+'</p></div></li>').join('')+'</ol><aside class="channel-guide-note">'+note+'</aside></div><footer class="channel-guide-footer"><button type="button" class="secondary" data-channel-guide-close>Cerrar</button>'+action+'</footer></div></dialog>';
}
const guideFocus=(target,label)=>'<button type="button" data-channel-guide-focus="'+target+'">'+label+'</button>';
function channelGuides({id,portal,editable,telegramReady,tg,web,instagramReady,ig,csrf}){
 const waHref=H(urlFor(portal?'/customer-bot':'/runtime-admin',id)+'#runtime-connection');
 return guideDialog('wa','WhatsApp','W',[
  ['Abre la configuración de WhatsApp','Selecciona Gestionar WhatsApp e IA y busca el estado de conexión de esta instancia.'],
  ['Genera el QR','Pulsa <strong>Iniciar</strong>. Si la sesión se cerró, usa <strong>Volver a vincular · Nuevo QR</strong>. Si no aparece enseguida, actualiza el estado.'],
  ['Vincula tu teléfono','En WhatsApp abre <strong>Dispositivos vinculados → Vincular dispositivo</strong> y escanea el código QR de la pantalla.'],
  ['Comprueba la conexión','Espera a que el estado indique Conectado. Envía un mensaje de prueba desde otro número y revisa Conversaciones.']
 ],'<strong>Recuerda:</strong> no compartas el QR. Si ya figura Conectado, no necesitas volver a vincularlo.','<a class="channel-guide-primary" href="'+waHref+'">Ir a WhatsApp e IA</a>')+
 guideDialog('tg','Telegram','✈',[
  ['Crea un bot en Telegram','Abre <a href="https://t.me/BotFather" target="_blank" rel="noopener noreferrer">@BotFather</a>, envía <code>/newbot</code> y elige un nombre y un usuario terminado en <code>bot</code>.'],
  ['Obtén el token','BotFather te entregará el token del nuevo bot. Cópialo de forma privada; no lo compartas en mensajes ni capturas.'],
  ['Conecta con esta instancia','Vuelve a este panel, pega el token de BotFather y pulsa <strong>'+(tg?'Reconectar Telegram':'Conectar Telegram')+'</strong>. KNJ registra el webhook automáticamente.'],
  ['Envía un mensaje de prueba','Abre el enlace de tu bot en Telegram, pulsa Iniciar y envíale un mensaje privado. Revisa la Bandeja multicanal.']
 ],telegramReady?'<strong>Importante:</strong> utiliza un bot dedicado, sin un webhook de otra integración. Si ya existe una conexión, reconecta el mismo bot.':'<strong>Falta configuración:</strong> '+(portal?'Solicita al administrador que configure el dominio HTTPS de la plataforma y la clave de cifrado.':'En Coolify configura <code>CHANNEL_PUBLIC_BASE_URL</code> con el dominio público HTTPS (o <code>SAAS_PUBLIC_URL</code>) y conserva la clave <code>MASTER_ENCRYPTION_KEY</code>.')+' No se podrá conectar Telegram hasta completar estos requisitos.',editable&&telegramReady?guideFocus('channel-telegram-token','Introducir token'):'')+
 guideDialog('web','Chat web','▤',[
  ['Activa el canal','En la tarjeta Chat web, pulsa <strong>Activar chat web</strong>. La plataforma genera un enlace único para esta instancia.'],
  ['Copia el enlace','Utiliza <strong>Copiar enlace</strong> y compártelo con tus clientes por redes sociales, correo o mediante un enlace en tu sitio.'],
  ['Prueba como visitante','Pulsa Abrir chat web, preferiblemente en una ventana privada, y envía un mensaje de prueba. No necesitas iniciar sesión.'],
  ['Atiende la conversación','Busca el mensaje en la Bandeja multicanal. El bot puede responder con IA o un agente puede tomar el control.']
 ],'<strong>Sin token ni QR:</strong> requiere que la plataforma esté disponible mediante HTTPS. Para instalar el botón flotante, abre Personalizar e instalar widget y sigue la guía de instalación.',web?.enabled?guideFocus('channel-webchat-link','Ver enlace'):editable?guideFocus('channel-webchat-enable','Ir a activar chat web'):web?guideFocus('channel-webchat-link','Ver enlace'):'')+
 guideDialog('ig','Instagram','◎',[
  ['Usa una cuenta profesional','La cuenta de Instagram debe ser de empresa o creador. Las cuentas personales no pueden usar la API de mensajes.'],
  ['Permite el acceso a mensajes','En la app de Instagram abre <strong>Configuración → Mensajes → Herramientas conectadas</strong> y activa <strong>Permitir acceso a mensajes</strong>.'],
  ['Autoriza en Meta','Pulsa <strong>Conectar Instagram</strong> y autoriza solo esta cuenta con los permisos de mensajes. KNJ nunca pide tu contraseña de Instagram.'],
  ['Envía un mensaje de prueba','Escribe un Direct a la cuenta desde otra cuenta y revisa la Bandeja multicanal. Solo se puede responder dentro de las 24 horas posteriores al mensaje del cliente.']
 ],instagramReady?'<strong>Importante:</strong> Instagram es un canal de respuesta: no permite iniciar conversaciones en frío. Si respondes desde la app de Instagram, la IA se pausa para ese cliente.':'<strong>Falta configuración de la plataforma:</strong> el administrador debe cargar las variables META_* de la app de Meta en Coolify antes de conectar cuentas.',editable&&instagramReady?'<button type="button" data-instagram-connect="4" data-instagram-url="'+H(urlFor('/channels',id))+'" data-instagram-csrf="'+H(csrf)+'">'+(ig?'Reconectar Instagram':'Conectar Instagram')+'</button>':'<button type="button" disabled>'+(ig?'Reconectar Instagram':'Conectar Instagram')+'</button>');
}
const META_APP='2494650774402155';
const metaLink=(path,label)=>'<a class="wa-meta-link" href="https://developers.facebook.com/apps/'+META_APP+path+'" target="_blank" rel="noopener noreferrer">'+label+' ↗</a>';
function whatsappOfficialCard({id,portal,editable,form,wa}){
 const edit=editable?'':' disabled';
 const connected=wa.provider==='official'&&wa.state==='ok';
 const statusText=connected?'Conectado por API oficial'+(wa.displayPhone?' · '+wa.displayPhone:'')+(wa.verifiedName?' ('+wa.verifiedName+')':'')
  :wa.provider==='official'?'API oficial elegida, falta completar la conexión'
  :wa.phoneNumberId?'Usando Baileys (QR). La API oficial está guardada y lista para activar':'Usando Baileys (QR), como siempre';
 const missing=(wa.missing||[]).length&&wa.provider==='official'?'<p class="wa-missing">Falta: '+H(wa.missing.join(', '))+'.</p>':'';
 const lastError=wa.lastError&&wa.state==='error'?'<p class="wa-missing">Último error: '+H(wa.lastError)+(wa.lastErrorAt?' ('+H(date(wa.lastErrorAt))+')':'')+'</p>':'';
 const copyRow=(label,inputId,value)=>'<div class="wa-copy"><label for="'+inputId+'">'+label+'</label><div class="wa-copy-row"><input id="'+inputId+'" readonly value="'+H(value)+'"><button type="button" class="secondary wa-copy-btn" data-copy-target="'+inputId+'">Copiar</button></div></div>';
 const step3=wa.webhookUrl
  ?'<p>En Meta abrí WhatsApp → Configuración → Webhook, pegá estos dos datos y suscribí el campo <code>messages</code>.</p>'
   +copyRow('URL de webhook','wa-webhook-url',wa.webhookUrl)
   +copyRow('Verify token','wa-verify-token',wa.verifyToken||'')
   +metaLink('/whatsapp-business/wa-settings/','Abrir la configuración de WhatsApp en Meta')
  :'<p>Cuando conectes en el paso 2, acá aparecen la URL y el código para pegar en Meta, con botón Copiar. No tenés que buscarlos en ningún lado.</p>';
 const signature=wa.phoneNumberId?(wa.signatureVerified
  ?'<p class="wa-ok">Firma del webhook verificada con el app secret. ✓</p>'
  :'<p class="wa-warn">Todavía sin app secret: el webhook funciona, pero conviene agregarlo en «Opciones avanzadas» para verificar que los mensajes vienen de Meta. Está en Meta → tu app → Configuración → Básica.</p>'):'';
 return '<article class="card channel-card wa-card"><header><span class="channel-icon wa">W</span><div><h2>WhatsApp</h2><small>Baileys (QR) o API oficial de Meta, a elección del cliente</small></div>'+stateChip(connected)+'</header>'
 +'<p class="wa-status'+(connected?' is-ok':'')+'">'+H(statusText)+'</p>'+missing+lastError
 +'<p><a href="'+H(urlFor(portal?'/customer-bot':'/runtime-admin',id))+'">Gestionar WhatsApp e IA (QR Baileys) →</a></p>'
 +form('whatsapp-official-save',
  '<fieldset class="wa-provider"><legend>¿Cómo se conecta este bot?</legend>'
  +'<label class="wa-choice"><input type="radio" name="provider" value="baileys"'+(wa.provider!=='official'?' checked':'')+edit+'><span><strong>Baileys (QR)</strong><small>El de siempre: escaneás el QR con el teléfono.</small></span></label>'
  +'<label class="wa-choice"><input type="radio" name="provider" value="official"'+(wa.provider==='official'?' checked':'')+edit+'><span><strong>API oficial de Meta</strong><small>Sin QR. Meta cobra por conversación al cliente.</small></span></label></fieldset>'
  +'<ol class="wa-steps">'
  +'<li><h3>En Meta</h3><p>Abrí la configuración de la API y copiá el <strong>token</strong> y el <strong>ID del número</strong> que aparecen junto a tu número.</p>'
  +metaLink('/whatsapp-business/wa-dev-console/','Abrir «Configuración de la API» en Meta')+'</li>'
  +'<li><h3>Pegá acá</h3>'
  +'<label class="wa-field">Pegá todo junto (opcional)<textarea name="paste_all" rows="3" maxlength="20000" placeholder="Pegá el texto completo de la pantalla de Meta y KNJ reconoce token e IDs solo"'+edit+'></textarea></label>'
  +'<p class="wa-or">…o pegá solo estos dos datos:</p>'
  +'<label class="wa-field">ID del número<input name="phone_number_id" inputmode="numeric" autocomplete="off" maxlength="25" value="'+H(wa.phoneNumberId||'')+'" placeholder="El número largo junto a tu número en Meta"'+edit+'></label>'
  +'<label class="wa-field">Token de Meta<input name="access_token" type="password" autocomplete="off" maxlength="1024" placeholder="'+(wa.configured||wa.phoneNumberId?'Ya guardado: dejalo vacío para conservarlo':'Pegá el token')+'"'+edit+'></label>'
  +'<details class="wa-advanced"><summary>Opciones avanzadas (casi nunca hacen falta)</summary>'
  +'<label class="wa-field">Cuenta de WhatsApp Business (WABA)<input name="waba_id" inputmode="numeric" autocomplete="off" maxlength="25" value="'+H(wa.wabaId||'')+'" placeholder="Vacío: KNJ la detecta desde el token"'+edit+'></label>'
  +(wa.wabaDetected?'<p class="wa-ok">Detectada automáticamente desde tu token. ✓</p>':'')
  +'<label class="wa-field">App secret (recomendado)<input name="app_secret" type="password" autocomplete="off" maxlength="256" placeholder="'+(wa.signatureVerified?'Ya guardado: dejalo vacío para conservarlo':'Meta → tu app → Configuración → Básica')+'"'+edit+'></label>'
  +metaLink('/settings/basic/','Abrir Configuración → Básica en Meta')
  +'<label class="wa-field">Plantilla para fuera de las 24 h<input name="template_name" autocomplete="off" maxlength="512" value="'+H(wa.templateName||'')+'" placeholder="aviso_knj"'+edit+'></label>'
  +'<label class="wa-field">Idioma de la plantilla<input name="template_lang" autocomplete="off" maxlength="8" value="'+H(wa.templateLang||'es')+'" placeholder="es"'+edit+'></label>'
  +'</details>'
  +'<button class="wa-connect"'+edit+'>Conectar y probar</button>'
  +'<small>Un solo toque: KNJ prueba contra Meta y guarda solo si Meta acepta. El token se guarda cifrado y nunca se muestra.</small></li>'
  +'<li><h3>Copiá esto en Meta</h3>'+step3+signature+'</li>'
  +'</ol>')
 +'<div class="wa-step4"><h3><span class="wa-step-num">4</span> Probá</h3><p>Escribile al número desde otro celular: la respuesta tiene que llegar y la conversación aparecer en la bandeja multicanal.</p>'
 +(wa.phoneNumberId?'<div class="wa-actions">'+form('whatsapp-official-test','<button class="secondary"'+edit+'>Probar conexión de nuevo</button>')
   +form('whatsapp-official-disconnect','<button class="secondary"'+edit+'>Desconectar API oficial</button>')+'</div>':'')
 +'</div>'
 +'<small>Fuera de la ventana de 24 h Meta solo acepta plantillas aprobadas. Sin grupos y el número no se comparte con la app de WhatsApp.</small>'
 +guideButton('wa','WhatsApp')+'</article>';
}

export function channelSettingsView({bot,rows,csrf,editable,telegramReady,instagramReady=false,origin,portal,notice='',error=false,extensionPassword=null,whatsappOfficial=null}){
 const web=rows.find(x=>x.kind==='webchat'),tg=rows.find(x=>x.kind==='telegram'),ig=rows.find(x=>x.kind==='instagram'),id=String(bot.bot_id||bot.id),form=(action,content,actionUrl)=>'<form method="post"'+(actionUrl?' action="'+H(actionUrl)+'"':'')+'>'+hidden('csrf',csrf)+hidden('action',action)+content+'</form>';
 const edit=editable?'':' disabled',link=web?'/chat-web/'+web.public_key:'';
 return '<div class="channel-heading"><div><small>'+H(bot.company_name||'')+' / '+H(bot.name)+' · Bot n.º '+H(id)+'</small><h1>Canales de comunicación</h1><p>Conecta los canales de atención de este bot.</p></div><a class="settings-primary" href="'+H(urlFor('/channel-inbox',id))+'">Abrir bandeja multicanal</a></div>'+(notice?'<p class="'+(error?'error':'setting-notice')+'" role="status">'+H(notice)+'</p>':'')+
 '<section class="channel-card-grid">'+whatsappOfficialCard({id,portal,editable,form,wa:whatsappOfficial||{}})+
 '<article class="card channel-card"><header><span class="channel-icon tg">✈</span><div><h2>Telegram</h2><small>Bot de Telegram privado</small></div>'+stateChip(tg?.enabled)+'</header>'+(tg?.username?'<p>Cuenta: <a href="https://t.me/'+H(tg.username)+'" target="_blank" rel="noopener noreferrer">@'+H(tg.username)+'</a></p>':'<p>Conecta un bot dedicado creado en BotFather.</p>')+
 (!telegramReady?'<p class="error">Configura el dominio HTTPS público en CHANNEL_PUBLIC_BASE_URL y la clave MASTER_ENCRYPTION_KEY.</p>':'')+
 form('telegram-connect','<label>Token de BotFather<input id="channel-telegram-token" name="token" type="password" autocomplete="off" required maxlength="180" placeholder="Token del bot de Telegram"'+edit+(!telegramReady?' disabled':'')+'></label><button'+edit+(!telegramReady?' disabled':'')+'>'+(tg?'Reconectar Telegram':'Conectar Telegram')+'</button>')+
 (tg?.enabled?form('telegram-pause','<button class="secondary"'+edit+'>Pausar Telegram</button>'):'')+
 '<small>No compartas el token. Debe ser un bot dedicado que no esté conectado a otra integración.</small>'+guideButton('tg','Telegram')+'</article>'+
 '<article class="card channel-card"><header><span class="channel-icon ig">◎</span><div><h2>Instagram</h2><small>Direct de cuenta profesional</small></div>'+stateChip(ig?.enabled)+'</header>'+(ig?.username?'<p>Cuenta: <a href="https://www.instagram.com/'+H(ig.username)+'" target="_blank" rel="noopener noreferrer">@'+H(ig.username)+'</a></p>':ig?.provider_id?'<p>Cuenta de Instagram conectada.</p>':'<p>Conecta la cuenta profesional del negocio para atender Direct con IA y agentes.</p>')+
 (!instagramReady?'<p class="error">Falta la configuración META_* de la app de Meta en la plataforma.</p>':'')+
 (ig?.token_expires_at?'<p><small>Conexión válida hasta '+H(date(ig.token_expires_at))+'.</small></p>':'')+
 '<button type="button" id="channel-instagram-connect" data-instagram-connect="4" data-instagram-url="'+H(urlFor('/channels',id))+'" data-instagram-csrf="'+H(csrf)+'"'+edit+(!instagramReady?' disabled':'')+'>'+(ig?.provider_id?'Reconectar Instagram':'Conectar Instagram')+'</button>'+(!editable?'<p class="error">Tu suscripción o rol no permite conectar canales en este bot. Revisa el plan o pide acceso de propietario.</p>':'')+
 (ig?.enabled?form('instagram-pause','<button class="secondary"'+edit+'>Pausar Instagram</button>'):ig?.provider_id?form('instagram-enable','<button class="secondary"'+edit+(!instagramReady?' disabled':'')+'>Reactivar Instagram</button>'):'')+
 (ig?.provider_id?form('instagram-disconnect','<button class="secondary"'+edit+'>Desconectar Instagram</button>'):'')+
 '<small>Solo responde dentro de las 24 horas posteriores al mensaje del cliente; no inicia conversaciones en frío.</small>'+guideButton('ig','Instagram')+'</article>'+
 '<article class="card channel-card"><header><span class="channel-icon web">▤</span><div><h2>Chat web</h2><small>Enlace público para tus clientes</small></div>'+stateChip(web?.enabled)+'</header><p>Comparte el enlace para recibir mensajes directamente desde el navegador.</p>'+
 (web?'<label>Enlace del chat<input id="channel-webchat-link" readonly value="'+H(origin?origin+link:link)+'" aria-label="Enlace del chat web"></label><a href="'+H(link)+'" target="_blank" rel="noopener noreferrer">Abrir chat web →</a><button type="button" class="secondary" data-copy-chat="'+H(link)+'">Copiar enlace</button>':'')+
 (web?.enabled?form('webchat-pause','<button class="secondary"'+edit+'>Pausar chat web</button>'):form('webchat-enable','<button id="channel-webchat-enable"'+edit+'>Activar chat web</button>'))+
 (web?'<button type="button" class="secondary" data-channel-guide-open="widget" aria-controls="channel-guide-widget" aria-haspopup="dialog">Personalizar e instalar widget</button>':'<p>Activa el chat web para configurar el widget de tu sitio.</p>')+'<small>No necesita credenciales de un proveedor. Utiliza el dominio HTTPS de la plataforma.</small>'+guideButton('web','Chat web')+'</article></section>'+
 (editable?(origin?
 '<section class="card channel-note"><h2>Atención desde el navegador</h2><p>Responde a WhatsApp, Telegram, Instagram y chat web desde el panel lateral. Esta extensión y su contraseña son del bot <strong>'+H(bot.name)+' · n.º '+H(id)+'</strong>: descarga la extensión de este mismo bot.</p><a class="settings-primary" download href="'+H(urlFor('/channels',id,{extension:'1'}))+'">Descargar extensión multicanal</a>'+
 '<h3>Contraseña de acceso a la extensión</h3><p>'+(extensionPassword?.configured?'Hay una contraseña de acceso definida para este bot. En la extensión se entra solo con esa contraseña, sin usuario ni correo.':'Todavía no hay contraseña de acceso para este bot. Defínela aquí y en la extensión se entrará solo con esa contraseña, sin usuario ni correo.')+'</p><p><small>Es una clave compartida del equipo de este bot: quien la tenga puede atender su bandeja desde la extensión. Mínimo 12 caracteres, sin contar espacios al principio ni al final: esos espacios se ignoran al guardar y al entrar. Al cambiarla o desactivarla se cierran las sesiones de extensión que entraron con ella.</small></p>'+
 form('extension-password-save','<label>'+(extensionPassword?.configured?'Nueva contraseña de acceso':'Contraseña de acceso')+'<input name="extension_password" type="password" autocomplete="new-password" required minlength="12" maxlength="256" placeholder="Mínimo 12 caracteres"></label><button>'+(extensionPassword?.configured?'Cambiar contraseña':'Definir contraseña')+'</button>')+
 (extensionPassword?.configured?form('extension-password-disable','<button class="secondary">Desactivar contraseña de acceso</button>'):'')+
 '<details><summary>Cómo atender desde Chrome o Edge</summary><ol><li>Descarga el ZIP y descomprímelo en una carpeta propia para este bot.</li><li>Abre <code>chrome://extensions</code> o <code>edge://extensions</code> y activa el modo de desarrollador.</li><li>Elige Cargar descomprimida y selecciona la carpeta que contiene manifest.json.</li><li>Pulsa el icono de la extensión e ingresa solo con la contraseña de acceso de este bot, sin usuario ni correo y sin abrir el portal. La sesión queda guardada en la extensión hasta que cierres sesión o venza.</li></ol><p>Fija el icono para ver los mensajes sin leer con el panel cerrado. Si cambias el logo del chat, descarga y recarga la extensión. Conserva la carpeta. El ZIP no contiene contraseñas ni sesiones; la contraseña de acceso nunca se guarda en la extensión.</p></details></section>':
 '<small>Configura CHANNEL_PUBLIC_BASE_URL con el dominio HTTPS para descargar la extensión.</small>'):'')+
 widgetEditor(web,origin,editable,csrf)+channelGuides({id,portal,editable,telegramReady,tg,web,instagramReady,ig,csrf})+'<section class="card channel-note"><h2>Un asistente, cuatro canales</h2><p>Los mensajes de texto de Telegram, Instagram y chat web utilizan el prompt, conocimiento, reglas y flujos visuales de este bot, con la misma cuota de respuestas automáticas. Las conversaciones y contactos permanecen separados por canal. Los archivos y mensajes multimedia no se procesan en estos canales todavía; en Instagram quedan visibles en la bandeja para atención humana.</p></section><script src="/assets/channel-ui.js?v=wa-simple1" defer></script><link rel="stylesheet" href="/assets/channel.css?v=wa-simple1">';
}
function threadName(t){return t?.name||labels[t?.kind]||'Contacto'}
function threadItem(t,bot,filter,key){return '<a class="channel-thread '+(String(t.id)===key?'is-selected':'')+'" href="'+H(urlFor('/channel-inbox',bot,{kind:filter,thread:String(t.id)}))+'"><span class="channel-icon '+iconClass(t.kind)+'">'+glyph[t.kind]+'</span><span class="channel-thread-main"><strong>'+H(threadName(t))+'</strong><small>'+H(labels[t.kind])+' · '+H(t.body||'')+'</small></span><time>'+H(date(t.created_at))+'</time></a>'}
function messageItem(m){return '<article class="channel-message '+(m.direction==='out'?'out':'in')+'"><p>'+H(m.body)+'</p><small>'+H(date(m.created_at))+(m.direction==='in'?' · '+H(statusLabels[m.status]||m.status):m.source==='manual'?' · Agente':' · '+H(m.source==='flow'?'Flujo':m.source==='rule'?'Regla':'IA'))+'</small></article>'}
export function channelInboxView({bot,threads,thread,messages,filter,role,allowed,csrf,portal,notice='',error=false}){
 const id=String(bot.bot_id||bot.id),selected=String(thread?.id||''),write=allowed&&['owner','agent'].includes(role),enabled=thread?.enabled&&thread?.allowed,base=urlFor('/channel-inbox',id,{kind:filter,...(selected?{thread:selected}:{})});
 const form=(action,inner)=>'<form method="post" action="'+H(base)+'">'+hidden('csrf',csrf)+hidden('action',action)+inner+'</form>';
 return '<div class="channel-heading"><div><small>'+H(bot.company_name||'')+' / '+H(bot.name)+'</small><h1>Bandeja multicanal</h1><p>Atiende todas las conversaciones de WhatsApp oficial, Telegram, Instagram y chat web.</p></div><div class="channel-links"><a class="secondary" href="'+H(urlFor(portal?'/customer-inbox':'/runtime-conversations',id))+'">WhatsApp</a>'+(role==='owner'?'<a class="settings-primary" href="'+H(urlFor('/channels',id))+'">Gestionar canales</a>':'')+'</div></div>'+(notice?'<p class="'+(error?'error':'setting-notice')+'" role="status">'+H(notice)+'</p>':'')+
 '<div class="channel-inbox" id="channel-inbox" data-poll="'+H(base)+'"><aside class="channel-list"><nav class="channel-filters" aria-label="Filtrar canal">'+[['all','Todos'],['whatsapp_official','WhatsApp oficial'],['telegram','Telegram'],['instagram','Instagram'],['webchat','Chat web']].map(([v,n])=>'<a '+(filter===v?'aria-current="page"':'')+' href="'+H(urlFor('/channel-inbox',id,{kind:v}))+'">'+n+'</a>').join('')+'</nav><div id="channel-threads">'+(threads.map(t=>threadItem(t,id,filter,selected)).join('')||'<p class="channel-empty">Aún no hay conversaciones en este canal.</p>')+'</div></aside>'+
 '<section class="channel-thread-panel">'+(thread?'<header class="channel-chat-header"><div class="channel-person"><span class="channel-icon '+iconClass(thread.kind)+'">'+glyph[thread.kind]+'</span><div><h2>'+H(threadName(thread))+'</h2><small>'+H(labels[thread.kind])+' · '+(thread.manual?'Atención humana':'Automático')+H(windowLabel(thread))+'</small></div></div><div class="channel-chat-actions">'+(write&&portal?'<a href="/customer-workspace?module=tasks&agenda=1&bot='+encodeURIComponent(id)+'&who='+encodeURIComponent(thread.kind+':'+selected)+'">Agendar</a>':'')+(write?form(thread.manual?'auto':'manual','<button class="secondary">'+(thread.manual?'Volver a IA':'Activar modo humano')+'</button>'):'')+(write?form('stage','<label class="channel-sr" for="channel-stage">Etapa comercial</label><select name="stage" id="channel-stage">'+flowStages.map(s=>'<option'+(s===thread.stage?' selected':'')+'>'+s+'</option>').join('')+'</select><button class="secondary">Guardar etapa</button>'):'')+'</div></header><div class="channel-log" id="channel-log" role="log" aria-live="polite">'+messages.map(messageItem).join('')+'</div>'+(write&&enabled?form('send','<div class="channel-compose"><label class="channel-sr" for="channel-message">Mensaje</label><textarea name="body" id="channel-message" required maxlength="4000" rows="1" placeholder="Escribe una respuesta…"></textarea><button>Enviar</button></div><small class="channel-compose-hint">Al responder manualmente se pausa la IA para este contacto.</small>')+(write&&enabled&&thread.kind==='whatsapp_official'?form('send-template','<div class="channel-compose"><input name="template_name" required maxlength="512" placeholder="Plantilla aprobada (ej. aviso_knj)" aria-label="Nombre de plantilla"><input name="template_lang" maxlength="8" value="es" aria-label="Idioma de plantilla"><input name="template_params" maxlength="2000" placeholder="Variables separadas por |" aria-label="Variables de plantilla"><button>Enviar plantilla</button></div><small class="channel-compose-hint">Para fuera de la ventana de 24 h. Meta cobra por conversación.</small>')+form('send-media','<div class="channel-compose"><select name="media_type" aria-label="Tipo de adjunto"><option value="image">Imagen</option><option value="audio">Audio</option><option value="document">Documento</option><option value="video">Video</option></select><input name="media_link" required maxlength="2048" placeholder="Enlace HTTPS público del adjunto" aria-label="Enlace del adjunto"><input name="media_caption" maxlength="1024" placeholder="Texto opcional" aria-label="Texto del adjunto"><button>Enviar adjunto</button></div>'):''):'<p class="channel-empty">Solo lectura o canal inactivo.</p>'):'<div class="channel-inbox-empty"><span class="channel-icon web">▤</span><h2>Selecciona una conversación</h2><p>Los mensajes recibidos se mostrarán aquí.</p></div>')+'</section></div><link rel="stylesheet" href="/assets/channel.css"><script src="/assets/channel-ui.js" defer></script>';
}

export async function channelPanelRequest({req,res,path,bot,multibot,brandAsset,role,allowed,portal,csrf,actor,runtime,extensionPassword=null,readForm,html,page,redirect,passwordAccess=false}){
 if(!runtime){html(res,503,page('Canales','Módulo temporalmente no disponible.'));return true}
 const id=String(bot.bot_id||bot.id),q=new URL(req.url,'http://localhost').searchParams;
 const editable=allowed&&role==='owner';
 if(path==='/channels'){
  if(role!=='owner'){html(res,403,page('Acceso','Acceso restringido.'));return true}
  if(req.method==='GET'&&q.get('extension')==='1'){
   const web=editable&&(await runtime.settings(id)).find(row=>row.kind==='webchat');
   if(!editable||!runtime.origin){
    html(res,403,page('Canales','Comprueba el acceso y configura el dominio HTTPS para descargar la extensión.'));return true
   }
   const zip=chatExtension(runtime.origin,id,bot.name,await extensionIcon(web||{},brandAsset));
   res.writeHead(200,{'Content-Type':'application/zip','Content-Disposition':'attachment; filename="knj-atencion-'+encodeURIComponent(id)+'.zip"','Content-Length':zip.length,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
   res.end(zip);return true
  }
  let notice='',code=200,action='';
  if(req.method==='POST'){
   try{
    const form=await readForm(req);
    action=String(form.get('action')||'');
    if(!editable||form.get('csrf')!==csrf||req.headers['sec-fetch-site']==='cross-site'){html(res,403,page('Acceso','Solicitud no autorizada.'));return true}
    switch(action){
     case 'widget-save':await runtime.saveWidget(id,widgetSettings(form),actor);redirect(res,urlFor(path,id,{saved:'1'})+'#widget');return true;
     case 'webchat-enable':await runtime.enableWeb(id,actor);break;
     case 'webchat-pause':await runtime.pause(id,'webchat',actor);break;
     case 'telegram-connect':await runtime.connectTelegram(id,form.get('token'),actor);break;
     case 'telegram-pause':await runtime.pause(id,'telegram',actor);break;
     case 'instagram-connect':{console.log('Instagram connect requested for bot',id);const url=runtime.instagramConnectUrl(id,actor);if(form.get('ajax')==='1'){res.writeHead(200,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify({url}));return true}redirect(res,url);return true}
     case 'instagram-pause':await runtime.pause(id,'instagram',actor);break;
     case 'instagram-enable':await runtime.enableInstagram(id,actor);break;
     case 'instagram-disconnect':await runtime.disconnectInstagram(id,actor);break;
     case 'whatsapp-official-save':await runtime.saveWhatsappOfficial(id,{provider:form.get('provider'),pasteAll:form.get('paste_all'),phoneNumberId:form.get('phone_number_id'),wabaId:form.get('waba_id'),accessToken:form.get('access_token'),appSecret:form.get('app_secret'),templateName:form.get('template_name'),templateLang:form.get('template_lang')},actor);redirect(res,urlFor(path,id,{saved:'whatsapp-official'}));return true;
     case 'whatsapp-official-test':await runtime.testWhatsappOfficial(id);redirect(res,urlFor(path,id,{saved:'whatsapp-official-test'}));return true;
     case 'whatsapp-official-disconnect':await runtime.disconnectWhatsappOfficial(id,actor);redirect(res,urlFor(path,id,{saved:'whatsapp-official-disconnect'}));return true;
     case 'extension-password-save':if(!extensionPassword)throw Error('invalid');await extensionPassword.set(id,form.get('extension_password'),actor);redirect(res,urlFor(path,id,{saved:'extension-password'}));return true;
     case 'extension-password-disable':if(!extensionPassword)throw Error('invalid');await extensionPassword.disable(id,actor);redirect(res,urlFor(path,id,{saved:'extension-password-off'}));return true;
     default:throw Error('invalid');
    }
    redirect(res,urlFor(path,id,{saved:'1'}));return true;
   }catch(e){code=400;if(String(e?.code||'').startsWith('CHANNEL_'))notice=e.message;else{console.error('Channel settings save failed:',action,e?.code||e?.name||'unknown');notice=action.startsWith('extension-password-')?'No se pudo guardar la contraseña de acceso a la extensión. Inténtalo de nuevo; si sigue fallando, revisa el registro del servidor.':'No se pudo guardar el canal.'}}
  }else if(req.method!=='GET'){html(res,405,page('Canales','Método no permitido.'));return true}
  html(res,code,page('Canales de comunicación',channelSettingsView({bot,rows:await runtime.settings(id),csrf,editable,telegramReady:runtime.telegramReady(),instagramReady:runtime.instagramReady?.()===true,origin:runtime.origin,portal,whatsappOfficial:runtime.whatsappOfficialView?await runtime.whatsappOfficialView(id).catch(()=>null):null,notice:notice||(q.get('saved')==='instagram'?'Instagram conectado. Envía un Direct de prueba y revisa la bandeja.':q.get('instagram_error')==='1'?'No se pudo conectar Instagram. Verifica la cuenta profesional, los permisos aceptados y vuelve a intentarlo.':q.get('saved')==='whatsapp-official'?'✅ Conectado y probado contra Meta. Ahora hacé el paso 3: copiá la URL de webhook y el verify token en Meta y suscribí el campo messages.':q.get('saved')==='whatsapp-official-test'?'✅ Conexión con Meta OK.':q.get('saved')==='whatsapp-official-disconnect'?'API oficial desconectada y credencial borrada. El bot volvió a Baileys.':q.get('saved')==='1'?'Canal actualizado.':q.get('saved')==='extension-password'?'Contraseña de acceso a la extensión guardada. Las sesiones anteriores con contraseña se cerraron.':q.get('saved')==='extension-password-off'?'Contraseña de acceso desactivada. Las sesiones con contraseña se cerraron.':''),error:code!==200||q.get('instagram_error')==='1',extensionPassword:extensionPassword?await extensionPassword.status(id).catch(()=>null):null})));return true;
 }
 if(!['owner','agent','viewer'].includes(role)){html(res,403,page('Acceso','Acceso restringido.'));return true}
 if(['1','2'].includes(q.get('operator')))return operatorInbox({req,res,multibot,bot:id,role,allowed,actor,csrf,runtime,readForm,q,passwordAccess});
 const filter=channelKinds.includes(q.get('kind'))?q.get('kind'):'all',selected=q.get('thread')||'';
 if(selected&&!channelId(selected)){html(res,400,page('Conversaciones','Conversación inválida.'));return true}
 let thread=null;if(selected){try{thread=await runtime.thread(id,selected)}catch{html(res,404,page('Conversaciones','Conversación no disponible.'));return true}}
 let code=200,notice='';
 if(req.method==='POST'){
  if(!thread||!allowed||!['owner','agent'].includes(role)||req.headers['sec-fetch-site']==='cross-site'){html(res,403,page('Acceso','Solicitud no autorizada.'));return true}
  try{
   const f=await readForm(req);if(f.get('csrf')!==csrf){html(res,403,page('Acceso','Sesión inválida.'));return true}
   switch(f.get('action')){
    case 'send':await runtime.send(id,selected,f.get('body'),actor);break;
    case 'send-template':await runtime.sendWhatsappTemplate(id,selected,{name:f.get('template_name'),lang:f.get('template_lang')||'es',params:String(f.get('template_params')||'').split('|').map(v=>v.trim()).filter(Boolean)},actor);break;
    case 'send-media':await runtime.sendWhatsappMedia(id,selected,{type:f.get('media_type'),link:f.get('media_link'),caption:f.get('media_caption')||''},actor);break;
    case 'manual':await runtime.mode(id,selected,true,actor);break;
    case 'auto':await runtime.mode(id,selected,false,actor);break;
    case 'stage':await runtime.stage(id,selected,f.get('stage'),actor);break;
    default:throw Error('invalid');
   }
   redirect(res,urlFor(path,id,{kind:filter,thread:selected,saved:'1'}));return true;
  }catch(e){code=400;notice=String(e?.code||'').startsWith('CHANNEL_')?e.message:'No se pudo completar la operación.'}
 }else if(req.method!=='GET'){html(res,405,page('Conversaciones','Método no permitido.'));return true}
 const threads=await runtime.threads(id,filter),messages=thread?await runtime.history(id,selected):[];
 if(q.get('data')==='1'&&req.method==='GET'){
  res.writeHead(200,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
  // No provider chat IDs, session hashes, credentials or other tenant information in the payload.
  res.end(JSON.stringify({threads:threads.map(t=>({id:t.id,kind:t.kind,name:t.name,body:t.body,created_at:t.created_at})),messages}));return true;
 }
 html(res,code,page('Bandeja multicanal',channelInboxView({bot,threads,thread,messages,filter,role,allowed,csrf,portal,notice:notice||(q.get('saved')==='1'?'Cambios guardados.':''),error:code!==200})));return true;
}

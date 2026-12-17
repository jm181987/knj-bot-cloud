import {esc} from './central-accounts.js';

function invalid(message){throw Object.assign(Error(message),{code:'CHANNEL_WIDGET'})}
export function widgetSettings(form){
 const field=(name,max)=>{
  const value=String(form.get(name)||'').trim();
  if(value.length>max||value.includes('\0'))invalid('Revisa la longitud de los campos del widget.');
  return value;
 };
 const enabled=form.get('widget_enabled')==='yes';
 const color=field('color',7),position=field('position',5),logo=field('logo',26000);
 if(!/^#[a-f0-9]{6}$/i.test(color)||!['left','right'].includes(position))invalid('Color o posición no válidos.');
 if(logo&&!/^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]*={0,2}$/.test(logo))invalid('Logo no válido. Vuelve a seleccionar una imagen.');
 const sites=[...new Set(field('sites',3000).split(/[\s,]+/).filter(Boolean).map(raw=>{
  if(!/^(?:https:\/\/)?[a-z0-9.-]+\/?$/i.test(raw))invalid('Usa dominios HTTPS sin rutas, puertos ni comodines.');
  const host=raw.replace(/^https:\/\//i,'').replace(/\/$/,'').toLowerCase();
  if(host.length>253||!host.includes('.')||!host.split('.').every(p=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(p))||!/[a-z]$/i.test(host))invalid('Revisa los dominios autorizados.');
  return 'https://'+host;
 }))];
 if(sites.length>10||enabled&&!sites.length)invalid('Añade entre 1 y 10 dominios para activar el widget.');
 return {enabled,sites,color,position,logo,title:field('title',60)||'Atención al cliente',welcome:field('welcome',240)||'¡Hola! ¿En qué podemos ayudarte?'};
}

export function widgetEditor(web,origin,editable,csrf){
 if(!web)return '<p>Activa el chat web para configurar el widget de tu sitio.</p>';
 const w=web.widget||{},active=web.enabled&&w.enabled,disabled=editable?'':' disabled';
 const code=origin&&web.widget_key?'<script async src="'+origin+'/widget.js" data-chat="'+web.widget_key+'"></script>':'';
 return `<button type="button" class="secondary" data-channel-guide-open="widget" aria-controls="channel-guide-widget" aria-haspopup="dialog">Personalizar e instalar widget</button>
 <dialog id="channel-guide-widget" class="channel-guide widget-editor" aria-labelledby="widget-title">
 <div class="channel-guide-inner">
 <header class="channel-guide-head"><div><small>Chat web · ${active?'Widget activo':'Widget inactivo'}</small><h2 id="widget-title">Widget para tu sitio</h2></div>
 <button type="button" class="secondary channel-guide-close" data-channel-guide-close aria-label="Cerrar" autofocus>×</button></header>
 <div class="channel-guide-content">
 <form method="post" id="widget-settings"><input type="hidden" name="csrf" value="${esc(csrf)}"><input type="hidden" name="action" value="widget-save">
 <div class="widget-grid"><fieldset${disabled}>
 <label><input type="checkbox" name="widget_enabled" value="yes"${w.enabled?' checked':''}> Mostrar en sitios autorizados</label>
 <label>Dominios autorizados<textarea name="sites" rows="3" maxlength="3000" placeholder="ejemplo.com&#10;www.ejemplo.com">${esc((w.sites||[]).join('\n'))}</textarea></label>
 <small>Hasta 10 dominios HTTPS, uno por línea. Incluye cada subdominio que uses.</small>
 <label>Nombre del chat<input name="title" maxlength="60" value="${esc(w.title||'Atención al cliente')}"></label>
 <label>Bienvenida<textarea name="welcome" maxlength="240" rows="3">${esc(w.welcome||'¡Hola! ¿En qué podemos ayudarte?')}</textarea></label>
 <div class="widget-options"><label>Color<input type="color" name="color" value="${esc(w.color||'#147561')}"></label>
 <label>Posición<select name="position"><option value="right">Derecha</option><option value="left"${w.position==='left'?' selected':''}>Izquierda</option></select></label></div>
 <label>Logo opcional<input type="file" id="widget-file" accept="image/png,image/jpeg,image/webp"></label>
 <input type="hidden" name="logo" value="${esc(w.logo||'')}"><button type="button" class="secondary" id="widget-remove">Quitar logo</button>
 <small role="status" id="widget-error"></small></fieldset>
 <div><strong>Vista previa</strong><div class="widget-preview"><div class="widget-sample"><div class="widget-brand"><img alt="" hidden><b></b></div><p></p></div><span aria-hidden="true">•••</span></div>
 ${web.enabled?'':'<p>El chat web está pausado. Reactívalo para mostrar el widget.</p>'}
 <button id="widget-save"${disabled}>Guardar widget</button></div></div></form>
 <section class="widget-install"><h3>Instalación</h3>
 <ol><li>Activa el widget, autoriza el dominio de tu sitio y guarda.</li><li>Copia el código y pégalo una sola vez antes de <code>&lt;/body&gt;</code> en la plantilla global de tu web.</li><li>Publica el sitio y envía un mensaje desde el botón flotante. Comprueba la Bandeja multicanal.</li></ol>
 ${!origin?'<p>Configura CHANNEL_PUBLIC_BASE_URL con el dominio HTTPS del panel para generar el código.</p>':code?'<textarea id="widget-code" aria-label="Código de instalación" readonly rows="3">'+esc(code)+'</textarea><button type="button" id="widget-copy">Copiar código</button><small role="status" id="widget-copy-status"></small>':'<p>El código aparecerá después de guardar.</p>'}
 </section></div></div></dialog>`;
}

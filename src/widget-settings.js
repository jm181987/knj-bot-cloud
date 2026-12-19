import {esc} from './central-accounts.js';

function invalid(message){throw Object.assign(Error(message),{code:'CHANNEL_WIDGET'})}
const choices={
 font:{system:'Sistema',humanist:'Humanista',serif:'Serif'},
 size:{'14':'Pequeño · 14 px','16':'Mediano · 16 px','18':'Grande · 18 px'},
 corners:{'4':'Rectas','14':'Suaves','24':'Redondas'},
 width:{'330':'Compacto','390':'Estándar','460':'Amplio'},
 launcher:{dots:'Puntos',chat:'Mensaje',label:'Texto'},
 diameter:{'48':'Pequeño','58':'Mediano','68':'Grande'},
 position:{right:'Derecha',left:'Izquierda'}
};
const colors={color:'Cabecera',accent:'Botones',background:'Fondo del chat',incoming:'Asistente',outgoing:'Visitante'};
export function appearance(w){
 const style={color:w.color||'#147561',accent:w.accent||w.color||'#147561',background:w.background||'#f1f3f8',incoming:w.incoming||'#ffffff',outgoing:w.outgoing||'#e0e9ff',font:w.font||'system',size:w.size||'16',corners:w.corners||'14',width:w.width||'390',launcher:w.launcher||'dots',diameter:w.diameter||'58',position:w.position||'right'};
 for(const k of Object.keys(colors))if(!/^#[a-f0-9]{6}$/i.test(style[k]))invalid('Color no válido.');
 for(const [k,list] of Object.entries(choices))if(!Object.hasOwn(list,style[k]))invalid('Opción de apariencia no válida.');
 return style;
}
function select(w,name,title){
 const options=Object.entries(choices[name]).map(([value,label])=>`<option value="${value}"${w[name]===value?' selected':''}>${label}</option>`).join('');
 return `<label>${title}<select name="${name}">${options}</select></label>`;
}
function palette(w){
 return Object.entries(colors).map(([name,title])=>`<label class="widget-swatch">${title}<span><input type="color" name="${name}" value="${w[name]}"><input aria-label="${title} hexadecimal" type="text" maxlength="7" data-hex="${name}" value="${w[name]}" pattern="#[A-Fa-f0-9]{6}" required></span></label>`).join('');
}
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
 const style=appearance(Object.fromEntries([...Object.keys(colors),...Object.keys(choices)].map(k=>[k,field(k,20)])));
 return {enabled,sites,...style,logo,subtitle:field('subtitle',80),placeholder:field('placeholder',60)||'Escribe un mensaje…',caption:field('caption',20)||'Chatea con nosotros',title:field('title',60)||'Atención al cliente',welcome:field('welcome',240)||'¡Hola! ¿En qué podemos ayudarte?'};
}

export function widgetEditor(web,origin,editable,csrf){
 if(!web)return '';
 const w={...web.widget,...appearance(web.widget||{})},active=web.enabled&&w.enabled,disabled=editable?'':' disabled';
 const code=origin&&web.widget_key?'<script async src="'+origin+'/widget.js" data-chat="'+web.widget_key+'"></script>':'';
 return `<dialog id="channel-guide-widget" class="channel-guide widget-editor" aria-labelledby="widget-title">
 <div class="channel-guide-inner">
 <header class="channel-guide-head"><div><small>Chat web · ${active?'Widget activo':'Widget inactivo'}</small><h2 id="widget-title">Widget para tu sitio</h2></div>
 <button type="button" class="secondary channel-guide-close" data-channel-guide-close aria-label="Cerrar" autofocus>×</button></header>
 <div class="channel-guide-content">
 <form method="post" id="widget-settings"><input type="hidden" name="csrf" value="${esc(csrf)}"><input type="hidden" name="action" value="widget-save">
 <div class="widget-grid"><fieldset${disabled}>
 <label class="widget-activation"><input type="checkbox" name="widget_enabled" value="yes"${w.enabled?' checked':''}><span>Mostrar en sitios autorizados</span></label>
 <label>Dominios autorizados<textarea name="sites" rows="2" maxlength="3000" placeholder="ejemplo.com&#10;www.ejemplo.com">${esc((w.sites||[]).join('\n'))}</textarea></label>
 <small>Hasta 10 dominios HTTPS. www y sin www se tratan como el mismo sitio; incluye cada otro subdominio por separado.</small>
 <details open><summary>Colores y estilo</summary>
 <div class="widget-presets">${['Original','Océano','Lavanda','Noche'].map((name,i)=>`<button type="button" class="secondary" data-preset="${i}">${name}</button>`).join('')}</div>
 <div class="widget-options">${palette(w)}${select(w,'corners','Esquinas')}${select(w,'font','Tipografía')}${select(w,'size','Texto')}</div>
 </details>
 <details><summary>Identidad y mensajes</summary>
 <label>Nombre del chat<input name="title" maxlength="60" value="${esc(w.title||'Atención al cliente')}"></label>
 <label>Subtítulo opcional<input name="subtitle" maxlength="80" value="${esc(w.subtitle||'')}" placeholder="Equipo de soporte"></label>
 <label>Bienvenida<textarea name="welcome" maxlength="240" rows="3">${esc(w.welcome||'¡Hola! ¿En qué podemos ayudarte?')}</textarea></label>
 <label>Texto del campo de mensaje<input name="placeholder" maxlength="60" value="${esc(w.placeholder||'Escribe un mensaje…')}"></label>
 <label>Logo opcional<input type="file" id="widget-file" accept="image/png,image/jpeg,image/webp"></label>
 <input type="hidden" name="logo" value="${esc(w.logo||'')}"><button type="button" class="secondary" id="widget-remove">Quitar logo</button>
 <small role="status" id="widget-error"></small></details>
 <details><summary>Ventana y botón flotante</summary>
 <div class="widget-options">${select(w,'position','Posición')}${select(w,'width','Ancho del chat')}${select(w,'launcher','Tipo de botón')}${select(w,'diameter','Tamaño del botón')}</div>
 <label id="widget-label-field">Texto del botón<input name="caption" maxlength="20" value="${esc(w.caption||'Chatea con nosotros')}"></label>
 </details></fieldset>
 <div class="widget-review"><strong>Vista previa</strong><div class="widget-preview">
 <div class="widget-sample"><div class="widget-brand"><img alt="" hidden><span class="widget-initial"></span><div><b></b><span class="widget-subtitle"></span></div><span aria-hidden="true">−</span></div>
 <div class="widget-example"><p class="widget-reply"></p><p class="widget-question">Quiero más información</p></div>
 <div class="widget-compose"><span></span><b>Enviar</b></div></div>
 <span class="widget-launch" aria-hidden="true"></span></div>
 ${web.enabled?'':'<p>El chat web está pausado. Reactívalo para mostrar el widget.</p>'}
 <button id="widget-save"${disabled}>Guardar widget</button></div></div></form>
 <section class="widget-install"><h3>Instalación</h3>
 <ol><li>Activa el widget, autoriza el dominio de tu sitio y guarda.</li><li>Copia el código y pégalo una sola vez antes de <code>&lt;/body&gt;</code> en la plantilla global de tu web.</li><li>Publica el sitio y envía un mensaje desde el botón flotante. Comprueba la Bandeja multicanal.</li></ol>
 ${!origin?'<p>Configura CHANNEL_PUBLIC_BASE_URL con el dominio HTTPS del panel para generar el código.</p>':code?'<textarea id="widget-code" aria-label="Código de instalación" readonly rows="3">'+esc(code)+'</textarea><button type="button" id="widget-copy">Copiar código</button><small role="status" id="widget-copy-status"></small>':'<p>El código aparecerá después de guardar.</p>'}
 </section></div></div></dialog>`;
}

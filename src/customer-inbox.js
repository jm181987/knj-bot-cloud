import {chatList} from './recent-chats.js';
import {esc} from './central-accounts.js';
export const canSend=role=>role==='owner'||role==='agent';
import {validDirectContact} from './wa-reactions.js';
import {canEditText} from './wa-edits.js';
import {canRevoke} from './wa-revocations.js';
import {canOfferForward} from './wa-forward.js';
export const validContact=validDirectContact;
export function messageText(m){let v=m?.message;for(let i=0;i<4&&v;i++){const inner=v.ephemeralMessage?.message||v.viewOnceMessage?.message||v.viewOnceMessageV2?.message||v.documentWithCaptionMessage?.message;if(!inner)break;if(v.viewOnceMessage||v.viewOnceMessageV2)return '';v=inner}return v?.conversation||v?.extendedTextMessage?.text||v?.imageMessage?.caption||v?.videoMessage?.caption||v?.documentMessage?.caption||(v?.imageMessage?'[Imagen]':v?.audioMessage?'[Audio]':v?.videoMessage?'[Video]':v?.documentMessage?'[Documento]':v?.stickerMessage?'[Sticker]':'')}
export function displayContact(contact,name){return name||(contact?.endsWith('@lid')?'Contacto de WhatsApp':String(contact||'').split('@')[0].split(':')[0])}
const mediaLabels={queued:'En cola',history:'Histórico (sin análisis automático)',busy:'Cola llena',manual:'Atención humana',inactive:'IA del bot o suscripción inactiva',processing:'Procesando',done:'Analizado',error:'No se pudo analizar',unsupported:'Formato o tamaño no compatible',disabled:'Análisis multimedia desactivado',quota:'Cuota agotada',skipped:'Sin respuesta automática'};
const replyLabels={queued:'En cola',processing:'Procesando',sent:'Enviada',history:'Histórico',busy:'Cola llena',manual:'Modo humano',disconnected:'Desconectado',bot_disabled:'IA del bot desactivada',subscription:'Suscripción inactiva',gateway_disabled:'IA central desactivada',quota:'Cuota agotada',skipped:'Cancelada por estado del bot',changed:'Prompt cambiado durante la respuesta',media_unsupported:'Archivo no compatible',media_disabled:'IA multimedia desactivada',error:'Error de procesamiento'};

function waTicks(m){
 if(m.direction!=='out'||m.wa_status==null)return '';
 const status=Number(m.wa_status),labels=['Error de envío','Pendiente','Enviado','Entregado','Leído','Reproducido'],symbols=['!','◷','✓','✓✓','✓✓','✓✓'];
 if(!Number.isInteger(status)||status<0||status>5)return '';
 return ' <span role="img" aria-label="'+labels[status]+'" title="'+labels[status]+'" style="font-weight:700;color:'+(status===0?'#ef4444':status>=4?'#38bdf8':'inherit')+'">'+symbols[status]+'</span>';
}
function messageBody(m){
 const body=String(m.body??'');
 const visible=m.attachment_name?body.replace(/^\[(?:audio|nota de voz|documento|archivo|video|vídeo|imagen|foto|sticker)(?::[^\]\r\n]*)?\](?:[ \t]*\r?\n|[ \t]*$)/i,''):body;
 return visible.trim()?'<p>'+esc(visible)+'</p>':'';
}
function archivedAttachment(m,bot,contact,central){
 if(!m.attachment_name)return '';
 const size=Number(m.attachment_size)||0,formatted=size<1024?size+' B':size<1048576?(size/1024).toFixed(1)+' KB':(size/1048576).toFixed(1)+' MB';
 const link='/customer-attachment?bot='+encodeURIComponent(bot)+'&amp;contact='+encodeURIComponent(contact)+'&amp;message='+encodeURIComponent(m.id);
 const source=link+'&amp;view=1',mime=String(m.attachment_mime||'');
 let preview='';
 if(!central&&m.attachment_available){
  if(['image/jpeg','image/png','image/webp'].includes(mime))preview='<a class="archive-image-link" href="'+source+'" target="_blank" rel="noopener noreferrer"><img class="archive-image" src="'+source+'" loading="lazy" alt="'+esc(m.attachment_name)+'"></a>';
  else if(mime.startsWith('audio/'))preview='<audio class="archive-audio" controls preload="none" src="'+source+'"></audio>';
  else if(mime.startsWith('video/'))preview='<video class="archive-video" controls playsinline preload="none" src="'+source+'"></video>';
  else if(mime==='application/pdf'||mime.startsWith('text/plain'))preview='<details class="archive-doc"><summary>Ver documento</summary><iframe class="archive-document" title="'+esc(m.attachment_name)+'" data-archive-src="'+source+'" loading="lazy"></iframe><a href="'+source+'" target="_blank" rel="noopener noreferrer">Abrir en otra pestaña</a></details>';
 }
 return '<div class="tenant-archive-content">'+preview+'<div class="tenant-archived-file"><svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M6 2h8l4 4v16H6z M14 2v5h5 M9 13h6 M9 17h6"/></svg><div><strong>'+esc(m.attachment_name)+'</strong><small>'+esc(formatted)+(m.attachment_expired?' · Archivo caducado':m.attachment_available?' · Disponible 30 días':' · Copia no disponible')+'</small></div>'+(!central&&m.attachment_available?'<a class="archive-download" href="'+link+'" download aria-label="Descargar '+esc(m.attachment_name)+'" title="Descargar archivo">Descargar</a>':'')+'</div></div>';
}
function messageReactions(m){
 const entries=[[m.own_reaction,'Tu reacción'],[m.contact_reaction,'Reacción del cliente']].filter(([emoji])=>emoji);
 if(!entries.length)return '';
 return '<div class="wa-reaction-badges" role="group" aria-label="Reacciones">'+entries.map(([emoji,label])=>'<span class="wa-reaction-badge" role="img" title="'+label+'" aria-label="'+label+': '+esc(emoji)+'">'+esc(emoji)+'</span>').join('')+'</div>';
}
function messageMenu(m,index,h){
 const menuId='message-actions-'+esc(m.id??index);
 const action=(attribute,label,icon,aria=label,extra='')=>'<button type="button" class="wa-message-action'+extra+'" '+attribute+' aria-label="'+aria+'"><span aria-hidden="true">'+icon+'</span>'+label+'</button>';
 return '<button type="button" class="wa-message-menu-trigger" data-message-menu-trigger aria-label="Acciones del mensaje" title="Acciones del mensaje" aria-controls="'+menuId+'" aria-expanded="false"><svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="5" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="12" cy="19" r="1.8"/></svg></button>'+
 '<div class="wa-message-menu-panel" data-message-menu-panel id="'+menuId+'" role="group" aria-label="Acciones del mensaje" hidden><form method="post" class="wa-reaction-form" aria-label="Reaccionar al mensaje">'+h+'<input type="hidden" name="action" value="react"><input type="hidden" name="messageId" value="'+esc(m.id)+'">'+['👍','❤️','😂','😮','😢','🙏',''].map(e=>'<button type="submit" class="secondary" name="emoji" value="'+esc(e===m.own_reaction?'':e)+'" aria-label="'+(e&&e!==m.own_reaction?'Reaccionar '+e:'Quitar reacción')+'"'+(e&&e===m.own_reaction?' aria-pressed="true"':'')+'>'+(e||'×')+'</button>').join('')+'</form><div class="wa-message-action-list">'+
 action('data-quote-message','Responder','↩','Responder a este mensaje')+(canOfferForward(m)?action('data-forward-message','Reenviar','↪','Reenviar mensaje'):'')+(canEditText(m)?action('data-edit-message','Editar','✎','Editar mensaje'):'')+(canRevoke(m)?action('data-revoke-message','Eliminar para todos','×','Eliminar mensaje para todos',' danger'):'')+'</div></div>';
}
function messageView(m,index,bot,contact,central,canReply,h,messages){
 if(m.wa_revoked_at)return '<article class="tenant-message '+(m.direction==='out'?'out':'in')+' wa-revoked" data-message-key="'+esc(m.id??index)+'"><small>'+esc(m.direction==='out'?'Empresa':'Cliente')+' · '+esc(new Date(m.created_at).toLocaleString('es-UY'))+'</small><p>Mensaje eliminado</p></article>';
 const quoteId=m.resolved_quoted_message_id||m.quoted_message_id;
 const quoted=quoteId?messages.find(q=>String(q.id)===String(quoteId)):null;
 const author=quoted?.direction||m.quoted_direction;
 const quoteText=quoted?.wa_revoked_at?'Mensaje eliminado':String(quoted?.attachment_name||quoted?.body||m.quoted_attachment_name||m.quoted_body||m.quoted_preview||'Mensaje anterior').slice(0,180);
 const quote=quoteId||m.quoted_external_id?'<div class="wa-quote-bubble"'+(quoted?' data-quote-target="'+esc(quoteId)+'" role="button" tabindex="0" aria-label="Ir al mensaje citado"':'')+'><strong>'+esc(author==='out'?'Tú':author==='in'?'Cliente':'Mensaje citado')+'</strong><span>'+esc(quoteText)+'</span></div>':'';
 const media=m.media_status?(mediaLabels[m.media_status]||m.media_status):'';
 const reply=m.reply_status?(replyLabels[m.reply_status]||m.reply_status):'';
 const diagnostic=m.direction==='in'&&m.reply_status!=='sent'?(reply||media):media;
 const details=media||reply||m.interpretation||m.reply_prompt_at&&m.reply_source==='ai';
 return '<article class="tenant-message '+(m.direction==='out'?'out':'in')+'" data-message-key="'+esc(m.id??index)+'"><header class="wa-message-head"><small>'+esc(m.direction==='out'?'Empresa':'Cliente')+' · '+esc(new Date(m.created_at).toLocaleString('es-UY'))+(m.wa_edited_at?' · <span title="Mensaje editado">Editado</span>':'')+waTicks(m)+'</small>'+(canReply?messageMenu(m,index,h):'')+'</header>'+(m.wa_forwarded?'<small class="wa-forwarded-label">↪ Reenviado</small>':'')+quote+messageBody(m)+archivedAttachment(m,bot,contact,central)+
 (details?'<details class="message-diagnostics"><summary>Detalles'+(diagnostic?' · '+esc(diagnostic):'')+'</summary>'+(media?'<small>Archivo: '+esc(media)+'</small>':'')+(reply?'<small>Respuesta automática: '+esc(reply)+(m.reply_source?' · '+esc(({ai:'IA personalizada',rule:'Regla automática',media:'Multimedia'}[m.reply_source]||m.reply_source)):'')+'</small>':'')+(m.reply_prompt_at&&m.reply_source==='ai'?'<small>Versión del prompt: '+esc(new Date(m.reply_prompt_at).toLocaleString('es-UY'))+'</small>':'')+(m.interpretation?'<details><summary>Interpretación o transcripción</summary><p>'+esc(m.interpretation)+'</p></details>':'')+'</details>':'')+messageReactions(m)+'</article>';
}

function chatActions({contact,role,allowed,manual,followupConsent},h){
 if(!contact||!canSend(role))return '';
 return '<form class="tenant-mode-form" method="post">'+h+'<span class="tenant-mode '+(manual?'human':'automatic')+'" aria-label="Modo de atención: '+(manual?'Humano':'Automático')+'">'+(manual?'Humano':'Automático')+'</span><button type="submit" class="secondary" '+(allowed?'':'disabled ')+'name="action" value="'+(manual?'auto':'manual')+'" aria-label="'+(manual?'Reactivar IA':'Tomar conversación')+'">'+(manual?'Reactivar IA':'Tomar chat')+'</button></form>'+
 (allowed?'<details class="tenant-consent-menu" data-consent-menu><summary><span class="tenant-consent-indicator '+(followupConsent?'granted':'pending')+'" aria-hidden="true"></span>Seguimientos<span aria-hidden="true">▾</span></summary><div class="tenant-consent-panel"><strong>'+(followupConsent?'Seguimientos permitidos':'Seguimientos desactivados')+'</strong><small>Puedes desactivarlos para este contacto. Reactívalos solo con autorización del cliente.</small><form method="post">'+h+'<button type="submit" class="secondary" name="action" value="'+(followupConsent?'followup-revoke':'followup-allow')+'">'+(followupConsent?'Desactivar seguimientos':'Permitir seguimientos')+'</button></form></div></details>':'');
}

function composer({contact,role,connected,allowed,central},h){
 if(!contact)return '<p>Selecciona una conversación para responder.</p>';
 if(!canSend(role))return '<p role="status">'+(central?'Vista de supervisión: solo lectura.':'Tu rol es Consulta: puedes leer, pero no enviar mensajes. Solicita el rol Agente al administrador.')+'</p>';
 if(!connected||!allowed)return '<p role="status">'+(!allowed?'Suscripción o bot inactivo. Contacta con el administrador.':'WhatsApp desconectado. El envío se habilitará automáticamente al reconectar.')+'</p>';
 return '<form class="tenant-reply-form" method="post">'+h+'<div class="tenant-attachment-preview" data-attachment-preview hidden></div><div class="tenant-reply-row"><div class="tenant-attachment-tools" data-attachment-tools hidden><button type="button" class="secondary" data-attach aria-label="Adjuntar archivo" title="Adjuntar archivo"><svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M21 11.5l-9 9a6 6 0 0 1-8.5-8.5l10-10a4 4 0 0 1 5.7 5.7l-10 10a2 2 0 0 1-2.8-2.8l9-9"/></svg></button><input type="file" data-attachment-file aria-label="Seleccionar archivo" hidden><button type="button" class="secondary" data-record aria-label="Grabar audio" title="Grabar audio"><svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="9" y="3" width="6" height="12" rx="3"/><path d="M5 11v1a7 7 0 0 0 14 0v-1M12 19v3M9 22h6"/></svg></button></div><textarea id="tenant-reply-body" name="body" aria-label="Responder" required maxlength="4000" rows="2" placeholder="Escribe un mensaje…"></textarea><button type="submit" name="action" value="send" aria-label="Enviar mensaje">Enviar</button></div><p class="tenant-attachment-status" data-attachment-status role="status" hidden></p><small class="tenant-reply-note">Al enviar, esta conversación pasa a atención humana.</small></form>';
}

function historySearch(contact,csrf){
 if(!contact)return '';
 return '<section class="wa-history-search" id="tenant-history-search" data-search-csrf="'+esc(csrf)+'" data-search-contact="'+esc(contact)+'" aria-label="Buscar en esta conversación" hidden><form class="wa-history-search-form"><input type="search" data-history-query aria-label="Buscar en esta conversación" placeholder="Buscar mensajes…" maxlength="160" autocomplete="off" required><button type="submit" class="secondary">Buscar</button><button type="button" class="secondary" data-history-close aria-label="Cerrar búsqueda" title="Cerrar búsqueda">×</button></form><div class="wa-history-navigation" hidden><button type="button" class="secondary" data-history-prev aria-label="Coincidencia más reciente" title="Más reciente">↑</button><p data-history-status role="status" aria-live="polite"></p><button type="button" class="secondary" data-history-next aria-label="Coincidencia más antigua" title="Más antigua">↓</button></div><div class="wa-history-result" data-history-result hidden><small data-history-date></small><p data-history-preview></p><small data-history-location></small></div></section>';
}
const historySearchToggle='<button type="button" class="secondary wa-history-toggle" data-history-toggle aria-label="Buscar en esta conversación" aria-expanded="false" aria-controls="tenant-history-search" title="Buscar en esta conversación"><svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/></svg></button>';
export function inboxView({bot,role,contacts,messages,contact,contactName,csrf,connected,allowed,manual,followupConsent=false,central=false}){
 const url=(central?'/runtime-conversations':'/customer-inbox')+'?bot='+encodeURIComponent(bot);
 const h='<input type="hidden" name="csrf" value="'+esc(csrf)+'"><input type="hidden" name="contact" value="'+esc(contact)+'">';
 return '<div class="tenant-page-head"><h1>Conversaciones</h1><p id="tenant-connection-status">'+(connected?'WhatsApp conectado':'WhatsApp desconectado; puedes consultar el historial')+'</p></div><div class="tenant-inbox'+(contact?' has-contact':'')+'"><section class="card" id="tenant-contacts"><h2>Chats</h2><label class="chat-search-label">Buscar contacto o mensaje<input id="tenant-chat-search" type="search" placeholder="Buscar…" autocomplete="off"></label><div id="tenant-chat-list">'+chatList(contacts,url,contact)+(!contacts.length?'<p>Aún no hay mensajes. Envía un mensaje desde otro teléfono al WhatsApp vinculado. Los mensajes anteriores solo aparecen si WhatsApp los sincroniza.</p>':'')+'</div><p id="tenant-search-empty" hidden>Sin coincidencias.</p></section><section class="card tenant-thread"><header class="tenant-chat-header"><a class="mobile-chat-back" href="'+url+'&amp;list=1">← Todos los chats</a><div class="tenant-chat-title-row"><h2 id="tenant-chat-title">'+esc(contact?displayContact(contact,contactName||contacts.find(c=>c.contact===contact)?.name):'Selecciona un chat')+'</h2>'+(contact?historySearchToggle:'')+'</div><div id="tenant-chat-actions" class="tenant-chat-actions">'+chatActions({contact,role,allowed,manual,followupConsent},h)+'</div></header>'+historySearch(contact,csrf)+'<div id="tenant-messages" class="tenant-messages">'+messages.map((m,i)=>messageView(m,i,bot,contact,central,!central&&canSend(role)&&allowed&&connected,h,messages)).join('')+'</div><div id="tenant-compose">'+composer({contact,role,connected,allowed,central},h)+'</div></section></div><script src="/assets/customer-inbox.js?v=audio-34" defer></script>';
}

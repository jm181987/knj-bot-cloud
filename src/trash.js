import {esc} from './central-accounts.js';
import {TRASH_RETENTION_DAYS,purgeDueAt} from './retention.js';

// Papelera: lo eliminado se conserva TRASH_RETENTION_DAYS días para poder
// restaurarlo y después se borra de forma permanente (job de retención en
// app.js + botón manual acá). Eso es lo que declaran las páginas legales.
export function trashInput(form){
  const kind=form.get('kind'),id=form.get('id'),action=form.get('action');
  const confirm={delete:'ELIMINAR',restore:'RESTAURAR',purge:'BORRAR'}[action];
  if(!['company','bot'].includes(kind)||!/^[1-9]\d{0,17}$/.test(id||'')||!confirm||form.get('confirm')!==confirm)throw Error('Invalid confirmation');
  return {kind,id,restore:action==='restore',purge:action==='purge'};
}
export function deleteControl(kind,id,csrf){
  return '<details class="danger-zone"><summary>Eliminar '+(kind==='company'?'empresa':'bot')+'</summary><p>'
    +(kind==='company'?'Se deshabilitará el acceso a todos sus bots.':'Se detendrá este bot y se bloqueará su acceso.')
    +' Los datos se conservarán en la papelera '+TRASH_RETENTION_DAYS+' días para poder restaurarlos; vencido ese plazo se borran de forma permanente.</p>'
    +'<form method="post" action="/trash"><input type="hidden" name="csrf" value="'+esc(csrf)+'"><input type="hidden" name="kind" value="'+esc(kind)+'"><input type="hidden" name="id" value="'+esc(id)+'">'
    +'<label>Escribe ELIMINAR para confirmar<input name="confirm" required autocomplete="off" maxlength="10"></label>'
    +'<button class="danger-button" name="action" value="delete">Mover a papelera</button></form></details>';
}
export function trashView(data,csrf){
  const form=(kind,r,action,label,word)=>'<form method="post"><input type="hidden" name="csrf" value="'+esc(csrf)+'"><input type="hidden" name="kind" value="'+kind+'"><input type="hidden" name="id" value="'+esc(r.id)+'"><label>Escribe '+word+'<input name="confirm" required maxlength="10" autocomplete="off"></label><button name="action" value="'+action+'">'+label+'</button></form>';
  const due=r=>{const d=purgeDueAt(r.deleted_at);return d?'<p>Borrado permanente automático: '+esc(d.toLocaleDateString('es-UY'))+' ('+TRASH_RETENTION_DAYS+' días en papelera).</p>':''};
  const actions=(kind,r)=>form(kind,r,'restore','Restaurar','RESTAURAR')+form(kind,r,'purge','Borrar permanentemente ahora','BORRAR');
  return '<h1>Papelera</h1><p>Los elementos eliminados están ocultos y no permiten acceso ni respuestas. Al restaurar, los bots locales deben iniciarse manualmente. A los '+TRASH_RETENTION_DAYS+' días se borran de forma permanente, incluidas conversaciones, adjuntos y credenciales; también podés borrarlos ahora.</p>'
    +'<section class="card"><h2>Empresas eliminadas</h2>'
    +(data.companies.map(r=>'<article class="rule-item"><strong>'+esc(r.name)+'</strong><p>Eliminada: '+esc(new Date(r.deleted_at).toLocaleString('es-UY'))+'</p>'+due(r)+actions('company',r)+'</article>').join('')||'<p>Sin empresas eliminadas.</p>')
    +'</section><section class="card"><h2>Bots eliminados</h2>'
    +(data.bots.map(r=>'<article class="rule-item"><strong>'+esc(r.company_name)+' · '+esc(r.name)+'</strong>'+(r.company_deleted_at?'<p>Restaura primero la empresa.</p>':due(r)+actions('bot',r))+'</article>').join('')||'<p>Sin bots eliminados.</p>')
    +'</section>';
}

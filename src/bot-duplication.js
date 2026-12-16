import {randomBytes,createHash} from 'node:crypto';
import {enhancementSettings} from './conversation-enhancements.js';
import {identifier,invalid,missing} from './management-api-validation.js';

const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function duplicationInput(form){
 const id=identifier(form.get('id')),name=String(form.get('name')||'').trim();
 if(!name||name.length>100||name.includes('\0'))throw invalid('Escribe un nombre válido de hasta 100 caracteres.');
 return {id,name};
}
export function copiedConversationSettings(source){
 // Behavior can be reused, but consent to proactive contact never transfers to a new number.
 return enhancementSettings({...source,followupConsentDefault:false});
}

// A fresh local bot in the same company, built atomically from an explicit configuration allowlist.
// No session keys, chats, contacts, users, consent records, usage or financial records are copied.
export async function duplicateManagedBot(pool,input,actor){
 const {id,name}=duplicationInput(new URLSearchParams(input));
 const c=await pool.connect();
 try{
  await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
  const source=(await c.query("SELECT b.id,b.company_id,b.reply_limit,b.user_limit,b.expires::text AS expires,b.enabled,b.prompt,b.prompt_updated_at,b.ai_enabled,b.conversation_settings,b.visual_flow_draft,b.visual_flow FROM public.knj_managed_bots b JOIN public.knj_companies co ON co.id=b.company_id WHERE b.id=$1 AND b.local_runtime AND b.deleted_at IS NULL AND co.deleted_at IS NULL FOR SHARE OF b,co",[id])).rows[0];
  if(!source)throw missing();
  const settings=copiedConversationSettings(source.conversation_settings);
  const freshHash=createHash('sha256').update(randomBytes(32).toString('hex')).digest('hex');
  const dest=(await c.query("INSERT INTO public.knj_managed_bots(company_id,name,token_hash,reply_limit,user_limit,expires,enabled,local_runtime,desired_running,runtime_status,prompt,prompt_updated_at,ai_enabled,conversation_settings,visual_flow_draft,visual_flow) VALUES($1,$2,$3,$4,$5,$6,$7,true,false,'stopped',$8,CASE WHEN $9::timestamptz IS NULL THEN NULL ELSE now() END,$10,$11,$12,$13) RETURNING id::text AS id,company_id::text AS company_id,name",[source.company_id,name,freshHash,source.reply_limit,source.user_limit,source.expires,source.enabled,source.prompt,source.prompt_updated_at,source.ai_enabled,JSON.stringify(settings),source.visual_flow_draft?JSON.stringify(source.visual_flow_draft):null,source.visual_flow?JSON.stringify(source.visual_flow):null])).rows[0];
  await c.query('INSERT INTO public.knj_tenant_knowledge(bot_id,body) SELECT $2,body FROM public.knj_tenant_knowledge WHERE bot_id=$1',[id,dest.id]);
  await c.query('INSERT INTO public.knj_tenant_rules(bot_id,keyword,answer,match,priority,enabled) SELECT $2,keyword,answer,match,priority,enabled FROM public.knj_tenant_rules WHERE bot_id=$1 ORDER BY priority,id',[id,dest.id]);
  await c.query('INSERT INTO public.knj_audit(actor,action,target) VALUES($1,$2,$3)',[actor,'managed_bot.duplicate','source:'+id+';bot:'+dest.id]);
  await c.query('COMMIT');
  return dest;
 }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e}finally{c.release()}
}

export function botDuplicateControl(bot,csrf){
 if(!bot?.local_runtime)return '';
 const proposed=String(bot.name||'Bot').trim().slice(0,90).trimEnd()+' (copia)';
 return '<details class="bot-duplicate"><summary>Duplicar bot</summary><form method="post" action="/managed-bots" class="bot-duplicate-form"><input type="hidden" name="csrf" value="'+esc(csrf)+'"><input type="hidden" name="id" value="'+esc(bot.id)+'"><label>Nombre de la nueva instancia<input name="name" required maxlength="100" value="'+esc(proposed)+'"></label><div class="bot-duplicate-summary"><strong>Se copiará la configuración</strong><ul><li>Prompt, IA, voz, memoria, documentos y ajustes de conversación.</li><li>Base de conocimientos, reglas, flujos visuales, límites, vigencia y estado de habilitación.</li></ul><strong>La copia será independiente</strong><p>Quedará detenida en la misma empresa. No copia chats, contactos, usuarios, credenciales, QR, consumos ni costos. El consentimiento de seguimiento por defecto se desactiva para la nueva instancia.</p></div><button name="action" value="duplicate">Crear copia del bot</button></form></details>';
}
export function botDuplicateNotice(bot){
 if(!bot)return '';
 return '<section class="card bot-duplicate-notice" role="status"><div><strong>Copia creada: '+esc(bot.name)+'</strong><p>La nueva instancia #'+esc(bot.id)+' conserva la configuración. Asigna un acceso y vincula su propio WhatsApp cuando estés listo.</p></div><div class="action-row"><a class="settings-primary" href="/runtime-admin?bot='+esc(bot.id)+'">Gestionar instancia y QR</a><a class="bot-duplicate-link" href="/client-accounts?bot='+esc(bot.id)+'">Crear acceso</a></div></section>';
}

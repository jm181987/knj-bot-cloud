import {validDirectContact} from './wa-reactions.js';
const validId=value=>typeof value==='string'&&/^[1-9]\d{0,17}$/.test(value);
function scope(bot,contact){if(!validId(String(bot))||!validDirectContact(contact))throw Error('invalid_chat')}
export function markInput(form){
 const action=form.get('action');
 if(action==='list'){
  const before=form.get('before')||null;
  if(before!==null&&!validId(before))throw Error('invalid_mark');
  return {action,before};
 }
 const messageId=form.get('messageId'),enabled=form.get('enabled');
 if(!['star','pin'].includes(action)||!validId(messageId)||!['1','0'].includes(enabled))throw Error('invalid_mark');
 return {action,messageId,enabled:enabled==='1'};
}
const previewSql="left(coalesce(nullif(m.body,''),a.filename,'Mensaje'),360) AS preview";
const publicRow=m=>({id:String(m.id),direction:m.direction,created_at:m.created_at,preview:m.preview});
export async function starredMessages(pool,bot,contact,before=null){
 scope(bot,contact);if(before!==null&&!validId(before))throw Error('invalid_mark');
 const {rows}=await pool.query(`SELECT m.id,m.direction,m.created_at,${previewSql}
  FROM public.knj_runtime_messages m LEFT JOIN public.knj_runtime_attachments a ON a.message_id=m.id
  WHERE m.bot_id=$1 AND m.contact=$2 AND m.wa_starred AND m.wa_revoked_at IS NULL AND ($3::bigint IS NULL OR m.id<$3::bigint)
  ORDER BY m.id DESC LIMIT 51`,[bot,contact,before]);
 const results=rows.slice(0,50).map(publicRow);
 return {results,next:rows.length>50?results.at(-1).id:null};
}
export async function pinnedMessage(pool,bot,contact){
 scope(bot,contact);
 const {rows}=await pool.query(`SELECT m.id,m.direction,m.created_at,${previewSql}
  FROM public.knj_runtime_chat_pins p JOIN public.knj_runtime_messages m ON m.id=p.message_id AND m.bot_id=p.bot_id AND m.contact=p.contact
  LEFT JOIN public.knj_runtime_attachments a ON a.message_id=m.id
  WHERE p.bot_id=$1 AND p.contact=$2 AND m.wa_revoked_at IS NULL`,[bot,contact]);
 return rows[0]?publicRow(rows[0]):null;
}
export async function applyMessageMark(pool,bot,contact,{action,messageId,enabled}){
 scope(bot,contact);if(!validId(messageId)||!['star','pin'].includes(action)||typeof enabled!=='boolean')throw Error('invalid_mark');
 if(action==='star'){
  const result=await pool.query("UPDATE public.knj_runtime_messages SET wa_starred=$4 WHERE bot_id=$1 AND contact=$2 AND id=$3 AND wa_revoked_at IS NULL RETURNING id",[bot,contact,messageId,enabled]);
  if(!result.rowCount)throw Error('invalid_message');
  return true;
 }
 // Serialize pin replacement with revocation and archive writes for this bot.
 const c=await pool.connect();try{
  await c.query('BEGIN');
  if(!(await c.query("SELECT id FROM public.knj_managed_bots WHERE id=$1 AND local_runtime AND deleted_at IS NULL FOR UPDATE",[bot])).rowCount)throw Error('invalid_chat');
  if(enabled){
   const result=await c.query("INSERT INTO public.knj_runtime_chat_pins(bot_id,contact,message_id) SELECT bot_id,contact,id FROM public.knj_runtime_messages WHERE bot_id=$1 AND contact=$2 AND id=$3 AND wa_revoked_at IS NULL ON CONFLICT(bot_id,contact) DO UPDATE SET message_id=excluded.message_id RETURNING message_id",[bot,contact,messageId]);
   if(!result.rowCount)throw Error('invalid_message');
  }else{
   // A stale unpin request must never remove a newer pin from another agent.
   await c.query("DELETE FROM public.knj_runtime_chat_pins WHERE bot_id=$1 AND contact=$2 AND message_id=$3",[bot,contact,messageId]);
  }
  await c.query('COMMIT');return true;
 }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e}finally{c.release()}
}
export async function messageMarksResponse({req,res,bot,contact,csrf,canManage,readForm,list,apply}){
 const json=(status,value)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(value));return true};
 if(req.method!=='POST'||req.headers['sec-fetch-site']==='cross-site'||!validDirectContact(contact))return json(403,{message:'Solicitud no autorizada.'});
 try{
  const form=await readForm(req);
  if(form.get('csrf')!==csrf||form.get('contact')!==contact)return json(403,{message:'Solicitud no autorizada.'});
  const input=markInput(form);
  if(input.action==='list')return json(200,await list(bot,contact,input.before));
  if(!canManage)return json(403,{message:'Tu rol es de solo lectura.'});
  await apply(bot,contact,input);return json(200,{saved:true});
 }catch(e){return json(['invalid_mark','invalid_message','invalid_chat'].includes(e.message)?400:503,{message:e.message==='invalid_message'?'El mensaje ya no está disponible.':e.message==='invalid_mark'?'Acción inválida.':'No se pudo actualizar o consultar el historial. Intenta nuevamente.'})}
}

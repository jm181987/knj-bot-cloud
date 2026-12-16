// Literal, case-insensitive search over one authorized chat. No wildcard or dynamic SQL.
import {validDirectContact} from './wa-reactions.js';

const validId=value=>typeof value==='string'&&/^[1-9]\d{0,17}$/.test(value);
export function chatSearchInput(form){
 const raw=form.get('query');
 const query=typeof raw==='string'?raw.trim():'';
 const before=form.get('before')||null;
 if(query.length<1||query.length>160||query.includes('\0')||(before!==null&&!validId(before)))throw Error('invalid_search');
 return {query,before};
}
export async function searchRuntimeMessages(pool,bot,contact,{query,before=null}){
 if(!validId(String(bot))||!validDirectContact(contact))throw Error('invalid_chat');
 if(typeof query!=='string')throw Error('invalid_search');
 const input=chatSearchInput(new URLSearchParams({query,...(before?{before}:{})}));
 const {rows}=await pool.query(`SELECT m.id,m.direction,m.created_at,
      CASE WHEN strpos(lower(m.body),lower($3::text))>0
        THEN (CASE WHEN strpos(lower(m.body),lower($3::text))>100 THEN '…' ELSE '' END)
          || substr(m.body,greatest(1,strpos(lower(m.body),lower($3::text))-99),360)
          || (CASE WHEN length(m.body)>greatest(1,strpos(lower(m.body),lower($3::text))-99)+359 THEN '…' ELSE '' END)
        ELSE left(coalesce(a.filename,m.body),360) END AS preview
      FROM public.knj_runtime_messages m
      LEFT JOIN public.knj_runtime_attachments a ON a.message_id=m.id
      WHERE m.bot_id=$1 AND m.contact=$2 AND m.wa_revoked_at IS NULL
      AND ($4::bigint IS NULL OR m.id<$4::bigint)
      AND (strpos(lower(m.body),lower($3::text))>0 OR strpos(lower(coalesce(a.filename,'')),lower($3::text))>0)
      ORDER BY m.id DESC LIMIT 51`,[bot,contact,input.query,input.before]);
 const results=rows.slice(0,50).map(r=>({id:String(r.id),direction:r.direction,created_at:r.created_at,preview:r.preview}));
 return {results,next:rows.length>50?results.at(-1).id:null};
}
export async function chatSearchResponse({req,res,bot,contact,csrf,readForm,search}){
 const json=(status,value)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(value));return true};
 if(req.method!=='POST'||req.headers['sec-fetch-site']==='cross-site'||!validDirectContact(contact))return json(403,{message:'Solicitud de búsqueda no autorizada.'});
 try{
  const form=await readForm(req);
  if(form.get('csrf')!==csrf||form.get('contact')!==contact)return json(403,{message:'Solicitud de búsqueda no autorizada.'});
  const input=chatSearchInput(form);
  return json(200,await search(bot,contact,input));
 }catch(e){return json(e.message==='invalid_search'?400:503,{message:e.message==='invalid_search'?'Escribe entre 1 y 160 caracteres para buscar.':'No se pudo consultar el historial. Intenta nuevamente.'})}
}

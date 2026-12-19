import {randomBytes,createHash} from 'node:crypto';
import {conflict,missing} from './management-api-validation.js';

const digest=token=>createHash('sha256').update(token).digest('hex');
const projection="k.id,k.name,k.company_id::text AS company_id,k.scopes,k.created_at,k.expires_at,k.revoked_at,k.updated_at,CASE WHEN k.revoked_at IS NOT NULL THEN 'revoked' WHEN k.expires_at<=now() THEN 'expired' WHEN k.company_id IS NOT NULL AND c.deleted_at IS NOT NULL THEN 'unavailable' ELSE 'active' END AS status,c.name AS company_name";
const from='public.knj_management_api_keys k LEFT JOIN public.knj_companies c ON c.id=k.company_id';
const select='SELECT '+projection+' FROM '+from;
const active="k.revoked_at IS NULL AND (k.expires_at IS NULL OR k.expires_at>now()) AND (k.company_id IS NULL OR c.deleted_at IS NULL)";
async function tx(pool,fn){const q=await pool.connect();try{await q.query('BEGIN');const v=await fn(q);await q.query('COMMIT');return v}catch(e){await q.query('ROLLBACK').catch(()=>{});throw e}finally{q.release()}}
const one=async(q,sql,params=[])=>(await q.query(sql,params)).rows[0]||null;
const publicKey=(q,id)=>one(q,select+' WHERE k.id=$1',[id]);
const audit=(q,actor,action,target)=>q.query('INSERT INTO public.knj_audit(actor,action,target) VALUES($1,$2,$3)',[actor,'management_api.'+action,target]);
async function company(q,id){if(id!==null&&!await one(q,'SELECT id FROM public.knj_companies WHERE id=$1 AND deleted_at IS NULL FOR SHARE',[id]))throw missing()}
async function activeKey(q,id){const result=await one(q,select+' WHERE k.id=$1 AND '+active+' FOR UPDATE OF k',[id]);if(!result)throw conflict('La clave no está activa.');return result}
export function createManagementKeyStore(pool){
 return {
  async init(){
   await pool.query("CREATE TABLE IF NOT EXISTS public.knj_management_api_keys (id text PRIMARY KEY,name text NOT NULL,token_hash char(64) NOT NULL UNIQUE,company_id bigint REFERENCES public.knj_companies(id),scopes text[] NOT NULL CHECK(cardinality(scopes)>0),created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),expires_at timestamptz,revoked_at timestamptz)");
   await pool.query("CREATE TABLE IF NOT EXISTS public.knj_management_env_revocations (token_hash char(64) PRIMARY KEY,key_id text NOT NULL,revoked_at timestamptz NOT NULL DEFAULT now())");
   await pool.query("CREATE TABLE IF NOT EXISTS public.knj_management_api_requests (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,key_id text NOT NULL,source text NOT NULL,method text NOT NULL,route text NOT NULL,status smallint NOT NULL,duration_ms integer NOT NULL,request_id uuid NOT NULL,created_at timestamptz NOT NULL DEFAULT now())");
   await pool.query("CREATE INDEX IF NOT EXISTS knj_management_api_requests_created ON public.knj_management_api_requests(created_at)");
   // Destination company of the request (null = platform-wide, e.g. a global
   // key listing every company). Attribution only; no token/body/query.
   await pool.query("ALTER TABLE public.knj_management_api_requests ADD COLUMN IF NOT EXISTS company_id bigint");
  },
  async listKeys(){return (await pool.query(select+" ORDER BY (k.revoked_at IS NULL AND (k.expires_at IS NULL OR k.expires_at>now())) DESC,k.created_at DESC LIMIT 200")).rows},
  async lookup(hash){return one(pool,'SELECT k.id,k.company_id::text AS company_id,k.scopes FROM '+from+' WHERE k.token_hash=$1 AND '+active,[hash])},
  async envRevoked(hash){return !!await one(pool,'SELECT 1 FROM public.knj_management_env_revocations WHERE token_hash=$1',[hash])},
  async envRevocations(){return new Set((await pool.query('SELECT token_hash FROM public.knj_management_env_revocations')).rows.map(r=>r.token_hash.trim()))},
  async create(v,actor){return tx(pool,async q=>{
   await q.query('SELECT pg_advisory_xact_lock(721054)');
   const {n}=await one(q,"SELECT count(*)::int AS n FROM public.knj_management_api_keys WHERE revoked_at IS NULL AND (expires_at IS NULL OR expires_at>now())");if(n>=32)throw conflict('Máximo 32 claves activas creadas desde el panel.');
   await company(q,v.company_id);
   const id='panel-'+randomBytes(12).toString('hex'),token=randomBytes(32).toString('hex');
   await q.query("INSERT INTO public.knj_management_api_keys(id,name,token_hash,company_id,scopes,expires_at) VALUES($1,$2,$3,$4,$5,CASE WHEN $6::integer=0 THEN NULL ELSE now()+$6::integer*interval '1 day' END)",[id,v.name,digest(token),v.company_id,v.scopes,v.expiryDays]);
   await audit(q,actor,'key.create',id);return {key:await publicKey(q,id),token};
  })},
  async edit(id,v,actor){return tx(pool,async q=>{
   await activeKey(q,id);await company(q,v.company_id);
   await q.query("UPDATE public.knj_management_api_keys SET name=$2,company_id=$3,scopes=$4,expires_at=CASE WHEN $5::integer IS NULL THEN expires_at WHEN $5::integer=0 THEN NULL ELSE now()+$5::integer*interval '1 day' END,updated_at=now() WHERE id=$1",[id,v.name,v.company_id,v.scopes,v.expiryDays??null]);
   await audit(q,actor,'key.edit',id);return publicKey(q,id);
  })},
  async rotate(id,actor){return tx(pool,async q=>{
   await activeKey(q,id);
   const token=randomBytes(32).toString('hex');
   await q.query('UPDATE public.knj_management_api_keys SET token_hash=$2,updated_at=now() WHERE id=$1',[id,digest(token)]);
   await audit(q,actor,'key.rotate',id);return {key:await publicKey(q,id),token};
  })},
  async revoke(id,actor){return tx(pool,async q=>{
   const result=await q.query('UPDATE public.knj_management_api_keys SET revoked_at=now(),updated_at=now() WHERE id=$1 AND revoked_at IS NULL RETURNING id',[id]);
   if(!result.rowCount)throw missing();await audit(q,actor,'key.revoke',id);
  })},
  async revokeEnv(id,hash,actor){return tx(pool,async q=>{
   const r=await q.query('INSERT INTO public.knj_management_env_revocations(token_hash,key_id) VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING key_id',[hash,id]);
   if(!r.rowCount)throw conflict('La clave ya fue revocada.');
   await audit(q,actor,'environment.revoke',id);
  })},
  async logRequest(v){await pool.query('INSERT INTO public.knj_management_api_requests(key_id,source,method,route,status,duration_ms,request_id,company_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[v.key_id,v.source,v.method,v.route,v.status,v.duration_ms,v.request_id,v.company_id??null])},
  async listRequests(){return (await pool.query('SELECT key_id,source,method,route,status,duration_ms,request_id,company_id::text AS company_id,created_at FROM public.knj_management_api_requests ORDER BY id DESC LIMIT 100')).rows},
  async listAudits(){return (await pool.query("SELECT actor,action,target,created_at FROM public.knj_audit WHERE action LIKE 'api.%' OR action LIKE 'management_api.%' ORDER BY id DESC LIMIT 100")).rows},
  async expireRequests(){await pool.query("DELETE FROM public.knj_management_api_requests WHERE created_at<now()-interval '30 days' OR id<=coalesce((SELECT id FROM public.knj_management_api_requests ORDER BY id DESC OFFSET 10000 LIMIT 1),0)")}
 };
}

// Independent, tenant-scoped channel identities and conversation histories.
const base="b.local_runtime AND b.deleted_at IS NULL AND c.deleted_at IS NULL";
const active=base+" AND b.enabled AND c.status IN ('active','trial') AND (b.expires IS NULL OR b.expires>=CURRENT_DATE)";
const joined="public.knj_bot_channels ch JOIN public.knj_managed_bots b ON b.id=ch.bot_id JOIN public.knj_companies c ON c.id=b.company_id";
const one=async(q,s,v)=>(await q.query(s,v)).rows[0];
export function createChannelStore(pool){
 return {
  async init(){
   await pool.query("CREATE TABLE IF NOT EXISTS public.knj_bot_channels(bot_id bigint NOT NULL REFERENCES public.knj_managed_bots(id) ON DELETE CASCADE,kind text NOT NULL CHECK(kind IN ('telegram','webchat')),public_key text NOT NULL UNIQUE,enabled boolean NOT NULL DEFAULT false,provider_id text UNIQUE,username text,secret_cipher text,webhook_hash text,updated_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(bot_id,kind))");
   await pool.query("ALTER TABLE public.knj_bot_channels ADD COLUMN IF NOT EXISTS widget jsonb NOT NULL DEFAULT '{}', ADD COLUMN IF NOT EXISTS widget_key text");
   await pool.query("CREATE UNIQUE INDEX IF NOT EXISTS knj_widget_key_idx ON public.knj_bot_channels(widget_key) WHERE widget_key IS NOT NULL");
   await pool.query("CREATE TABLE IF NOT EXISTS public.knj_channel_threads(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,bot_id bigint NOT NULL,kind text NOT NULL,peer text NOT NULL,name text NOT NULL DEFAULT '',manual boolean NOT NULL DEFAULT false,stage text NOT NULL DEFAULT 'nuevo',created_at timestamptz NOT NULL DEFAULT now(),FOREIGN KEY(bot_id,kind) REFERENCES public.knj_bot_channels(bot_id,kind) ON DELETE CASCADE,UNIQUE(bot_id,kind,peer))");
   await pool.query("CREATE TABLE IF NOT EXISTS public.knj_channel_messages(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,thread_id bigint NOT NULL REFERENCES public.knj_channel_threads(id) ON DELETE CASCADE,external_id text NOT NULL,direction text NOT NULL CHECK(direction IN ('in','out')),body text NOT NULL,status text NOT NULL,source text,created_at timestamptz NOT NULL DEFAULT now(),claimed_at timestamptz,UNIQUE(thread_id,external_id,direction))");
   await pool.query(`CREATE TABLE IF NOT EXISTS public.knj_operator_reads(
    thread_id bigint REFERENCES public.knj_channel_threads(id) ON DELETE CASCADE,
    actor text NOT NULL, through_id bigint NOT NULL,PRIMARY KEY(thread_id,actor))`);
   await pool.query("CREATE INDEX IF NOT EXISTS knj_channel_pending_idx ON public.knj_channel_messages(id) WHERE status='queued'");
   await pool.query("CREATE INDEX IF NOT EXISTS knj_channel_processing_idx ON public.knj_channel_messages(claimed_at) WHERE status='processing'");
   await pool.query("CREATE INDEX IF NOT EXISTS knj_channel_history_idx ON public.knj_channel_messages(thread_id,id DESC)");
   await pool.query("CREATE INDEX IF NOT EXISTS knj_channel_recent_idx ON public.knj_channel_messages(thread_id,created_at DESC)");
  },
  async settings(bot){return (await pool.query("SELECT ch.kind,ch.public_key,ch.enabled,ch.username,ch.provider_id,ch.widget,ch.widget_key,ch.updated_at FROM "+joined+" WHERE ch.bot_id=$1 AND "+base+" ORDER BY kind",[bot])).rows},
  async config(bot,kind){return one(pool,"SELECT ch.*,b.name,c.name AS company_name,("+active+") AS allowed FROM "+joined+" WHERE ch.bot_id=$1 AND ch.kind=$2 AND "+base,[bot,kind])},
  async publicConfig(key,kind){return one(pool,"SELECT ch.*,b.name,c.name AS company_name,("+active+") AS allowed FROM "+joined+" WHERE ch.public_key=$1 AND ch.kind=$2 AND "+base,[key,kind])},
  async saveWidget(bot,settings,key,actor){
   return one(pool,"WITH changed AS (UPDATE public.knj_bot_channels ch SET widget=$2::jsonb,widget_key=coalesce(ch.widget_key,$3),updated_at=now() FROM public.knj_managed_bots b JOIN public.knj_companies c ON c.id=b.company_id WHERE ch.bot_id=b.id AND ch.bot_id=$1 AND ch.kind='webchat' AND "+active+" RETURNING ch.bot_id), audit AS (INSERT INTO public.knj_tenant_audit(bot_id,actor,action) SELECT bot_id,$4,'channel:webchat:widget' FROM changed) SELECT bot_id FROM changed",[bot,JSON.stringify(settings),key,actor]);
  },
  async widgetConfig(key,site){
   return one(pool,"SELECT ch.bot_id,ch.public_key,ch.widget,b.name,c.name AS company_name FROM "+joined+" WHERE ch.widget_key=$1 AND ch.kind='webchat' AND ch.enabled AND ch.widget->>'enabled'='true' AND (ch.widget->'sites') ? $2::text AND "+active,[key,site]);
  },
  async webConfigure(bot,key,actor){
   return one(pool,"WITH changed AS (INSERT INTO public.knj_bot_channels(bot_id,kind,public_key,enabled) SELECT b.id,'webchat',$2,true FROM public.knj_managed_bots b JOIN public.knj_companies c ON c.id=b.company_id WHERE b.id=$1 AND "+base+" ON CONFLICT(bot_id,kind) DO UPDATE SET enabled=true,updated_at=now() RETURNING bot_id,public_key,enabled), audit AS (INSERT INTO public.knj_tenant_audit(bot_id,actor,action) SELECT bot_id,$3,'channel:webchat:enable' FROM changed) SELECT public_key,enabled FROM changed",[bot,key,actor]);
  },
  async telegramPrepare(bot,{key,providerId,username,cipher,hash},actor){
   return one(pool,"WITH changed AS (INSERT INTO public.knj_bot_channels(bot_id,kind,public_key,provider_id,username,secret_cipher,webhook_hash,enabled) SELECT b.id,'telegram',$2,$3,$4,$5,$6,false FROM public.knj_managed_bots b JOIN public.knj_companies c ON c.id=b.company_id WHERE b.id=$1 AND "+base+" ON CONFLICT(bot_id,kind) DO UPDATE SET enabled=false,username=excluded.username,secret_cipher=excluded.secret_cipher,webhook_hash=excluded.webhook_hash,updated_at=now() WHERE knj_bot_channels.provider_id=excluded.provider_id AND knj_bot_channels.public_key=excluded.public_key RETURNING bot_id,public_key), audit AS (INSERT INTO public.knj_tenant_audit(bot_id,actor,action) SELECT bot_id,$7,'channel:telegram:configure' FROM changed) SELECT public_key FROM changed",[bot,key,providerId,username,cipher,hash,actor]);
  },
  async enableTelegram(bot,hash,actor){
   return one(pool,"WITH changed AS (UPDATE public.knj_bot_channels ch SET enabled=true,updated_at=now() FROM public.knj_managed_bots b JOIN public.knj_companies c ON c.id=b.company_id WHERE ch.bot_id=b.id AND ch.bot_id=$1 AND ch.kind='telegram' AND ch.webhook_hash=$2 AND "+base+" RETURNING ch.bot_id), audit AS (INSERT INTO public.knj_tenant_audit(bot_id,actor,action) SELECT bot_id,$3,'channel:telegram:enable' FROM changed) SELECT bot_id FROM changed",[bot,hash,actor]);
  },
  async disable(bot,kind,actor){
   return one(pool,"WITH changed AS (UPDATE public.knj_bot_channels ch SET enabled=false,updated_at=now() FROM public.knj_managed_bots b JOIN public.knj_companies c ON c.id=b.company_id WHERE ch.bot_id=b.id AND ch.bot_id=$1 AND ch.kind=$2 AND "+base+" RETURNING ch.bot_id), audit AS (INSERT INTO public.knj_tenant_audit(bot_id,actor,action) SELECT bot_id,$3,'channel:'||$2||':pause' FROM changed) SELECT bot_id FROM changed",[bot,kind,actor]);
  },
  async receive({bot,kind,key,webhookHash=null,peer,name,external,body}){
   const q=await pool.connect();
   try{
    await q.query('BEGIN');
    const channel=await one(q,"SELECT ch.bot_id FROM "+joined+" WHERE ch.bot_id=$1 AND ch.kind=$2 AND ch.public_key=$3 AND ch.enabled AND (ch.kind='webchat' OR ch.webhook_hash=$4) AND "+active+" FOR UPDATE OF ch",[bot,kind,key,webhookHash]);
    if(!channel){await q.query('ROLLBACK');return {status:'inactive'}}
    const existing=await one(q,"SELECT t.id,m.id AS message_id FROM public.knj_channel_threads t LEFT JOIN public.knj_channel_messages m ON m.thread_id=t.id AND m.external_id=$4 AND m.direction='in' WHERE t.bot_id=$1 AND t.kind=$2 AND t.peer=$3",[bot,kind,peer,external]);
    if(existing?.message_id){await q.query('COMMIT');return {status:'duplicate',thread:String(existing.id)}}
    const count=await one(q,"SELECT count(*)::int AS total,count(*) FILTER(WHERE t.peer=$3)::int AS peer FROM public.knj_channel_messages m JOIN public.knj_channel_threads t ON t.id=m.thread_id WHERE t.bot_id=$1 AND t.kind=$2 AND m.direction='in' AND m.created_at>now()-interval '1 minute'",[bot,kind,peer]);
    if(count.total>=120||count.peer>=12){await q.query('ROLLBACK');return {status:'rate'}}
    const queued=await one(q,"SELECT count(*)::int AS count FROM public.knj_channel_messages m JOIN public.knj_channel_threads t ON t.id=m.thread_id WHERE t.bot_id=$1 AND m.status IN ('queued','processing')",[bot]);
    if(queued.count>=100){await q.query('ROLLBACK');return {status:'rate'}}
    const thread=await one(q,"INSERT INTO public.knj_channel_threads(bot_id,kind,peer,name) VALUES($1,$2,$3,$4) ON CONFLICT(bot_id,kind,peer) DO UPDATE SET name=CASE WHEN excluded.name='' THEN knj_channel_threads.name ELSE excluded.name END RETURNING id",[bot,kind,peer,name]);
    await q.query("INSERT INTO public.knj_channel_messages(thread_id,external_id,direction,body,status) VALUES($1,$2,'in',$3,'queued')",[thread.id,external,body]);
    await q.query('COMMIT');return {status:'queued',thread:String(thread.id)};
   }catch(e){await q.query('ROLLBACK').catch(()=>{});throw e}finally{q.release()}
  },
  async visitorMessages(bot,peer){
   return (await pool.query("SELECT id::text,direction,body,created_at,status,source FROM (SELECT m.id,m.direction,m.body,m.created_at,m.status,m.source FROM public.knj_channel_messages m JOIN public.knj_channel_threads t ON t.id=m.thread_id WHERE t.bot_id=$1 AND t.kind='webchat' AND t.peer=$2 ORDER BY m.id DESC LIMIT 100) recent ORDER BY id::bigint",[bot,peer])).rows;
  },
  async operatorThreads(bot,actor,kind='webchat'){
   return (await pool.query(`SELECT recent.id::text,recent.kind,recent.name,recent.manual,recent.body,recent.created_at,recent.direction,
    (SELECT count(*)::int FROM public.knj_channel_messages m WHERE m.thread_id=recent.id
      AND m.direction='in' AND m.id>coalesce(r.through_id,0)) AS unread
    FROM (SELECT t.id,t.kind,t.name,t.manual,last_msg.id AS latest,last_msg.body,last_msg.created_at,last_msg.direction
     FROM public.knj_channel_threads t JOIN LATERAL
      (SELECT id,left(body,150) AS body,created_at,direction FROM public.knj_channel_messages
       WHERE thread_id=t.id ORDER BY id DESC LIMIT 1) last_msg ON true
     WHERE t.bot_id=$1 AND t.kind=$3 ORDER BY last_msg.id DESC LIMIT 200) recent
    LEFT JOIN public.knj_operator_reads r ON r.thread_id=recent.id AND r.actor=$2
    ORDER BY recent.latest DESC`,[bot,actor,kind])).rows;
  },
  async operatorRead(bot,id,actor,through,kind='webchat'){
   await pool.query(`INSERT INTO public.knj_operator_reads AS r(thread_id,actor,through_id)
    SELECT t.id,$3,m.id FROM public.knj_channel_threads t JOIN public.knj_channel_messages m ON t.id=m.thread_id
    WHERE t.bot_id=$1 AND t.kind=$5 AND t.id=$2 AND m.id=$4
    ON CONFLICT(thread_id,actor) DO UPDATE SET through_id=excluded.through_id
    WHERE r.through_id<excluded.through_id`,[bot,id,actor,through,kind]);
  },
  async threads(bot,kind='all'){
   return (await pool.query("SELECT t.id::text,t.kind,t.name,t.manual,t.stage,latest.body,latest.created_at,latest.direction,latest.status FROM public.knj_channel_threads t JOIN LATERAL (SELECT body,created_at,direction,status,id FROM public.knj_channel_messages m WHERE m.thread_id=t.id ORDER BY m.id DESC LIMIT 1) latest ON true WHERE t.bot_id=$1 AND ($2='all' OR t.kind=$2) ORDER BY latest.id DESC LIMIT 200",[bot,kind])).rows;
  },
  async thread(bot,id){return one(pool,"SELECT t.id::text,t.kind,t.peer,t.name,t.manual,t.stage,ch.enabled,("+active+") AS allowed FROM public.knj_channel_threads t JOIN public.knj_bot_channels ch ON ch.bot_id=t.bot_id AND ch.kind=t.kind JOIN public.knj_managed_bots b ON b.id=ch.bot_id JOIN public.knj_companies c ON c.id=b.company_id WHERE t.bot_id=$1 AND t.id=$2 AND "+base,[bot,id])},
  async history(bot,thread,before=null){
   return (await pool.query("SELECT id::text,direction,body,status,source,created_at FROM (SELECT m.id,m.direction,m.body,m.status,m.source,m.created_at FROM public.knj_channel_messages m JOIN public.knj_channel_threads t ON t.id=m.thread_id WHERE t.bot_id=$1 AND t.id=$2 AND ($3::bigint IS NULL OR m.direction='out' OR m.id<$3::bigint) ORDER BY m.id DESC LIMIT 100) recent ORDER BY id::bigint",[bot,thread,before])).rows;
  },
  async setThread(bot,id,{manual=null,stage=null},actor){
   return one(pool,"WITH changed AS (UPDATE public.knj_channel_threads t SET manual=coalesce($3::boolean,t.manual),stage=coalesce($4::text,t.stage) FROM public.knj_bot_channels ch JOIN public.knj_managed_bots b ON b.id=ch.bot_id JOIN public.knj_companies c ON c.id=b.company_id WHERE t.bot_id=$1 AND t.id=$2 AND ch.bot_id=t.bot_id AND ch.kind=t.kind AND "+active+" RETURNING t.bot_id,t.id), audit AS (INSERT INTO public.knj_tenant_audit(bot_id,actor,action) SELECT bot_id,$5,'channel:thread:update' FROM changed) SELECT id FROM changed",[bot,id,manual,stage,actor]);
  },
  async reserve(bot,kind){
   return !!await one(pool,"INSERT INTO public.knj_runtime_usage(bot_id,period,replies) SELECT b.id,to_char(now() AT TIME ZONE 'UTC','YYYY-MM'),1 FROM "+joined+" WHERE ch.bot_id=$1 AND ch.kind=$2 AND ch.enabled AND b.ai_enabled AND b.reply_limit>0 AND "+active+" ON CONFLICT(bot_id,period) DO UPDATE SET replies=knj_runtime_usage.replies+1 WHERE knj_runtime_usage.replies<(SELECT reply_limit FROM public.knj_managed_bots WHERE id=$1) RETURNING replies",[bot,kind]);
  },
  async expireClaims(){await pool.query("UPDATE public.knj_channel_messages SET status='uncertain' WHERE status='processing' AND claimed_at<now()-interval '5 minutes'")},
  async claim(limit){
   return (await pool.query("WITH pending AS (SELECT m.id FROM public.knj_channel_messages m WHERE m.status='queued' AND NOT EXISTS(SELECT 1 FROM public.knj_channel_messages older WHERE older.thread_id=m.thread_id AND (older.status='processing' OR (older.status='queued' AND older.id<m.id))) ORDER BY m.id LIMIT $1 FOR UPDATE OF m SKIP LOCKED), claimed AS (UPDATE public.knj_channel_messages m SET status='processing',claimed_at=now() FROM pending WHERE m.id=pending.id RETURNING m.id,m.thread_id,m.body) SELECT m.id::text,m.thread_id::text,m.body,t.bot_id::text,t.kind,t.peer FROM claimed m JOIN public.knj_channel_threads t ON t.id=m.thread_id",[limit])).rows;
  },
  async finish(id,status,source=null,answer=null,external=null){
   return one(pool,"WITH changed AS (UPDATE public.knj_channel_messages SET status=$2,source=$3 WHERE id=$1 AND status='processing' RETURNING thread_id), outgoing AS (INSERT INTO public.knj_channel_messages(thread_id,external_id,direction,body,status,source) SELECT thread_id,$5,'out',$4,'sent',$3 FROM changed WHERE $4::text IS NOT NULL ON CONFLICT DO NOTHING) SELECT thread_id FROM changed",[id,status,source,answer,external]);
  },
  async manualMessage(bot,id,external,body,source='manual'){
   return one(pool,"INSERT INTO public.knj_channel_messages(thread_id,external_id,direction,body,status,source) SELECT t.id,$3,'out',$4,'sent',$5 FROM public.knj_channel_threads t WHERE t.bot_id=$1 AND t.id=$2 ON CONFLICT DO NOTHING RETURNING id",[bot,id,external,body,source]);
  }
 };
}

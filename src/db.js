import pg from 'pg';
const {Pool}=pg;
export function createDatabase(url=process.env.DATABASE_URL){
  if(!url) throw new Error('DATABASE_URL is required');
  const parsed=new URL(url);
  if(!['postgres:','postgresql:'].includes(parsed.protocol)) throw new Error('Invalid database protocol');
  // Require verified TLS for the external database. Trust a private CA via NODE_EXTRA_CA_CERTS if needed.
  for(const key of ['sslmode','sslcert','sslkey','sslrootcert','uselibpqcompat']) parsed.searchParams.delete(key);
  const mode=process.env.DATABASE_TLS_MODE||'verify-full';
  if(!['verify-full','require'].includes(mode))throw new Error('Invalid DATABASE_TLS_MODE');
  const ca=process.env.DATABASE_CA_BASE64?Buffer.from(process.env.DATABASE_CA_BASE64,'base64').toString('utf8'):undefined;
  if(mode==='require')console.warn('Database TLS encryption enabled without certificate verification; use verify-full for production');
  const pool=new Pool({connectionString:parsed.toString(),ssl:{rejectUnauthorized:mode==='verify-full',...(ca?{ca}:{})},max:4,connectionTimeoutMillis:5000,idleTimeoutMillis:30000,statement_timeout:10000});
  pool.on('error',()=>console.error('Database idle connection error'));
  return {
    async init(){
      await pool.query(`CREATE TABLE IF NOT EXISTS public.knj_bot_messages (
        id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        contact_id TEXT NOT NULL,
        incoming TEXT NOT NULL,
        outgoing TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`);
      await pool.query('CREATE INDEX IF NOT EXISTS knj_bot_messages_contact_idx ON public.knj_bot_messages (contact_id, id DESC)');
    },
    async initInbox(){
      await pool.query("CREATE TABLE IF NOT EXISTS public.knj_chat_events (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, contact_id text NOT NULL, direction text NOT NULL CHECK(direction IN ('in','out')), body text NOT NULL, source text NOT NULL, external_id text UNIQUE, created_at timestamptz NOT NULL DEFAULT now())");
      await pool.query("CREATE INDEX IF NOT EXISTS knj_chat_events_contact_idx ON public.knj_chat_events(contact_id,id DESC)");
      await pool.query("CREATE TABLE IF NOT EXISTS public.knj_chat_modes (contact_id text PRIMARY KEY, manual boolean NOT NULL DEFAULT false)");
      await pool.query("INSERT INTO public.knj_chat_events(contact_id,direction,body,source,external_id,created_at) SELECT contact_id,'in',incoming,'legacy','legacy-in-'||id,created_at FROM public.knj_bot_messages WHERE incoming<>'' UNION ALL SELECT contact_id,'out',outgoing,'legacy','legacy-out-'||id,created_at FROM public.knj_bot_messages WHERE outgoing<>'' ON CONFLICT(external_id) DO NOTHING");
    },
    async chatEvent(contact,direction,body,source,externalId=null,date=new Date()){const r=await pool.query("INSERT INTO public.knj_chat_events(contact_id,direction,body,source,external_id,created_at) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(external_id) DO NOTHING RETURNING id",[contact,direction,body.slice(0,8000),source,externalId,date]);return r.rowCount>0},
    async chatList(){const {rows}=await pool.query("SELECT DISTINCT ON (contact_id) contact_id,body,direction,created_at FROM public.knj_chat_events ORDER BY contact_id,created_at DESC,id DESC");return rows.sort((a,b)=>new Date(b.created_at)-new Date(a.created_at)).slice(0,200)},
    async chatHistory(contact){const {rows}=await pool.query("SELECT * FROM public.knj_chat_events WHERE contact_id=$1 ORDER BY created_at DESC,id DESC LIMIT 200",[contact]);return rows.reverse()},
    async chatMode(contact){const {rows}=await pool.query("SELECT manual FROM public.knj_chat_modes WHERE contact_id=$1",[contact]);return rows[0]?.manual===true},
    async setChatMode(contact,manual){await pool.query("INSERT INTO public.knj_chat_modes(contact_id,manual) VALUES($1,$2) ON CONFLICT(contact_id) DO UPDATE SET manual=excluded.manual",[contact,manual])},
    async save(contact,incoming,outgoing){
      await pool.query('INSERT INTO public.knj_bot_messages (contact_id,incoming,outgoing) VALUES ($1,$2,$3)',[String(contact),String(incoming).slice(0,8000),String(outgoing).slice(0,4000)]);
    },
    async stats(){
      const {rows}=await pool.query("SELECT count(*) FILTER (WHERE direction='out')::text AS messages, count(DISTINCT contact_id)::text AS contacts, count(*) FILTER (WHERE created_at >= now() - interval '24 hours')::text AS today FROM public.knj_chat_events");
      return rows[0];
    },
    async recent(){
      const {rows}=await pool.query("SELECT contact_id, incoming, outgoing, created_at FROM public.knj_bot_messages ORDER BY id DESC LIMIT 30");
      return rows;
    },
    async initStudio(){await pool.query("CREATE TABLE IF NOT EXISTS public.knj_ai_settings (id integer PRIMARY KEY CHECK(id=1), config jsonb NOT NULL, secret text NOT NULL)")},
    async loadStudio(){const {rows}=await pool.query("SELECT config,secret FROM public.knj_ai_settings WHERE id=1");return rows[0]},
    async saveStudio(config,secret){await pool.query("INSERT INTO public.knj_ai_settings(id,config,secret) VALUES(1,$1,$2) ON CONFLICT(id) DO UPDATE SET config=excluded.config,secret=excluded.secret",[JSON.stringify(config),secret])},
    async contacts(){const {rows}=await pool.query("SELECT contact_id,count(*)::text AS messages,max(created_at) AS last_seen FROM public.knj_chat_events GROUP BY contact_id ORDER BY last_seen DESC LIMIT 200");return rows},
    async health(){await pool.query('SELECT 1')},
    async close(){await pool.end()}
  };
}

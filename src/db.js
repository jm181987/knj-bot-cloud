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
    async save(contact,incoming,outgoing){
      await pool.query('INSERT INTO public.knj_bot_messages (contact_id,incoming,outgoing) VALUES ($1,$2,$3)',[String(contact),String(incoming).slice(0,8000),String(outgoing).slice(0,4000)]);
    },
    async stats(){
      const {rows}=await pool.query("SELECT count(*)::text AS messages, count(DISTINCT contact_id)::text AS contacts, count(*) FILTER (WHERE created_at >= now() - interval '24 hours')::text AS today FROM public.knj_bot_messages");
      return rows[0];
    },
    async recent(){
      const {rows}=await pool.query("SELECT contact_id, incoming, outgoing, created_at FROM public.knj_bot_messages ORDER BY id DESC LIMIT 30");
      return rows;
    },
    async initStudio(){await pool.query("CREATE TABLE IF NOT EXISTS public.knj_ai_settings (id integer PRIMARY KEY CHECK(id=1), config jsonb NOT NULL, secret text NOT NULL)")},
    async loadStudio(){const {rows}=await pool.query("SELECT config,secret FROM public.knj_ai_settings WHERE id=1");return rows[0]},
    async saveStudio(config,secret){await pool.query("INSERT INTO public.knj_ai_settings(id,config,secret) VALUES(1,$1,$2) ON CONFLICT(id) DO UPDATE SET config=excluded.config,secret=excluded.secret",[JSON.stringify(config),secret])},
    async contacts(){const {rows}=await pool.query("SELECT contact_id,count(*)::text AS messages,max(created_at) AS last_seen FROM public.knj_bot_messages GROUP BY contact_id ORDER BY last_seen DESC LIMIT 200");return rows},
    async health(){await pool.query('SELECT 1')},
    async close(){await pool.end()}
  };
}

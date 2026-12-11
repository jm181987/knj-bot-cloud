import {randomBytes,scryptSync,timingSafeEqual} from 'node:crypto';
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const html=(res,status,body)=>{res.writeHead(status,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; img-src data:; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"});res.end(body)};
const page=(title,body)=>`<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} | KNJ BOT CLOUD</title><style>*{box-sizing:border-box}body{margin:0;background:#0b1220;color:#e6edf8;font:16px system-ui;line-height:1.5}main{max-width:1100px;margin:auto;padding:32px 20px}header{display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid #26354b;padding-bottom:18px;gap:16px}strong,a{color:#7dd3fc}h1{font-size:30px}small,p{color:#a7b7cc}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:14px}.card,form.login{padding:22px;background:#111e30;border:1px solid #26354b;border-radius:14px}form.login{max-width:440px;margin:50px auto}label{display:block;margin-top:16px}input{width:100%;padding:12px;border:1px solid #456078;border-radius:8px;background:#0b1220;color:white}button{padding:10px 16px;border:0;border-radius:8px;background:#7dd3fc;color:#102030;font-weight:bold;cursor:pointer}form.login button{margin-top:22px;width:100%}table{width:100%;border-collapse:collapse;font-size:14px}td,th{padding:12px;text-align:left;border-bottom:1px solid #26354b;overflow-wrap:anywhere;max-width:300px}section{margin-top:28px}.scroll{overflow:auto}.metric{font-size:30px;font-weight:bold}.error{color:#fca5a5}</style></head><body><main><header><b>KNJ BOT <strong>CLOUD</strong></b><small>Administración</small></header>${body}</main></body></html>`;
const cookieName='__Host-knj_session';
const ttl=8*3600000;
const redirect=(res,path,headers={})=>{res.writeHead(303,{Location:path,'Cache-Control':'no-store',...headers});res.end()};
const readForm=async req=>{if(!String(req.headers['content-type']||'').startsWith('application/x-www-form-urlencoded'))throw Error('content type');let body='';for await(const chunk of req){body+=chunk.toString();if(Buffer.byteLength(body)>4096)throw Error('body too large')}return new URLSearchParams(body)};
export function createAdmin({db,aiEnabled,env=process.env,status=()=>({database:'unknown',bot:'unknown'}),connection=()=>({status:'starting',qr:null})}){
 const email=String(env.ADMIN_EMAIL||'').trim().toLowerCase(),password=env.ADMIN_PASSWORD||'';
 const enabled=!!email&&password.length>=16;
 const salt=randomBytes(32),expected=enabled?scryptSync(password,salt,64):null;
 const sessions=new Map();let failures=0,blockedUntil=0,windowStart=Date.now();
 const cleanup=()=>{for(const [id,s] of sessions)if(s.expires<=Date.now())sessions.delete(id)};
 const session=req=>{cleanup();const id=String(req.headers.cookie||'').split(';').map(x=>x.trim()).find(x=>x.startsWith(cookieName+'='))?.slice(cookieName.length+1);return {id,data:sessions.get(id)}};
 const login=(res,msg='',status=200)=>html(res,status,page('Acceso',`<form class="login" method="post" action="/login"><h1>Iniciar sesión</h1><p>Acceso del superadministrador</p>${msg?'<p class="error">'+esc(msg)+'</p>':''}<label>Correo<input name="email" type="email" autocomplete="username" required></label><label>Contraseña<input name="password" type="password" autocomplete="current-password" required></label><button>Ingresar</button></form>`));
 return async function admin(req,res){
  const path=new URL(req.url,'http://localhost').pathname;
  if(!['/login','/dashboard','/logout','/connections'].includes(path))return false;
  if(!enabled){html(res,req.method==='GET'?200:503,page('Configuración','<form class="login"><h1>Bienvenido a KNJ BOT CLOUD</h1><p>El servidor web está disponible. El acceso administrativo todavía no está habilitado.</p><p>Configura ADMIN_EMAIL y ADMIN_PASSWORD (mínimo 16 caracteres) en Coolify y vuelve a desplegar.</p><label>Correo<input type="email" disabled></label><label>Contraseña<input type="password" disabled></label><button type="button" disabled>Ingresar</button></form>'));return true}
  const {id,data}=session(req);
  if(path==='/login'&&req.method==='GET'){if(data)redirect(res,'/dashboard');else login(res);return true}
  if(path==='/login'&&req.method==='POST'){
   if(req.headers['sec-fetch-site']==='cross-site'){html(res,403,page('Acceso','Solicitud rechazada'));return true}
   const now=Date.now();if(now-windowStart>600000){failures=0;windowStart=now}
   if(now<blockedUntil){login(res,'Demasiados intentos. Intenta más tarde.',429);return true}
   let form;try{form=await readForm(req)}catch{login(res,'Solicitud inválida.',400);return true}
   const supplied=scryptSync(form.get('password')||'',salt,64);
   if(!timingSafeEqual(expected,supplied)||String(form.get('email')||'').trim().toLowerCase()!==email){failures++;if(failures>=5){blockedUntil=now+60000;failures=0}login(res,'Credenciales incorrectas.',401);return true}
   failures=0;cleanup();if(id)sessions.delete(id);if(sessions.size>=100)sessions.delete(sessions.keys().next().value);
   const token=randomBytes(32).toString('hex');sessions.set(token,{expires:now+ttl,csrf:randomBytes(32).toString('hex')});
   redirect(res,'/dashboard',{'Set-Cookie':cookieName+'='+token+'; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=28800'});return true;
  }
  if(!data){redirect(res,'/login');return true}
  if(path==='/logout'&&req.method==='POST'){let form;try{form=await readForm(req)}catch{html(res,400,page('Error','Solicitud inválida'));return true}if(form.get('csrf')!==data.csrf){html(res,403,page('Error','Solicitud rechazada'));return true}sessions.delete(id);redirect(res,'/login',{'Set-Cookie':cookieName+'=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0'});return true}
  if(path==='/connections'&&req.method==='GET'){
   const current=connection();
   const labels={starting:'Esperando inicialización',connecting:'Conectando',pairing:'Escanea el código QR',waiting:'Esperando un nuevo QR',connected:'Conectado',disconnected:'Desconectado'};
   let image='';
   if(current.qr){try{const {default:QRCode}=await import('qrcode');const url=await QRCode.toDataURL(current.qr,{width:300,margin:4,errorCorrectionLevel:'M'});image='<img alt="Código QR de vinculación" width="300" height="300" style="max-width:100%;height:auto;border-radius:12px" src="'+esc(url)+'">'}catch{image='<p class="error">No fue posible generar el QR. Recarga la página.</p>'}}
   html(res,200,page('Conexiones',`<p><a href="/dashboard">Panel de control</a> / Conexiones</p><h1>Conexiones WhatsApp</h1><section class="card"><small>Instancia principal</small><h2>${esc(labels[current.status]||'Estado desconocido')}</h2>${current.phone?'<p>Número: '+esc(current.phone)+'</p>':''}${image}${current.qr?'<p>Abre WhatsApp en tu teléfono, entra en Dispositivos vinculados y selecciona Vincular un dispositivo. Escanea el código antes de que caduque.</p>':current.status==='connected'?'<p>La sesión está vinculada. No necesitas escanear otro código.</p>':'<p>Si no aparece un QR, verifica el estado del motor y recarga. No se eliminan sesiones automáticamente.</p>'}<p><a href="/connections">Actualizar estado / QR</a></p><small>El QR es privado y temporal. No lo compartas.</small></section>`));return true
  }
  if(path==='/dashboard'&&req.method==='GET'){
   let stats={messages:'—',contacts:'—',today:'—'},recent=[],dbOk=false;try{[stats,recent]=await Promise.all([db.stats(),db.recent()]);dbOk=true}catch{} const service=status();
   html(res,200,page('Panel',`<h1>Panel de control</h1><p><a href="/connections">Conexiones WhatsApp · Vincular dispositivo</a></p><p>Superadministrador · ${esc(email)}</p><div class="grid">${[['Respuestas registradas',stats.messages],['Contactos',stats.contacts],['Últimas 24 horas',stats.today],['Inteligencia artificial',aiEnabled?'Configurada':'Desactivada']].map(([k,v])=>'<div class="card"><small>'+esc(k)+'</small><div class="metric">'+esc(v)+'</div></div>').join('')}</div><section class="card"><h2>Estado del servicio</h2><p>PostgreSQL: ${dbOk?'accesible':'no disponible; revisa los registros del contenedor'}. Motor de WhatsApp: ${esc(service.bot)}. Consulta el estado de vinculación en <a href="/connections">Conexiones</a>. La IA se configura mediante variables de entorno.</p></section><section class="card scroll"><h2>Conversaciones recientes</h2><table><thead><tr><th>Contacto</th><th>Entrada</th><th>Respuesta</th><th>Fecha</th></tr></thead><tbody>${recent.map(r=>'<tr>'+[r.contact_id,r.incoming,r.outgoing,new Date(r.created_at).toISOString()].map(v=>'<td>'+esc(v)+'</td>').join('')+'</tr>').join('')||'<tr><td colspan="4">Sin conversaciones disponibles</td></tr>'}</tbody></table></section><section><form method="post" action="/logout"><input type="hidden" name="csrf" value="${esc(data.csrf)}"><button>Cerrar sesión</button></form></section>`));return true
  }
  html(res,405,page('Error','Método no permitido'));return true;
 };
}

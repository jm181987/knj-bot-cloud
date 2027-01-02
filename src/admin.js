import {manageLink,publicLink} from './pair-link.js';
import {PROMPT_MAX_LENGTH} from './prompt-limit.js';
import {workspacePanel} from './workspace-panels.js';
import {agendaView} from './booking.js';
import {channelBotPicker,channelPanelRequest} from './channel-panel.js';
import {flowBotList,flowRequest} from './visual-flow-view.js';
import {duplicationInput} from './bot-duplication.js';
import {managementPanelView,managementIssuedView,managementContract,validManagementTab,panelKeyInput,panelKeyId,environmentKeyData,environmentKey} from './management-panel.js';
import {contactDirectory} from './contact-directory.js';
import {readChatAttachment,safeAttachmentName,inlineAttachmentMime,attachmentRange} from './chat-attachments.js';
import {sampleVoice} from './voice-picker.js';
import {manifest,icons,worker,offline,offlineCSS,normalizeIcon} from './pwa.js';
import {profitabilityView,economicsInput,rateInput,decimal} from './profitability.js';
import {brandMark,brandOrigin,brandingView,validateBrandImage} from './branding.js';
import {upgradeManagementInput,upgradeInbox} from './upgrade-inbox.js';
import {telegramConfig,telegramConfigured,upgradeMessage,sendUpgradeTelegram} from './plan-telegram.js';
import {runtimeTelegramEnabled} from './runtime-telegram.js';
import {aiTelegramEnabled} from './ai-alerts.js';
import {quotaTelegramEnabled} from './quota-alerts.js';
import {planUsage} from './plan-usage.js';
import {trashInput,trashView} from './trash.js';
import {accessModule,workspaceView,contactInput,taskInput,textField,entityId} from './tenant-workspace.js';
import {inboxView,canSend,validContact} from './customer-inbox.js';
import {chatSearchResponse} from './chat-search.js';
import {messageMarksResponse} from './message-marks.js';
import {runtimeView} from './runtime-view.js';
import {customerLogin,portalView,validTicket} from './customer-portal.js';
import {createExtensionSessions,extensionPasswordMinLength} from './extension-session.js';
import {customerUrl} from './client-home.js';
import {accountInput,accountEditInput,accountsView} from './central-accounts.js';
import {clientHome,teamView} from './client-home.js';
import {activationInput,renewalInput,superView} from './superadmin.js';
import {aiStatus,aiStatusIndicator} from './ai-status.js';
import {scheduledRequest} from './scheduled-messages.js';
import {dataSourcesRequest} from './data-sources.js';
import {approvalInput,deploymentReceipt} from './provisioning.js';
import {applicationInput,createSignupGuard,publicPlans,applicationsView} from './onboarding.js';
import {botInput,botsView,newBotToken,tokenHash} from './entitlements.js';
import {subscription,commercialPath,subscriptionView} from './subscription.js';
import {companyInput,paymentInput,companyView} from './saas.js';
import {flowInput,flowsView} from './flows.js';
import {quoteInput,fieldInput,fieldValue,advancedView} from './advanced-crm.js';
import {pdfText,officeText} from './media.js';
import {parseContacts,crmToolsView} from './crm-tools.js';
import {connectionView,assistantView,automationView,knowledgeView} from './bot-settings.js';
import {conversationTurns} from './conversation.js';
import {kanban,moveInput} from './kanban.js';
import {amount,quantity,currencies,quoteStates,csvCell} from './commercial.js';
import {crmInput,ruleInput,stages} from './workspace.js';
import {canAccess,normalizeEmail,normalizeAccessPassword,hashPassword,verifyPassword,roles} from './access.js';
import {randomBytes,scryptSync,timingSafeEqual} from 'node:crypto';
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function adminContentSecurityPolicy(path,env=process.env){let origin;try{const u=new URL(env.CHANNEL_PUBLIC_BASE_URL||env.SAAS_PUBLIC_URL||'https://bots.knjpro.site');origin=u.protocol==='https:'&&!u.username&&!u.password?u.origin:brandOrigin(env)}catch{origin=brandOrigin(env)}return "default-src 'none'; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; manifest-src 'self'; worker-src 'self'; img-src data: 'self'"+(path==='/customer-inbox'?' blob:':'')+"; media-src 'self'"+(path==='/customer-inbox'?' blob:':'')+"; frame-src "+(path==='/customer-inbox'?"'self'":"'none'")+"; form-action 'self' "+origin+(path==='/channels'?' https://www.facebook.com https://facebook.com':'')+"; base-uri 'none'; frame-ancestors 'none'"}
const html=(res,status,body)=>{res.writeHead(status,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Referrer-Policy':'no-referrer','Content-Security-Policy':adminContentSecurityPolicy(pageContext.getStore()?.path)});res.end(body)};
import {page,pageContext} from './layout.js';
import {readFileSync} from 'node:fs';
const assets=new Map([['/assets/app.css',['text/css; charset=utf-8',readFileSync(new URL('./app.css',import.meta.url))]],['/assets/app.js',['application/javascript; charset=utf-8',readFileSync(new URL('./app-ui.js',import.meta.url))]]]);
assets.set('/assets/agenda.js',['application/javascript; charset=utf-8',readFileSync(new URL('./agenda-ui.js',import.meta.url))]);
assets.set('/assets/kanban.js',['application/javascript; charset=utf-8',readFileSync(new URL('./kanban-ui.js',import.meta.url))]);
assets.set('/assets/knowledge-import.js',['application/javascript; charset=utf-8',readFileSync(new URL('./knowledge-import.js',import.meta.url))]);
assets.set('/assets/settings.js',['application/javascript; charset=utf-8',readFileSync(new URL('./settings-ui.js',import.meta.url))]);
assets.set('/assets/prompt-builder.js',['application/javascript; charset=utf-8',readFileSync(new URL('./prompt-builder.cjs',import.meta.url))]);
assets.set('/assets/assistant.js',['application/javascript; charset=utf-8',readFileSync(new URL('./assistant-ui.js',import.meta.url))]);
assets.set('/assets/customer-entry.js',['application/javascript; charset=utf-8',readFileSync(new URL('./customer-entry.js',import.meta.url))]);
assets.set('/assets/voice-speed.js',['application/javascript; charset=utf-8',readFileSync(new URL('./voice-speed-ui.js',import.meta.url))]);
assets.set('/assets/runtime-qr.js',['application/javascript; charset=utf-8',readFileSync(new URL('./runtime-qr.js',import.meta.url))]);
assets.set('/assets/customer-inbox.js',['application/javascript; charset=utf-8',readFileSync(new URL('./customer-inbox-ui.js',import.meta.url))]);
 assets.set('/assets/contact-directory.js',['application/javascript; charset=utf-8',readFileSync(new URL('./contact-directory-ui.js',import.meta.url))]);
assets.set('/assets/workspace-panels.js',['application/javascript; charset=utf-8',readFileSync(new URL('./workspace-panels-ui.js',import.meta.url))]);
assets.set('/assets/customer-alerts.js',['application/javascript; charset=utf-8',readFileSync(new URL('./customer-alerts.js',import.meta.url))]);
assets.set('/assets/branding.js',['application/javascript; charset=utf-8',readFileSync(new URL('./branding-ui.js',import.meta.url))]);
assets.set('/assets/pwa.js',['application/javascript; charset=utf-8',readFileSync(new URL('./pwa-ui.js',import.meta.url))]);
assets.set('/assets/channel.css',['text/css; charset=utf-8',readFileSync(new URL('./channel.css',import.meta.url))]);
assets.set('/assets/channel-ui.js',['application/javascript; charset=utf-8',readFileSync(new URL('./channel-ui.js',import.meta.url))]);
assets.set('/assets/visual-flow.js',['application/javascript; charset=utf-8',readFileSync(new URL('./visual-flow-ui.js',import.meta.url))]);
assets.set('/assets/management-panel.js',['application/javascript; charset=utf-8',readFileSync(new URL('./management-panel-ui.js',import.meta.url))]);
for(const file of ['pair.css','pair.js','pair-share.js'])assets.set('/assets/'+file,[file.endsWith('.css')?'text/css':'application/javascript',readFileSync(new URL('./'+file,import.meta.url))]);
const cookieName='__Host-knj_session';
const ttl=8*3600000;
const redirect=(res,path,headers={})=>{res.writeHead(303,{Location:path,'Cache-Control':'no-store',...headers});res.end()};
const readForm=async req=>{if(!String(req.headers['content-type']||'').startsWith('application/x-www-form-urlencoded'))throw Error('content type');let body='';for await(const chunk of req){body+=chunk.toString();if(Buffer.byteLength(body)>262144)throw Error('body too large')}return new URLSearchParams(body)};
async function savePrompt(res,path,multibot,bot,form){
 try{
  const result=await multibot.save(bot,{prompt:form.get('prompt'),enabled:form.get('enabled')==='yes'});
  redirect(res,path+'?bot='+encodeURIComponent(bot)+'&saved='+(result?.activationBlocked?'inactive':'1')+'#prompt-settings');
 }catch(e){
  const invalid=e.message==='Invalid prompt';
  console.warn('Prompt save failed',bot,invalid?'invalid_prompt':String(e.code||e.name||'unknown'));
  const msg=invalid?'El prompt debe tener hasta '+PROMPT_MAX_LENGTH.toLocaleString('es-UY')+' caracteres y no incluir caracteres nulos.':'No se pudo verificar el guardado del prompt. Revisa la conexión a la base de datos.';
  html(res,invalid?400:500,page('Personalización IA','<section class="card"><h1>Revisa el prompt</h1><p role="alert">'+msg+'</p><label>Copia tu borrador antes de volver<textarea readonly rows="14">'+esc(form.get('prompt'))+'</textarea></label><a href="'+path+'?bot='+esc(bot)+'#prompt-settings">Volver al editor</a></section>'));
 }
 return true;
}

// Exportado para poder probar el guardado real (normalización incluida) sin
// montar todo el admin: los tests de #61 usaban un manager de prueba y no
// cazaron los fallos del camino real.
export function createExtensionPasswordManager(commercial,extensionSessions){
 return {
  status:bot=>commercial?.extensionPasswordStatus?commercial.extensionPasswordStatus(bot):Promise.resolve({configured:false}),
  async set(bot,password,actor){
   const normalized=normalizeAccessPassword(password);
   if(typeof normalized!=='string'||normalized.length<extensionPasswordMinLength||normalized.length>256)
    throw Object.assign(Error('La contraseña de acceso debe tener al menos '+extensionPasswordMinLength+' caracteres, sin contar espacios al principio ni al final.'),{code:'CHANNEL_EXTENSION_PASSWORD'});
   try{
    const revision=await commercial.extensionPasswordSave(bot,await hashPassword(normalized,extensionPasswordMinLength),actor);
    extensionSessions.revokePasswordSessions(bot);
    return revision;
   }catch(e){
    console.error('Extension access password save failed:',e?.code||e?.name||'unknown');
    throw Object.assign(Error('No se pudo guardar la contraseña de acceso a la extensión. Inténtalo de nuevo; si sigue fallando, revisa el registro del servidor.'),{code:'CHANNEL_EXTENSION_PASSWORD'});
   }
  },
  async disable(bot,actor){
   try{
    const removed=await commercial.extensionPasswordDelete(bot,actor);
    extensionSessions.revokePasswordSessions(bot);
    return removed;
   }catch(e){
    console.error('Extension access password disable failed:',e?.code||e?.name||'unknown');
    throw Object.assign(Error('No se pudo desactivar la contraseña de acceso a la extensión. Inténtalo de nuevo; si sigue fallando, revisa el registro del servidor.'),{code:'CHANNEL_EXTENSION_PASSWORD'});
   }
  }
 };
}
export function createAdmin({db,aiEnabled,env=process.env,status=()=>({database:'unknown',bot:'unknown'}),connection=()=>({status:'starting',qr:null}),studio,inbox,workspace,team,media,commercial,usage,entitlements,remoteAccounts,multibot,managementKeys,channels=()=>null}){
 const email=String(env.ADMIN_EMAIL||'').trim().toLowerCase(),password=env.ADMIN_PASSWORD||'';
 const enabled=!!email&&password.length>=16;
 const salt=randomBytes(32),expected=enabled?scryptSync(password,salt,64):null;
 const sessions=new Map();let failures=0,blockedUntil=0,windowStart=Date.now();
 const extensionSessions=createExtensionSessions();
 // Bloqueo de intentos de la extensión por bot e IP, separado del login web:
 // antes era global y compartido, y un bloqueo no decía cuánto esperar.
 const extensionAttempts=new Map();
 const extensionAttempt=(bot,req)=>{
  const key=bot+'|'+(req.socket?.remoteAddress||'unknown'),now=Date.now();
  let entry=extensionAttempts.get(key);
  if(!entry||now-entry.windowStart>600000){entry={failures:0,blockedUntil:0,windowStart:now};extensionAttempts.set(key,entry)}
  if(extensionAttempts.size>5000)for(const [k,v] of extensionAttempts)if(now-v.windowStart>600000)extensionAttempts.delete(k);
  return entry;
 };
 // Con host_permissions, Chrome manda Origin: chrome-extension://<id> en el
 // POST de login, pero NO manda Origin en los GET de la bandeja y el badge:
 // exigirlo ahí rechazaba la bandeja tras entrar bien («Solicitud no
 // autorizada desde esta extensión.»). La autorización real es la contraseña
 // con bloqueo por intentos y el token acotado al bot; el Origin es defensa
 // extra contra páginas web, que sí mandan su Origin y siguen rechazadas.
 // El panel además manda X-KNJ-Extension (una web no puede ponerlo sin
 // preflight, y el servidor no concede CORS).
 const extensionOrigin=req=>{const origin=req.headers.origin;
  return origin?/^chrome-extension:\/\/[a-p]{32}$/.test(origin):req.headers['x-knj-extension']==='1'};
 // En la bandeja el token de sesión ya es la autorización: sin Origin se
 // acepta (GET real de Chrome y extensiones anteriores a 3.2.4), con Origin
 // web se rechaza siempre.
 const extensionInboxOrigin=req=>{const origin=req.headers.origin;
  return !origin||/^chrome-extension:\/\/[a-p]{32}$/.test(origin)};
 const extensionJson=(res,status,value,headers={})=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff',...headers});res.end(JSON.stringify(value));return true};
 // Contraseña compartida de la extensión por bot: la define el dueño en
 // Canales. Cambiarla o desactivarla revoca las sesiones que entraron con ella.
 const extensionPasswordManager=createExtensionPasswordManager(commercial,extensionSessions);
 const cleanup=()=>{for(const [id,s] of sessions)if(s.expires<=Date.now())sessions.delete(id)};
 const session=req=>{cleanup();const id=String(req.headers.cookie||'').split(';').map(x=>x.trim()).find(x=>x.startsWith(cookieName+'='))?.slice(cookieName.length+1);return {id,data:sessions.get(id)}};
 const login=(res,msg='',status=200)=>html(res,status,page('Acceso',`<form class="login" method="post" action="/login">${pageContext.getStore()?.brand?.logo?'<div class="login-logo">'+brandMark(pageContext.getStore(),true)+'</div>':''}<h1>Iniciar sesión</h1><p>Accede a tu espacio de trabajo</p>${msg?'<p class="error" role="alert">'+esc(msg)+'</p>':''}<label>Usuario o correo<input name="email" type="text" inputmode="email" autocomplete="username" autocapitalize="none" spellcheck="false" required maxlength="254"></label><label>Contraseña<input name="password" type="password" autocomplete="current-password" required></label><button>Ingresar</button></form>`));
 let brandCache={},brandUntil=0;async function brandVersions(){if(!commercial?.ready()||!multibot?.tenant)return {};if(Date.now()<brandUntil)return brandCache;try{brandCache=await multibot.tenant('brandVersions');brandUntil=Date.now()+30000}catch{}return brandCache}
 const signupGuard=createSignupGuard();
 let attachmentUploads=0;
 async function handle(req,res){
  const path=new URL(req.url,'http://localhost').pathname;
  if(path==='/vincular'&&env.SAAS_ADMIN_ENABLED==='true')return publicLink(req,res,multibot);
  if(['GET','HEAD'].includes(req.method)&&(path==='/manifest.webmanifest'||path==='/service-worker.js'||path.startsWith('/pwa/'))){let body,type;const icon=path.match(/^\/pwa\/icon-(180|192|512)\.png$/);if(path==='/manifest.webmanifest'){body=JSON.stringify(manifest(await brandVersions()));type='application/manifest+json; charset=utf-8'}else if(path==='/service-worker.js'){body=worker;type='application/javascript; charset=utf-8'}else if(path==='/pwa/offline'){body=offline;type='text/html; charset=utf-8'}else if(path==='/pwa/offline.css'){body=offlineCSS;type='text/css; charset=utf-8'}else if(icon||path==='/pwa/maskable-512.png'){const size=icon?Number(icon[1]):512;body=icons.get(size);type='image/png';if(commercial?.ready()){try{const a=await multibot.tenant('brandAsset','app'+size);if(a?.mime==='image/png')body=a.content;else{const source=await multibot.tenant('brandAsset','app512')||await multibot.tenant('brandAsset','app192')||await multibot.tenant('brandAsset','app180')||await multibot.tenant('brandAsset','logo');if(source){body=await normalizeIcon(source.content,size);await multibot.tenant('brandSave','app'+size,'image/png',body,randomBytes(8).toString('hex'));brandUntil=0}}}catch{}}}else return false;res.writeHead(200,{'Content-Type':type,'Cache-Control':path==='/service-worker.js'||path==='/manifest.webmanifest'||icon||path==='/pwa/maskable-512.png'?'no-cache, must-revalidate':'public, max-age=300','X-Content-Type-Options':'nosniff',...(path==='/service-worker.js'?{'Service-Worker-Allowed':'/','Content-Security-Policy':"default-src 'self'; connect-src 'self'"}:{}),...(path==='/pwa/offline'?{'Content-Security-Policy':"default-src 'none'; style-src 'self'; img-src 'self'; base-uri 'none'; frame-ancestors 'none'"}:{})});res.end(req.method==='HEAD'?undefined:body);return true}
  if(assets.has(path)&&['GET','HEAD'].includes(req.method)){const [type,body]=assets.get(path);res.writeHead(200,{'Content-Type':type,'Cache-Control':'public, max-age=300','X-Content-Type-Options':'nosniff'});res.end(req.method==='HEAD'?undefined:body);return true}
  if(path==='/voice-sample'&&['GET','HEAD'].includes(req.method)){const voice=sampleVoice(new URL(req.url,'http://localhost').searchParams.get('voice'));if(!voice){res.writeHead(404);res.end();return true}try{const audio=readFileSync(new URL('../voice-samples/'+voice+'.ogg',import.meta.url));res.writeHead(200,{'Content-Type':'audio/ogg','Content-Length':audio.length,'Cache-Control':'public, max-age=3600','X-Content-Type-Options':'nosniff'});res.end(req.method==='HEAD'?undefined:audio)}catch{res.writeHead(503,{'Cache-Control':'no-store'});res.end()}return true}
  if(['/brand/logo','/brand/social'].includes(path)&&['GET','HEAD'].includes(req.method)){let asset;try{if(commercial?.ready())asset=await multibot.tenant('brandAsset',path.split('/').at(-1))}catch{}if(!asset){res.writeHead(404,{'Cache-Control':'no-store'});res.end();return true}res.writeHead(200,{'Content-Type':asset.mime,'Content-Length':asset.content.length,'Cache-Control':'public, max-age=300','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'"});res.end(req.method==='HEAD'?undefined:asset.content);return true}
  if(!['/login','/dashboard','/logout','/connections','/ai-studio','/contacts','/inbox','/inbox-data','/assets/inbox.js','/crm','/automation','/knowledge','/read-chat','/team','/audit','/media','/sales','/crm-export','/crm-tools','/crm-advanced','/quote-pdf','/knowledge-docs','/integrations','/flows','/knowledge-extract','/companies','/subscription','/managed-bots','/plans','/applications','/superadmin','/my-bot','/client-accounts','/customer-portal','/customer-entry','/customer-bot','/customer-inbox','/customer-attachment','/customer-profile-photo','/customer-workspace','/customer-export','/customer-notifications','/customer-upgrade-request','/runtime-admin','/runtime-conversations','/trash','/telegram-settings','/scheduled-messages','/data-sources','/branding-settings','/profitability','/management-api','/visual-flows','/channels','/channel-inbox','/extension-session'].includes(path))return false;
  if(path!=='/customer-notifications')Object.assign(pageContext.getStore(),{brand:await brandVersions(),env});
  if(path==='/plans'){if(env.SAAS_ADMIN_ENABLED!=='true'||env.SAAS_PUBLIC_SIGNUP!=='true'){html(res,404,page('Acceso','No disponible'));return true}if(!commercial?.ready()){html(res,503,page('Acceso','Temporalmente no disponible'));return true}let notice='',code=200;if(req.method==='POST'){try{const form=await readForm(req);if(req.headers['sec-fetch-site']==='cross-site'||!signupGuard.accept(form.get('token'),req.socket.remoteAddress||'unknown'))throw Error();const accepted=await commercial.applicationAdd(applicationInput(form));notice=accepted?'Solicitud recibida. Nos pondremos en contacto contigo.':'Ya existe una solicitud reciente o se alcanzó el límite diario. Intenta mañana.'}catch{notice='No se pudo registrar la solicitud. Revisa los datos o vuelve a intentarlo más tarde.';code=400}}else if(req.method!=='GET'){html(res,405,page('Acceso','Método no permitido'));return true}html(res,code,page('Planes',publicPlans(signupGuard.issue(),notice)));return true}
  if(!enabled&&!remoteAccounts?.configured()){html(res,req.method==='GET'?200:503,page('Configuración','<form class="login"><h1>Bienvenido a KNJ BOT CLOUD</h1><p>El servidor web está disponible. El acceso administrativo todavía no está habilitado.</p><p>Configura ADMIN_EMAIL y ADMIN_PASSWORD (mínimo 16 caracteres) en Coolify y vuelve a desplegar.</p><label>Correo<input type="email" disabled></label><label>Contraseña<input type="password" disabled></label><button type="button" disabled>Ingresar</button></form>'));return true}
  if(path==='/extension-session'){
   // Login dentro de la extensión: sin abrir el portal y sin crear cookie web.
   // El token emitido solo sirve para la bandeja de ese bot (ver abajo).
   // Cada rechazo lleva código y motivo accionable, registrado sin secretos:
   // antes todo era «Credenciales incorrectas o sin acceso a este bot.» y no
   // se sabía si la contraseña estaba mal, si era otro bot, si nunca se
   // guardó o si la consulta a la base había fallado.
   if(req.method!=='POST'||!extensionOrigin(req))return extensionJson(res,403,{code:'extension_origin',message:'Solicitud no autorizada.'});
   let form;try{form=await readForm(req)}catch{return extensionJson(res,400,{code:'extension_login_invalid',message:'Solicitud inválida.'})}
   if(form.get('action')==='logout'){extensionSessions.revoke(req.headers['x-extension-session']);return extensionJson(res,200,{ok:true})}
   if(env.SAAS_ADMIN_ENABLED!=='true'||!commercial?.ready()||!channels())return extensionJson(res,503,{code:'extension_login_unavailable',message:'La bandeja de la extensión no está disponible.'});
   const loginEmail=String(form.get('email')||'').trim().toLowerCase(),loginPassword=form.get('password')||'',bot=form.get('bot')||'';
   const attempt=extensionAttempt(bot,req),now=Date.now();
   if(now<attempt.blockedUntil){
    const retryAfter=Math.max(1,Math.ceil((attempt.blockedUntil-now)/1000));
    console.warn('Extension login rejected:','extension_login_locked','bot',bot);
    return extensionJson(res,429,{code:'extension_login_locked',retryAfter,message:'Demasiados intentos. Esperá '+retryAfter+' segundos e intentá de nuevo.'},{'Retry-After':String(retryAfter)});
   }
   const fail=(status,code,message)=>{
    console.warn('Extension login rejected:',code,'bot',bot);
    if(status===401){attempt.failures++;if(attempt.failures>=5){attempt.blockedUntil=Date.now()+60000;attempt.failures=0}}
    return extensionJson(res,status,{code,message});
   };
   let grant=null,passwordNotice='';
   try{
    if(form.get('action')==='password'||!loginEmail){
     // Acceso solo con la contraseña del bot, sin usuario ni correo.
     if(!/^[1-9][0-9]{0,17}$/.test(bot)||loginPassword.length<1||loginPassword.length>256)
      return fail(400,'extension_login_invalid','Solicitud inválida. Recarga la extensión e intenta de nuevo.');
     if(!commercial.extensionPassword)
      return fail(503,'extension_password_lookup_failed','No pudimos verificar la contraseña de este bot por un error del servidor. Intenta de nuevo; si sigue, revisa el registro del servidor.');
     let saved;
     try{saved=await commercial.extensionPassword(bot)}
     catch(e){
      console.error('Extension password lookup failed:',e?.code||e?.name||'unknown');
      return fail(503,'extension_password_lookup_failed','No pudimos verificar la contraseña de este bot por un error del servidor. Intenta de nuevo; si sigue, revisa el registro del servidor.');
     }
     if(!saved)
      return fail(401,'extension_password_not_configured','Este bot (n.º '+bot+') todavía no tiene contraseña de acceso configurada. En KNJ, en Canales de este bot, define la contraseña de acceso a la extensión y vuelve a intentarlo. Si la guardaste en otro bot, descarga la extensión de ese bot.');
     const normalized=normalizeAccessPassword(loginPassword);
     if(await verifyPassword(normalized,saved.password_hash)){
      grant={email:'Equipo · '+(saved.name||'bot'),bot,role:'agent',revision:String(saved.revision),central:false,kind:'password'};
     }else if(normalized!==loginPassword&&await verifyPassword(loginPassword,saved.password_hash)){
      // Hash viejo guardado sin normalizar (con espacios extremos o acentos
      // descompuestos): entra tal como se guardó, pero conviene volver a
      // guardarla para que quede normalizada.
      grant={email:'Equipo · '+(saved.name||'bot'),bot,role:'agent',revision:String(saved.revision),central:false,kind:'password'};
      passwordNotice='Entraste con la contraseña tal como estaba guardada. Para evitar rechazos al pegarla, conviene volver a guardarla en Canales de este bot.';
     }else
      return fail(401,'extension_password_incorrect','Contraseña incorrecta para este bot (n.º '+bot+'). Revisa que sea la contraseña de acceso definida en Canales de este bot; los espacios al principio y al final no cuentan.');
    }else
    if(/^[1-9][0-9]{0,17}$/.test(bot)&&loginEmail.length<=254&&loginPassword.length>=1&&loginPassword.length<=256){
     if(enabled&&loginEmail===email&&timingSafeEqual(expected,scryptSync(loginPassword,salt,64))){
      const row=(await commercial.managedBots()).find(b=>String(b.id)===bot&&b.local_runtime);
      if(row)grant={email,bot,role:'owner',revision:'0',central:true};
     }else{
      const grants=await customerLogin(await commercial.portalCandidates(loginEmail),loginPassword);
      const mine=grants.find(g=>g.bot===bot);
      if(mine){
       const row=(await commercial.portalBots(loginEmail,[bot])).find(r=>String(r.bot_id)===bot&&r.local_runtime&&String(r.revision)===mine.revision);
       if(row)grant={email:loginEmail,bot,role:row.role,revision:mine.revision,central:false};
      }
     }
    }
   }catch(e){
    console.error('Extension login failed:',e?.code||e?.name||'unknown');
    return fail(503,'extension_login_error','No pudimos verificar el acceso por un error del servidor. Intenta de nuevo; si sigue, revisa el registro del servidor.');
   }
   if(!grant)return fail(401,'extension_credentials_incorrect','Credenciales incorrectas o sin acceso a este bot.');
   attempt.failures=0;attempt.blockedUntil=0;
   const issued=extensionSessions.issue(grant);
   return extensionJson(res,200,{token:issued.token,expiresAt:issued.expires,email:grant.email,role:grant.role,...(passwordNotice?{passwordNotice}:{})});
  }
  if(path==='/channel-inbox'&&req.headers['x-extension-session']){
   // Token de extensión: solo bandeja de operador del bot de la sesión, sin
   // acceso al portal ni a configuración. El permiso se revalida en cada uso.
   // Todo rechazo sale en JSON con código y motivo accionable, y queda en el
   // registro del servidor: nunca un 403/500 genérico que el panel disfrace.
   const reject=(status,code,message)=>{console.warn('Extension inbox rejected:',code);return extensionJson(res,status,{code,message})};
   try{
    if(!extensionInboxOrigin(req))return reject(403,'extension_origin','Solicitud no autorizada desde esta extensión.');
    const ext=extensionSessions.get(req.headers['x-extension-session']);
    if(!ext)return reject(401,'extension_session_expired','Tu sesión venció. Ingresa de nuevo con la contraseña.');
    const q=new URL(req.url,'http://localhost').searchParams,bot=q.get('bot')||'';
    if(bot!==ext.bot)return reject(403,'extension_bot_mismatch','Esta sesión es de otro bot. Descarga la extensión de este bot e ingresa con su contraseña.');
    if(!['1','2'].includes(q.get('operator')))return reject(403,'extension_operator_required','Falta el modo operador de la bandeja. Recarga la extensión.');
    if(env.SAAS_ADMIN_ENABLED!=='true'||!commercial?.ready()||!channels())return reject(503,'extension_inbox_unavailable','La bandeja no está disponible en este momento. Intenta de nuevo en unos minutos.');
    let row,role,allowed;
    if(ext.kind==='password'){
     // La contraseña del bot es la autorización: no se exige cuenta, grant
     // de portal, `allowed` comercial ni que el bot aparezca en la lista
     // managedBots() (con límite y sin catch, su fallo dejaba la bandeja en
     // 500 texto plano). La fila de la contraseña ya trae bot y empresa;
     // solo la cierra cambiar/desactivar la contraseña o eliminar el bot.
     let saved;
     try{saved=commercial.extensionPassword?await commercial.extensionPassword(bot):null}
     catch(e){console.error('Extension password lookup failed:',e?.code||e?.name||'unknown');return reject(503,'extension_password_lookup_failed','No pudimos verificar la contraseña de este bot por un error del servidor. Intenta de nuevo en unos minutos.')}
     if(!saved||String(saved.revision)!==ext.revision){extensionSessions.revoke(req.headers['x-extension-session']);return reject(401,'extension_password_revoked','La contraseña de acceso cambió o se desactivó. Ingresa de nuevo con la contraseña actual.')}
     row={id:bot,bot_id:bot,name:saved.name||'Bot',company_name:saved.company_name||'',local_runtime:saved.local_runtime};role='agent';allowed=true;
    }else if(ext.central){
     if(ext.email!==email){extensionSessions.revoke(req.headers['x-extension-session']);return reject(401,'extension_session_expired','Tu sesión venció. Inicia sesión de nuevo.')}
     row=(await commercial.managedBots()).find(b=>String(b.id)===bot&&b.local_runtime);role='owner';allowed=true;
    }else{
     row=(await commercial.portalBots(ext.email,[bot])).find(r=>String(r.bot_id)===bot&&r.local_runtime&&String(r.revision)===ext.revision);
     role=row?.role;allowed=!!row?.allowed;
    }
    if(!row||!['owner','agent','viewer'].includes(role)){extensionSessions.revoke(req.headers['x-extension-session']);return reject(401,'extension_access_revoked','Tu acceso a este bot ya no está vigente. Ingresa de nuevo.')}
    return await channelPanelRequest({req,res,path,bot:row,multibot,brandAsset:kind=>multibot.tenant('brandAsset',kind),role,allowed,portal:!ext.central,csrf:ext.csrf,actor:ext.email,runtime:channels(),readForm,html,page,redirect,passwordAccess:ext.kind==='password'});
   }catch(e){
    console.error('Extension inbox failed:',e?.code||e?.name||'unknown');
    if(!res.headersSent)return extensionJson(res,500,{code:'extension_inbox_error',message:'La bandeja tuvo un error interno. Intenta de nuevo; si sigue, revisa el registro del servidor.'});
    return true;
   }
  }
  const {id,data}=session(req);
  if(data&&env.SAAS_ADMIN_ENABLED==='true'&&!data.portal&&(data.email!==email||data.role!=='owner'||data.remote)){sessions.delete(id);redirect(res,'/login',{'Set-Cookie':cookieName+'=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0'});return true}
  if(path==='/login'&&req.method==='GET'){if(data)redirect(res,data.portal?'/customer-portal':env.SAAS_ADMIN_ENABLED==='true'&&data.role==='owner'?'/superadmin':'/my-bot');else login(res);return true}
  if(path==='/login'&&req.method==='POST'){
   if(req.headers['sec-fetch-site']==='cross-site'){html(res,403,page('Acceso','Solicitud rechazada'));return true}
   const now=Date.now();if(now-windowStart>600000){failures=0;windowStart=now}
   if(now<blockedUntil){login(res,'Demasiados intentos. Intenta más tarde.',429);return true}
   let form;try{form=await readForm(req)}catch{login(res,'Solicitud inválida.',400);return true}
   const loginEmail=String(form.get('email')||'').trim().toLowerCase(),loginPassword=form.get('password')||'';
   let account=null;
   if(loginPassword.length<=256){
    if(enabled&&loginEmail===email&&timingSafeEqual(expected,scryptSync(loginPassword,salt,64)))account={email,role:'owner',revision:'0'};
    else if(env.SAAS_ADMIN_ENABLED!=='true'&&loginEmail!==email&&team?.ready()){try{const member=await team.get(loginEmail);if(member?.enabled&&await verifyPassword(loginPassword,member.password_hash))account=member}catch{}}
   }
   if(!account&&env.SAAS_ADMIN_ENABLED!=='true'&&remoteAccounts?.configured()){const member=await remoteAccounts.check(loginEmail,loginPassword);if(member)account={...member,remote:true}}
   if(!account&&env.SAAS_ADMIN_ENABLED==='true'&&commercial?.ready()&&loginEmail.length<=254&&loginPassword.length<=256){const grants=await customerLogin(await commercial.portalCandidates(loginEmail),loginPassword);if(grants.length){failures=0;cleanup();if(id)sessions.delete(id);if(sessions.size>=100)sessions.delete(sessions.keys().next().value);const token=randomBytes(32).toString('hex');sessions.set(token,{expires:now+ttl,csrf:randomBytes(32).toString('hex'),email:loginEmail,portal:true,grants});redirect(res,'/customer-portal',{'Set-Cookie':cookieName+'='+token+'; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=28800'});return true}}
   if(!account){failures++;if(failures>=5){blockedUntil=now+60000;failures=0}login(res,'Credenciales incorrectas.',401);return true}
   failures=0;cleanup();if(id)sessions.delete(id);if(sessions.size>=100)sessions.delete(sessions.keys().next().value);
   const token=randomBytes(32).toString('hex');sessions.set(token,{expires:now+ttl,csrf:randomBytes(32).toString('hex'),email:account.email,role:account.role,revision:String(account.revision),remote:account.remote===true});
   redirect(res,env.SAAS_ADMIN_ENABLED==='true'&&account.role==='owner'?'/superadmin':'/my-bot',{'Set-Cookie':cookieName+'='+token+'; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=28800'});return true;
  }
  if(path==='/customer-entry'&&env.SAAS_ADMIN_ENABLED!=='true'&&remoteAccounts?.configured()){
   if(req.method==='GET'){html(res,200,page('Acceso','<section class="card"><h1>Accediendo a tu bot</h1><p id="entry-status">Verificando acceso seguro.</p><form id="entry-form" method="post"><input type="hidden" name="ticket"></form><script src="/assets/customer-entry.js" defer></script><a href="/login">Ingresar directamente</a></section>'));return true}
   if(req.method==='POST'){try{if(req.headers['sec-fetch-site']==='cross-site')throw Error();const form=await readForm(req),ticket=form.get('ticket');if(!validTicket(ticket))throw Error();const member=await remoteAccounts.redeem(ticket);if(!member)throw Error();cleanup();if(id)sessions.delete(id);if(sessions.size>=100)sessions.delete(sessions.keys().next().value);const token=randomBytes(32).toString('hex');sessions.set(token,{expires:Date.now()+ttl,csrf:randomBytes(32).toString('hex'),email:member.email,role:member.role,revision:String(member.revision),remote:true});redirect(res,'/my-bot',{'Set-Cookie':cookieName+'='+token+'; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=28800'});return true}catch{html(res,401,page('Acceso','<p>Acceso vencido o bot no vinculado. Vuelve al portal o <a href="/login">inicia sesión directamente</a>.</p>'));return true}}
  }
  if(!data){redirect(res,'/login');return true}
  if(data.portal){
   Object.assign(pageContext.getStore(),{csrf:data.csrf,customerAlerts:true});
   if(env.SAAS_ADMIN_ENABLED!=='true'||!commercial?.ready()){html(res,503,page('Acceso','Portal no disponible'));return true}
   if(path==='/logout'&&req.method==='POST'){const form=await readForm(req);if(form.get('csrf')!==data.csrf){html(res,403,page('Acceso','Solicitud rechazada'));return true}sessions.delete(id);redirect(res,'/login',{'Set-Cookie':cookieName+'=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0'});return true}
   if(path==='/data-sources'){html(res,403,page('Fuentes de datos','<section class="card"><h1>Acceso restringido</h1><p>Fuentes de datos lo gestiona solo el superadministrador desde Configuración central.</p><a href="/customer-portal">Volver a mis bots</a></section>'));return true}
   if(!['/customer-portal','/customer-bot','/customer-inbox','/customer-attachment','/customer-profile-photo','/customer-workspace','/customer-export','/customer-notifications','/customer-upgrade-request','/visual-flows','/channels','/channel-inbox','/scheduled-messages'].includes(path)){redirect(res,'/customer-portal');return true}
   const rows=(await commercial.portalBots(data.email,data.grants.map(g=>g.bot))).filter(r=>data.grants.some(g=>g.bot===String(r.bot_id)&&g.revision===String(r.revision)));
   if(path==='/customer-upgrade-request'){const json=(status,value)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(value));return true};if(req.method!=='POST'||req.headers['sec-fetch-site']==='cross-site')return json(403,{message:'Solicitud no autorizada.'});try{const form=await readForm(req),bot=form.get('bot');if(form.get('csrf')!==data.csrf)return json(403,{message:'Sesión inválida.'});const row=rows.find(r=>String(r.bot_id)===bot&&r.local_runtime&&['owner','agent'].includes(r.role));if(!row)return json(403,{message:'No tienes permiso para solicitar una ampliación.'});const raw=(await multibot.tenant('portalUsage',[bot]))[0];if(!raw)return json(404,{message:'Bot no disponible.'});const u=planUsage(raw);if(u.level==='normal')return json(409,{message:'El consumo todavía no alcanza el umbral de alerta.'});if(!telegramConfigured(env))return json(503,{message:'El servicio de avisos no está disponible. Contacta al administrador.'});const args=[bot,u.period,u.limit,u.level];if(!await multibot.tenant('reserveUpgradeRequest',...args,data.email,u.used)){const status=await multibot.tenant('upgradeRequestStatus',...args);return status==='sent'?json(200,{message:'El administrador ya recibió una solicitud para este nivel de consumo.'}):json(429,{message:'Hay una solicitud en curso o un reintento pendiente. Intenta nuevamente en unos minutos.'})}try{await sendUpgradeTelegram(env,upgradeMessage({row,usage:u,email:data.email}));await multibot.tenant('finishUpgradeRequest',...args,'sent');return json(200,{message:'Solicitud enviada al administrador'})}catch{await multibot.tenant('finishUpgradeRequest',...args,'failed');return json(502,{message:'No se pudo confirmar el envío de la solicitud. Puedes reintentar en unos minutos.'})}}catch{return json(500,{message:'No se pudo registrar la solicitud.'})}}
   if(path==='/customer-notifications'){const cursor=new URL(req.url,'http://localhost').searchParams.get('after');if(req.method!=='GET'||cursor!==null&&(!/^\d{1,19}$/.test(cursor)||BigInt(cursor)>9223372036854775807n)){res.writeHead(400,{'Cache-Control':'no-store'});res.end();return true}const ids=rows.filter(r=>r.local_runtime&&r.allowed).map(r=>String(r.bot_id));const payload=await multibot.tenant('runtimeNotifications',ids,cursor);
   payload.unread=await multibot.tenant('runtimeUnread',ids,data.email);
   const usage=await multibot.tenant('portalUsage',rows.filter(r=>r.local_runtime).map(r=>String(r.bot_id)));payload.usage=usage.map(u=>planUsage({...u,role:rows.find(r=>String(r.bot_id)===u.bot_id)?.role}));res.writeHead(200,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(payload));return true}
   if(path==='/scheduled-messages'){
    Object.assign(pageContext.getStore(),{csrf:data.csrf,portal:true,path});
    return scheduledRequest({req,res,csrf:data.csrf,actor:data.email,readForm,html,page,redirect,
     store:{scheduledList:ids=>commercial.scheduledList(ids),scheduledCreate:v=>commercial.scheduledCreate(v),scheduledCancel:(id,ids)=>commercial.scheduledCancel(id,ids)},
     bots:rows.filter(r=>r.local_runtime).map(r=>({id:String(r.bot_id),name:r.name,company_name:r.company_name,canManage:!!r.allowed&&canSend(r.role)}))});
   }
   if(path==='/channels'||path==='/channel-inbox'){
    const bot=new URL(req.url,'http://localhost').searchParams.get('bot'),row=rows.find(r=>String(r.bot_id)===bot&&r.local_runtime);
    if(!row||path==='/channels'&&row.role!=='owner'){html(res,403,page('Acceso','Acceso restringido.'));return true}
    Object.assign(pageContext.getStore(),{role:row.role,csrf:data.csrf,portal:true,bot,path});
    return channelPanelRequest({req,res,path,bot:row,multibot,brandAsset:kind=>multibot.tenant('brandAsset',kind),role:row.role,allowed:!!row.allowed,portal:true,csrf:data.csrf,actor:data.email,runtime:channels(),extensionPassword:extensionPasswordManager,readForm,html,page,redirect});
   }
   if(path==='/visual-flows'){
     const bot=new URL(req.url,'http://localhost').searchParams.get('bot'),row=rows.find(r=>String(r.bot_id)===bot&&r.local_runtime&&r.role==='owner');
     if(!row){html(res,403,page('Acceso','Acceso restringido'));return true}
     Object.assign(pageContext.getStore(),{role:row.role,csrf:data.csrf,portal:true,bot,path});
     return flowRequest({req,res,bot,csrf:data.csrf,actor:data.email,editable:!!row.allowed,readForm,load:id=>multibot.tenant('visualFlowState',id),write:(...args)=>multibot.tenant('visualFlowWrite',...args),studio,context:id=>multibot.tenant('visualFlowContext',id),html,page});
    }
    if(path==='/customer-export'){
    const bot=new URL(req.url,'http://localhost').searchParams.get('bot'),row=rows.find(r=>String(r.bot_id)===bot&&r.local_runtime);
    if(req.method!=='GET'||req.headers['sec-fetch-site']==='cross-site'||!row||row.role!=='owner'){html(res,403,page('Acceso','Acceso restringido'));return true}
    try{
     const data=await multibot.tenant('tenantExport',bot);
     await multibot.tenant('tenantAuditAdd',bot,data.email,'data:export').catch(()=>{});
     const body=JSON.stringify(data,null,2);
     res.writeHead(200,{'Content-Type':'application/json; charset=utf-8','Content-Disposition':'attachment; filename="knj-export-bot-'+bot+'.json"','Content-Length':Buffer.byteLength(body),'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Robots-Tag':'noindex, nofollow'});
     res.end(body);return true;
    }catch{html(res,503,page('Exportación','No se pudo generar la exportación.'));return true}
   }
   if(path==='/customer-workspace'){const q=new URL(req.url,'http://localhost').searchParams,bot=q.get('bot'),mod=q.get('module')||'dashboard',row=rows.find(r=>String(r.bot_id)===bot&&r.local_runtime);if(!row||!accessModule(row.role,mod,req.method==='POST')){html(res,403,page('Acceso','Acceso restringido'));return true}Object.assign(pageContext.getStore(),{role:row.role,csrf:data.csrf,portal:true,bot,path,module:mod});const call=(method,...args)=>multibot.tenant(method,bot,...args);if(mod==='tasks'&&(q.has('agenda')||req.method==='GET'&&row.allowed&&['owner','agent'].includes(row.role))){
 if(!row.allowed||!['owner','agent'].includes(row.role)){html(res,403,page('Agenda','Acceso restringido'));return true}
 const owner=row.role==='owner';
 q.set('agenda','1');
 let failed=false;
 if(req.method==='POST'){
  const form=await readForm(req);
  if(form.get('csrf')!==data.csrf){html(res,403,page('Agenda','Sesión inválida'));return true}
  try{await call('agenda',form,owner);const op=String(form.get('op')||'');q.set('saved',op);q.delete('move');q.delete('preview');if(op==='new'||op==='move'){q.set('date',String(form.get('date')));if(op==='new'){q.set('view','upcoming');q.delete('who')}}redirect(res,path+'?'+q.toString());return true}catch{failed=true}
 }
 const [schedule,tasks,contacts,threads]=await Promise.all([
  call('agenda'),call('tenantTasks'),call('runtimeChats').catch(()=>[]),
  Promise.resolve().then(()=>channels()?.threads(bot,'all')).catch(()=>[])
 ]);
 const taskPanel=workspacePanel({mod,bot,role:row.role,csrf:data.csrf,data:tasks,edit:true,allowed:true,extras:{contacts}})
  .replaceAll('<form method="post"', '<form method="post" action="/customer-workspace?module=tasks&amp;bot='+encodeURIComponent(bot)+'"');
 html(res,failed?400:200,page('Agenda',agendaView(schedule,bot,data.csrf,owner,q,failed,Date.now(),{tasks,taskPanel,contacts,threads:threads||[]})));return true
}
let result,notice='',savedContact='',draft={};try{if(req.method==='POST'){const form=await readForm(req);if(form.get('csrf')!==data.csrf||(!row.allowed&&mod!=='data'))throw Error();const action=form.get('action');const fields={tasks:['title','due','contact'],knowledge:['knowledge'],rules:['keyword','answer','match','priority'],simulator:['message'],team:['email']};if(fields[mod]&&(mod!=='team'||action==='save'))for(const key of fields[mod])draft[key]=String(form.get(key)||'').slice(0,12000);if(mod==='contacts'&&action==='save'){savedContact=form.get('contact')||'';const input=contactInput(form);await call('tenantContactSave',input)}else if(mod==='tasks'&&action==='create')await call('tenantTaskAdd',taskInput(form));else if(mod==='tasks'&&['done','reopen'].includes(action))await call('tenantTaskDone',entityId(form.get('id')),action==='done');else if(mod==='knowledge'&&action==='save')await call('tenantKnowledgeSave',textField(form,'knowledge',12000));else if(mod==='rules'&&action==='create')await call('tenantRuleAdd',ruleInput(Object.fromEntries(form)));else if(mod==='rules'&&['pause','enable','delete'].includes(action))await call('tenantRuleChange',entityId(form.get('id')),action);else if(mod==='team'&&action==='save'){form.set('bot',bot);const v=accountInput(form);if(!['agent','viewer'].includes(v.role)||v.email===data.email)throw Error();await multibot.tenant('tenantMemberSave',v,await hashPassword(v.password),data.email)}else if(mod==='team'&&action==='edit'){form.set('bot',bot);const v=accountEditInput(form);await multibot.tenant('centralAccountEdit',v,v.password?await hashPassword(v.password):null,data.email)}else if(mod==='team'&&action==='disable')await call('tenantMemberDisable',normalizeEmail(form.get('email')),data.email);else if(mod==='data'&&action==='baja'){if(form.get('confirm')!=='BAJA')throw Error();await call('tenantAuditAdd',data.email,'data:baja');await commercial.trashChange('bot',bot,false);redirect(res,'/login');return true}else if(mod==='simulator'&&action==='test'){const message=textField(form,'message',4000,true);result={message,answer:''};result.answer=await multibot.simulate(bot,message)}else throw Error();await call('tenantAuditAdd',data.email,mod+':'+action);if(mod!=='simulator'){redirect(res,'/customer-workspace?bot='+bot+'&module='+mod+(mod==='tasks'?'&tasks=1':'')+(mod==='contacts'&&savedContact?'&contact='+encodeURIComponent(savedContact):'')+'&saved=1');return true}}else if(req.method!=='GET')throw Error();}catch{notice='No se pudo completar la operación. Revisa los datos, permisos, conexión y cuota.'}const readers={dashboard:'tenantStats',contacts:'tenantContacts',tasks:'tenantTasks',knowledge:'tenantKnowledge',rules:'tenantRules',subscription:'tenantSubscription',audit:'tenantAudit',team:'centralAccounts',data:'tenantSubscription'};if(mod!=='simulator')result=await call(readers[mod]);const extras={};try{if(mod==='dashboard'){const [recent,tasks]=await Promise.all([call('runtimeChats'),call('tenantTasks')]);extras.recent=recent;extras.tasks=tasks}else if(mod==='tasks')extras.contacts=await call('runtimeChats');else if(mod==='team')extras.subscription=await call('tenantSubscription')}catch{}html(res,notice?400:200,page('Mi empresa',workspaceView({mod,bot,role:row.role,csrf:data.csrf,data:result,notice,success:!notice&&q.get('saved')==='1'?'Cambios guardados.':'',selectedContact:savedContact||q.get('contact')||'',allowed:row.allowed,extras,draft})));return true}
   if(path==='/customer-profile-photo'){
    const q=new URL(req.url,'http://localhost').searchParams,bot=q.get('bot'),contact=q.get('contact'),size=q.get('size')||'preview',row=rows.find(r=>String(r.bot_id)===bot&&r.local_runtime);
    const headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; sandbox",'Referrer-Policy':'no-referrer','Cross-Origin-Resource-Policy':'same-origin','X-Robots-Tag':'noindex, nofollow'};
    const reject=status=>{res.writeHead(status,headers);res.end();return true};
    if(req.method!=='GET'&&req.method!=='HEAD')return reject(405);
    if(req.headers['sec-fetch-site']==='cross-site'||!row||!row.allowed||!['owner','agent','viewer'].includes(row.role)||!validContact(contact)||!['preview','image'].includes(size))return reject(404);
    try{
     const photo=await multibot.profilePhoto(bot,contact,size);
     if(!photo||!Buffer.isBuffer(photo.content)||!['image/jpeg','image/png','image/webp'].includes(photo.mime))return reject(404);
     res.writeHead(200,{...headers,'Content-Type':photo.mime,'Content-Length':photo.content.length,'Content-Disposition':'inline'});res.end(req.method==='HEAD'?undefined:photo.content);return true;
    }catch{return reject(404)}
   }
   if(path==='/customer-attachment'){
    const q=new URL(req.url,'http://localhost').searchParams,bot=q.get('bot'),contact=q.get('contact'),messageId=q.get('message');
    const row=rows.find(r=>String(r.bot_id)===bot&&r.local_runtime);
    const reject=status=>{res.writeHead(status,{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end();return true};
    if(req.method!=='GET'&&req.method!=='HEAD')return reject(405);
    if(req.headers['sec-fetch-site']==='cross-site'||!row||!row.allowed||!['owner','agent','viewer'].includes(row.role)||!validContact(contact)||!messageId||!/^\d{1,19}$/.test(messageId)||BigInt(messageId)<1n||BigInt(messageId)>9223372036854775807n)return reject(404);
    try{const file=await multibot.tenant('runtimeAttachment',bot,contact,messageId);
     if(!file||!Buffer.isBuffer(file.content))return reject(404);
     const filename=encodeURIComponent(safeAttachmentName(file.filename)).replace(/['()*]/g,c=>'%'+c.charCodeAt(0).toString(16).toUpperCase());
     const inline=q.get('view')==='1',mime=inline?inlineAttachmentMime(file.content,file.kind,file.mime):'application/octet-stream';
     if(!mime)return reject(415);
     const length=file.content.length,range=inline?attachmentRange(req.headers.range,length):null;
     if(range===false){res.writeHead(416,{'Content-Range':'bytes */'+length,'Cache-Control':'private, no-store'});res.end();return true}
     const payload=range?file.content.subarray(range.start,range.end+1):file.content;
     const headers={'Content-Type':mime,'Content-Disposition':(inline?'inline':'attachment')+"; filename=archivo; filename*=UTF-8''"+filename,'Content-Length':payload.length,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; frame-ancestors 'self'",'X-Frame-Options':'SAMEORIGIN','Referrer-Policy':'no-referrer','X-Robots-Tag':'noindex, nofollow'};
     if(inline)headers['Accept-Ranges']='bytes';
     if(range)headers['Content-Range']='bytes '+range.start+'-'+range.end+'/'+length;
     res.writeHead(range?206:200,headers);res.end(req.method==='HEAD'?undefined:payload);return true;
    }catch{return reject(503)}
   }
   if(path==='/customer-inbox'){const params=new URL(req.url,'http://localhost').searchParams,bot=params.get('bot'),row=rows.find(r=>String(r.bot_id)===bot&&r.local_runtime);if(!row){html(res,403,page('Acceso','Bot no disponible'));return true}Object.assign(pageContext.getStore(),{role:row.role,csrf:data.csrf,portal:true,bot,path});const requested=params.get('contact');
   if(params.get('read-through')==='1'){
    if(req.method!=='POST'||!row.allowed||!validContact(requested)||req.headers['sec-fetch-site']==='cross-site'){
     res.writeHead(403);res.end();return true
    }
    const form=await readForm(req),through=form.get('through');
    if(!data.csrf||form.get('csrf')!==data.csrf||!/^[1-9]\d{0,18}$/.test(through)||BigInt(through)>9223372036854775807n){
     res.writeHead(400);res.end();return true
    }
    await multibot.tenant('runtimeReadThrough',bot,data.email,requested,through);
    res.writeHead(204,{'Cache-Control':'no-store'});res.end();return true
   }
   if(params.get('message-marks')==='1')return messageMarksResponse({req,res,bot,contact:requested,csrf:data.csrf,canManage:canSend(row.role),readForm,list:(...args)=>multibot.tenant('runtimeStarredMessages',...args),apply:(...args)=>multibot.tenant('runtimeMarkMessage',...args)});if(params.get('history-search')==='1')return chatSearchResponse({req,res,bot,contact:requested,csrf:data.csrf,readForm,search:(...args)=>multibot.tenant('runtimeSearchMessages',...args)});const contacts=await multibot.chats(bot);const contact=validContact(requested)?requested:params.get('list')==='1'?'':contacts[0]?.contact||'';if(req.method==='GET'&&!requested&&contact){redirect(res,'/customer-inbox?bot='+bot+'&contact='+encodeURIComponent(contact));return true}const messages=contact?await multibot.chat(bot,contact):[];if(req.method==='POST'&&String(req.headers['content-type']||'').toLowerCase().startsWith('multipart/form-data')){
    const json=(status,value)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(value));return true};
    if(req.headers['sec-fetch-site']==='cross-site'||req.headers['x-csrf-token']!==data.csrf||!validContact(requested)||!messages.length||!canSend(row.role)||!row.allowed)return json(403,{message:'No tienes permiso para enviar adjuntos en esta conversación.'});
    if(attachmentUploads>=2)return json(429,{message:'Hay otros adjuntos en curso. Intenta nuevamente en unos segundos.'});
    attachmentUploads++;
    try{
     const input=await readChatAttachment(req);if(input.quoteId&&!messages.some(m=>String(m.id)===input.quoteId))throw Error('invalid_chat');const result=await multibot.sendAttachment(bot,contact,input);
     const savedNotice=(!result.historySaved?' No se pudo guardar la referencia en el historial.':result.archiveSaved===false?' No se pudo conservar la copia descargable.':'')+(result.quoteSaved===false?' No se pudo guardar la cita en el historial.':'');
     const message=result.mediaVerified===false?'WhatsApp aceptó el audio, pero no se pudo verificar su descarga. Comprueba el teléfono antes de reenviarlo. Puedes elegir Archivo MP3.':result.mediaVerified===true?'Audio enviado; descarga del archivo verificada.':'Adjunto enviado.';
     return json(200,{sent:true,mediaVerified:result.mediaVerified,message:message+savedNotice});
    }catch(e){const code=e.code||e.message;const known={invalid_attachment:'Selecciona un archivo válido y una descripción de hasta 1000 caracteres.',attachment_too_large:'El archivo supera el tamaño permitido (16 MB; audio grabado 8 MB).',invalid_voice:'No se pudo convertir el audio. Comprueba que se pueda reproducir y que dure hasta 2 minutos si es grabado o 10 minutos si es adjunto.',invalid_video:'No se pudo preparar el video. Comprueba que se pueda reproducir, dure hasta 2 minutos y no supere 16 MB.',invalid_photo:'No se pudo preparar la foto. Utiliza una imagen JPEG o PNG.',voice_caption:'Envía el texto por separado del audio.',inactive:'El bot o la suscripción está inactivo.',disconnected:'WhatsApp está desconectado.',invalid_chat:'Selecciona nuevamente la conversación y el mensaje citado.',quote_unavailable:'El mensaje multimedia citado ya no está disponible en esta sesión de WhatsApp. Selecciona otro mensaje o cancela la cita.'};return json(code==='attachment_too_large'?413:known[code]?400:502,{message:known[code]||'No se pudo confirmar el envío. Comprueba WhatsApp antes de volver a intentarlo.'})}
    finally{attachmentUploads--}
   }if(req.method==='POST'){let reactionRequest=false,editRequest=false,revokeRequest=false,forwardRequest=false;try{const form=await readForm(req);reactionRequest=form.get('action')==='react';editRequest=form.get('action')==='edit';revokeRequest=form.get('action')==='revoke';forwardRequest=form.get('action')==='forward';if(reactionRequest)console.log('Reaction request received',String(bot));if(form.get('csrf')!==data.csrf||!validContact(requested)||form.get('contact')!==contact||!messages.length)throw Error('invalid_chat');if(!canSend(row.role))throw Error('read_only');if(!row.allowed)throw Error('inactive');const action=form.get('action');if(action==='send')await multibot.send(bot,contact,form.get('body'),form.get('quoteId'));else if(action==='react'){await multibot.react(bot,contact,form.get('messageId'),form.get('emoji'));res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify({sent:true}));return true}else if(action==='edit'){const result=await multibot.edit(bot,contact,form.get('messageId'),form.get('body'));res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify({sent:true,message:result.saved?'Edición enviada.':'Edición enviada; no se pudo actualizar el historial local.'}));return true}else if(action==='revoke'){const result=await multibot.revoke(bot,contact,form.get('messageId'));res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify({sent:true,message:result.saved?'Solicitud de eliminación enviada a WhatsApp.':'Solicitud de eliminación enviada; no se pudo actualizar el historial local.'}));return true}else if(action==='forward'){const destination=form.get('destination');if(!validContact(destination)||destination===contact||!contacts.some(c=>c.contact===destination))throw Error('invalid_destination');const result=await multibot.forward(bot,contact,form.get('messageId'),destination);const message=!result.historySaved?'Reenvío enviado; no se pudo guardar su referencia en el historial.':result.mediaVerified===false?'WhatsApp aceptó el audio. Comprueba su reproducción antes de reenviarlo nuevamente.':result.archiveSaved===false?'Reenvío enviado; no se pudo conservar una copia descargable.':'Reenvío enviado a WhatsApp.';res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify({sent:true,message}));return true}else if(action==='manual'||action==='auto')await multibot.setManual(bot,contact,action==='manual');else if(['followup-allow','followup-revoke'].includes(action))await multibot.tenant('followupConsent',bot,contact,action==='followup-allow');else throw Error();redirect(res,'/customer-inbox?bot='+bot+'&contact='+encodeURIComponent(contact));return true}catch(e){const reason=({read_only:'Tu rol es Consulta. Necesitas permisos de Agente.',inactive:'El bot o la suscripción está inactivo.',invalid_chat:'Selecciona nuevamente la conversación.',disconnected:'WhatsApp está desconectado.',invalid_message:'Escribe un mensaje de hasta 4000 caracteres.',reaction_failed:'WhatsApp no confirmó la reacción. Revisa el registro del bot.',edit_expired:'Solo puedes editar textos enviados en los últimos 15 minutos con hora de envío verificada.',edit_failed:'WhatsApp no confirmó la edición. Comprueba el teléfono antes de reintentar.',revoke_expired:'Solo puedes eliminar mensajes propios enviados en las últimas 48 horas con hora de envío verificada.',revoke_failed:'No se pudo confirmar la solicitud de eliminación. Comprueba el teléfono antes de reintentar.',invalid_destination:'Selecciona otra conversación de este bot.',forward_unavailable:'No se puede reenviar este mensaje. Su contenido puede haber caducado, sido eliminado o estar protegido.',forward_failed:'No se pudo confirmar el reenvío. Comprueba WhatsApp antes de volver a intentarlo.',forward_caption:'La descripción del archivo es demasiado larga para reenviarlo desde el historial.',audio_upload_unverified:'No se pudo verificar la subida del audio. Intenta nuevamente.',quote_unavailable:'La cita multimedia ya no está disponible en esta sesión de WhatsApp.'})[e.message]||'No se pudo enviar el mensaje. Comprueba la conexión de WhatsApp.';if(reactionRequest||editRequest||revokeRequest||forwardRequest){console.warn(forwardRequest?'Forward request rejected':revokeRequest?'Revoke request rejected':editRequest?'Edit request rejected':'Reaction request rejected',String(bot),String(e.message).slice(0,160));res.writeHead(400,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify({message:reason}));return true}html(res,400,page('Conversaciones','<p role="alert">'+esc(reason)+'</p><a href="/customer-inbox?bot='+esc(bot)+'&amp;contact='+encodeURIComponent(contact)+'">Volver a la conversación</a>'));return true}}if(req.method!=='GET'){html(res,405,page('Acceso','Método no permitido'));return true}const v=multibot.ready()?await multibot.view(bot):null;html(res,200,page('Conversaciones',inboxView({bot,role:row.role,contacts,messages,contact,pinned:contact?await multibot.tenant('runtimePinnedMessage',bot,contact):null,contactName:contact?await multibot.tenant('tenantContactName',bot,contact):'',csrf:data.csrf,connected:v?.status==='connected',allowed:row.allowed,manual:contact?await multibot.manual(bot,contact):false,followupConsent:contact?await multibot.tenant('followupConsentStatus',bot,contact):false})));return true}
   if(path==='/customer-bot'){const params=new URL(req.url,'http://localhost').searchParams;const bot=params.get('bot');const row=rows.find(r=>String(r.bot_id)===bot&&(r.local_runtime||!r.last_seen&&r.role==='owner'));if(!row){html(res,403,page('Acceso','Bot no disponible'));return true}Object.assign(pageContext.getStore(),{role:row.role,csrf:data.csrf,portal:true,bot,path});if(row.role!=='owner'){redirect(res,'/customer-inbox?bot='+bot);return true}if(!multibot?.ready()){html(res,503,page('Bot','<h1>Configuración pendiente del servidor</h1><p>El administrador debe configurar MASTER_ENCRYPTION_KEY (64 caracteres hexadecimales) y desplegar la versión actual.</p><a href="/customer-portal">Mis bots</a>'));return true}if(params.has('pair-link'))return manageLink(req,res,bot,data.csrf,multibot,readForm);if(req.method==='POST'){try{const form=await readForm(req);if(form.get('csrf')!==data.csrf||row.role!=='owner'||form.get('bot')!==bot)throw Error();const action=form.get('action');if(!row.allowed&&action!=='save'&&action!=='stop')throw Error('Subscription inactive');if(!row.local_runtime&&action!=='start')throw Error('Initialize first');if(action==='save')return savePrompt(res,path,multibot,bot,form);else if(action==='enhancements'||action==='ownerAlertTest'){await multibot.saveEnhancements(bot,{batchSeconds:form.get('batchSeconds'),voiceEnabled:form.get('voiceEnabled')==='yes',voiceOnlyAudio:form.get('voiceOnlyAudio')==='yes',voice:form.get('voice'),voiceSpeed:form.get('voiceSpeed')||0.85,memoryEnabled:form.get('memoryEnabled')==='yes',documentAnalysisEnabled:form.has('documentAnalysisControl')?form.get('documentAnalysisEnabled')==='yes':undefined,followupEnabled:form.get('followupEnabled')==='yes',followupConsentDefault:form.get('followupConsentDefault')==='yes',followupHours:form.get('followupHours'),historyMessages:form.get('historyMessages')??undefined,owner_alert:{enabled:form.get('ownerAlertEnabled')==='yes',phone:form.get('ownerAlertPhone')||'',rule:form.get('ownerAlertRule')||'',template:form.get('ownerAlertTemplate')||'',cooldownHours:Number(form.get('ownerAlertCooldownHours')||24)}});if(action==='ownerAlertTest'){const t=await multibot.ownerAlertTest(bot).catch(()=>({status:'failed'}));redirect(res,'/customer-bot?bot='+bot+'&ownerAlertTest='+t.status);return true}}else await multibot.action(bot,action);redirect(res,'/customer-bot?bot='+bot);return true}catch{html(res,400,page('Bot','No se pudo guardar. Verifica la configuración y el origen autorizado.'));return true}}if(req.method!=='GET'){html(res,405,page('Acceso','Método no permitido'));return true}const v=await multibot.view(bot);if(!v){html(res,200,page('Mi bot','<h1>Conecta tu WhatsApp</h1><p>Tu instancia aún no está iniciada. Activa el motor para obtener el QR.</p>'+(row.allowed?'<form method="post"><input type="hidden" name="csrf" value="'+esc(data.csrf)+'"><input type="hidden" name="bot" value="'+esc(bot)+'"><button name="action" value="start">Crear instancia y generar QR</button></form>':'<p>Tu suscripción no está activa.</p>')+'<p><a href="/customer-portal">Mis bots</a></p>'));return true}html(res,200,page('Mi bot',await runtimeView(v,await multibot.chats(bot),data.csrf,row.role==='owner',params.get('saved'),params.get('ownerAlertTest'))));return true}
   if(req.method==='POST'){try{const form=await readForm(req),row=rows.find(r=>String(r.bot_id)===form.get('bot'));if(form.get('csrf')!==data.csrf||!row?.last_seen||!customerUrl(row.domain))throw Error();const ticket=newBotToken();if(!await commercial.issueLoginTicket(tokenHash(ticket),row.bot_id,data.email,String(row.revision)))throw Error();redirect(res,'https://'+row.domain+'/customer-entry#'+ticket);return true}catch{html(res,400,page('Acceso','<p>No se pudo acceder al bot. <a href="/customer-portal">Volver</a></p>'));return true}}
   if(req.method!=='GET'){html(res,405,page('Acceso','Método no permitido'));return true}Object.assign(pageContext.getStore(),{path:'/customer-portal',portalHome:true});html(res,200,page('Mis bots',portalView(rows,data.csrf)));return true
  }
  Object.assign(pageContext.getStore(),{csrf:data.csrf});
  if(data.remote){const member=await remoteAccounts?.check(data.email,undefined,data.revision);if(!member||member.role!==data.role){sessions.delete(id);redirect(res,'/login');return true}}
  else if(data.role!=='owner'){let member;try{if(team?.ready())member=await team.get(data.email)}catch{}if(!member?.enabled||member.role!==data.role||String(member.revision)!==data.revision){sessions.delete(id);redirect(res,'/login');return true}}
  Object.assign(pageContext.getStore(),{role:data.role,csrf:data.csrf,path,commerce:subscription(env).commerce,central:env.SAAS_ADMIN_ENABLED==='true'});
  if(commercialPath(path)&&!subscription(env).commerce){html(res,403,page('Módulo opcional','<p>Las ventas de productos están desactivadas en este espacio.</p><a href="/crm">Volver al CRM</a>'));return true}
  if(data.role==='owner'&&env.SAAS_ADMIN_ENABLED==='true'&&env.LEGACY_WHATSAPP_ENABLED!=='true'&&req.method==='GET'){if(path==='/connections'||path==='/my-bot'){redirect(res,'/managed-bots');return true}if(path==='/dashboard'){redirect(res,'/superadmin');return true}}
  if(path==='/my-bot'&&req.method==='GET'){html(res,200,page('Mi bot',clientHome({company:env.COMPANY_NAME||'KNJ BOT CLOUD',connection:connection(),ai:studio?.view()||{},subscription:entitlements?.current()||subscription(env),owner:data.role==='owner'})));return true}
  if(path==='/subscription'&&req.method==='GET'){html(res,200,page('Mi suscripción',subscriptionView(entitlements?.current()||subscription(env),usage?.ready()?await usage.current():'—',connection())));return true}
  if(!canAccess(data.role,path,req.method)){html(res,403,page('Acceso restringido','<p>No tienes permiso para esta operación.</p><a href="/dashboard">Volver al panel</a>'));return true}
  if(path==='/logout'&&req.method==='POST'){let form;try{form=await readForm(req)}catch{html(res,400,page('Error','Solicitud inválida'));return true}if(form.get('csrf')!==data.csrf){html(res,403,page('Error','Solicitud rechazada'));return true}sessions.delete(id);redirect(res,'/login',{'Set-Cookie':cookieName+'=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0'});return true}
  if(path==='/ai-studio'&&studio){
   let message='',result='',testMessage='',elapsed=0,code=200;
   const json=req.headers.accept?.includes('application/json');
   const sendJson=(status,value)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(value));return true};
   if(req.method==='POST'){
    let form;try{form=await readForm(req)}catch{html(res,400,page('Error','Solicitud inválida'));return true}
    if(form.get('csrf')!==data.csrf){html(res,403,page('Error','Solicitud rechazada'));return true}
    try{if(form.get('action')==='test'){testMessage=String(form.get('testMessage')||'').trim();if(!testMessage||testMessage.length>1000)throw Error('Invalid test');const started=Date.now();const history=data.previewHistory||[];const draft=form.has('draftPrompt')?String(form.get('draftPrompt')):undefined;if(draft!==undefined&&draft.length>PROMPT_MAX_LENGTH)throw Error('Invalid draft');result=await studio.test(conversationTurns(history,workspace?.ready()?await workspace.knowledgeContext():'',testMessage),draft);elapsed=Date.now()-started;data.previewHistory=[...history,{direction:'in',body:testMessage},{direction:'out',body:result,elapsed}].slice(-16);if(json)return sendJson(200,{result,elapsed})}else if(form.get('action')==='reset'){data.previewHistory=[];if(json)return sendJson(200,{ok:true});redirect(res,'/ai-studio');return true}else if(form.get('action')==='savePrompt'){await studio.savePrompt(form.get('prompt'));redirect(res,'/ai-studio?saved=1');return true}else if(form.get('action')==='save'){await studio.save({url:form.get('url'),key:form.get('key'),model:form.get('model'),prompt:form.get('prompt'),enabled:form.get('enabled')==='yes',clearKey:form.get('clearKey')==='yes',backupUrl:form.get('backupUrl')??undefined,backupKey:form.get('backupKey')??undefined,backupModel:form.get('backupModel')??undefined,clearBackupKey:form.get('clearBackupKey')==='yes'});redirect(res,'/ai-studio?saved=1');return true}else throw Error('Acción inválida.')}catch(e){const detail=(/^AI_HTTP_[0-9]{3}$|^AI_EMPTY_RESPONSE$|^TimeoutError$|^TypeError$/.test(String(e?.code||e?.name))?String(e.code||e.name):'')+(/^AI_HTTP_[0-9]{3}$|^AI_NETWORK$/.test(String(e?.backupCode||''))?' · respaldo: '+e.backupCode:'');message=({AI_DISABLED:'Activa y guarda la configuración antes de probar.',AI_DNS_FAILED:'No se pudo resolver el dominio del proveedor.',AI_RESPONSE_INVALID:'El proveedor devolvió un formato incompatible con OpenAI. Revisa la URL base.',AI_RESPONSE_TOO_LARGE:'La respuesta del proveedor supera el límite permitido.',AI_HTTP_401:'API Key rechazada por el proveedor (401).',AI_HTTP_403:'El proveedor denegó el acceso (403).',AI_HTTP_404:'URL o modelo no encontrado (404).',AI_HTTP_429:'Límite de solicitudes o cuota del proveedor (429).',AI_HTTP_400:'El proveedor rechazó la solicitud (400). Revisa el modelo.',AI_EMPTY_RESPONSE:'El proveedor no devolvió texto.',AI_PROMPT_LENGTH:'El prompt supera los 20.000 caracteres. Reduce su longitud.',AI_URL_INVALID:'La URL del gateway no es válida.',AI_ORIGIN_DENIED:'El gateway debe utilizar HTTPS público; las direcciones privadas o reservadas no están permitidas.',AI_FIELDS_INVALID:'Revisa el modelo y la longitud de los campos.',AI_CREDENTIALS_MISSING:'Falta la URL o la clave del proveedor.',AI_BACKUP_CREDENTIALS_MISSING:'Respaldo incompleto: introduce la API Key de respaldo (o selecciona eliminar respaldo guardado). Si cambiaste el gateway, la clave guardada no se reutiliza en otro origen.',AI_RECOVERY_REQUIRED:'Primero recupera las credenciales guardando la configuración completa.',AI_RECOVERY_KEY_REQUIRED:'Introduce la nueva API Key o selecciona eliminar clave para confirmar la recuperación.',AI_STORAGE_UNAVAILABLE:'No está disponible el almacenamiento de IA. Revisa AI_SETTINGS_KEY y PostgreSQL.',AI_STORAGE_WRITE:'No se pudo guardar o verificar el prompt en PostgreSQL.',AI_BUSY:'Hay otra operación de IA en curso.'})[e.code]||'No se pudo completar la operación.'+(detail?' Diagnóstico: '+detail:'');code=400;if(json)return sendJson(400,{error:message})}
   }else if(req.method!=='GET'){html(res,405,page('Error','Método no permitido'));return true}
   html(res,code,page('Asistente IA',assistantView({c:studio.view(),aiStatusHtml:aiStatusIndicator(aiStatus()),csrf:data.csrf,message,result,testMessage,elapsed,history:data.previewHistory||[],saved:new URL(req.url,'http://localhost').searchParams.get('saved')==='1'})));return true
  }
  if(path==='/connections'&&req.method==='GET'){
   const current=connection();
   const labels={starting:'Esperando inicialización',connecting:'Conectando',pairing:'Escanea el código QR',waiting:'Esperando un nuevo QR',connected:'Conectado',disconnected:'Desconectado'};
   let image='';
   if(current.qr){try{const {default:QRCode}=await import('qrcode');const url=await QRCode.toDataURL(current.qr,{width:300,margin:4,errorCorrectionLevel:'M'});image='<img alt="Código QR de vinculación" width="300" height="300" style="max-width:100%;height:auto;border-radius:12px" src="'+esc(url)+'">'}catch{image='<p class="error" role="alert">No fue posible generar el QR. Recarga la página.</p>'}}
   html(res,200,page('WhatsApp',connectionView(current,image,status()),current.status!=='connected'));return true
  }
  if(path==='/media'&&req.method==='GET'){const id=new URL(req.url,'http://localhost').searchParams.get('id')||'';const item=media?.ready()&&/^\d{1,18}$/.test(id)?await media.get(id):null;if(!item){res.writeHead(404);res.end();return true}const inline=/^video\/(mp4|3gpp)$/.test(item.mime)||/^image\/(jpeg|png|webp)$/.test(item.mime)||/^audio\/(ogg|mpeg|mp4|wav|x-wav)$/.test(item.mime);res.writeHead(200,{'Content-Type':item.mime,'Content-Length':item.content.length,'Content-Disposition':(inline?'inline':'attachment')+'; filename="archivo"','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Robots-Tag':'noindex, nofollow','Content-Security-Policy':"default-src 'none'; sandbox"});res.end(item.content);return true}
  if(path==='/team'||path==='/audit'){
   if(!team?.ready()){html(res,503,page('Equipo','<p>Equipo no disponible. Revisa PostgreSQL.</p>'));return true}
   const hidden='<input type="hidden" name="csrf" value="'+esc(data.csrf)+'">';
   if(path==='/team'&&req.method==='POST'){
    try{const form=await readForm(req);if(form.get('csrf')!==data.csrf){html(res,403,page('Error','Solicitud rechazada'));return true}
     const member=normalizeEmail(form.get('email'));if(member===email)throw Error('Owner protected');
     if(form.get('action')==='disable'){await team.disable(member);await team.audit(data.email,'team.disabled',member)}
     else if(form.get('action')==='save'){const role=form.get('role');if(!roles.includes(role))throw Error('Invalid role');const limit=(entitlements?.current()||subscription(env)).userLimit;await team.saveLimited(member,await hashPassword(form.get('password')),role,limit);await team.audit(data.email,'team.saved',member)}
     else throw Error('Invalid action');redirect(res,'/team');return true
    }catch{html(res,400,page('Equipo','<p>No se pudo guardar. Comprueba el límite de usuarios del plan, el correo y la contraseña de 16 a 256 caracteres.</p><a href="/team">Volver</a>'));return true}
   }
   if(req.method!=='GET'){html(res,405,page('Error','Método no permitido'));return true}
   if(path==='/audit'){const rows=await team.auditList();html(res,200,page('Auditoría',`<h1>Auditoría</h1><p>Últimos 200 cambios de cuentas del equipo.</p><section class="card scroll" tabindex="0" role="region" aria-label="Tabla de datos"><table><thead><tr><th>Fecha</th><th>Actor</th><th>Acción</th><th>Cuenta</th></tr></thead><tbody>${rows.map(r=>'<tr>'+[new Date(r.created_at).toISOString(),r.actor,r.action,r.target].map(x=>'<td>'+esc(x)+'</td>').join('')+'</tr>').join('')}</tbody></table></section>`));return true}
   const rows=await team.list();html(res,200,page('Usuarios de mi empresa',teamView({rows,email,csrf:data.csrf,limit:(entitlements?.current()||subscription(env)).userLimit,count:await team.count()})));return true
  }
  if(path==='/runtime-conversations'){if(data.role!=='owner'||data.remote||env.SAAS_ADMIN_ENABLED!=='true'||!multibot?.ready()){html(res,403,page('Conversaciones','Acceso restringido'));return true}const q=new URL(req.url,'http://localhost').searchParams,bot=q.get('bot');if(req.method!=='GET'&&q.get('history-search')!=='1'&&q.get('message-marks')!=='1'){html(res,405,page('Conversaciones','Solo consulta desde superadministración'));return true}if(!/^\d{1,18}$/.test(bot||'')){html(res,400,page('Conversaciones','Bot inválido'));return true}const v=await multibot.view(bot);if(!v){html(res,404,page('Conversaciones','Bot no disponible'));return true}if(q.get('message-marks')==='1')return messageMarksResponse({req,res,bot,contact:q.get('contact'),csrf:data.csrf,canManage:false,readForm,list:(...args)=>multibot.tenant('runtimeStarredMessages',...args)});if(q.get('history-search')==='1')return chatSearchResponse({req,res,bot,contact:q.get('contact'),csrf:data.csrf,readForm,search:(...args)=>multibot.tenant('runtimeSearchMessages',...args)});const contacts=await multibot.chats(bot),requested=q.get('contact'),contact=validContact(requested)?requested:q.get('list')==='1'?'':contacts[0]?.contact||'';if(!requested&&contact){redirect(res,'/runtime-conversations?bot='+bot+'&contact='+encodeURIComponent(contact));return true}html(res,200,page('Conversaciones','<p><a href="/runtime-admin?bot='+esc(bot)+'">Volver a instancia</a> · '+esc(v.name)+'</p>'+inboxView({bot,role:'viewer',contacts,messages:contact?await multibot.chat(bot,contact):[],contact,pinned:contact?await multibot.tenant('runtimePinnedMessage',bot,contact):null,contactName:contact?await multibot.tenant('tenantContactName',bot,contact):'',csrf:data.csrf,connected:v.status==='connected',allowed:false,manual:false,central:true})));return true}
  if(path==='/runtime-admin'){
   if(data.role!=='owner'||data.remote||env.SAAS_ADMIN_ENABLED!=='true'||!multibot?.ready()){html(res,403,page('Instancias','Acceso restringido o falta MASTER_ENCRYPTION_KEY'));return true}
   const bot=new URL(req.url,'http://localhost').searchParams.get('bot'),rows=await commercial.managedBots(),row=rows.find(r=>String(r.id)===bot);if(!row){html(res,404,page('Instancias','Bot inexistente'));return true}
   if(new URL(req.url,'http://localhost').searchParams.has('pair-link'))return manageLink(req,res,bot,data.csrf,multibot,readForm);
   if(req.method==='POST'){try{const form=await readForm(req);if(form.get('csrf')!==data.csrf||form.get('bot')!==bot)throw Error();const action=form.get('action');if(action==='save')return savePrompt(res,path,multibot,bot,form);else if(action==='enhancements'||action==='ownerAlertTest'){await multibot.saveEnhancements(bot,{batchSeconds:form.get('batchSeconds'),voiceEnabled:form.get('voiceEnabled')==='yes',voiceOnlyAudio:form.get('voiceOnlyAudio')==='yes',voice:form.get('voice'),voiceSpeed:form.get('voiceSpeed')||0.85,memoryEnabled:form.get('memoryEnabled')==='yes',documentAnalysisEnabled:form.has('documentAnalysisControl')?form.get('documentAnalysisEnabled')==='yes':undefined,followupEnabled:form.get('followupEnabled')==='yes',followupConsentDefault:form.get('followupConsentDefault')==='yes',followupHours:form.get('followupHours'),historyMessages:form.get('historyMessages')??undefined,owner_alert:{enabled:form.get('ownerAlertEnabled')==='yes',phone:form.get('ownerAlertPhone')||'',rule:form.get('ownerAlertRule')||'',template:form.get('ownerAlertTemplate')||'',cooldownHours:Number(form.get('ownerAlertCooldownHours')||24)}});if(action==='ownerAlertTest'){const t=await multibot.ownerAlertTest(bot).catch(()=>({status:'failed'}));redirect(res,'/runtime-admin?bot='+bot+'&ownerAlertTest='+t.status);return true}}else await multibot.action(bot,action);redirect(res,'/runtime-admin?bot='+bot);return true}catch{html(res,400,page('Instancias','No se pudo aplicar la operación'));return true}}
   if(req.method!=='GET'){html(res,405,page('Instancias','Método no permitido'));return true}
   const v=await multibot.view(bot);html(res,200,page('Instancia',v?await runtimeView(v,await multibot.chats(bot),data.csrf,true,new URL(req.url,'http://localhost').searchParams.get('saved'),new URL(req.url,'http://localhost').searchParams.get('ownerAlertTest')):row.last_seen?'<p>Este bot ya tiene vinculación externa. No se migra automáticamente.</p>':'<h1>Crear instancia local</h1><p>Se inicia una sesión independiente en este servidor.</p><form method="post"><input type="hidden" name="csrf" value="'+esc(data.csrf)+'"><input type="hidden" name="bot" value="'+esc(bot)+'"><button name="action" value="start">Crear instancia</button></form>'));return true
  }
  if(path==='/client-accounts'){
   if(data.role!=='owner'||data.remote||env.SAAS_ADMIN_ENABLED!=='true'){html(res,403,page('Usuarios','Acceso restringido'));return true}
   if(!commercial?.ready()){html(res,503,page('Usuarios','No disponible'));return true}
   if(req.method==='POST'){try{const form=await readForm(req);if(form.get('csrf')!==data.csrf)throw Error();const bot=form.get('bot');if(!/^\d{1,18}$/.test(bot||''))throw Error();if(form.get('action')==='save'){const v=accountInput(form);await commercial.centralAccountSave(v,await hashPassword(v.password))}else if(form.get('action')==='edit'){const v=accountEditInput(form);await commercial.centralAccountEdit(v,v.password?await hashPassword(v.password):null)}else if(form.get('action')==='enable')await commercial.centralAccountEnable(bot,normalizeEmail(form.get('email')));else if(form.get('action')==='disable')await commercial.centralAccountDisable(bot,normalizeEmail(form.get('email')));else throw Error();redirect(res,'/client-accounts?bot='+encodeURIComponent(bot));return true}catch{html(res,400,page('Usuarios','No se pudo guardar. Comprueba los límites y los datos.'));return true}}
   if(req.method!=='GET'){html(res,405,page('Usuarios','Método no permitido'));return true}
   const bots=await commercial.managedBots(),selected=new URL(req.url,'http://localhost').searchParams.get('bot')||'';const valid=bots.some(b=>String(b.id)===selected)?selected:'';html(res,200,page('Usuarios de clientes',accountsView({bots,selected:valid,rows:valid?await commercial.centralAccounts(valid):[],csrf:data.csrf})));return true
  }
  if(path==='/integrations'&&req.method==='GET'&&data.role==='owner'&&env.SAAS_ADMIN_ENABLED==='true'){redirect(res,'/management-api');return true}
  if(path==='/management-api'){
   if(data.role!=='owner'||data.remote||data.portal||data.email!==email||env.SAAS_ADMIN_ENABLED!=='true'){html(res,403,page('API e Integraciones','Acceso restringido a la administración central.'));return true}
   const keyStore=managementKeys?.();if(!commercial?.ready()||!keyStore){html(res,503,page('API e Integraciones','La gestión de claves no está disponible. Revisa la inicialización de la base de datos.'));return true}
   const params=new URL(req.url,'http://localhost').searchParams,tab=validManagementTab(params.get('tab'));
   if(req.method==='GET'&&params.get('download')==='openapi'){res.writeHead(200,{'Content-Type':'application/json; charset=utf-8','Content-Disposition':'attachment; filename="knj-management-openapi.json"','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'});res.end(managementContract);return true}
   let notice='',code=200,viewTab=tab;
   if(req.method==='POST'){
    viewTab='keys';
    try{
     const form=await readForm(req),confirmation=form.get('admin_password');
     if(form.get('csrf')!==data.csrf||req.headers['sec-fetch-site']==='cross-site'||!enabled||typeof confirmation!=='string'||confirmation.length>256||!timingSafeEqual(scryptSync(confirmation,salt,64),expected)){
      html(res,403,page('API e Integraciones','<section class="card"><h1>Solicitud rechazada</h1><p>Verifica tu sesión y la contraseña del administrador.</p><a href="/management-api">Volver a claves API</a></section>'));return true;
     }
     const action=form.get('action');
     if(action==='create'||action==='rotate'){
      if(action==='rotate'&&form.get('confirm')!=='yes')throw Error('Confirmation required');
      const issued=action==='create'?await keyStore.create(panelKeyInput(form),data.email):await keyStore.rotate(panelKeyId(form.get('id')),data.email);
      html(res,201,page('API e Integraciones',managementIssuedView(issued)));return true;
     }
     if(action==='edit')await keyStore.edit(panelKeyId(form.get('id')),panelKeyInput(form,{edit:true}),data.email);
     else if(action==='revoke'){if(form.get('confirm')!=='yes')throw Error('Confirmation required');await keyStore.revoke(panelKeyId(form.get('id')),data.email)}
     else if(action==='revoke_env'){if(form.get('confirm')!=='yes')throw Error('Confirmation required');const key=environmentKey(env.SAAS_MANAGEMENT_API_KEYS,form.get('id'));if(!key)throw Error('Environment key unavailable');await keyStore.revokeEnv(key.id,key.hash.toString('hex'),data.email)}
     else throw Error('Invalid action');
     redirect(res,'/management-api?saved=1');return true;
    }catch(e){code=[400,404,409].includes(e?.status)?e.status:400;notice=[400,404,409].includes(e?.status)?e.message:'No se pudo completar la operación. Revisa los datos y la confirmación.'}
   }else if(req.method!=='GET'){html(res,405,page('API e Integraciones','Método no permitido'));return true}
   try{
    let payload={};if(viewTab==='keys'){const [keys,companies,revoked]=await Promise.all([keyStore.listKeys(),commercial.companies(),keyStore.envRevocations()]);payload={keys,companies,environment:environmentKeyData(env.SAAS_MANAGEMENT_API_KEYS,revoked),csrf:data.csrf}}
    else if(viewTab==='history'){const [requests,audits]=await Promise.all([keyStore.listRequests(),keyStore.listAudits()]);payload={requests,audits}}
    else if(viewTab==='test')payload={op:params.get('op')};
    html(res,code,page('API e Integraciones',managementPanelView({tab:viewTab,...payload,notice:notice||(params.get('saved')==='1'?'Cambios guardados.':'')})));return true;
   }catch{html(res,503,page('API e Integraciones','No se pudo cargar el módulo. Intenta nuevamente.'));return true}
  }
  if(path==='/profitability'){if(data.role!=='owner'||data.remote||env.SAAS_ADMIN_ENABLED!=='true'){html(res,403,page('Rentabilidad','Acceso restringido'));return true}if(!commercial?.ready()){html(res,503,page('Rentabilidad','Base de datos no disponible'));return true}let notice='';if(req.method==='POST'){try{const form=await readForm(req);if(form.get('csrf')!==data.csrf)throw Error();const action=form.get('action');if(action==='rate')await multibot.tenant('saveAiRate',rateInput(form));else if(action==='bot')await multibot.tenant('saveEconomics',economicsInput(form));else if(action==='markup'){const n=decimal(form.get('markup'),100);if(n<1)throw Error();await multibot.tenant('saveMarkup',n)}else throw Error();redirect(res,'/profitability?saved=1');return true}catch{notice='No se pudo guardar. Revisa importes y campos.'}}else if(req.method!=='GET'){html(res,405,page('Rentabilidad','Método no permitido'));return true}html(res,200,page('Rentabilidad',profitabilityView(await multibot.tenant('profitability'),data.csrf,notice|| (new URL(req.url,'http://localhost').searchParams.get('saved')==='1'?'Cambios guardados.':''))));return true}
  if(path==='/branding-settings'){if(data.role!=='owner'||data.remote||env.SAAS_ADMIN_ENABLED!=='true'){html(res,403,page('Identidad','Acceso restringido'));return true}if(!commercial?.ready()){html(res,503,page('Identidad','Base de datos no disponible'));return true}if(req.method==='POST'){try{if(req.headers['x-csrf-token']!==data.csrf||req.headers['sec-fetch-site']==='cross-site')throw Error();let size=0;const chunks=[];for await(const chunk of req){size+=chunk.length;if(size>1048576)throw Error();chunks.push(chunk)}const v=validateBrandImage(new URL(req.url,'http://localhost').searchParams.get('kind'),req.headers['content-type'],Buffer.concat(chunks));await multibot.tenant('brandSave',v.kind,v.type,v.bytes,randomBytes(8).toString('hex'));brandUntil=0;res.writeHead(204,{'Cache-Control':'no-store'});res.end();return true}catch{res.writeHead(400,{'Cache-Control':'no-store'});res.end();return true}}if(req.method!=='GET'){html(res,405,page('Identidad','Método no permitido'));return true}html(res,200,page('Identidad',brandingView(await brandVersions(),data.csrf)));return true}
  if(path==='/scheduled-messages'){if(data.role!=='owner'||data.remote||env.SAAS_ADMIN_ENABLED!=='true'){html(res,403,page('Envíos programados','Acceso restringido'));return true}if(!commercial?.ready()){html(res,503,page('Envíos programados','Base de datos no disponible'));return true}const bots=(await commercial.managedBots()).filter(b=>b.local_runtime).map(b=>({id:String(b.id),name:b.name,company_name:b.company_name,canManage:true}));return scheduledRequest({req,res,bots,csrf:data.csrf,actor:data.email,readForm,html,page,redirect,store:{scheduledList:ids=>commercial.scheduledList(ids),scheduledCreate:v=>commercial.scheduledCreate(v),scheduledCancel:(id,ids)=>commercial.scheduledCancel(id,ids)}})}
  if(path==='/data-sources'){if(data.role!=='owner'||data.remote||env.SAAS_ADMIN_ENABLED!=='true'){html(res,403,page('Fuentes de datos','Acceso restringido'));return true}if(!commercial?.ready()){html(res,503,page('Fuentes de datos','Base de datos no disponible'));return true}const companies=(await commercial.companies()).map(c=>({id:String(c.id),name:c.name,canManage:true}));const bots=(await commercial.managedBots()).filter(b=>b.local_runtime).map(b=>({id:String(b.id),name:b.name,company_id:String(b.company_id),company_name:b.company_name}));return dataSourcesRequest({req,res,companies,bots,csrf:data.csrf,actor:data.email,readForm,html,page,redirect,isGlobalAdmin:true,store:{dataSourceList:ids=>commercial.dataSourceList(ids),dataSourceCreate:(...v)=>commercial.dataSourceCreate(...v),dataSourceUpdate:(...v)=>commercial.dataSourceUpdate(...v),dataSourceDelete:(...v)=>commercial.dataSourceDelete(...v),dataSourceToggle:(...v)=>commercial.dataSourceToggle(...v),dataSourceTest:(...v)=>commercial.dataSourceTest(...v)}})}
  if(path==='/telegram-settings'){if(data.role!=='owner'||data.remote||env.SAAS_ADMIN_ENABLED!=='true'){html(res,403,page('Telegram','Acceso restringido'));return true}if(!commercial?.ready()){html(res,503,page('Avisos','Base de datos no disponible'));return true}let notice='';const config=telegramConfig(env),q=new URL(req.url,'http://localhost').searchParams,validFilter=v=>['open','pending','in_progress','attended','all'].includes(v)?v:'open',validPage=v=>/^\d{1,5}$/.test(v||'')?Number(v):0;const filter=validFilter(q.get('filter')),pageNo=validPage(q.get('page'));if(req.method==='POST'){let action='';try{const form=await readForm(req);if(form.get('csrf')!==data.csrf)throw Error('invalid');action=form.get('action');if(action==='manage'){await multibot.tenant('manageUpgradeRequest',upgradeManagementInput(form),data.email);redirect(res,'/telegram-settings?filter='+validFilter(form.get('filter'))+'&page='+validPage(form.get('page'))+'&saved=1#requests');return true}if(action!=='test')throw Error('invalid');await sendUpgradeTelegram(env,'KNJ BOT CLOUD | Prueba de conexión de avisos de consumo y WhatsApp.');notice='Mensaje de prueba aceptado por Telegram.'}catch{notice=action==='manage'?'No se pudo guardar la gestión. Revisa los datos.':'No se pudo confirmar el envío. Comprueba las variables, el token vigente y los permisos del bot en el grupo.'}}else if(req.method!=='GET'){html(res,405,page('Telegram','Método no permitido'));return true}const labels={missing:'No recibida por el contenedor',invalid:'Formato incorrecto',valid:'Formato válido'};html(res,200,page('Avisos',(q.get('saved')==='1'?'<p role="status">Gestión guardada.</p>':'')+upgradeInbox(await multibot.tenant('upgradeRequests',filter,pageNo),data.csrf,filter,pageNo)+'<section class="card"><h2>Avisos por Telegram</h2><p>Diagnóstico de variables de ejecución del servicio bot. El token nunca se muestra.</p><p>Alertas de desconexión y reconexión de WhatsApp: <strong>'+(runtimeTelegramEnabled(env)?'Activas':'Inactivas')+'</strong></p><p>Alertas de fallo y recuperación de la IA: <strong>'+(aiTelegramEnabled(env)?'Activas':'Inactivas')+'</strong> (se apagan con AI_TELEGRAM_ALERTS=false)</p><p>Alertas de cuota de uso por cliente (80% y 100%, solo admin): <strong>'+(quotaTelegramEnabled(env)?'Activas':'Inactivas')+'</strong> (se apagan con QUOTA_TELEGRAM_ALERTS=false)</p><p>PLAN_TELEGRAM_TOKEN: <strong>'+labels[config.tokenStatus]+'</strong></p><p>PLAN_TELEGRAM_CHAT_ID: <strong>'+labels[config.chatStatus]+'</strong></p>'+(notice?'<p role="status">'+esc(notice)+'</p>':'')+'<p>Si falta una variable, verifica que esté disponible en Runtime en Coolify y vuelve a desplegar el servicio bot.</p><form method="post"><input type="hidden" name="csrf" value="'+esc(data.csrf)+'"><button name="action" value="test"'+(config.configured?'':' disabled')+'>Enviar mensaje de prueba</button></form></section>'));return true}
  if(path==='/trash'){if(data.role!=='owner'||data.remote||env.SAAS_ADMIN_ENABLED!=='true'){html(res,403,page('Papelera','Acceso restringido'));return true}if(!commercial?.ready()){html(res,503,page('Papelera','No disponible'));return true}if(req.method==='POST'){try{const form=await readForm(req);if(form.get('csrf')!==data.csrf)throw Error();const v=trashInput(form);if(v.purge)await commercial.trashPurge(v.kind,v.id);else await commercial.trashChange(v.kind,v.id,v.restore);redirect(res,'/trash');return true}catch{html(res,400,page('Papelera','No se pudo completar la operación. Revisa la confirmación y el estado del registro. <a href="/trash">Volver a papelera</a>'));return true}}if(req.method!=='GET'){html(res,405,page('Papelera','Método no permitido'));return true}html(res,200,page('Papelera',trashView(await commercial.trashList(),data.csrf)));return true}
  if(path==='/superadmin'){
   if(data.role!=='owner'||env.SAAS_ADMIN_ENABLED!=='true'){html(res,403,page('Superadministración','Acceso restringido'));return true}
   if(!commercial?.ready()){html(res,503,page('Superadministración','Módulo no disponible'));return true}
   if(req.method==='POST'){try{const form=await readForm(req);if(form.get('csrf')!==data.csrf)throw Error();const action=form.get('action');if(action==='activate'){const result=await commercial.manualActivate(activationInput(form),tokenHash(newBotToken()));html(res,200,page('Cliente registrado',deploymentReceipt(result)));return true}if(action==='renew'){const id=await commercial.renewManagedBot(renewalInput(form));redirect(res,'/superadmin?client='+encodeURIComponent(id)+'&saved=1#client');return true}if(action==='suspend'||action==='resume'){const id=form.get('id');if(!/^\d{1,18}$/.test(id||''))throw Error();await commercial.companySetStatus(id,action==='suspend'?'suspended':'active');redirect(res,'/superadmin?client='+encodeURIComponent(id)+'&saved=1#client');return true}throw Error()}catch{html(res,400,page('Superadministración','<section class="card"><h1>No se pudo completar la operación</h1><p>Revisa los campos, identificador único, vencimiento y referencia de pago.</p><a href="/superadmin">Volver a clientes</a></section>'));return true}}
   if(req.method!=='GET'){html(res,405,page('Error','Método no permitido'));return true}
   const params=new URL(req.url,'http://localhost').searchParams;html(res,200,page('Superadministración',superView({aiStatusHtml:aiStatusIndicator(aiStatus()),companies:await commercial.companies(),bots:await commercial.managedBots(),payments:await commercial.companyPayments(),applications:await commercial.applications(),csrf:data.csrf,selected:params.get('client')||'',query:(params.get('q')||'').slice(0,120),tab:params.get('tab')||'clients',notice:params.get('saved')==='1'?'Cambios guardados. Los bots vinculados recibirán la actualización de control.':''})));return true
  }
  if(path==='/applications'){
   if(data.role!=='owner'||env.SAAS_ADMIN_ENABLED!=='true'){html(res,403,page('Solicitudes','Acceso restringido'));return true}
   if(!commercial?.ready()){html(res,503,page('Solicitudes','No disponible'));return true}
   if(req.method==='POST'){try{const form=await readForm(req),id=form.get('id'),status=form.get('status');if(form.get('csrf')!==data.csrf||!/^\d{1,18}$/.test(id||''))throw Error();if(form.get('action')==='provision'){const result=await commercial.approveApplication(id,approvalInput(form),tokenHash(newBotToken()));html(res,200,page('Bot registrado',deploymentReceipt(result)));return true}if(!['pending','contacted','approved','declined'].includes(status))throw Error();await commercial.applicationStatus(id,status);redirect(res,'/applications');return true}catch{html(res,400,page('Solicitudes','No se pudo guardar'));return true}}
   if(req.method!=='GET'){html(res,405,page('Solicitudes','Método no permitido'));return true}
   html(res,200,page('Solicitudes',applicationsView(await commercial.applications(),data.csrf)));return true
  }
  if(path==='/channels'||path==='/channel-inbox'){
   if(data.role!=='owner'||data.remote||env.SAAS_ADMIN_ENABLED!=='true'){html(res,403,page('Acceso','Acceso restringido.'));return true}
   if(!commercial?.ready()||!channels()){html(res,503,page('Canales','Módulo temporalmente no disponible.'));return true}
   const bot=new URL(req.url,'http://localhost').searchParams.get('bot'),bots=await commercial.managedBots();
   if(!bot&&req.method==='GET'){html(res,200,page('Canales',channelBotPicker(bots,path)));return true}
   const row=bots.find(b=>String(b.id)===bot&&b.local_runtime);if(!row){html(res,404,page('Canales','Bot no disponible.'));return true}
   return channelPanelRequest({req,res,path,bot:row,multibot,brandAsset:kind=>multibot.tenant('brandAsset',kind),role:'owner',allowed:true,portal:false,csrf:data.csrf,actor:data.email,runtime:channels(),extensionPassword:extensionPasswordManager,readForm,html,page,redirect});
  }

  if(path==='/visual-flows'){
   if(data.role!=='owner'||env.SAAS_ADMIN_ENABLED!=='true'){html(res,403,page('Flujos','Acceso restringido'));return true}
   if(!commercial?.ready()||!multibot?.tenant){html(res,503,page('Flujos','Módulo no disponible'));return true}
   const bot=new URL(req.url,'http://localhost').searchParams.get('bot');
   if(!bot&&req.method==='GET'){html(res,200,page('Constructor de flujos',flowBotList(await commercial.managedBots())));return true}
   if(!/^[1-9][0-9]{0,17}$/.test(bot||'')){html(res,400,page('Flujos','Selecciona un bot válido.'));return true}
   return flowRequest({req,res,bot,csrf:data.csrf,actor:data.email,editable:true,readForm,load:id=>multibot.tenant('visualFlowState',id),write:(...args)=>multibot.tenant('visualFlowWrite',...args),studio,context:id=>multibot.tenant('visualFlowContext',id),html,page});
  }
  if(path==='/managed-bots'){
   if(data.role!=='owner'||env.SAAS_ADMIN_ENABLED!=='true'){html(res,403,page('Bots','Acceso restringido'));return true}
   if(!commercial?.ready()){html(res,503,page('Bots','Módulo no disponible'));return true}
   let issued='',attempt='';if(req.method==='POST'){try{const form=await readForm(req);if(form.get('csrf')!==data.csrf)throw Error();const action=attempt=form.get('action'),id=form.get('id');if(action==='create'){await commercial.managedBotAdd(botInput(form),tokenHash(newBotToken()))}else if(action==='duplicate'){if(req.headers['sec-fetch-site']==='cross-site')throw Error('Forbidden');const copy=await commercial.managedBotDuplicate(duplicationInput(form),data.email);redirect(res,'/managed-bots?duplicated='+encodeURIComponent(copy.id)+'#bot-'+encodeURIComponent(copy.id));return true}else{if(!/^\d{1,18}$/.test(id||''))throw Error();if(action==='update'){await commercial.managedBotUpdate(id,botInput(form))}else if(action==='rotate'){const b=(await commercial.managedBots()).find(x=>String(x.id)===id&&!x.local_runtime&&x.last_seen);if(!b)throw Error('Legacy external bot only');issued=newBotToken();await commercial.managedBotRotate(id,tokenHash(issued))}else if(action==='enable'||action==='disable')await commercial.managedBotToggle(id,action==='enable');else throw Error()}}catch(e){html(res,attempt==='duplicate'&&e?.status===404?404:400,page('Bots',attempt==='duplicate'?'<section class="card"><h1>No se pudo duplicar el bot</h1><p>Comprueba el nombre y que la instancia local de origen siga disponible. No se creó una copia parcial.</p><a href="/managed-bots">Volver a bots e instancias</a></section>':'No se pudo guardar el bot.'));return true}}
   else if(req.method!=='GET'){html(res,405,page('Bots','Método no permitido'));return true}
   const duplicated=new URL(req.url,'http://localhost').searchParams.get('duplicated')||'';html(res,200,page('Bots de clientes',botsView(await commercial.companies(),await commercial.managedBots(),data.csrf,issued,duplicated)));return true
  }
  if(path==='/companies'){
   if(data.role!=='owner'||env.SAAS_ADMIN_ENABLED!=='true'){html(res,403,page('Empresas','Administración central desactivada.'));return true}
   if(!commercial?.ready()){html(res,503,page('Empresas','Módulo no disponible.'));return true}
   if(req.method==='POST'){try{const form=await readForm(req);if(form.get('csrf')!==data.csrf)throw Error();const action=form.get('action');if(action==='create')await commercial.companyAdd(companyInput(form));else if(action==='update'){const id=form.get('id');if(!/^\d{1,18}$/.test(id||''))throw Error();await commercial.companyUpdate(id,companyInput(form))}else if(action==='payment')await commercial.companyPayment(paymentInput(form));else throw Error();redirect(res,'/companies');return true}catch{html(res,400,page('Empresas','No se pudo guardar. Verifica los datos y que identificador y referencia no estén repetidos.'));return true}}
   if(req.method!=='GET'){html(res,405,page('Error','Método no permitido'));return true}
   html(res,200,page('Empresas',companyView({companies:await commercial.companies(),payments:await commercial.companyPayments(),csrf:data.csrf})));return true
  }
  if(path==='/flows'){
   if(!commercial?.ready()){html(res,503,page('Flujos','No disponible'));return true}
   if(req.method==='POST'){try{const form=await readForm(req);if(form.get('csrf')!==data.csrf)throw Error();const action=form.get('action'),id=form.get('id')||'';if(action==='create')await commercial.flowAdd(flowInput(form));else{if(!/^\d{1,18}$/.test(id))throw Error();if(action==='delete')await commercial.flowDelete(id);else if(action==='enable'||action==='pause')await commercial.flowToggle(id,action==='enable');else throw Error()}redirect(res,'/flows');return true}catch{html(res,400,page('Flujos','No se pudo guardar.'));return true}}
   if(req.method!=='GET'){html(res,405,page('Error','Método no permitido'));return true}
   html(res,200,page('Flujos',flowsView(await commercial.flows(),data.csrf)));return true
  }
  if(path==='/knowledge-extract'){
   const json=(code,v)=>{res.writeHead(code,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(v));return true};
   if(req.method!=='POST')return json(405,{error:'Método no permitido'});
   if(req.headers['x-csrf-token']!==data.csrf)return json(403,{error:'Solicitud rechazada'});
   if(data.extractBusy)return json(429,{error:'Hay una extracción en curso'});
   data.extractBusy=true;try{const kind=new URL(req.url,'http://localhost').searchParams.get('kind');if(!['pdf','docx','xlsx'].includes(kind))throw Error();let size=0;const chunks=[];for await(const chunk of req){size+=chunk.length;if(size>2*1024*1024)throw Error();chunks.push(chunk)}const bytes=Buffer.concat(chunks);if(kind==='pdf'&&!bytes.subarray(0,5).equals(Buffer.from('%PDF-')))throw Error();if(kind!=='pdf'&&!bytes.subarray(0,2).equals(Buffer.from('PK')))throw Error();const value=kind==='pdf'?await pdfText(bytes):await officeText(bytes,kind);return json(200,{text:value})}catch{return json(400,{error:'No se pudo extraer texto. Archivo máximo 2 MB; PDF con texto, DOCX o XLSX.'})}finally{data.extractBusy=false}
  }
  if(path==='/integrations'&&req.method==='GET'){html(res,200,page('Integraciones','<h1>API e integraciones</h1><section class="card"><h2>API REST</h2><p>Estado: '+(env.API_TOKEN?.length>=32?'Configurada':'Desactivada')+'</p><p>Configura API_TOKEN en Coolify con un secreto aleatorio de al menos 32 caracteres. Usa Authorization: Bearer TOKEN.</p><ul><li>GET /api/v1/contacts</li><li>GET /api/v1/pipeline</li><li>GET /api/v1/products</li><li>GET /api/v1/stats</li></ul></section><section class="card"><h2>Webhooks</h2><p>Estado: '+(env.WEBHOOK_URL&&env.WEBHOOK_SECRET?.length>=32?'Configurado':'Desactivado')+'</p><p>Configura WEBHOOK_URL (HTTPS) y WEBHOOK_SECRET en Coolify. Eventos message.received y reply.sent. Firma HMAC-SHA256 en X-KNJ-Signature. No incluye texto ni números de clientes. Entrega sin reintentos.</p></section>'));return true}
  if(['/crm-advanced','/quote-pdf','/knowledge-docs'].includes(path)){
   if(!commercial?.ready()){html(res,503,page('Módulo','No disponible'));return true}
   const params=new URL(req.url,'http://localhost').searchParams,id=v=>{if(!/^\d{1,18}$/.test(v||''))throw Error();return v},known=async c=>{if(!c||!(await workspace.crmKnown(c)))throw Error();return c};
   if(path==='/quote-pdf'&&req.method==='GET'){try{const item=await commercial.quoteMultiGet(id(params.get('id')));if(!item){res.writeHead(404);res.end();return true}const {quotePdf}=await import('./quote-pdf.js');const pdf=await quotePdf(item.quote,item.lines,env.COMPANY_NAME||'KNJ BOT CLOUD');res.writeHead(200,{'Content-Type':'application/pdf','Content-Disposition':'attachment; filename="presupuesto-'+item.quote.id+'.pdf"','Cache-Control':'no-store'});res.end(pdf);return true}catch{html(res,400,page('Presupuesto','No se pudo generar el PDF.'));return true}}
   if(path==='/knowledge-docs'){
    if(data.role!=='owner'){html(res,403,page('Error','Acceso restringido'));return true}
    if(req.method==='POST'){try{const form=await readForm(req);if(form.get('csrf')!==data.csrf)throw Error();if(form.get('action')==='delete')await workspace.docDelete(id(form.get('id')));else{const title=String(form.get('title')||'').trim();let body=String(form.get('body')||'').trim();if(!title||title.length>160||!body||body.length>12000)throw Error();await workspace.docAdd(title,body)}redirect(res,'/knowledge-docs');return true}catch{html(res,400,page('Documentos','No se pudo guardar.'));return true}}
    const docs=await workspace.docs();const hidden='<input type="hidden" name="csrf" value="'+esc(data.csrf)+'">';html(res,200,page('Documentos de conocimiento','<h1>Biblioteca de conocimientos</h1><p><a href="/knowledge">Volver a conocimientos</a></p><p>Agrega el texto extraído de tus documentos. Máximo 50 documentos de 12.000 caracteres cada uno.</p><section class="card"><form method="post">'+hidden+'<label>Título<input name="title" maxlength="160" required></label><label>Importar archivo (TXT, CSV, MD, PDF, DOCX, XLSX)<input id="knowledge-file" type="file" accept=".txt,.csv,.md,.pdf,.docx,.xlsx"></label><p id="file-status" role="status"></p><label>Texto del documento<textarea id="knowledge-body" name="body" rows="12" maxlength="12000" required></textarea></label><button>Guardar documento</button></form></section><section class="card">'+docs.map(d=>'<article><h2>'+esc(d.title)+'</h2><p>'+esc(d.body.slice(0,200))+'…</p><form method="post">'+hidden+'<input type="hidden" name="id" value="'+esc(d.id)+'"><button name="action" value="delete">Eliminar</button></form></article>').join('')+'</section><script src="/assets/knowledge-import.js" defer></script>'));return true
   }
   if(path!=='/crm-advanced'){html(res,405,page('Error','Método no permitido'));return true}
   if(req.method==='POST'){try{const form=await readForm(req);if(form.get('csrf')!==data.csrf){html(res,403,page('Error','Solicitud rechazada'));return true}const action=form.get('action');if(action==='quote'){if(!subscription(env).commerce)throw Error();const q=quoteInput(form);await known(q.contact);await commercial.quoteMulti(q.contact,q.lines)}else if(action==='status'){if(!subscription(env).commerce)throw Error();if(!quoteStates.includes(form.get('status')))throw Error();await commercial.quoteMultiStatus(id(form.get('id')),form.get('status'))}else if(action==='field'){if(data.role!=='owner')throw Error();const v=fieldInput(form);await commercial.fieldAdd(v.name,v.type)}else if(action==='values'){const c=await known(form.get('contact')),fields=await commercial.fields();await commercial.valuesSave(c,fields.map(f=>({id:f.id,value:fieldValue(f.type,form.get('field_'+f.id))})))}else throw Error();redirect(res,'/crm-advanced');return true}catch{html(res,400,page('CRM','No se pudo guardar. Comprueba los campos, productos y monedas.'));return true}}
   if(req.method!=='GET'){html(res,405,page('Error','Método no permitido'));return true}
   const rows=await workspace.crmList(),selected=params.get('contact')||'',fields=await commercial.fields();html(res,200,page('Presupuestos y campos',advancedView({rows,selected,fields,values:selected?await commercial.values(selected):[],products:await commercial.products(),quotes:await commercial.quoteMultiList(),csrf:data.csrf,editable:data.role!=='viewer',owner:data.role==='owner',commerce:subscription(env).commerce})));return true
  }
  if(path==='/crm-tools'){
   if(!workspace?.ready()||!commercial?.ready()){html(res,503,page('CRM','<p>Módulo comercial no disponible.</p>'));return true}
   let message='',error='',code=200;if(req.method==='POST'){try{const form=await readForm(req);if(form.get('csrf')!==data.csrf){html(res,403,page('Error','Solicitud rechazada'));return true}const rows=parseContacts(form.get('contacts'));const added=await workspace.importContacts(rows);message=added+' contactos nuevos; '+(rows.length-added)+' existentes conservados.'}catch{error='No se pudo importar. Revisa el encabezado, teléfonos internacionales y límite de 500 filas.';code=400}}else if(req.method!=='GET'){html(res,405,page('Error','Método no permitido'));return true}
   html(res,code,page('Importar e informes',crmToolsView({rows:await workspace.crmReport(),csrf:data.csrf,editable:data.role!=='viewer',message,error})));return true
  }
  if(path==='/sales'||path==='/crm-export'){
   if(!commercial?.ready()){html(res,503,page('Ventas','<p>Módulo comercial no disponible.</p>'));return true}
   const hidden='<input type="hidden" name="csrf" value="'+esc(data.csrf)+'">',edit=data.role!=='viewer',rows=await workspace.crmList();
   const contactOptions=rows.map(c=>'<option value="'+esc(c.contact_id)+'">'+esc(c.name||c.contact_id)+'</option>').join('');
   const currencyOptions=currencies.map(c=>'<option>'+c+'</option>').join('');
   const id=v=>{if(!/^\d{1,18}$/.test(v||''))throw Error();return v};
   const contact=v=>{if(!rows.some(r=>r.contact_id===v))throw Error();return v};
   if(path==='/crm-export'&&req.method==='GET'){const owners=await commercial.list();const csv=[['Contacto','Nombre','Etapa','Etiquetas','Responsable','Valor','Moneda'],...rows.map(r=>{const o=owners.find(x=>x.contact_id===r.contact_id);return [r.contact_id,r.name,r.stage,r.tags.join('; '),o?.owner_email||'',Number(o?.value_cents||0)/100,o?.currency||'UYU']})].map(r=>r.map(csvCell).join(',')).join('\r\n');res.writeHead(200,{'Content-Type':'text/csv; charset=utf-8','Content-Disposition':'attachment; filename="knj-contactos.csv"','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end('\ufeff'+csv);return true}
   if(path==='/sales'&&req.method==='POST'){try{const form=await readForm(req);if(form.get('csrf')!==data.csrf){html(res,403,page('Error','Solicitud rechazada'));return true}const action=form.get('action'),currency=form.get('currency');if(action==='product-add'){if(data.role!=='owner'||!currencies.includes(currency))throw Error();const name=String(form.get('name')||'').trim();if(!name||name.length>150)throw Error();await commercial.productAdd(name,amount(form.get('price')),currency)}else if(action==='product-archive'){if(data.role!=='owner')throw Error();await commercial.productArchive(id(form.get('id')))}else if(action==='quote-add'){await commercial.quoteAdd(contact(form.get('contact')),id(form.get('product')),quantity(form.get('quantity')))}else if(action==='quote-status'){const status=form.get('status');if(!quoteStates.includes(status))throw Error();await commercial.quoteStatus(id(form.get('id')),status)}else if(action==='opportunity'){const c=contact(form.get('contact')),owner=form.get('owner')||'';if(owner&&owner!==email&&!(await team.get(owner))?.enabled)throw Error();if(!currencies.includes(currency))throw Error();await commercial.save(c,owner,amount(form.get('value')),currency);await commercial.activity(c,data.email,'Oportunidad actualizada')}else if(action==='activity'){const c=contact(form.get('contact')),note=String(form.get('note')||'').trim();if(!note||note.length>2000)throw Error();await commercial.activity(c,data.email,note)}else throw Error();redirect(res,'/sales');return true}catch{html(res,400,page('Ventas','<p>No se pudo guardar. Revisa datos y permisos.</p><a href="/sales">Volver</a>'));return true}}
   if(path!=='/sales'||req.method!=='GET'){html(res,405,page('Error','Método no permitido'));return true}
   const products=await commercial.products(),quotes=await commercial.quotes(),owners=await commercial.list(),members=team?.ready()?await team.list():[],selected=new URL(req.url,'http://localhost').searchParams.get('contact'),activities=rows.some(r=>r.contact_id===selected)?await commercial.activities(selected):[];
   const ownerOptions=[{email},...members.filter(m=>m.enabled&&m.role==='agent')].map(m=>'<option>'+esc(m.email)+'</option>').join('');
   const money=(n,c)=>new Intl.NumberFormat('es-UY',{style:'currency',currency:currencies.includes(c)?c:'UYU'}).format(Number(n)/100);
   html(res,200,page('Ventas',`<h1>Ventas y catálogo</h1><p>Oportunidades, productos, cotizaciones y seguimiento comercial.</p><p><a href="/crm">Volver al CRM</a> · <a href="/crm-export">Exportar contactos CSV</a></p><div class="grid">${currencies.map(c=>'<div class="card"><small>Valor de oportunidades '+c+'</small><div class="metric">'+esc(money(owners.filter(o=>o.currency===c).reduce((n,o)=>n+Number(o.value_cents),0),c))+'</div></div>').join('')}<div class="card"><small>Cotizaciones aceptadas</small><div class="metric">${quotes.filter(q=>q.status==='aceptado').length}</div></div></div>
   ${edit?'<section class="card"><h2>Asignación y oportunidad</h2><form method="post">'+hidden+'<label>Contacto<select name="contact">'+contactOptions+'</select></label><label>Responsable<select name="owner"><option value="">Sin asignar</option>'+ownerOptions+'</select></label><label>Valor estimado<input name="value" required inputmode="decimal" value="0"></label><label>Moneda<select name="currency">'+currencyOptions+'</select></label><p><button name="action" value="opportunity">Guardar oportunidad</button></p></form></section>':''}
   <section class="card scroll" tabindex="0" role="region" aria-label="Oportunidades"><h2>Oportunidades</h2><table><thead><tr><th>Contacto</th><th>Responsable</th><th>Valor</th></tr></thead><tbody>${owners.map(o=>'<tr><td><a href="/sales?contact='+encodeURIComponent(o.contact_id)+'">'+esc(rows.find(r=>r.contact_id===o.contact_id)?.name||o.contact_id)+'</a></td><td>'+esc(o.owner_email||'Sin asignar')+'</td><td>'+esc(money(o.value_cents,o.currency))+'</td></tr>').join('')}</tbody></table></section>
   <section class="card"><h2>Catálogo de productos y servicios</h2>${data.role==='owner'?'<form method="post">'+hidden+'<label>Nombre<input name="name" required maxlength="150"></label><label>Precio<input name="price" required inputmode="decimal"></label><label>Moneda<select name="currency">'+currencyOptions+'</select></label><p><button name="action" value="product-add">Crear producto</button></p></form>':''}${products.map(p=>'<div class="crm-task"><span>'+esc(p.name)+' · '+esc(money(p.price_cents,p.currency))+' · '+(p.active?'Activo':'Archivado')+'</span>'+(p.active&&data.role==='owner'?'<form method="post">'+hidden+'<input type="hidden" name="id" value="'+esc(p.id)+'"><button name="action" value="product-archive">Archivar</button></form>':'')+'</div>').join('')}</section>
   <section class="card"><h2>Cotizaciones</h2>${edit?'<form method="post">'+hidden+'<label>Contacto<select name="contact">'+contactOptions+'</select></label><label>Producto<select name="product">'+products.filter(p=>p.active).map(p=>'<option value="'+esc(p.id)+'">'+esc(p.name)+'</option>').join('')+'</select></label><label>Cantidad<input name="quantity" type="number" min="1" max="10000" value="1" required></label><p><button name="action" value="quote-add">Crear cotización</button></p></form>':''}${quotes.map(q=>'<div class="crm-task"><div><strong>#'+esc(q.id)+' · '+esc(q.product_name)+'</strong><p>'+esc(q.contact_id)+' · '+esc(q.quantity)+' unidades · '+esc(money(Number(q.unit_cents)*q.quantity,q.currency))+' · '+esc(q.status)+'</p></div>'+(edit?'<form method="post">'+hidden+'<input type="hidden" name="id" value="'+esc(q.id)+'"><select name="status" aria-label="Estado de cotización">'+quoteStates.map(s=>'<option '+(s===q.status?'selected':'')+'>'+s+'</option>').join('')+'</select><button name="action" value="quote-status">Actualizar</button></form>':'')+'</div>').join('')}</section>
   <section class="card"><h2>Actividad comercial</h2><form method="get"><label>Contacto<select name="contact">'+rows.map(r=>'<option value="'+esc(r.contact_id)+'" '+(selected===r.contact_id?'selected':'')+'>'+esc(r.name||r.contact_id)+'</option>').join('')+'</select></label><p><button>Ver actividad</button></p></form>${edit?'<form method="post">'+hidden+'<label>Contacto<select name="contact">'+contactOptions+'</select></label><label>Nota de actividad<textarea name="note" maxlength="2000" required></textarea></label><p><button name="action" value="activity">Registrar actividad</button></p></form>':''}${activities.map(r=>'<p>'+esc(r.body)+' · '+esc(r.actor)+' · '+esc(new Date(r.created_at).toISOString())+'</p>').join('')}</section>`));return true
  }
  if(['/crm','/automation','/knowledge','/read-chat'].includes(path)){
   if(!workspace?.ready()){html(res,503,page('Módulo','<p>Espacio de trabajo no disponible. Revisa PostgreSQL.</p>'));return true}
   const hidden='<input type="hidden" name="csrf" value="'+esc(data.csrf)+'">';
   if(req.method==='POST'){
    try{const form=await readForm(req);if(form.get('csrf')!==data.csrf){html(res,403,page('Error','Solicitud rechazada'));return true}
     if(path==='/crm'){const action=form.get('action')||'profile';if(action==='move'){const {contact,stage,expected}=moveInput(form),result=await workspace.crmMove(contact,stage,expected);if(req.headers.accept?.includes('application/json')){res.writeHead(result.status==='ok'?200:result.status==='conflict'?409:404,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(result));return true}if(result.status!=='ok')throw Error();redirect(res,'/crm');return true}if(action==='task-done'||action==='task-open'){const id=form.get('id')||'';if(!/^\d{1,18}$/.test(id))throw Error();await workspace.taskDone(id,action==='task-done')}else{const contact=form.get('contact');if(!contact||!(await workspace.crmKnown(contact)))throw Error();if(action==='task-add'){const title=String(form.get('title')||'').trim(),due=String(form.get('due')||'');if(!title||title.length>200||!/^\d{4}-\d{2}-\d{2}$/.test(due))throw Error();await workspace.taskAdd(contact,title,due)}else await workspace.crmSave(contact,crmInput(Object.fromEntries(form)))}}
     if(path==='/automation'){const action=form.get('action')||'add',id=form.get('id');if(action==='add')await workspace.ruleAdd(ruleInput(Object.fromEntries(form)));else{if(!/^\d{1,18}$/.test(id||''))throw Error();if(action==='delete')await workspace.ruleDelete(id);else if(action==='pause'||action==='enable')await workspace.ruleToggle(id,action==='enable');else if(action==='edit')await workspace.ruleUpdate(id,ruleInput(Object.fromEntries(form)));else throw Error()}}
     if(path==='/knowledge'){const value=form.get('knowledge')||'';if(value.length>12000)throw Error();await workspace.setKnowledge(value)}
     if(path==='/read-chat'){const contact=form.get('contact'),id=form.get('id');const history=await inbox.history(contact);if(!history.some(r=>String(r.id)===id))throw Error();await workspace.markRead(contact,id);res.writeHead(204,{'Cache-Control':'no-store'});res.end();return true}
     redirect(res,path+(['/automation','/knowledge'].includes(path)?'?saved=1':''));return true
    }catch{html(res,400,page('Error','<p>No se pudo guardar. Revisa los campos.</p><a href="'+esc(path)+'">Volver</a>'));return true}
   }
   if(req.method!=='GET'||path==='/read-chat'){html(res,405,page('Error','Método no permitido'));return true}
   if(path==='/crm'){const rows=await workspace.crmList(),tasks=await workspace.tasks(),owners=commercial?.ready()?await commercial.list():[],params=new URL(req.url,'http://localhost').searchParams,selected=params.get('contact'),query=(params.get('q')||'').slice(0,120).toLowerCase(),stage=params.get('stage')||'',c=rows.find(x=>x.contact_id===selected),editable=data.role!=='viewer';
    const filtered=rows.filter(r=>(!stage||r.stage===stage)&&(!query||[r.contact_id,r.name,...r.tags].join(' ').toLowerCase().includes(query)));
    const labels={nuevo:'Nuevos',contactado:'Contactados',negociacion:'En negociación',ganado:'Ganados',perdido:'Perdidos'};
    const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Montevideo'}).format(new Date());
    html(res,200,page('CRM',`<h1>CRM comercial</h1><p>Organiza oportunidades y próximos contactos.</p><p><a href="/crm-tools">Importar clientes e informes</a></p><div class="grid"><div class="card"><small>Contactos visibles</small><div class="metric">${rows.length}</div></div><div class="card"><small>Tareas pendientes</small><div class="metric">${tasks.filter(t=>!t.done).length}</div></div><div class="card"><small>Vencidas</small><div class="metric">${tasks.filter(t=>!t.done&&t.due<today).length}</div></div></div><section class="card"><form method="get" class="crm-filter"><label>Buscar<input name="q" value="${esc(query)}" placeholder="Nombre, número o etiqueta"></label><label>Etapa<select name="stage"><option value="">Todas</option>${stages.map(s=>'<option value="'+s+'" '+(s===stage?'selected':'')+'>'+labels[s]+'</option>').join('')}</select></label><button>Filtrar</button></form></section>${kanban({rows,tasks,owners,editable,csrf:data.csrf,query,stage})}<script src="/assets/kanban.js" defer></script>${c?'<section class="card" id="crm-profile"><h2>'+esc(c.name||c.contact_id)+'</h2><p><a href="/inbox?contact='+encodeURIComponent(c.contact_id)+'">Abrir conversación</a></p>'+(editable?'<form method="post">'+hidden+'<input type="hidden" name="contact" value="'+esc(c.contact_id)+'"><label>Nombre<input name="name" maxlength="120" value="'+esc(c.name)+'"></label><label>Etiquetas<input name="tags" value="'+esc(c.tags.join(', '))+'"></label><label>Etapa<select name="stage">'+stages.map(s=>'<option value="'+s+'" '+(s===c.stage?'selected':'')+'>'+labels[s]+'</option>').join('')+'</select></label><label>Notas<textarea name="notes" maxlength="4000">'+esc(c.notes)+'</textarea></label><p><button>Guardar contacto</button></p></form><form method="post">'+hidden+'<input type="hidden" name="contact" value="'+esc(c.contact_id)+'"><h2>Nueva tarea de seguimiento</h2><label>Actividad<input name="title" maxlength="200" required></label><label>Fecha límite<input name="due" type="date" required></label><p><button name="action" value="task-add">Crear tarea</button></p></form>':'<p>'+esc(c.notes)+'</p>')+'</section>':''}<section class="card" id="crm-agenda"><h2>Agenda de seguimiento</h2>${tasks.map(t=>'<div class="crm-task"><div><strong>'+esc(t.title)+'</strong><p><a href="/crm?contact='+encodeURIComponent(t.contact_id)+'">'+esc(t.name||t.contact_id)+'</a> · '+esc(t.due)+' · '+(t.done?'Completada':t.due<today?'Vencida':'Pendiente')+'</p></div>'+(editable?'<form method="post">'+hidden+'<input type="hidden" name="id" value="'+esc(t.id)+'"><button name="action" value="'+(t.done?'task-open':'task-done')+'">'+(t.done?'Reabrir':'Completar')+'</button></form>':'')+'</div>').join('')||'<p>Sin tareas. Abre un contacto para crear una.</p>'}</section>`));return true}

   const saved=new URL(req.url,'http://localhost').searchParams.get('saved')==='1';
   if(path==='/automation'){html(res,200,page('Automatizaciones',automationView(await workspace.rules(),data.csrf,saved)));return true}
   html(res,200,page('Conocimientos',knowledgeView(await workspace.knowledge(),data.csrf,saved)));return true
  }
  if(path==='/assets/inbox.js'&&req.method==='GET'){const {inboxScript}=await import('./inbox-ui.js');res.writeHead(200,{'Content-Type':'application/javascript; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(inboxScript);return true}
  if(path==='/inbox-data'&&req.method==='GET'&&inbox?.ready()){const selected=new URL(req.url,'http://localhost').searchParams.get('contact')||'';const [rows,profiles]=await Promise.all([inbox.list(),workspace?.ready()?workspace.crmList():[]]);for(const r of rows)r.name=profiles.find(p=>p.contact_id===r.contact_id)?.name||r.name||'';const contact=rows.some(r=>r.contact_id===selected)?selected:rows[0]?.contact_id||'';res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify({rows,unread:workspace?.ready()?await workspace.unread():[],contact,editable:data.role!=='viewer',history:contact?await inbox.history(contact):[],manual:contact?await inbox.mode(contact):false,connected:connection().status==='connected'}));return true}
  if(path==='/inbox'&&inbox){
   if(!inbox.ready()){html(res,503,page('Conversaciones','<p><a href="/dashboard">Panel</a></p><p>Inbox no disponible. Revisa los registros de PostgreSQL.</p>'));return true}
   let selected=new URL(req.url,'http://localhost').searchParams.get('contact')||'',error='';
   if(req.method==='POST'){
    let form;try{form=await readForm(req)}catch{html(res,400,page('Error','Solicitud inválida'));return true}
    if(form.get('csrf')!==data.csrf){html(res,403,page('Error','Solicitud rechazada'));return true}
    selected=form.get('contact')||'';
    try{if(!selected||selected.length>128||!(await inbox.history(selected)).length)throw Error('Unknown contact');const action=form.get('action');if(action==='send'){const body=(form.get('body')||'').trim();if(!body||body.length>4000)throw Error('Invalid message');await inbox.send(selected,body)}else if(action==='manual'||action==='auto'){await inbox.setMode(selected,action==='manual')}else throw Error('Invalid action');redirect(res,'/inbox?contact='+encodeURIComponent(selected));return true}catch{error='No se pudo completar la operación. Comprueba la conexión y el historial antes de reintentar.'}
   }else if(req.method!=='GET'){html(res,405,page('Error','Método no permitido'));return true}
   const rows=await inbox.list();if(!selected)selected=rows[0]?.contact_id||'';const history=selected?await inbox.history(selected):[];const manual=selected?await inbox.mode(selected):false;
   const hidden='<input type="hidden" name="csrf" value="'+esc(data.csrf)+'"><input type="hidden" name="contact" value="'+esc(selected)+'">';
   html(res,error?400:200,page('Conversaciones',`<div class="workspace-head"><div><h1>Conversaciones</h1><p id="sync-state" role="status">Sincronizando WhatsApp…</p></div><a href="/connections">Gestionar conexión</a></div>${error?'<p class="error" role="alert">'+esc(error)+'</p>':''}<div class="inbox-layout"><aside class="chat-sidebar"><div class="chat-list-heading"><h2>Chats</h2><span id="chat-count" aria-label="Cantidad de chats"></span></div><input id="chat-search" placeholder="Buscar contacto o mensaje" aria-label="Buscar chats"><div id="chat-list"></div></aside><section class="chat-main"><div class="chat-header"><div><h2 id="chat-title">${esc(selected||'Selecciona un chat')}</h2><small id="chat-mode-label">Modo de atención</small> <a id="chat-crm" href="/crm">Ficha CRM</a></div><form id="mode-form" method="post" action="/inbox">${hidden}<button id="mode-button" name="action" value="${manual?'auto':'manual'}">${manual?'Reactivar bot':'Pausar bot'}</button></form></div><div id="chat-history" class="chat-history" role="log" aria-label="Historial de conversación" aria-live="polite"></div><form id="send-form" class="composer" method="post" action="/inbox">${hidden}<textarea name="body" aria-label="Mensaje para enviar" rows="2" required maxlength="4000" placeholder="Escribe un mensaje"></textarea><button id="send-button" name="action" value="send">Enviar</button></form><small class="composer-note">Responder manualmente pausa el bot para este contacto.</small></section></div><script src="/assets/inbox.js" defer></script>`));return true
  }
  if(path==='/contacts'&&req.method==='GET'){
   let rows;try{rows=await db.contacts()}catch{html(res,503,page('Contactos','<p><a href="/dashboard">Panel</a></p><p>PostgreSQL no disponible.</p>'));return true}
   html(res,200,page('Contactos','<p><a href="/dashboard">Panel de control</a> / Contactos</p><h1>Contactos</h1>'+contactDirectory({rows,legacy:true,selectedContact:new URL(req.url,'http://localhost').searchParams.get('contact')||''})));return true
  }
  if(path==='/dashboard'&&req.method==='GET'){
   let stats={messages:'—',contacts:'—',today:'—'},recent=[],dbOk=false;try{[stats,recent]=await Promise.all([db.stats(),db.recent()]);dbOk=true}catch{} const service=status();
   html(res,200,page('Panel',`<h1>Panel de control</h1><div class="quick-actions"><a href="/inbox">Abrir conversaciones</a><a href="/crm">Gestionar clientes</a>${data.role==='owner'?'<a href="/ai-studio">Configurar asistente</a>':''}</div><p>${data.role==='owner'?'Superadministrador':data.role==='agent'?'Agente':'Consulta'} · ${esc(data.email)}</p><div class="grid">${[['Respuestas registradas',stats.messages],['Contactos',stats.contacts],['Últimas 24 horas',stats.today],['Inteligencia artificial',(studio?studio.view().enabled:aiEnabled)?'Configurada':'Desactivada']].map(([k,v])=>'<div class="card"><small>'+esc(k)+'</small><div class="metric">'+esc(v)+'</div></div>').join('')}</div><section class="card"><h2>Estado del servicio</h2><p>PostgreSQL: ${dbOk?'accesible':'no disponible; revisa los registros del contenedor'}. Motor de WhatsApp: ${esc(service.bot)}. Consulta el estado de vinculación en <a href="/connections">Conexiones</a>. Configura la IA en <a href="/ai-studio">AI Studio</a>.</p></section><section class="card scroll" tabindex="0" role="region" aria-label="Tabla de datos"><h2>Conversaciones recientes</h2><table><thead><tr><th>Contacto</th><th>Entrada</th><th>Respuesta</th><th>Fecha</th></tr></thead><tbody>${recent.map(r=>'<tr>'+[r.contact_id,r.incoming,r.outgoing,new Date(r.created_at).toISOString()].map(v=>'<td>'+esc(v)+'</td>').join('')+'</tr>').join('')||'<tr><td colspan="4">Sin conversaciones disponibles</td></tr>'}</tbody></table></section><section><form method="post" action="/logout"><input type="hidden" name="csrf" value="${esc(data.csrf)}"><button>Cerrar sesión</button></form></section>`));return true
  }
  html(res,405,page('Error','Método no permitido'));return true;
 }
 return (req,res)=>pageContext.run({},()=>handle(req,res));
}

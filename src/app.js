import {labeledReply} from './reply-label.js';
import {createChannels} from './channel-runtime.js';
import {metaConfig} from './instagram-client.js';
import {publicChannelRequest} from './channel-public.js';
import {createManagementApi} from './management-api.js';
import {createWebhookDispatcher} from './messaging-webhook.js';
import {startTyping} from './typing-presence.js';
import {createMultiBot} from './multibot.js';
import {createRuntimeTelegram} from './runtime-telegram.js';
import {createAiTelegramAlerter} from './ai-alerts.js';
import {createScheduledWorker} from './scheduled-messages.js';
import {setAiResultListener} from './ai-status.js';
setAiResultListener(createAiTelegramAlerter());
import {runtimeCapacity} from './runtime-capacity.js';
import {authenticateAccount} from './central-accounts.js';
import {initializeBinding} from './bot-binding.js';
import {createEntitlements,validToken,tokenHash} from './entitlements.js';
import {subscription,period} from './subscription.js';
import {selectFlow} from './flows.js';
import {createIntegration} from './integrations.js';
import {conversationTurns,createContactQueue} from './conversation.js';
import {mediaInfo,downloadBounded,interpret,hasMedia} from './media.js';
import {createServer} from 'node:http';
import {matchRule,buildContext} from './workspace.js';
import {createAdmin} from './admin.js';
import {attachHistory,normalizeMessage} from './history.js';
import {createStudio} from './studio.js';
import {createConnectionState,attachConnection,startWhatsAppProvider} from './connection.js';
import {versionInfo} from './version.js';
import {serveLegal} from './legal-pages.js';
const connection=createConnectionState();

const state={database:'starting',bot:'starting',ai:'disabled'};
let database,whatsapp,inboxReady=false,workspaceReady=false,teamReady=false,mediaReady=false;
let commercialReady=false,usageReady=false,managementReady=false;
let entitlementReady=false,entitlementEngine=null;
const entitlements={current:()=>entitlementReady?entitlementEngine.current():{...subscription(),allowed:false,status:'binding_unavailable',messageLimit:0,userLimit:0}};
let refreshingBinding=false;async function refreshBinding(){if(refreshingBinding)return;refreshingBinding=true;try{const binding=await initializeBinding(database,process.env);const signature=binding?binding.url+'\n'+binding.token:'';if(!entitlementEngine||signature!==bindingSignature){entitlementEngine=createEntitlements({env:{...process.env,SAAS_CONTROL_URL:binding?.url||'',SAAS_BOT_TOKEN:binding?.token||''}});bindingSignature=signature}await entitlementEngine.refresh();activeBinding=binding;entitlementReady=true}catch{entitlementReady=false;activeBinding=null;console.error('Bot binding unavailable; automatic replies paused')}finally{refreshingBinding=false}}
let bindingSignature,activeBinding=null;
const remoteAccounts={configured:()=>!!activeBinding,async redeem(ticket){if(!activeBinding)return null;const b=activeBinding;try{const r=await fetch(new URL('/control/v1/ticket',b.url),{method:'POST',headers:{Authorization:'Bearer '+b.token,'Content-Type':'application/json'},body:JSON.stringify({ticket}),redirect:'error',signal:AbortSignal.timeout(5000)});if(!r.ok)return null;const v=await r.json();return typeof v.email==='string'&&['owner','agent','viewer'].includes(v.role)?v:null}catch{return null}},async check(email,password,revision){if(!activeBinding)return null;const b=activeBinding;try{const r=await fetch(new URL('/control/v1/account',b.url),{method:'POST',headers:{Authorization:'Bearer '+b.token,'Content-Type':'application/json'},body:JSON.stringify({email,password,revision}),redirect:'error',signal:AbortSignal.timeout(5000)});if(!r.ok)return null;const v=await r.json();return v.email===email&&['owner','agent','viewer'].includes(v.role)?v:null}catch{return null}}};
const usage={ready:()=>usageReady,current:()=>database.usage(period())};
async function reserveAutomatic(){const s=entitlements.current();if(!s.allowed||!usageReady)return false;return database.reserveReply(period(),s.messageLimit)}
const commercial={ready:()=>commercialReady,trashList:()=>database.trashList(),trashChange:(...v)=>database.trashChange(...v),trashPurge:(...v)=>database.trashPurge(...v),portalCandidates:e=>database.portalCandidates(e),portalBots:(...v)=>database.portalBots(...v),issueLoginTicket:(...v)=>database.issueLoginTicket(...v),centralAccounts:b=>database.centralAccounts(b),centralAccountSave:(...v)=>database.centralAccountSave(...v),centralAccountEdit:(...v)=>database.centralAccountEdit(...v),centralAccountEnable:(...v)=>database.centralAccountEnable(...v),centralAccountDisable:(...v)=>database.centralAccountDisable(...v),extensionPassword:(...v)=>database.extensionPassword(...v),extensionPasswordStatus:(...v)=>database.extensionPasswordStatus(...v),extensionPasswordSave:(...v)=>database.extensionPasswordSave(...v),extensionPasswordDelete:(...v)=>database.extensionPasswordDelete(...v),manualActivate:(...v)=>database.manualActivate(...v),renewManagedBot:v=>database.renewManagedBot(v),companySetStatus:(...v)=>database.companySetStatus(...v),applicationAdd:v=>database.applicationAdd(v),approveApplication:(...v)=>database.approveApplication(...v),applications:()=>database.applications(),applicationStatus:(...v)=>database.applicationStatus(...v),managedBotUpdate:(...v)=>database.managedBotUpdate(...v),managedBots:()=>database.managedBots(),scheduledList:ids=>database.scheduledList(ids),scheduledCreate:v=>database.scheduledCreate(v),scheduledCancel:(id,ids)=>database.scheduledCancel(id,ids),dataSourceList:ids=>database.dataSourceList(ids),dataSourceCreate:(...v)=>database.dataSourceCreate(...v),dataSourceUpdate:(...v)=>database.dataSourceUpdate(...v),dataSourceDelete:(...v)=>database.dataSourceDelete(...v),dataSourceToggle:(...v)=>database.dataSourceToggle(...v),dataSourceTest:(...v)=>database.dataSourceTest(...v),managedBotAdd:(...v)=>database.managedBotAdd(...v),managedBotDuplicate:(...v)=>database.managedBotDuplicate(...v),managedBotToggle:(...v)=>database.managedBotToggle(...v),managedBotRotate:(...v)=>database.managedBotRotate(...v),companies:()=>database.companies(),companyAdd:v=>database.companyAdd(v),companyUpdate:(...v)=>database.companyUpdate(...v),companyPayment:v=>database.companyPayment(v),companyPayments:()=>database.companyPayments(),flows:()=>database.flows(),flowAdd:v=>database.flowAdd(v),flowToggle:(...v)=>database.flowToggle(...v),flowDelete:i=>database.flowDelete(i),quoteMulti:(...v)=>database.multiQuoteAdd(...v),quoteMultiList:()=>database.multiQuotes(),quoteMultiGet:i=>database.multiQuote(i),quoteMultiStatus:(...v)=>database.multiQuoteStatus(...v),fields:()=>database.customFields(),fieldAdd:(...v)=>database.customFieldAdd(...v),values:c=>database.customValues(c),valuesSave:(...v)=>database.customSave(...v),list:()=>database.commercialList(),save:(...v)=>database.commercialSave(...v),products:()=>database.products(),productAdd:(...v)=>database.productAdd(...v),productArchive:i=>database.productArchive(i),quotes:()=>database.quotes(),quoteAdd:(...v)=>database.quoteAdd(...v),quoteStatus:(...v)=>database.quoteStatus(...v),activity:(...v)=>database.activity(...v),activities:c=>database.activities(c)};
let mediaActive=0;const mediaQueue=[];function enqueueMedia(fn){if(mediaQueue.length>=12){console.warn('Media queue full');return}mediaQueue.push(fn);drainMedia()}function drainMedia(){while(mediaActive<2&&mediaQueue.length){mediaActive++;Promise.resolve().then(mediaQueue.shift()).catch(()=>console.error('Media job failed')).finally(()=>{mediaActive--;drainMedia()})}}
const media={ready:()=>mediaReady,get:id=>database.mediaGet(id)};
const team={count:()=>database.teamCount(),saveLimited:(...v)=>database.teamSaveLimited(...v),ready:()=>teamReady,list:()=>database.teamList(),get:e=>database.teamGet(e),save:(e,h,r)=>database.teamSave(e,h,r),disable:e=>database.teamDisable(e),audit:(a,b,c)=>database.audit(a,b,c),auditList:()=>database.auditList()};
const workspace={ready:()=>workspaceReady,crmList:()=>database.crmList(),crmKnown:c=>database.crmKnown(c),importContacts:r=>database.importContacts(r),crmReport:()=>database.crmReport(),crmMove:(c,s,e)=>database.crmMove(c,s,e),tasks:()=>database.crmTasks(),taskAdd:(c,t,d)=>database.crmTaskAdd(c,t,d),taskDone:(i,d)=>database.crmTaskDone(i,d),crmSave:(c,v)=>database.crmSave(c,v),rules:()=>database.rules(),ruleAdd:r=>database.ruleAdd(r),ruleDelete:id=>database.ruleDelete(id),ruleToggle:(i,e)=>database.ruleToggle(i,e),ruleUpdate:(i,r)=>database.ruleUpdate(i,r),knowledge:()=>database.knowledge(),knowledgeContext:()=>commercialReady?database.knowledgeContext():database.knowledge(),docs:()=>database.knowledgeDocs(),docAdd:(...v)=>database.knowledgeDocAdd(...v),docDelete:i=>database.knowledgeDocDelete(i),setKnowledge:v=>database.setKnowledge(v),unread:()=>database.unread(),markRead:(c,id)=>database.markRead(c,id)};
const inbox={list:()=>database.chatList(),history:c=>database.chatHistory(c,mediaReady),mode:c=>database.chatMode(c),setMode:(c,m)=>database.setChatMode(c,m),ready:()=>inboxReady,async send(c,body){if(!inboxReady||connection.snapshot().status!=='connected'||!whatsapp)throw Error('WhatsApp unavailable');if(!(await database.chatHistory(c,mediaReady)).length)throw Error('Unknown contact');await database.setChatMode(c,true);const sent=await whatsapp.sendMessage(c,labeledReply(body,'manual'),{});const m=normalizeMessage(sent);await database.chatEvent(c,'out',body,'manual',m?.id||null)}};
const studio=createStudio({recordUsage:(...v)=>database.recordAiUsage(...v),store:{load:()=>database.loadStudio(),save:(c,s)=>database.saveStudio(c,s)},onChange:value=>{state.ai=value}});
const db={
 async stats(){if(state.database!=='ok')throw Error('Database unavailable');return database.stats()},
 async recent(){if(state.database!=='ok')throw Error('Database unavailable');return database.recent()},
 async contacts(){if(state.database!=='ok')throw Error('Database unavailable');return database.contacts()}
};
let channelRuntime=null;
let multi=null;const channelCall=(name,...v)=>channelRuntime?channelRuntime[name](...v):Promise.reject(Object.assign(Error('Falta configurar la plataforma de canales en KNJ.'),{code:'CHANNEL_WA_CONFIG'}));const multibot={ready:()=>!!multi?.ready(),action:(...v)=>multi.action(...v),view:id=>multi.view(id),save:(...v)=>multi.save(...v),saveEnhancements:(...v)=>multi.saveEnhancements(...v),ownerAlertTest:id=>multi.ownerAlertTest(id),history:id=>database.runtimeHistory(id),chats:id=>database.runtimeChats(id),chat:(...v)=>database.runtimeChat(...v),manual:(...v)=>database.runtimeManual(...v),setManual:(...v)=>multi?multi.setManual(...v):database.runtimeSetManual(...v),resumeConversation:(...v)=>multi?multi.resumeConversation(...v):Promise.resolve({status:'unavailable',answered:false}),resumePendingForBot:(...v)=>multi?multi.resumePendingForBot(...v):Promise.resolve({status:'unavailable',scanned:0,queued:0,results:[]}),send:(...v)=>multi.send(...v),sendScheduled:(...v)=>multi.sendScheduled(...v),sendApi:(...v)=>multi.sendApi(...v),whatsappProvider:id=>channelRuntime?channelRuntime.whatsappProvider(id):Promise.resolve('baileys'),sendApiOfficial:(...v)=>channelRuntime.sendApiOfficial(...v),whatsappOfficialView:(...v)=>channelCall('whatsappOfficialView',...v),saveWhatsappOfficial:(...v)=>channelCall('saveWhatsappOfficial',...v),testWhatsappOfficial:(...v)=>channelCall('testWhatsappOfficial',...v),disconnectWhatsappOfficial:(...v)=>channelCall('disconnectWhatsappOfficial',...v),messageAction:(...v)=>multi.messageAction(...v),react:(...v)=>multi.react(...v),edit:(...v)=>multi.edit(...v),revoke:(...v)=>multi.revoke(...v),forward:(...v)=>multi.forward(...v),sendAttachment:(...v)=>multi.sendAttachment(...v),profilePhoto:(...v)=>multi?.profilePhoto(...v),tenant:(method,...args)=>database[method](...args),simulate:(...v)=>multi.simulate(...v)};
const admin=createAdmin({db,aiEnabled:!!(process.env.AI_GATEWAY_URL?.trim()&&process.env.AI_GATEWAY_KEY?.trim()),status:()=>({...state}),connection:()=>connection.snapshot(),studio,inbox,workspace,team,media,commercial,usage,entitlements,remoteAccounts,multibot,channels:()=>channelRuntime,managementKeys:()=>managementReady?database?.managementKeys:null});
const integration=createIntegration({ready:()=>commercialReady,db:{contacts:()=>database.crmList(),crmReport:()=>database.crmReport(),products:()=>database.products(),stats:()=>database.stats()}});
const managementApi=createManagementApi({ready:()=>commercialReady&&teamReady&&managementReady,getStore:()=>database?.management,getKeyStore:()=>managementReady?database?.managementKeys:null,runtime:multibot,aiAvailable:()=>studio.view().hasKey});
const server=createServer(async(req,res)=>{
 try{
  const path=new URL(req.url,'http://localhost').pathname;
  if(req.method==='GET'&&path==='/'){req.url='/login';return void await admin(req,res)}
  if(serveLegal(req,res,path))return;
  if(['GET','HEAD'].includes(req.method)&&path==='/health'){res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});return res.end(JSON.stringify({status:'ok',service:'KNJ BOT CLOUD'}))}
  if(['GET','HEAD'].includes(req.method)&&path==='/version'){res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});return res.end(JSON.stringify(versionInfo()))}
  if(req.method==='GET'&&path==='/ready'){
   let ready=false;try{if(state.database==='ok'){await database.health();ready=true}}catch{}
   res.writeHead(ready?200:503,{'Content-Type':'application/json','Cache-Control':'no-store'});return res.end(JSON.stringify({status:ready?'ready':'unavailable'}))
  }
  if(path==='/control/v1/ticket'){const json=(code,v)=>{res.writeHead(code,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(v))};if(process.env.SAAS_ADMIN_ENABLED!=='true'||req.method!=='POST'||!commercialReady)return json(404,{});const auth=String(req.headers.authorization||''),token=auth.startsWith('Bearer ')?auth.slice(7):'';if(!validToken(token))return json(401,{});try{let size=0;const chunks=[];for await(const chunk of req){size+=chunk.length;if(size>1024)return json(400,{});chunks.push(chunk)}const {ticket}=JSON.parse(Buffer.concat(chunks).toString('utf8'));if(!validToken(ticket))return json(400,{});const a=await database.consumeLoginTicket(tokenHash(ticket),tokenHash(token));return json(a?200:401,a?{email:a.email,role:a.role,revision:String(a.revision)}:{})}catch{return json(400,{})}}
  if(path==='/control/v1/account'){const json=(code,v)=>{res.writeHead(code,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(v))};if(process.env.SAAS_ADMIN_ENABLED!=='true'||req.method!=='POST')return json(404,{});const auth=String(req.headers.authorization||''),token=auth.startsWith('Bearer ')?auth.slice(7):'';if(!validToken(token)||!commercialReady)return json(401,{});try{let size=0;const chunks=[];for await(const chunk of req){size+=chunk.length;if(size>4096)return json(400,{});chunks.push(chunk)}const v=JSON.parse(Buffer.concat(chunks).toString('utf8'));if(typeof v.email!=='string'||v.email.length>254)return json(400,{});const a=await database.centralAccountForToken(tokenHash(token),v.email);if(!a?.enabled)return json(401,{});if(v.password!==undefined){if(!await authenticateAccount(a,v.password))return json(401,{})}else if(typeof v.revision!=='string'||String(a.revision)!==v.revision)return json(401,{});return json(200,{email:a.email,role:a.role,revision:String(a.revision)})}catch{return json(400,{})}}
  if(path==='/control/v1/entitlement'){const json=(code,v)=>{res.writeHead(code,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(v))};if(process.env.SAAS_ADMIN_ENABLED!=='true'||req.method!=='GET')return json(404,{error:'not found'});const auth=String(req.headers.authorization||'');const token=auth.startsWith('Bearer ')?auth.slice(7):'';if(!validToken(token))return json(401,{error:'unauthorized'});if(!commercialReady)return json(503,{error:'unavailable'});const v=await database.managedEntitlement(tokenHash(token));return json(v?200:401,v||{error:'unauthorized'})}
  if(await publicChannelRequest(req,res,new URL(req.url,'http://localhost'),channelRuntime))return;
  if(await managementApi.handle(req,res,path))return;
  if(await integration.handle(req,res,path))return;
  if(await admin(req,res))return;
  res.writeHead(404);res.end('Página no encontrada');
 }catch{console.error('HTTP request failed');if(!res.headersSent)res.writeHead(500,{'Content-Type':'text/plain; charset=utf-8'});res.end('Error interno')}
});
server.listen(Number(process.env.PORT||3000),'0.0.0.0',()=>{console.log('KNJ BOT CLOUD web listening on port '+(process.env.PORT||3000));void initialize()});
async function initialize(){
 while(state.database!=='ok'){
  try{const {createDatabase}=await import('./db.js');database=createDatabase();await database.init();state.database='ok';console.log('Database ready')}
  catch(e){state.database='unavailable';console.error('Database initialization failed:',e?.code||e?.name||'unknown');if(e instanceof SyntaxError){console.error('Database module syntax error; verify image build and source checks');}try{await database?.close()}catch{}database=undefined;await new Promise(resolve=>setTimeout(resolve,30000))}
 }
 try{if(process.env.AI_SETTINGS_KEY){await database.initStudio();await studio.init();if(studio.view().recovery)console.warn('AI Studio recovery required:',studio.view().recovery)}}catch(e){console.error('AI Studio initialization failed:',e?.code||e?.name||'unknown')}
 try{await database.initInbox();await database.initAliases();inboxReady=true;console.log('Inbox ready')}catch(e){console.error('Inbox initialization failed:',e?.code||e?.name||'unknown')}
 try{if(inboxReady){await database.initMedia();mediaReady=true;console.log('Media storage ready')}}catch(e){console.error('Media initialization failed:',e?.code||e?.name||'unknown')}
 try{if(inboxReady){await database.initWorkspace();await database.initRules();await database.initCrmTasks();workspaceReady=true;console.log('Workspace ready')}}catch(e){console.error('Workspace initialization failed:',e?.code||e?.name||'unknown')}
 try{await database.initTeam();teamReady=true;console.log('Team access ready')}catch(e){console.error('Team initialization failed:',e?.code||e?.name||'unknown')}
 try{if(workspaceReady){await database.initCommercial();await database.initAdvanced();await database.initCentralAccounts();await database.initExtensionPasswords();await database.initRuntime();await database.initRuntimeInbox();await database.initRuntimeAttachments();await database.initTenantWorkspace();await database.initAgenda();await database.initTenantNames();await database.initTenantMedia();await database.initProfitability();await database.initConversationEnhancements();await database.initOutboundQueue();await database.initScheduledMessages();await database.initQuotaAlerts();await database.initDataSources();commercialReady=true;const expireArchives=async()=>{try{for(let batch=0;batch<10;batch++){const [attachments,documents,channelAttachments]=await Promise.all([database.runtimeExpireAttachments(),database.runtimeExpireDocumentTexts(),database.channelExpireAttachments()]);await database.trashPurgeExpired();if(attachments<200&&documents<200&&channelAttachments<200)break}}catch{console.error('Attachment expiry cleanup failed')}};void expireArchives();const archiveTimer=setInterval(()=>void expireArchives(),15*60*1000);archiveTimer.unref();if(process.env.SAAS_ADMIN_ENABLED==='true'){const webhookDispatcher=createWebhookDispatcher({getConfig:id=>database.management.webhookConfigForDispatch(id),getMessage:(id,messageId)=>database.management.messageForDispatch(id,messageId)});
database.setOnAppointment?.((id,event,appointment)=>webhookDispatcher.dispatch(id,event,null,appointment));
multi=createMultiBot({db:database,key:process.env.MASTER_ENCRYPTION_KEY,sharedAI:studio,notifyConnection:createRuntimeTelegram(),max:runtimeCapacity(process.env.MULTIBOT_MAX_SESSIONS,{warn:console.warn}),onMessage:(id,event,message)=>webhookDispatcher.dispatch(id,event,message)});const timer=setInterval(()=>void multi.tick().catch(()=>console.error('Multibot reconciliation failed')),10000);timer.unref();void multi.tick().catch(()=>{});const scheduledWorker=createScheduledWorker({store:database,send:async row=>{
 // Route by the bot's WhatsApp provider: official bots never touch
 // the Baileys socket, Baileys bots keep the exact previous path.
 if(channelRuntime&&await channelRuntime.whatsappProvider(row.bot_id).catch(()=>'baileys')==='official')
  return channelRuntime.sendScheduledOfficial(row);
 return multi.sendScheduled(row.bot_id,row.contact,row.body,row.wa_message_id);
}});const scheduledTimer=setInterval(()=>void scheduledWorker.tick().catch(()=>console.error('Scheduled messages worker failed')),30000);scheduledTimer.unref();void scheduledWorker.tick().catch(()=>{})};console.log('Commercial CRM ready')}}catch(e){console.error('Commercial CRM initialization failed:',e?.code||e?.name||'unknown')}
 if(process.env.SAAS_ADMIN_ENABLED==='true'&&commercialReady){try{await database.channels.init();channelRuntime=createChannels({db:database,studio,key:process.env.MASTER_ENCRYPTION_KEY,baseUrl:process.env.CHANNEL_PUBLIC_BASE_URL||process.env.SAAS_PUBLIC_URL,meta:metaConfig(process.env)});const timer=setInterval(()=>void channelRuntime.tick().catch(()=>console.error('Channel reconciliation failed')),3000);timer.unref();void channelRuntime.tick().catch(()=>{});let reminding=false;
 const reminders=setInterval(async()=>{
  if(reminding)return;
  reminding=true;
  try{await database.agendaTick(async(id,who,text,role)=>{
   const [kind,peer]=who.split(':');
   if(kind==='whatsapp'){
    if(await channelRuntime.whatsappProvider(id).catch(()=>'baileys')==='official')
     return channelRuntime.sendScheduledOfficial({id:'agenda',bot_id:id,phone:peer,body:text});
    return multi.notifyBooking(id,peer,text,role);
   }
   return channelRuntime.notifyBooking(id,peer,text);
  })}catch{console.warn('Agenda unavailable')}finally{reminding=false}
 },60000);reminders.unref();
 console.log('Multichannel ready', 'Telegram configured:',channelRuntime.telegramReady(), 'Instagram configured:',channelRuntime.instagramReady())}catch(e){console.error('Multichannel initialization failed',e?.code||e?.name)}}
 if(process.env.SAAS_ADMIN_ENABLED==='true'&&commercialReady&&teamReady){try{await database.managementKeys.init();managementReady=true;const expire=()=>void database.managementKeys.expireRequests().catch(()=>console.error('API activity cleanup failed'));expire();const timer=setInterval(expire,15*60*1000);timer.unref();console.log('Management API ready')}catch(e){console.error('Management API initialization failed:',e?.code||e?.name||'unknown')}}
 await refreshBinding();const bindingTimer=setInterval(()=>void refreshBinding(),30000);bindingTimer.unref();
 try{await database.initSubscription();usageReady=true;console.log('Subscription usage ready')}catch(e){console.error('Usage initialization failed:',e?.code||e?.name||'unknown')}
 try{if(inboxReady)await database.repairIdentities()}catch(e){console.error('Contact repair failed:',e?.code||e?.name||'unknown')}
 state.ai=studio.view().enabled?'configured':'disabled';
 console.log('AI gateway configuration:',state.ai, 'API key present:',studio.view().hasKey);console.log('Audio transcription configured:',studio.view().transcriptionConfigured,'separate provider:',studio.view().transcriptionSeparate);
 if(process.env.SAAS_ADMIN_ENABLED==='true'&&process.env.LEGACY_WHATSAPP_ENABLED!=='true'){state.bot=commercialReady&&multi?.ready()?'initialized':'unavailable';console.log('Central SaaS: standalone WhatsApp engine disabled; use tenant instances');return}
 try{
  const {createBot,createProvider,createFlow,addKeyword,MemoryDB,EVENTS}=await import('@builderbot/bot');
  const {BaileysProvider}=await import('@builderbot/provider-baileys');
  let active=0;const replies=createContactQueue({onError:()=>console.error('Queued reply failed')});
  // The persisted live socket event is the only automatic reply trigger.
  const flow=addKeyword(EVENTS.WELCOME).addAction(async()=>{});
  async function replyText(m){
   if(m.direction!=='in')return;
   const contact=m.contact;
   console.log('WhatsApp incoming text persisted');
   if(await database.chatMode(contact)){console.log('Reply skipped: human mode');return}
   while(active>=4)await new Promise(r=>setTimeout(r,100));
   active++;let stopTyping=()=>{};
   try{
    if(!await reserveAutomatic()){console.log('Automatic reply skipped: subscription or quota');return}
    stopTyping=startTyping(whatsapp?.vendor,contact,{isActive:()=>connection.snapshot().status==='connected'});
    let answer;
    if(commercialReady)answer=selectFlow(await database.flows(),m.body,await database.contactStage(contact));if(!answer&&workspaceReady)answer=matchRule(await database.rules(),m.body);
    if(answer)console.log('Reply source: automation rule');
    else{
     console.log('Reply source:',studio.view().enabled?'AI gateway':'configured fallback');
     const history=await database.replyHistory(contact,mediaReady,m.id);
     const context=conversationTurns(history,workspaceReady?await (commercialReady?database.knowledgeContext():database.knowledge()):'',m.body,m.id);
     answer=await studio.reply(context);
     console.log('Reply generated successfully');
    }
    if(!entitlements.current().allowed||await database.chatMode(contact)||connection.snapshot().status!=='connected'){console.log('Reply skipped: human mode or disconnected');return}
    const sent=await whatsapp.sendMessage(contact,labeledReply(answer,'bot'),{});
    await database.chatEvent(contact,'out',answer,'bot',normalizeMessage(sent)?.id||null);
    console.log('WhatsApp reply sent');void integration.event('reply.sent');
   }catch(e){const code=String(e?.code||e?.name||'unknown');console.error('Automatic reply failed:',/^[A-Za-z0-9_]+$/.test(code)?code:'unknown')}
   finally{stopTyping();active--}
  }
  const provider=createProvider(BaileysProvider,{name:'bot',usePairingCode:false,syncFullHistory:true,shouldSyncHistoryMessage:()=>true});
  whatsapp=provider;
  attachConnection(provider,connection);
  attachHistory(provider,(m,source)=>inboxReady?database.chatEvent(m.contact,m.direction,m.body,source,m.id,m.date):false,async(m,raw)=>{
   if(m.direction==='in')void integration.event('message.received');
   if(!hasMedia(raw)){if(m.direction==='in'&&!replies.push(m.contact,()=>replyText(m)))console.warn('Reply queue full');return}
   const info=mediaInfo(raw);if(!mediaReady||!info){console.warn('Media skipped: unsupported format, size or storage');return;}
   console.log('Media received:',info.kind);enqueueMedia(async()=>{let stage='download',stopTyping=()=>{};try{const bytes=await downloadBounded(info);stage='storage';await database.saveMedia(m.id,info,bytes);console.log('Media stored:',info.kind,bytes.length);
    if(m.direction!=='in')return;if(process.env.AI_MEDIA_ENABLED!=='true'||!studio.view().enabled||info.kind==='document'&&studio.view().documentEnabled===false){console.log('Media AI disabled: check AI_MEDIA_ENABLED, AI_DOCUMENT_ENABLED and gateway');return}if(await database.chatMode(m.contact)){console.log('Media reply skipped: human mode');return}stage='interpretation';if(!await reserveAutomatic()){console.log('Media reply skipped: subscription or quota');return}
    stopTyping=startTyping(provider.vendor,m.contact,{isActive:()=>connection.snapshot().status==='connected'});
    const context=workspaceReady?buildContext(await database.chatHistory(m.contact),await (commercialReady?database.knowledgeContext():database.knowledge()),m.body):m.body;
    const result=await interpret(info,bytes,studio,context);console.log('Media interpreted:',info.kind);await database.mediaInterpretation(m.id,result);
    let answer=result;if(info.kind==='audio'){console.log('Audio transcription completed');const history=await database.replyHistory(m.contact,mediaReady,m.id);answer=workspaceReady?matchRule(await database.rules(),result):null;if(!answer)answer=await studio.reply(conversationTurns(history,workspaceReady?await (commercialReady?database.knowledgeContext():database.knowledge()):'',result,m.id))}
    if(!entitlements.current().allowed||await database.chatMode(m.contact)||connection.snapshot().status!=='connected')return;
    const sent=await provider.sendMessage(m.contact,labeledReply(answer,'bot'),{});await database.chatEvent(m.contact,'out',answer,'bot',normalizeMessage(sent)?.id||null);
   }catch(e){const code=String(e?.code||e?.name||'unknown');console.error('Media processing failed:',stage,/^[A-Za-z0-9_]+$/.test(code)?code:'unknown')}finally{stopTyping()}});
  },pair=>database.linkContact(pair),c=>database.resolveContact(c),r=>database.saveContactName(r));
  await createBot({flow:createFlow([flow]),provider,database:new MemoryDB()},{logs:{notices:false}});
  await startWhatsAppProvider(provider);
  console.log('WhatsApp socket started; awaiting pairing or restored session');
  state.bot='initialized';console.log('Messaging engine initialized');
 }catch(e){connection.disconnected();state.bot='unavailable';console.error('Messaging initialization failed:',e?.code||e?.name||'unknown')}
}

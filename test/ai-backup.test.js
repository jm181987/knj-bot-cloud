import test from 'node:test';
import assert from 'node:assert/strict';
import {createAI,aiBackupEligible,aiSameProviderBackupMaxWaitMs} from '../src/ai.js';
import {aiStatus,aiStatusIndicator,recordAiResult,resetAiStatus,setAiResultListener} from '../src/ai-status.js';
import {createAiTelegramAlerter,AI_ALERT_REMINDER_MS} from '../src/ai-alerts.js';
import {createStudio} from '../src/studio.js';
import {assistantView} from '../src/bot-settings.js';

let seq=0;
const okResponse=text=>new Response(JSON.stringify({choices:[{message:{content:text}}]}));
// Gateway falso: la principal responde según `primary` (status o 'network'
// u 'ok'), el respaldo según `spare`. Claves únicas por test para no
// compartir el gate/cooldown entre casos.
function fixture({primary=401,spare='ok',backup={url:'https://spare.example/v1',model:'spare-model'},sleep}={}){
 seq++;
 const mainKey='main-secret-'+seq,spareKey='spare-secret-'+seq,calls=[];
 const request=async(url,opts)=>{
  const auth=opts.headers.Authorization,body=JSON.parse(opts.body);
  calls.push({url,auth,model:body.model,messages:body.messages});
  const isSpare=auth==='Bearer '+spareKey,behavior=isSpare?spare:primary;
  if(behavior==='network')throw new TypeError('fetch failed');
  if(behavior==='ok')return okResponse(isSpare?'respuesta respaldo':'respuesta principal');
  return new Response('',{status:behavior});
 };
 const reply=createAI({url:'https://main.example/v1',key:mainKey,model:'main-model',prompt:'prompt maestro',bot:5,request,
  ...(sleep?{sleep}:{}),
  ...(backup?{backup:{...backup,key:spareKey}}:{})});
 return {reply,calls,mainKey,spareKey};
}

test('principal OK no usa el respaldo',async()=>{
 resetAiStatus();
 const {reply,calls}=fixture({primary:'ok'});
 assert.equal(await reply('Hola'),'respuesta principal');
 assert.equal(calls.length,1);
 assert.equal(aiStatus().state,'ok');
 assert.equal(aiStatus().lastBackupUse,null);
});

for(const [label,primary,code] of [['401',401,'AI_HTTP_401'],['429',429,'AI_HTTP_429'],['5xx',503,'AI_HTTP_503'],['red','network','AI_NETWORK']]){
 test('principal falla con '+label+' y el respaldo responde: semáforo amarillo',async()=>{
  resetAiStatus();
  const {reply,calls,spareKey}=fixture({primary});
  assert.equal(await reply('Hola'),'respuesta respaldo');
  assert.equal(calls.length,2);
  assert.equal(calls[1].url,'https://spare.example/v1/chat/completions');
  assert.equal(calls[1].model,'spare-model');
  assert.deepEqual(calls[1].messages,calls[0].messages);
  const status=aiStatus();
  assert.equal(status.state,'degraded');
  assert.equal(status.lastBackupUse.primaryCode,code);
  assert.equal(status.lastSuccess.viaBackup,true);
  const html=aiStatusIndicator(status);
  assert.match(html,/ai-status--is-degraded/);
  assert.match(html,/respondiendo con respaldo/);
  assert.match(html,new RegExp(code));
  assert.ok(!html.includes(spareKey));
 });
}

test('respaldo solo con clave usa la misma URL y modelo que la principal',async()=>{
 resetAiStatus();
 const {reply,calls}=fixture({primary:401,backup:{}});
 assert.equal(await reply('Hola'),'respuesta respaldo');
 assert.equal(calls[1].url,'https://main.example/v1/chat/completions');
 assert.equal(calls[1].model,'main-model');
 assert.notEqual(calls[1].auth,calls[0].auth);
});

// Respaldo idéntico a la principal (mismo endpoint+modelo+clave, el caso
// lunaxcore/lunaxcore): comparte gate, así que el cooldown del primer
// fallo bloqueaba el reintento. Reloj y sleep falsos: random=0 deja el
// primer cooldown en 2500 ms (mitad de backoffBaseMs 5000).
function sameProviderFixture(behaviors){
 seq++;
 const key='same-secret-'+seq,calls=[],sleeps=[];
 let clock=Date.now();
 const request=async(url,opts)=>{
  calls.push({url,auth:opts.headers.Authorization,model:JSON.parse(opts.body).model});
  const behavior=behaviors[calls.length-1]??behaviors.at(-1);
  if(behavior==='network')throw new TypeError('fetch failed');
  if(behavior==='ok')return okResponse('respuesta reintento');
  if(typeof behavior==='object')return new Response('',{status:behavior.status,headers:behavior.headers});
  return new Response('',{status:behavior});
 };
 const reply=createAI({url:'https://main.example/v1',key,model:'main-model',prompt:'prompt maestro',bot:5,request,
  now:()=>clock,random:()=>0,sleep:async ms=>{sleeps.push(ms);clock+=ms},
  backup:{url:'https://main.example/v1',model:'main-model',key}});
 return {reply,calls,sleeps};
}

test('mismo proveedor 503: espera el cooldown y reintenta de verdad',async()=>{
 resetAiStatus();
 const {reply,calls,sleeps}=sameProviderFixture([503,'ok']);
 assert.equal(await reply('Hola'),'respuesta reintento');
 assert.deepEqual(sleeps,[2500]);
 assert.equal(calls.length,2);
 assert.equal(calls[1].url,calls[0].url);
 assert.equal(calls[1].auth,calls[0].auth);
 const status=aiStatus();
 assert.equal(status.state,'degraded');
 assert.equal(status.lastBackupUse.primaryCode,'AI_HTTP_503');
 assert.equal(status.lastSuccess.viaBackup,true);
});

test('mismo proveedor 503 dos veces: dos requests y error con ambos códigos',async()=>{
 resetAiStatus();
 const {reply,calls,sleeps}=sameProviderFixture([503,503]);
 await assert.rejects(reply('Hola'),e=>e.code==='AI_HTTP_503'&&e.primaryCode==='AI_HTTP_503'&&e.backupCode==='AI_HTTP_503');
 assert.deepEqual(sleeps,[2500]);
 assert.equal(calls.length,2);
 const status=aiStatus();
 assert.equal(status.state,'error');
 assert.equal(status.lastError.code,'AI_HTTP_503');
 assert.equal(status.lastError.backupCode,'AI_HTTP_503');
});

test('mismo proveedor con cooldown mayor al tope: no espera ni reintenta',async()=>{
 resetAiStatus();
 assert.equal(aiSameProviderBackupMaxWaitMs,10000);
 const {reply,calls,sleeps}=sameProviderFixture([{status:503,headers:{'retry-after':'60'}}]);
 await assert.rejects(reply('Hola'),e=>e.code==='AI_HTTP_503'&&e.primaryCode==='AI_HTTP_503'&&e.backupCode==='AI_HTTP_503');
 assert.deepEqual(sleeps,[]);
 assert.equal(calls.length,1);
});

test('mismo proveedor 401: reintento inmediato, sin espera',async()=>{
 resetAiStatus();
 const {reply,calls,sleeps}=sameProviderFixture([401,'ok']);
 assert.equal(await reply('Hola'),'respuesta reintento');
 assert.deepEqual(sleeps,[]);
 assert.equal(calls.length,2);
});

test('respaldo distinto tras 503: sin espera agregada',async()=>{
 resetAiStatus();
 const sleeps=[];
 const {reply,calls}=fixture({primary:503,sleep:async ms=>sleeps.push(ms)});
 assert.equal(await reply('Hola'),'respuesta respaldo');
 assert.deepEqual(sleeps,[]);
 assert.equal(calls.length,2);
});

test('ambos fallan: error con ambos códigos y semáforo rojo',async()=>{
 resetAiStatus();
 const {reply,calls}=fixture({primary:401,spare:429});
 await assert.rejects(reply('Hola'),e=>e.code==='AI_HTTP_401'&&e.primaryCode==='AI_HTTP_401'&&e.backupCode==='AI_HTTP_429');
 assert.equal(calls.length,2);
 const status=aiStatus();
 assert.equal(status.state,'error');
 assert.equal(status.lastError.code,'AI_HTTP_401');
 assert.equal(status.lastError.backupCode,'AI_HTTP_429');
 const html=aiStatusIndicator(status);
 assert.match(html,/ai-status--is-error/);
 assert.match(html,/AI_HTTP_401/);
 assert.match(html,/respaldo: <strong>AI_HTTP_429/);
});

test('sin respaldo el comportamiento no cambia',async()=>{
 resetAiStatus();
 const {reply,calls}=fixture({primary:401,backup:null});
 await assert.rejects(reply('Hola'),e=>e.code==='AI_HTTP_401'&&e.backupCode===undefined);
 assert.equal(calls.length,1);
 assert.equal(aiStatus().state,'error');
 assert.equal(aiStatus().lastError.backupCode,null);
});

test('errores no elegibles (400/403) no disparan el respaldo',async()=>{
 for(const status of [400,403,404]){
  resetAiStatus();
  const {reply,calls}=fixture({primary:status});
  await assert.rejects(reply('Hola'),e=>e.code==='AI_HTTP_'+status);
  assert.equal(calls.length,1);
 }
 assert.equal(aiBackupEligible('AI_HTTP_401'),true);
 assert.equal(aiBackupEligible('AI_HTTP_429'),true);
 assert.equal(aiBackupEligible('AI_HTTP_502'),true);
 assert.equal(aiBackupEligible('AI_NETWORK'),true);
 assert.equal(aiBackupEligible('AI_HTTP_403'),false);
 assert.equal(aiBackupEligible('AI_BUSY'),false);
});

test('ninguna clave aparece en logs al usar el respaldo ni al caer ambos',async()=>{
 const lines=[],log=console.log,warn=console.warn;
 console.log=(...a)=>lines.push(a.join(' '));console.warn=(...a)=>lines.push(a.join(' '));
 try{
  resetAiStatus();
  const a=fixture({primary:401});
  await a.reply('Hola');
  const b=fixture({primary:401,spare:503});
  await assert.rejects(b.reply('Hola'));
  const joined=lines.join('\n');
  for(const secret of [a.mainKey,a.spareKey,b.mainKey,b.spareKey])assert.ok(!joined.includes(secret));
  assert.match(joined,/AI primary failed, trying backup: AI_HTTP_401/);
 }finally{console.log=log;console.warn=warn}
});

const tgEnv={PLAN_TELEGRAM_TOKEN:'123456:'+'A'.repeat(30),PLAN_TELEGRAM_CHAT_ID:'-100123'};
const t0=Date.parse('2026-12-25T13:37:00Z');
const viaBackup=(at,primaryCode='AI_HTTP_401')=>({ok:true,viaBackup:true,primaryCode,model:'spare-model',gateway:'https://spare.example',bot:5,at});
const down=(at,code='AI_HTTP_401',backupCode=null)=>({ok:false,code,backupCode,model:'main-model',gateway:'https://main.example',backupModel:'spare-model',backupGateway:'https://spare.example',bot:5,at});
const mainOk=at=>({ok:true,model:'main-model',gateway:'https://main.example',bot:5,at});

test('alerta: respaldo en uso avisa amarillo una vez, sin alerta de caída total',async()=>{
 const messages=[];
 const notify=createAiTelegramAlerter({env:tgEnv,send:async(e,text)=>messages.push(text)});
 await notify(viaBackup(t0));
 await notify(viaBackup(t0+60000));
 assert.equal(messages.length,1);
 assert.match(messages[0],/🟡 IA respondiendo con respaldo/);
 assert.match(messages[0],/Código principal: AI_HTTP_401/);
 assert.match(messages[0],/los bots están respondiendo/i);
 assert.doesNotMatch(messages[0],/sin responder/);
 await notify(viaBackup(t0+AI_ALERT_REMINDER_MS));
 assert.equal(messages.length,2);
 assert.match(messages[1],/la principal sigue caída/);
 await notify(mainOk(t0+AI_ALERT_REMINDER_MS+60000));
 assert.equal(messages.length,3);
 assert.match(messages[2],/🟢 IA recuperada/);
 assert.match(messages[2],/ya no se usa el respaldo/);
});

test('alerta: si también cae el respaldo, rojo con ambos códigos; al salvar de nuevo, amarillo',async()=>{
 const messages=[];
 const notify=createAiTelegramAlerter({env:tgEnv,send:async(e,text)=>messages.push(text)});
 await notify(viaBackup(t0));
 await notify(down(t0+60000,'AI_HTTP_401','AI_HTTP_429'));
 assert.equal(messages.length,2);
 assert.match(messages[1],/🔴 IA sin responder/);
 assert.match(messages[1],/Código principal: AI_HTTP_401/);
 assert.match(messages[1],/Código respaldo: AI_HTTP_429/);
 await notify(down(t0+120000,'AI_HTTP_401','AI_HTTP_429'));
 assert.equal(messages.length,2);
 await notify(viaBackup(t0+180000));
 assert.equal(messages.length,3);
 assert.match(messages[2],/🟡/);
});

test('AI Studio: guardar, conservar, reemplazar y quitar el respaldo sin exponer la clave',async()=>{
 resetAiStatus();
 let saved;const store={load:async()=>saved,save:async(config,secret)=>{saved={config,secret}}};
 const env={AI_SETTINGS_KEY:'a'.repeat(64)};
 const calls=[];
 const request=async(url,opts)=>{
  calls.push([url,opts.headers.Authorization,JSON.parse(opts.body).model]);
  return opts.headers.Authorization==='Bearer '+'spare-key-1'?okResponse('desde respaldo'):new Response('',{status:401});
 };
 const s=createStudio({env,store,request});await s.init();
 const base={url:'https://main.example/v1',key:'main-key-1',model:'main-model',prompt:'master',enabled:true};
 await s.save({...base,backupUrl:'https://spare.example/v1',backupModel:'spare-model',backupKey:'spare-key-1'});
 assert.equal(s.view().hasBackupKey,true);
 assert.equal(s.view().backupConfigured,true);
 assert.equal(s.view().backupKey,undefined);
 assert.ok(!JSON.stringify(s.view()).includes('spare-key-1'));
 assert.ok(!JSON.stringify(saved).includes('spare-key-1'));
 assert.ok(!JSON.stringify(saved).includes('main-key-1'));
 assert.equal(await s.replyFor('bot','hola'),'desde respaldo');
 assert.deepEqual(calls.at(-1),['https://spare.example/v1/chat/completions','Bearer '+'spare-key-1','spare-model']);
 // Guardar solo prompt y guardar config sin tocar la clave conserva el respaldo.
 await s.savePrompt('master 2');
 await s.save({...base,prompt:'master 2',backupUrl:'https://spare.example/v1',backupModel:'spare-model',backupKey:''});
 const restored=createStudio({env,store,request});await restored.init();
 assert.equal(restored.view().backupConfigured,true);
 assert.equal(await restored.replyFor('bot','hola'),'desde respaldo');
 // Reemplazar la clave de respaldo.
 await restored.save({...base,prompt:'master 2',backupUrl:'https://spare.example/v1',backupModel:'spare-model',backupKey:'spare-key-2'});
 assert.ok(!JSON.stringify(saved).includes('spare-key-2'));
 // Respaldo incompleto: URL sin clave guardada para ese origen.
 await assert.rejects(restored.save({...base,prompt:'master 2',backupUrl:'https://other.example/v1',backupModel:'',backupKey:''}),{code:'AI_BACKUP_CREDENTIALS_MISSING'});
 // Quitar el respaldo.
 await restored.save({...base,prompt:'master 2',clearBackupKey:true});
 assert.equal(restored.view().hasBackupKey,false);
 assert.equal(restored.view().backupConfigured,false);
 assert.equal(restored.view().backupUrl,'');
 await assert.rejects(restored.replyFor('bot','hola'),e=>e.code==='AI_HTTP_401');
});

test('AI Studio: el formulario muestra el respaldo sin mostrar la clave',()=>{
 const html=assistantView({c:{model:'m',enabled:true,prompt:'p',url:'https://main.example/v1',hasKey:true,editable:true,backupUrl:'https://spare.example/v1',backupModel:'spare-model',hasBackupKey:true,backupConfigured:true},csrf:'x'});
 assert.match(html,/Respaldo automático \(opcional\)/);
 assert.match(html,/name="backupUrl"[^>]*value="https:\/\/spare\.example\/v1"/);
 assert.match(html,/name="backupModel"[^>]*value="spare-model"/);
 assert.match(html,/name="backupKey" type="password"/);
 assert.match(html,/Guardada; dejar vacío para conservar/);
 assert.match(html,/name="clearBackupKey"/);
 assert.match(html,/Estado: <strong>configurado<\/strong>/);
});

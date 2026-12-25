import test from 'node:test';
import assert from 'node:assert/strict';
import {sanitizeOwnerAlert,interestedRuleMet,stripInterestedMarker,isOwnerAlertContact,renderOwnerAlert,sendOwnerAlert,ownerAlertPromptSnippet,ownerAlertTestText} from '../src/owner-alerts.js';
import {runtimeView} from '../src/runtime-view.js';
import {enhancementSettings} from '../src/conversation-enhancements.js';
import {tenantTextReply} from '../src/tenant-reply.js';

const settings={owner_alert:{enabled:true,phone:'59899000000',rule:'BOT_IA_INTERESADO',template:'Interesado {nombre} {telefono} en {bot}: {mensaje} {enlace}',cooldownHours:24}};

test('sanitize: teléfono normalizado, regla por defecto y validaciones',()=>{
 assert.deepEqual(sanitizeOwnerAlert({enabled:true,phone:'+598 99 000 000'}),
  {enabled:true,phone:'59899000000',rule:'BOT_IA_INTERESADO',template:sanitizeOwnerAlert({}).template,cooldownHours:24});
 assert.equal(sanitizeOwnerAlert(undefined),undefined);
 assert.throws(()=>sanitizeOwnerAlert({enabled:true,phone:'123'}));
 assert.throws(()=>sanitizeOwnerAlert({enabled:true,phone:'59899000000',rule:'con espacios'}));
 assert.throws(()=>sanitizeOwnerAlert({enabled:true,phone:'59899000000',cooldownHours:0}));
 // enhancementSettings lo conserva solo cuando viene
 assert.equal('owner_alert' in enhancementSettings(),false);
 assert.equal(enhancementSettings({owner_alert:settings.owner_alert}).owner_alert.phone,'59899000000');
});

test('la regla se cumple por regla automática, mensaje o respuesta IA; sin configurar no',()=>{
 assert.equal(interestedRuleMet({settings,ruleKeyword:'bot_ia_interesado'}),'BOT_IA_INTERESADO');
 assert.equal(interestedRuleMet({settings,body:'quiero BOT_IA_INTERESADO'}),'BOT_IA_INTERESADO');
 assert.equal(interestedRuleMet({settings,answer:'Perfecto BOT_IA_INTERESADO'}),'BOT_IA_INTERESADO');
 assert.equal(interestedRuleMet({settings,body:'hola',answer:'¿En qué te ayudo?'}),null);
 assert.equal(interestedRuleMet({settings:{},body:'BOT_IA_INTERESADO'}),null);
 assert.equal(interestedRuleMet({settings:{owner_alert:{enabled:false,phone:'59899000000'}},body:'BOT_IA_INTERESADO'}),null);
 // no matchea como parte de otra palabra
 assert.equal(interestedRuleMet({settings,body:'XBOT_IA_INTERESADO2'}),null);
});

test('el marcador se quita de la respuesta al cliente',()=>{
 assert.equal(stripInterestedMarker('Perfecto, te contacto. BOT_IA_INTERESADO',settings),'Perfecto, te contacto.');
 assert.equal(stripInterestedMarker('BOT_IA_INTERESADO\nHola',settings),'Hola');
});

test('el dueño no es cliente: su número no dispara ni recibe atención',()=>{
 assert.equal(isOwnerAlertContact(settings,'59899000000@s.whatsapp.net'),true);
 assert.equal(isOwnerAlertContact(settings,'59811111111@s.whatsapp.net'),false);
});

test('plantilla con variables',()=>{
 const text=renderOwnerAlert(settings.owner_alert.template,{bot:'Nally',nombre:'Ana',telefono:'+59811111111',regla:'BOT_IA_INTERESADO',mensaje:'quiero precio',enlace:'https://x'});
 assert.equal(text,'Interesado Ana +59811111111 en Nally: quiero precio https://x');
});

test('aviso una vez con datos correctos; repetido no duplica; fallo registrado',async()=>{
 const sent=[],records=[];let claims=0;
 const deps={settings,contact:'59811111111@s.whatsapp.net',contactName:'Ana',botName:'Nally',message:'quiero precio',link:'https://x',
  claim:async()=>++claims===1?7:null,
  send:async(jid,text)=>sent.push([jid,text]),
  record:async(id,status,reason)=>records.push([id,status,reason])};
 const first=await sendOwnerAlert(deps);
 assert.equal(first.status,'sent');
 assert.deepEqual(sent,[['59899000000@s.whatsapp.net','Interesado Ana +59811111111 en Nally: quiero precio https://x']]);
 assert.deepEqual(records,[[7,'sent',null]]);
 const second=await sendOwnerAlert(deps);
 assert.equal(second.status,'duplicate');
 assert.equal(sent.length,1);

 const failedRecords=[];
 const failed=await sendOwnerAlert({...deps,claim:async()=>9,
  send:async()=>{throw Object.assign(Error('disconnected'),{code:'WA_NOT_CONNECTED'})},
  record:async(id,status,reason)=>failedRecords.push([id,status,reason])});
 assert.equal(failed.status,'failed');
 assert.deepEqual(failedRecords,[[9,'failed','WA_NOT_CONNECTED']]);

 // sin configurar y contacto dueño: nada
 assert.equal((await sendOwnerAlert({...deps,settings:{}})).status,'disabled');
 assert.equal((await sendOwnerAlert({...deps,contact:'59899000000@s.whatsapp.net'})).status,'owner_contact');
});

test('tenantTextReply marca el aviso y limpia el marcador (regla e IA)',async()=>{
 const db={tenantRules:async()=>[{keyword:'bot_ia_interesado',answer:'Gracias por tu interés',match:'contains',priority:1,enabled:true}],
  runtimeReserve:async()=>true,tenantKnowledge:async()=>'',visualFlowContactStage:async()=>'nuevo'};
 const cfg={conversation_settings:settings,prompt:'x'};
 const byRule=await tenantTextReply({db,id:1,cfg,body:'BOT_IA_INTERESADO',history:[],studio:null,contact:'59811111111@s.whatsapp.net'});
 assert.equal(byRule.source,'rule');
 assert.deepEqual(byRule.alert,{rule:'BOT_IA_INTERESADO'});
 assert.equal(byRule.answer,'Gracias por tu interés');

 const studio={view:()=>({enabled:true,hasKey:true}),replyFor:async()=>'Perfecto, un asesor te contacta. BOT_IA_INTERESADO'};
 const dbAi={...db,tenantRules:async()=>[]};
 const byAi=await tenantTextReply({db:dbAi,id:1,cfg,body:'quiero contratar',history:[],studio,contact:'59811111111@s.whatsapp.net'});
 assert.deepEqual(byAi.alert,{rule:'BOT_IA_INTERESADO'});
 assert.equal(byAi.answer,'Perfecto, un asesor te contacta.');

 const studioCalm={view:()=>({enabled:true,hasKey:true}),replyFor:async()=>'¿En qué te ayudo?'};
 const calm=await tenantTextReply({db:dbAi,id:1,cfg,body:'hola',history:[],studio:studioCalm,contact:'59811111111@s.whatsapp.net'});
 assert.equal(calm.alert,undefined);
});

test('encolado en la cola persistente: estado queued registrado, sin duplicar',async()=>{
 const records=[];
 const deps={settings,contact:'59811111111@s.whatsapp.net',contactName:'Ana',botName:'Nally',message:'quiero',link:'https://x',queued:true,
  claim:async()=>11,send:async()=>{},record:async(id,status,reason)=>records.push([id,status,reason])};
 const r=await sendOwnerAlert(deps);
 assert.equal(r.status,'queued');
 assert.deepEqual(records,[[11,'queued',null]]);
 // cola llena: fallo visible registrado
 const full=await sendOwnerAlert({...deps,claim:async()=>12,
  send:async()=>{throw Object.assign(Error('full'),{code:'owner_alert_queue_full'})}});
 assert.equal(full.status,'failed');assert.equal(full.reason,'owner_alert_queue_full');
});

test('marcador nunca llega al cliente, aun con aviso desactivado o regla propia',async()=>{
 const off={owner_alert:{enabled:false,phone:'59899000000',rule:'CLIENTE_CALIENTE'}};
 assert.equal(stripInterestedMarker('Hola BOT_IA_INTERESADO',off),'Hola');
 assert.equal(stripInterestedMarker('Hola CLIENTE_CALIENTE',off),'Hola');
 const studio={view:()=>({enabled:true,hasKey:true}),replyFor:async()=>'BOT_IA_INTERESADO'};
 const db={tenantRules:async()=>[],runtimeReserve:async()=>true,tenantKnowledge:async()=>'',visualFlowContactStage:async()=>'nuevo'};
 const r=await tenantTextReply({db,id:1,cfg:{conversation_settings:off,prompt:'x'},body:'hola',history:[],studio,contact:'59811111111@s.whatsapp.net'});
 assert.equal(r.answer.includes('BOT_IA_INTERESADO'),false);
 assert.equal(r.alert,undefined);
});

test('instrucción de prompt lista para pegar y texto de prueba',()=>{
 const snippet=ownerAlertPromptSnippet('BOT_IA_INTERESADO');
 assert.match(snippet,/BOT_IA_INTERESADO/);assert.match(snippet,/interés concreto/);
 assert.match(ownerAlertPromptSnippet('mal!!'),/BOT_IA_INTERESADO/);
 const text=ownerAlertTestText(settings,'Nally');
 assert.match(text,/Aviso de prueba/);assert.match(text,/Nally/);
 assert.equal(ownerAlertTestText({},'Nally'),'');
});

test('vista: botón de prueba, instrucción de prompt e historial de avisos',async()=>{
 const row={id:5,name:'Nally',company_name:'KNJ',status:'connected',prompt:'',ai_enabled:true,
  conversation_settings:settings,configured:true,mediaEnabled:false,audioEnabled:false,
  transcriptionConfigured:false,documentPlatformEnabled:true,documentAnalysisEnabled:false,
  owner_alerts_recent:[{contact:'59811111111@s.whatsapp.net',rule:'BOT_IA_INTERESADO',status:'failed',reason:'disconnected',created_at:'2026-12-25T15:00:00Z'}]};
 const html=await runtimeView(row,[],'csrf',true,null,'queued');
 assert.match(html,/Enviar aviso de prueba/);
 assert.match(html,/Instrucción para pegar en el prompt/);
 assert.match(html,/BOT_IA_INTERESADO/);
 assert.match(html,/Últimos avisos/);assert.match(html,/Fallido/);
 assert.match(html,/Aviso de prueba encolado/);
 assert.match(html,/name="ownerAlertPhone"/);
});

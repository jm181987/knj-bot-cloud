import test from 'node:test';
import assert from 'node:assert/strict';
import {createAI} from '../src/ai.js';
import {aiStatus,aiStatusIndicator,recordAiResult,resetAiStatus,AI_STATUS_STALE_MS} from '../src/ai-status.js';
import {assistantView} from '../src/bot-settings.js';
import {superView} from '../src/superadmin.js';

test('sin llamadas: estado unknown y el indicador lo dice',()=>{
 resetAiStatus();
 assert.equal(aiStatus().state,'unknown');
 const html=aiStatusIndicator(aiStatus());
 assert.match(html,/ai-status--is-unknown/);
 assert.match(html,/sin datos/i);
});

test('éxito real vía createAI deja el indicador verde',async()=>{
 resetAiStatus();
 const reply=createAI({url:'https://gw.example/v1',key:'secreta-no-mostrar',model:'claude-sonnet-5',prompt:'help',
  request:async()=>new Response(JSON.stringify({choices:[{message:{content:'Hola!'}}]}))});
 assert.equal(await reply('Hola'),'Hola!');
 const status=aiStatus();
 assert.equal(status.state,'ok');
 assert.equal(status.lastSuccess.model,'claude-sonnet-5');
 assert.equal(status.lastSuccess.gateway,'https://gw.example');
 const html=aiStatusIndicator(status);
 assert.match(html,/ai-status--is-ok/);
 assert.match(html,/Último éxito/);
 assert.doesNotMatch(html,/secreta-no-mostrar/);
});

test('error 401 real vía createAI deja el indicador rojo con el código',async()=>{
 resetAiStatus();
 const reply=createAI({url:'https://gw.example/v1',key:'secreta-no-mostrar',model:'claude-sonnet-5',prompt:'help',
  request:async()=>new Response('',{status:401})});
 await assert.rejects(reply('Hola'),e=>e.code==='AI_HTTP_401');
 const status=aiStatus();
 assert.equal(status.state,'error');
 assert.equal(status.lastError.code,'AI_HTTP_401');
 const html=aiStatusIndicator(status);
 assert.match(html,/ai-status--is-error/);
 assert.match(html,/AI_HTTP_401/);
 assert.match(html,/Último error/);
 assert.doesNotMatch(html,/secreta-no-mostrar/);
});

test('éxito posterior a un error vuelve a verde y conserva el último error',()=>{
 resetAiStatus();
 const t=Date.now();
 recordAiResult({ok:false,code:'AI_HTTP_401',model:'m',gateway:'https://gw.example',at:t-60000});
 recordAiResult({ok:true,model:'m',gateway:'https://gw.example',at:t});
 assert.equal(aiStatus(t).state,'ok');
 const html=aiStatusIndicator(aiStatus(t));
 assert.match(html,/AI_HTTP_401/);
 assert.match(html,/Último éxito/);
});

test('datos viejos: estado stale amarillo',()=>{
 resetAiStatus();
 const t=Date.now();
 recordAiResult({ok:true,model:'m',gateway:'https://gw.example',at:t-AI_STATUS_STALE_MS-1});
 assert.equal(aiStatus(t).state,'stale');
 assert.match(aiStatusIndicator(aiStatus(t)),/ai-status--is-stale/);
});

test('el indicador se renderiza en ai-studio y superadmin solo si se pasa',()=>{
 resetAiStatus();
 recordAiResult({ok:false,code:'AI_HTTP_401',model:'m',gateway:'https://gw.example'});
 const indicator=aiStatusIndicator(aiStatus());
 const studio=assistantView({c:{model:'m',enabled:true,prompt:'p',url:'https://gw.example/v1',hasKey:true,editable:true},csrf:'x',aiStatusHtml:indicator});
 assert.match(studio,/AI_HTTP_401/);
 const without=assistantView({c:{model:'m',enabled:true,prompt:'p',url:'https://gw.example/v1',hasKey:true,editable:true},csrf:'x'});
 assert.doesNotMatch(without,/ai-status--/);
 const admin=superView({companies:[],bots:[],payments:[],applications:[],csrf:'x',aiStatusHtml:indicator});
 assert.match(admin,/AI_HTTP_401/);
});

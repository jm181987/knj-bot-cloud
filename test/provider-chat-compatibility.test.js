import test from 'node:test';
import assert from 'node:assert/strict';
import {createStudio} from '../src/studio.js';
import {tenantTextReply} from '../src/tenant-reply.js';
test('strict Claude gateway accepts tenant chat with consecutive roles and leading assistant',async()=>{
 const studio=createStudio({env:{AI_GATEWAY_URL:'https://example.com/v1',AI_GATEWAY_KEY:'test',AI_MODEL:'claude-sonnet-5'},request:async(url,opts)=>{
  const {messages,model}=JSON.parse(opts.body);
  assert.equal(model,'claude-sonnet-5');
  assert.deepEqual(messages.map(m=>m.role),['system','user','assistant','user']);
  assert.match(messages[1].content,/catalogo/);
  assert.match(messages[1].content,/bienvenido/);
  assert.match(messages[1].content,/hola/);
  assert.match(messages[1].content,/consulta/);
  assert.match(messages.at(-1).content,/precio/);
  return new Response(JSON.stringify({choices:[{message:{content:'respuesta'}}]}));
 }});
 const db={tenantRules:async()=>[],runtimeReserve:async()=>true,tenantKnowledge:async()=>'catalogo'};
 const result=await tenantTextReply({db,id:1,cfg:{name:'Kellybot',prompt:'custom'},studio,body:'precio?',history:[{direction:'out',body:'bienvenido'},{direction:'in',body:'hola'},{direction:'in',body:'consulta'},{direction:'out',body:'dime'},{direction:'in',body:'producto'}]});
 assert.equal(result.answer,'respuesta');
});

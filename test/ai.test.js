import test from 'node:test';
import assert from 'node:assert/strict';
import {createAI} from '../src/ai.js';
test('gateway request and response',async()=>{
  const reply=createAI({url:'https://example.com/v1',key:'test',model:'claude',prompt:'help',request:async(url,opts)=>{
    assert.equal(url,'https://example.com/v1/chat/completions');
    assert.equal(opts.headers.Authorization,'Bearer test');
    assert.equal(JSON.parse(opts.body).messages[1].content,'Hola');
    return new Response(JSON.stringify({choices:[{message:{content:'Hola!'}}]}));
  }});
  assert.equal(await reply('Hola'),'Hola!');
});
test('gateway errors',async()=>{
  const reply=createAI({url:'https://example.com/v1',key:'test',model:'claude',prompt:'help',request:async()=>new Response('',{status:429})});
  await assert.rejects(reply('Hola'),/429/);
});

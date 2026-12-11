import test from 'node:test';
import assert from 'node:assert/strict';
import {configureReply} from '../src/ai.js';
test('missing gateway uses fallback without network',async()=>{
 const cfg=configureReply({url:'',key:'',fallback:'Hola',request:()=>{throw Error('unexpected request')}});
 assert.equal(cfg.enabled,false);assert.equal(await cfg.reply('test'),'Hola');
});
test('partial credentials disable AI',()=>assert.equal(configureReply({url:'https://example.com/v1',key:''}).enabled,false));
test('configured gateway enables AI',async()=>{
 const cfg=configureReply({url:'https://example.com/v1',key:'test',model:'claude',prompt:'test',request:async()=>new Response(JSON.stringify({choices:[{message:{content:'OK'}}]}))});
 assert.equal(cfg.enabled,true);assert.equal(await cfg.reply('test'),'OK');
});

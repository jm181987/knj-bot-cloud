import test from 'node:test';
import assert from 'node:assert/strict';
import {createStudio} from '../src/studio.js';
import {normalizeGateway,publicIPv4,createPublicRequest} from '../src/public-gateway.js';
test('provider changes immediately and survives restart without provider environment variables',async()=>{
 let saved;const store={load:async()=>saved,save:async(config,secret)=>{saved={config,secret}}};
 const env={AI_SETTINGS_KEY:'a'.repeat(64)},calls=[];
 const request=async(url,opts)=>{calls.push([url,opts.headers.Authorization,JSON.parse(opts.body).model]);return new Response(JSON.stringify({choices:[{message:{content:'OK'}}]}))};
 const s=createStudio({env,store,request});await s.init();
 await s.save({url:'https://first.example',key:'first',model:'one',prompt:'master',enabled:true});
 await s.replyFor('bot','hello');
 await s.save({url:'https://second.example/v1/chat/completions',key:'second',model:'two',prompt:'master',enabled:true});
 await s.test('hello');const restored=createStudio({env,store,request});await restored.init();await restored.replyFor('bot','hello');
 assert.deepEqual(calls,[['https://first.example/v1/chat/completions','Bearer first','one'],['https://second.example/v1/chat/completions','Bearer second','two'],['https://second.example/v1/chat/completions','Bearer second','two']]);
 assert.equal(restored.view().prompt,'master');assert.equal(restored.view().key,undefined);
});
test('private network addresses and redirects cannot be used by panel gateways',async()=>{
 for(const ip of ['127.0.0.1','10.1.2.3','169.254.169.254','192.168.0.1','172.16.0.1','100.64.0.1','::1'])assert.equal(publicIPv4(ip),false);
 assert.equal(publicIPv4('8.8.8.8'),true);
 for(const url of ['http://example.com','https://localhost','https://127.0.0.1','https://example.com:444','https://user@example.com'])assert.throws(()=>normalizeGateway(url),{code:'AI_ORIGIN_DENIED'});
 const req=createPublicRequest({resolve:async()=>['8.8.8.8','127.0.0.1'],transport:()=>assert.fail('must not connect')});
 await assert.rejects(req('https://example.com/v1/chat/completions'),{code:'AI_ORIGIN_DENIED'});
});
test('invalid provider payload gives actionable diagnostic',async()=>{
 const s=createStudio({env:{AI_GATEWAY_URL:'https://example.com',AI_GATEWAY_KEY:'key'},request:async()=>new Response('<html>wrong endpoint</html>')});
 await assert.rejects(s.test('hello'),{code:'AI_RESPONSE_INVALID'});
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {chatSearchInput,searchRuntimeMessages,chatSearchResponse} from '../src/chat-search.js';
import {inboxView} from '../src/customer-inbox.js';

const contact='123@lid',csrf='token';
test('search accepts literal text and validates length and cursor',()=>{
 assert.deepEqual(chatSearchInput(new URLSearchParams({query:'  20% _off  ',before:'32'})),{query:'20% _off',before:'32'});
 for(const values of [{query:''},{query:'x'.repeat(161)},{query:'a\0b'},{query:'yes',before:'1 OR 1=1'},{query:'yes',before:'-2'}])assert.throws(()=>chatSearchInput(new URLSearchParams(values)),/invalid_search/);
});
test('search uses tenant/contact scope, excludes revoked contents and returns a bounded page',async()=>{
 const calls=[],rows=Array.from({length:51},(_,i)=>({id:String(1000-i),direction:'in',created_at:'2026-12-15',preview:'20% _off',private_field:'not public'}));
 const pool={query:async(sql,params)=>{calls.push({sql,params});return {rows}}};
 const result=await searchRuntimeMessages(pool,'1',contact,{query:'20% _off',before:'2000'});
 assert.deepEqual(calls[0].params,['1',contact,'20% _off','2000']);
 assert.match(calls[0].sql,/m\.bot_id=\$1 AND m\.contact=\$2 AND m\.wa_revoked_at IS NULL/);
 assert.match(calls[0].sql,/m\.id<\$4::bigint/);
 assert.match(calls[0].sql,/ORDER BY m\.id DESC LIMIT 51/);
 assert.doesNotMatch(calls[0].sql,/20% _off|ILIKE/);
 assert.equal(result.results.length,50);assert.equal(result.next,'951');assert.equal(result.results[0].private_field,undefined);
 await assert.rejects(searchRuntimeMessages(pool,'1','123@g.us',{query:'test'}),/invalid_chat/);
 assert.equal(calls.length,1);
});
test('history search endpoint rejects cross-site, incorrect csrf, wrong contact and GET',async()=>{
 let calls=0;
 async function invoke({method='POST',headers={},form={query:'hola',contact,csrf},selected=contact}={}){
  let status,body;
  await chatSearchResponse({req:{method,headers},res:{writeHead(code,responseHeaders){status=code;assert.match(responseHeaders['Cache-Control'],/no-store/)},end(value){body=JSON.parse(value)}},bot:'1',contact:selected,csrf,readForm:async()=>new URLSearchParams(form),search:async(bot,c,input)=>{calls++;assert.deepEqual([bot,c,input],['1',contact,{query:'hola',before:null}]);return {results:[],next:null}}});
  return {status,body};
 }
 for(const opts of [{method:'GET'},{headers:{'sec-fetch-site':'cross-site'}},{form:{query:'hola',contact,csrf:'bad'}},{form:{query:'hola',contact:'456@lid',csrf}},{selected:'123@g.us'}])assert.equal((await invoke(opts)).status,403);
 assert.equal((await invoke({form:{query:'  ',contact,csrf}})).status,400);
 assert.equal(calls,0);assert.deepEqual(await invoke(),{status:200,body:{results:[],next:null}});assert.equal(calls,1);
});
test('search controls are available to the authorized read-only view but not before selecting a contact',()=>{
 const args={bot:'1',role:'viewer',contacts:[],messages:[],contact,csrf,connected:false,allowed:false};
 const html=inboxView(args);
 assert.match(html,/data-history-toggle[^>]*aria-controls="tenant-history-search"/);
 assert.match(html,/id="tenant-history-search" data-search-csrf="token" data-search-contact="123@lid"[^>]* hidden/);
 assert.match(html,/data-history-prev/);assert.match(html,/data-history-next/);
 assert.doesNotMatch(html,/class="tenant-reply-form"/);
 assert.doesNotMatch(inboxView({...args,contact:''}),/data-history-toggle|id="tenant-history-search"/);
});
test('search UI navigates across saved result pages, highlights loaded messages, and keeps the query out of the URL',async()=>{
 const element=()=>({hidden:false,value:'',textContent:'',disabled:false,events:{},dataset:{},addEventListener(type,fn){this.events[type]=fn},setAttribute(k,v){this[k]=v},focus(){},replaceChildren(){this.textContent=''},append(...nodes){this.textContent+=nodes.map(n=>n.textContent??n).join('')}});
 const panel=element();panel.hidden=true;panel.dataset={searchCsrf:csrf,searchContact:contact};
 const children={};for(const key of ['[data-history-query]','[data-history-close]','[data-history-prev]','[data-history-next]','[data-history-status]','[data-history-result]','[data-history-date]','[data-history-preview]','[data-history-location]','.wa-history-navigation','.wa-history-search-form'])children[key]=element();
 panel.querySelector=key=>children[key];
 const toggle=element(),classes=new Set(),article={dataset:{messageKey:'42'},classList:{add:c=>classes.add(c),remove:c=>classes.delete(c),contains:c=>classes.has(c)},querySelector:s=>s===':scope > p'?{textContent:'Hola mundo'}:null,scrollIntoView(){this.scrolled=true}};
 const doc={getElementById:id=>id==='tenant-history-search'?panel:null,querySelector:s=>s==='[data-history-toggle]'?toggle:null,querySelectorAll:s=>s==='#tenant-messages [data-message-key]'?[article]:s==='.wa-search-hit'&&classes.has('wa-search-hit')?[article]:[],addEventListener(){},createElement:element,createTextNode:text=>({textContent:text})};
 const requests=[];
 const fetch=async(url,options)=>{requests.push({url:String(url),data:Object.fromEntries(options.body)});const before=options.body.get('before');return {ok:true,json:async()=>before?{results:[{id:'9',direction:'in',created_at:'2026-12-15',preview:'hola antiguo'}],next:null}:{results:[{id:'42',direction:'in',created_at:'2026-12-15',preview:'hola'}],next:'42'}}};
 runInNewContext(readFileSync(new URL('../src/customer-inbox-ui.js',import.meta.url),'utf8'),{document:doc,window:{addEventListener(){}},location:{href:'https://example.invalid/customer-inbox?bot=1&contact=123%40lid'},URL,URLSearchParams,AbortController,fetch,setInterval(){}});
 toggle.events.click();assert.equal(panel.hidden,false);
 children['[data-history-query]'].value='hola';
 children['.wa-history-search-form'].events.submit({preventDefault(){}});
 await new Promise(setImmediate);
 assert.equal(requests.length,1);assert.match(requests[0].url,/history-search=1/);assert.doesNotMatch(requests[0].url,/hola/);
 assert.equal(requests[0].data.query,'hola');assert.equal(requests[0].data.csrf,csrf);
 assert.equal(classes.has('wa-search-hit'),true);assert.equal(article.scrolled,true);
 assert.match(children['[data-history-status]'].textContent,/1 de 1\+/);
 children['[data-history-next]'].events.click();await new Promise(setImmediate);
 assert.equal(requests[1].data.before,'42');assert.equal(classes.has('wa-search-hit'),false);
 assert.match(children['[data-history-preview]'].textContent,/hola antiguo/);
 assert.match(children['[data-history-location]'].textContent,/mensaje anterior/);
 children['[data-history-prev]'].events.click();assert.equal(classes.has('wa-search-hit'),true);
 children['[data-history-close]'].events.click();assert.equal(panel.hidden,true);assert.equal(classes.has('wa-search-hit'),false);
});

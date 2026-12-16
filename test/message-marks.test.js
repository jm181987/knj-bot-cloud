import test from 'node:test';
import assert from 'node:assert/strict';
import {markInput,starredMessages,pinnedMessage,applyMessageMark,messageMarksResponse} from '../src/message-marks.js';
import {inboxView} from '../src/customer-inbox.js';

const contact='123@lid',csrf='token',form=o=>new URLSearchParams(o);
test('only explicit, valid mark operations are accepted',()=>{
 assert.deepEqual(markInput(form({action:'star',messageId:'42',enabled:'1'})),{action:'star',messageId:'42',enabled:true});
 assert.deepEqual(markInput(form({action:'pin',messageId:'42',enabled:'0'})),{action:'pin',messageId:'42',enabled:false});
 assert.deepEqual(markInput(form({action:'list',before:'42'})),{action:'list',before:'42'});
 for(const value of [{action:'delete',messageId:'42',enabled:'1'},{action:'star',messageId:'x',enabled:'1'},{action:'pin',messageId:'2',enabled:'true'},{action:'list',before:'1;DROP'}])assert.throws(()=>markInput(form(value)),/invalid_mark/);
});
test('star changes and list queries are isolated by bot and contact and hide revoked messages',async()=>{
 const calls=[],rows=Array.from({length:51},(_,i)=>({id:String(1000-i),preview:'hello',direction:'in',created_at:'2026-12-15',secret:'not exposed'}));
 const pool={query:async(sql,params)=>{calls.push({sql,params});return {rows,rowCount:1}}};
 await applyMessageMark(pool,'1',contact,{action:'star',messageId:'99',enabled:false});
 assert.match(calls[0].sql,/SET wa_starred=\$4 WHERE bot_id=\$1 AND contact=\$2 AND id=\$3 AND wa_revoked_at IS NULL/);
 assert.deepEqual(calls[0].params,['1',contact,'99',false]);
 const page=await starredMessages(pool,'1',contact,'2000');assert.equal(page.results.length,50);assert.equal(page.next,'951');assert.equal(page.results[0].secret,undefined);
 assert.match(calls[1].sql,/m\.bot_id=\$1 AND m\.contact=\$2 AND m\.wa_starred AND m\.wa_revoked_at IS NULL/);
 assert.deepEqual(calls[1].params,['1',contact,'2000']);
 const pin=await pinnedMessage(pool,'1',contact);assert.equal(pin.id,'1000');assert.equal(pin.secret,undefined);
 assert.match(calls[2].sql,/m\.id=p\.message_id AND m\.bot_id=p\.bot_id AND m\.contact=p\.contact/);
 assert.match(calls[2].sql,/p\.bot_id=\$1 AND p\.contact=\$2 AND m\.wa_revoked_at IS NULL/);
 const denied={query:async()=>({rowCount:0})};
 await assert.rejects(applyMessageMark(denied,'1',contact,{action:'star',messageId:'99',enabled:true}),/invalid_message/);
 await assert.rejects(starredMessages(pool,'1','123@g.us'),/invalid_chat/);
});
test('pin replacement is serialized and stale unpin can only remove the requested message',async()=>{
 const calls=[];let released=0,invalid=false;
 const client={query:async(sql,params)=>{calls.push({sql,params});return {rowCount:invalid&&sql.startsWith('INSERT')?0:1}},release(){released++}};
 const pool={connect:async()=>client};
 await applyMessageMark(pool,'1',contact,{action:'pin',messageId:'42',enabled:true});
 assert.equal(calls[0].sql,'BEGIN');assert.match(calls[1].sql,/FOR UPDATE/);
 assert.match(calls[2].sql,/WHERE bot_id=\$1 AND contact=\$2 AND id=\$3 AND wa_revoked_at IS NULL ON CONFLICT\(bot_id,contact\) DO UPDATE/);
 assert.deepEqual(calls[2].params,['1',contact,'42']);assert.equal(calls[3].sql,'COMMIT');
 calls.length=0;await applyMessageMark(pool,'1',contact,{action:'pin',messageId:'42',enabled:false});
 assert.match(calls[2].sql,/DELETE FROM public\.knj_runtime_chat_pins WHERE bot_id=\$1 AND contact=\$2 AND message_id=\$3/);
 calls.length=0;invalid=true;await assert.rejects(applyMessageMark(pool,'1',contact,{action:'pin',messageId:'99',enabled:true}),/invalid_message/);
 assert.equal(calls.at(-1).sql,'ROLLBACK');assert.equal(released,3);
});
test('message mark endpoint rejects invalid sessions, cross-site operations and read-only changes',async()=>{
 let changes=0,lists=0;
 async function invoke({method='POST',headers={},canManage=true,values={csrf,contact,action:'pin',messageId:'42',enabled:'1'}}={}){
  let status,body;
  await messageMarksResponse({req:{method,headers},res:{writeHead(code,h){status=code;assert.match(h['Cache-Control'],/no-store/)},end(json){body=JSON.parse(json)}},bot:'1',contact,csrf,canManage,readForm:async()=>form(values),list:async(b,c,before)=>{lists++;assert.deepEqual([b,c,before],['1',contact,null]);return {results:[],next:null}},apply:async(b,c,input)=>{changes++;assert.deepEqual([b,c,input],['1',contact,{action:'pin',messageId:'42',enabled:true}]);return true}});
  return {status,body};
 }
 for(const opts of [{method:'GET'},{headers:{'sec-fetch-site':'cross-site'}},{canManage:false},{values:{csrf:'bad',contact,action:'pin',messageId:'42',enabled:'1'}},{values:{csrf,contact:'456@lid',action:'pin',messageId:'42',enabled:'1'}}])assert.equal((await invoke(opts)).status,403);
 assert.equal(changes,0);
 assert.deepEqual(await invoke({canManage:false,values:{csrf,contact,action:'list'}}),{status:200,body:{results:[],next:null}});assert.equal(lists,1);
 assert.deepEqual(await invoke(),{status:200,body:{saved:true}});assert.equal(changes,1);
});
test('starred/pinned indicators and controls are readable offline and writable only by agents and owners',()=>{
 const m={id:'42',direction:'in',body:'<secret>',wa_starred:true,created_at:new Date()},pin={id:'42',preview:'<secret>'};
 const args={bot:'1',role:'agent',contacts:[],messages:[m],contact,csrf,connected:false,allowed:false,pinned:pin};
 const html=inboxView(args);
 assert.match(html,/data-starred-toggle/);assert.match(html,/data-pinned-id="42"/);assert.match(html,/data-mark-jump="42"/);
 assert.match(html,/data-mark-action="star" data-mark-enabled="0"/);assert.match(html,/data-mark-action="pin" data-mark-enabled="0"/);
 assert.match(html,/class="wa-star-indicator"/);assert.match(html,/class="wa-pin-indicator"/);assert.doesNotMatch(html,/<secret>/);
 assert.doesNotMatch(html,/class="wa-reaction-form"|data-quote-message/);
 for(const extra of [{role:'viewer'},{central:true}]){
  const view=inboxView({...args,...extra});assert.match(view,/data-starred-toggle/);assert.match(view,/data-pinned-id="42"/);assert.doesNotMatch(view,/data-mark-action=|data-message-menu-trigger/);
 }
 const revoked=inboxView({...args,pinned:null,messages:[{...m,wa_revoked_at:Date.now()}]});assert.doesNotMatch(revoked,/data-mark-action=|class="wa-star-indicator"|<secret>/);
});

import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
test('starred panel lists saved messages, sends explicit local changes, and confirms replacing a pin',async()=>{
 const make=()=>({hidden:false,disabled:false,textContent:'',children:[],dataset:{},events:{},setAttribute(k,v){this[k]=v},addEventListener(k,fn){this.events[k]=fn},focus(){},append(...nodes){this.children.push(...nodes)},replaceChildren(){this.children=[]}});
 const panel=make(),toggle=make(),notice=make();panel.hidden=true;panel.dataset={marksContact:contact,marksCsrf:csrf,canManage:'true'};
 const children={};for(const name of ['[data-starred-list]','[data-starred-status]','[data-starred-more]','[data-starred-close]','[data-starred-refresh]'])children[name]=make();
 panel.querySelector=key=>children[key];
 const oldPin={dataset:{pinnedId:'11'}};
 const handlers={};let accepted=false,confirmCalls=0,marked=true;
 const doc={getElementById:id=>id==='tenant-starred-panel'?panel:id==='tenant-mark-status'?notice:null,querySelector:s=>s==='[data-starred-toggle]'?toggle:s==='[data-pinned-id]'?oldPin:null,querySelectorAll:()=>[],addEventListener:(name,fn)=>(handlers[name]??=[]).push(fn),createElement:make};
 const requests=[];
 const fetch=async(url,options)=>{if(options.method!=='POST')return {ok:false};const data=Object.fromEntries(options.body);requests.push({url:String(url),data});if(data.action==='list')return {ok:true,json:async()=>({results:marked?[{id:'42',preview:'Hola',direction:'in',created_at:'2026-12-15'}]:[],next:null})};if(data.action==='star')marked=data.enabled==='1';return {ok:true,json:async()=>({saved:true})}};
 runInNewContext(readFileSync(new URL('../src/customer-inbox-ui.js',import.meta.url),'utf8'),{document:doc,window:{addEventListener(){},confirm(){confirmCalls++;return accepted}},location:{href:'https://example.invalid/customer-inbox?bot=1&contact=123%40lid',pathname:'/customer-inbox',search:'?bot=1&contact=123%40lid'},URL,URLSearchParams,AbortController,fetch,setInterval(){},setTimeout(){return 1},clearTimeout(){}});
 toggle.events.click();await new Promise(setImmediate);
 assert.equal(panel.hidden,false);assert.equal(children['[data-starred-list]'].children.length,1);
 const invoke=handlers.click.find(fn=>fn.toString().includes("closest('[data-mark-jump]')"));
 const star=make();star.dataset={markAction:'star',markEnabled:'0',markMessage:'42'};star.closest=s=>s==='[data-mark-action]'?star:null;
 await invoke({target:star});await new Promise(setImmediate);
 assert.equal(requests.find(r=>r.data.action==='star').data.enabled,'0');assert.equal(children['[data-starred-list]'].children.length,0);
 assert.match(notice.textContent,/Destacado eliminado/);
 const pin=make();pin.dataset={markAction:'pin',markEnabled:'1',markMessage:'42'};pin.closest=s=>s==='[data-mark-action]'?pin:null;
 await invoke({target:pin});assert.equal(confirmCalls,1);assert.equal(requests.filter(r=>r.data.action==='pin').length,0);
 accepted=true;await invoke({target:pin});assert.equal(requests.filter(r=>r.data.action==='pin').length,1);
 assert.match(notice.textContent,/Mensaje fijado/);assert.match(requests.at(-1).url,/message-marks=1/);
 children['[data-starred-close]'].events.click();assert.equal(panel.hidden,true);
});

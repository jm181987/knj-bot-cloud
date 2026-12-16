import test from 'node:test';
import assert from 'node:assert/strict';
import { inboxView } from '../src/customer-inbox.js';

const now=Date.now();
const base={created_at:new Date(now),external_id:'wa-id',wa_forward_kind:'text',body:'Hola'};
const incoming={...base,id:'1',direction:'in',contact_reaction:'👍'};
const outgoing={...base,id:'2',direction:'out',wa_text_sent_at:now,wa_sent_at:now,own_reaction:'❤️'};
const args={bot:'1',role:'agent',contacts:[],contact:'123@lid',csrf:'csrf-test',connected:true,allowed:true};
const articles=html=>Array.from(html.matchAll(/<article class="tenant-message[^>]*>[\s\S]*?<\/article>/g),m=>m[0]);
test('message actions are consolidated in a unique hidden contextual panel',()=>{
 const [client,company]=articles(inboxView({...args,messages:[incoming,outgoing]}));
 for(const [i,article] of [[1,client],[2,company]]){
  assert.equal((article.match(/data-message-menu-trigger/g)||[]).length,1);
  assert.match(article,new RegExp('aria-controls="message-actions-'+i+'" aria-expanded="false"'));
  assert.match(article,new RegExp('data-message-menu-panel id="message-actions-'+i+'" role="group" aria-label="Acciones del mensaje" hidden'));
  assert.equal((article.match(/class="wa-reaction-form"/g)||[]).length,1);
  assert.match(article,new RegExp('name="messageId" value="'+i+'"'));
  assert.match(article,/name="csrf" value="csrf-test"/);
  assert.match(article,/data-quote-message/);
  assert.match(article,/data-forward-message/);
  assert.match(article,/class="wa-reaction-badges"/);
  assert.doesNotMatch(article.slice(0,article.indexOf('data-message-menu-panel')),/data-(quote|forward|edit|revoke)-message/);
  assert.match(article,/<\/header><p>Hola<\/p>/);
 }
 assert.doesNotMatch(client,/data-edit-message|data-revoke-message/);
 assert.match(company,/data-edit-message/);
 assert.match(company,/data-revoke-message/);
 assert.match(company,/value="" aria-label="Quitar reacción" aria-pressed="true">❤️/);
});
test('menus preserve role, connection, forwarding and deletion restrictions',()=>{
 for(const restriction of [{role:'viewer'},{central:true}]){
  const html=inboxView({...args,...restriction,messages:[incoming,outgoing]});
  assert.doesNotMatch(html,/data-message-menu-trigger|data-message-menu-panel|class="wa-reaction-form"/);
 }
 for(const restriction of [{connected:false},{allowed:false}]){
  const html=inboxView({...args,...restriction,messages:[incoming,outgoing]});
  assert.match(html,/data-message-menu-trigger/);
  assert.match(html,/data-mark-action="star"/);
  assert.doesNotMatch(html,/class="wa-reaction-form"|data-quote-message|data-forward-message|data-edit-message|data-revoke-message/);
 }
 const [revoked,blocked,expired]=articles(inboxView({...args,messages:[
  {...outgoing,id:'3',wa_revoked_at:now},
  {...incoming,id:'4',wa_forward_kind:'blocked'},
  {...outgoing,id:'5',wa_text_sent_at:now-3*86400000,wa_sent_at:now-3*86400000}
 ]}));
 assert.doesNotMatch(revoked,/data-message-menu-trigger|class="wa-reaction-form"/);
 assert.match(blocked,/data-quote-message/);assert.doesNotMatch(blocked,/data-forward-message|data-edit-message|data-revoke-message/);
 assert.match(expired,/data-forward-message/);assert.doesNotMatch(expired,/data-edit-message|data-revoke-message/);
});

import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

test('contextual menu toggles, fits the viewport and closes with Escape or outside interaction',()=>{
 const handlers={};let triggerFocused=false,emojiFocused=false,shown=false;
 const attrs=new Map();
 const panel={
  hidden:true,offsetWidth:290,offsetHeight:180,style:{},
  setAttribute:(k,v)=>attrs.set(k,v),removeAttribute:k=>{attrs.delete(k);if(k==='style')panel.style={}},
  showPopover:()=>{shown=true},hidePopover:()=>{shown=false},
  matches:s=>s===':popover-open'&&shown,
  contains:node=>node===emoji,querySelector:()=>emoji
 };
 const emoji={focus:()=>{emojiFocused=true},closest:()=>null};
 const article={querySelector:()=>panel};
 let rect={right:370,top:110,bottom:140};
 const trigger={
  isConnected:true,focus:()=>{triggerFocused=true},
  setAttribute:(k,v)=>attrs.set(k,v),
  closest:s=>s==='[data-message-menu-trigger]'?trigger:s==='[data-message-key]'?article:null,
  getBoundingClientRect:()=>rect
 };
 const document={addEventListener:(name,fn)=>(handlers[name]??=[]).push(fn),querySelector:()=>null,querySelectorAll:()=>[],getElementById:()=>null};
 const window={innerWidth:390,innerHeight:780,addEventListener(){}};
 runInNewContext(readFileSync(new URL('../src/customer-inbox-ui.js',import.meta.url),'utf8'),{document,window,setInterval(){}});
 const click=(target,detail=1)=>handlers.click[0]({target,detail});
 click(trigger,0);
 assert.equal(panel.hidden,false);assert.equal(shown,true);assert.equal(attrs.get('aria-expanded'),'true');assert.equal(emojiFocused,true);
 assert.equal(panel.style.left,'80px');assert.equal(panel.style.top,'146px');
 click(trigger);assert.equal(panel.hidden,true);assert.equal(shown,false);assert.equal(triggerFocused,true);
 rect={right:65,top:740,bottom:770};click(trigger);
 assert.equal(panel.style.left,'8px');assert.equal(panel.style.top,'554px');
 handlers.pointerdown[0]({target:emoji});assert.equal(panel.hidden,false);
 let prevented=false;handlers.keydown[0]({key:'Escape',preventDefault:()=>{prevented=true}});
 assert.equal(prevented,true);assert.equal(panel.hidden,true);
 click(trigger);handlers.pointerdown[0]({target:{closest:()=>null}});assert.equal(panel.hidden,true);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {contactDirectory} from '../src/contact-directory.js';
import {workspaceView,contactInput} from '../src/tenant-workspace.js';

const rows=[
 {contact:'5511990000000@s.whatsapp.net',name:'María <López>',custom_name:'María <López>',stage:'negociacion',tags:['Cliente','São Paulo'],notes:'Interna </textarea><script>malicioso</script>',messages:'12',last_seen:'2026-12-16T03:00:00Z'},
 {contact:'999@lid',name:'Otro',stage:'ganado',tags:[],notes:'Privada',messages:'2'},
];
const base={mod:'contacts',bot:'42',csrf:'x&y',data:rows};
test('contact directory renders escaped information, stage, metrics and scoped chat links',()=>{
 const html=workspaceView({...base,role:'owner'});
 assert.match(html,/data-contact-directory/);
 assert.match(html,/María &lt;López&gt;/);
 assert.match(html,/\+5511990000000/);
 assert.match(html,/ID WhatsApp · 999/);
 assert.doesNotMatch(html,/\+999/);
 assert.match(html,/Negociación/);
 assert.match(html,/Mensajes registrados/);
 assert.match(html,/Última actividad/);
 assert.match(html,/\/customer-inbox\?bot=42&amp;contact=5511990000000%40s\.whatsapp\.net/);
 assert.match(html,/data-contact-match="maria &lt;lopez&gt;.*sao paulo"/);
 assert.match(html,/Interna &lt;\/textarea&gt;&lt;script&gt;malicioso&lt;\/script&gt;/);
 assert.doesNotMatch(html,/<script>malicioso/);
 assert.match(html,/name="csrf" value="x&amp;y"/);
 assert.match(html,/name="action" value="save"/);
});
test('contact details are selected by URL and enforce existing role and subscription controls',()=>{
 const agent=workspaceView({...base,role:'agent',selectedContact:'999@lid'});
 assert.match(agent,/data-initial-detail="true"/);
 assert.match(agent,/id="contact-detail".*?<h2[^>]*>Otro<\/h2>/s);
 assert.match(agent,/name="notes"/);
 const viewer=workspaceView({...base,role:'viewer'});
 assert.doesNotMatch(viewer,/data-contact-form|name="notes"|Interna|Privada|name="csrf"/);
 assert.match(viewer,/Chat/);
 const restricted=workspaceView({...base,role:'owner',allowed:false});
 assert.doesNotMatch(restricted,/data-contact-form|Guardar cambios/);
 assert.match(restricted,/Privada/);
});
test('empty and standalone contact directories have appropriate controls',()=>{
 assert.match(contactDirectory({rows:[]}),/Aún no hay contactos/);
 const legacy=contactDirectory({legacy:true,rows:[{contact_id:'123@s.whatsapp.net',name:'Ana',messages:'5',last_seen:'2026-12-16'}]});
 assert.match(legacy,/\/inbox\?contact=123%40s\.whatsapp\.net/);
 assert.doesNotMatch(legacy,/data-contact-stage-filter|data-contact-form|Etapa comercial/);
});
test('maximum-length tags remain editable and validation is unchanged',()=>{
 const tags=Array.from({length:12},(_,i)=>String(i).padEnd(40,'x')).join(', ');
 assert.equal(tags.length,502);
 assert.equal(contactInput(new URLSearchParams({contact:rows[0].contact,name:'Nombre',stage:'negociacion',tags})).tags.length,12);
 assert.match(workspaceView({...base,role:'owner'}),/name="tags" maxlength="502"/);
});
test('client search, filters, ordering, selection and unsaved-change protection',()=>{
 const cls=(...values)=>{const s=new Set(values);return {contains:v=>s.has(v),add:v=>s.add(v),remove:v=>s.delete(v),toggle:(v,f)=>f?s.add(v):s.delete(v)}};
 const el=(extra={})=>({hidden:false,value:'',events:{},classList:cls(),addEventListener(k,fn){this.events[k]=fn},focus(){},querySelectorAll(){return []},...extra});
 const search=el(),stage=el(),sort=el({value:'recent'}),count=el(),clear=el(),empty=el();
 const row=(id,name,match,s,order,active)=>{const anchor=el({href:'/customer-workspace?contact='+id,attrs:{},setAttribute(k,v){this.attrs[k]=v},removeAttribute(k){delete this.attrs[k]}});const r=el({dataset:{contactId:id,contactName:name,contactMatch:match,contactStage:s,contactOrder:String(order)},classList:cls(...(active?['is-selected']:[])),querySelector:()=>anchor,anchor});anchor.closest=()=>r;return r};
 const a=row('1','María','maria +5511990000000 cliente sao paulo','ganado',0,true),b=row('2','Ana','ana 999@lid','nuevo',1,false);
 const items=[a,b],panel=el({scrollIntoView(){}}),list=el({querySelectorAll:()=>items,appendChild(r){this.order=(this.order||[]).filter(x=>x!==r);this.order.push(r)},closest:()=>panel});
 const detail=el({querySelector:()=>el(),replaceChildren(v){this.value=v},scrollIntoView(){}});
 const map={'[data-contact-list]':list,'[data-contact-detail]':detail,'[data-contact-search]':search,'[data-contact-stage-filter]':stage,'[data-contact-sort]':sort,'[data-contact-count]':count,'[data-contact-empty]':empty,'[data-contact-clear]':clear};
 const root=el({dataset:{initialDetail:'false'},querySelector:key=>map[key],querySelectorAll:()=>items.map(r=>({dataset:{contactSheet:r.dataset.contactId},content:{cloneNode:()=>r.dataset.contactId}}))});
 const doc={querySelectorAll:()=>[root]};let confirm=false,historyUrl='';
 runInNewContext(readFileSync(new URL('../src/contact-directory-ui.js',import.meta.url),'utf8'),{document:doc,window:{addEventListener(){},confirm:()=>confirm},history:{replaceState(a,b,c){historyUrl=c}},getComputedStyle:()=>({display:'block',gridTemplateColumns:'300px 300px'}),Intl});
 search.value='SÃO PAULO';search.events.input();assert.equal(a.hidden,false);assert.equal(b.hidden,true);
 search.value='+55 (11) 99000-0000';search.events.input();assert.equal(a.hidden,false);assert.equal(b.hidden,true);
 search.value='nada';search.events.input();assert.equal(empty.hidden,false);assert.equal(count.textContent,'0 de 2 contactos');
 clear.events.click();assert.equal(empty.hidden,true);assert.equal(count.textContent,'2 de 2 contactos');
 stage.value='nuevo';stage.events.change();assert.equal(a.hidden,true);assert.equal(b.hidden,false);
 clear.events.click();sort.value='asc';sort.events.change();assert.deepEqual(list.order.map(r=>r.dataset.contactName),['Ana','María']);
 const event={button:0,target:{closest:k=>k==='[data-contact-select]'?b.anchor:null},preventDefault(){this.prevented=true}};
 root.events.input({target:{closest:()=>true}});root.events.click(event);assert.equal(a.classList.contains('is-selected'),true);
 confirm=true;root.events.click(event);assert.equal(b.classList.contains('is-selected'),true);assert.equal(a.classList.contains('is-selected'),false);assert.equal(detail.value,'2');assert.equal(historyUrl,b.anchor.href);assert.equal(root.classList.contains('is-detail-active'),true);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {flowDesignInput,designMessage,decodeFlowDesign} from '../src/visual-flow-designer.js';
import {defaultFlow,evaluateFlow,normalizeFlow} from '../src/visual-flow.js';
import {createStudio} from '../src/studio.js';

const provided={version:1,nodes:[
 {id:'start',type:'start',next:'condition'},
 {id:'condition',type:'condition',mode:'contains',value:'horario',yes:'response',no:'fallback'},
 {id:'response',type:'reply',text:'Indícame cuál de nuestras sucursales te interesa.'},
 {id:'fallback',type:'fallback'}
]};
const input=(mode='new',context='no',graph=defaultFlow())=>flowDesignInput(new URLSearchParams({mode,context,instruction:'Ayuda con preguntas de horario.',graph:JSON.stringify(graph)}));
const response=answer=>new Response(JSON.stringify({choices:[{message:{content:answer}}],usage:{prompt_tokens:125,completion_tokens:80}}));

test('design input validates modes, preserves an incomplete draft when requested, and opts in to bounded business context',()=>{
 const p=input();assert.equal(p.graph,null);assert.equal(p.includeContext,false);
 const draft=defaultFlow();draft.nodes[1].yes=null;const improve=input('improve','yes',draft);assert.deepEqual(improve.graph,draft);
 assert.deepEqual(JSON.parse(designMessage(p,{prompt:'NO',knowledge:'NO'})),{operation:'new',instruction:p.instruction});
 const message=JSON.parse(designMessage(improve,{prompt:'a'.repeat(25000),knowledge:'b'.repeat(4500),token:'private',chats:['private']}));
 assert.equal(message.business_reference.prompt.length,20000);assert.equal(message.business_reference.knowledge.length,4000);assert.deepEqual(message.draft,draft);assert.doesNotMatch(JSON.stringify(message),/private/);
 for(const form of [{mode:'bad',instruction:'ok'},{mode:'new',instruction:''},{mode:'new',instruction:'x'.repeat(2001)}])assert.throws(()=>flowDesignInput(new URLSearchParams(form)),{code:'FLOW_DESIGN_INPUT'});
});
test('AI generated JSON is validated, automatically distributed, and can execute using existing graph rules',()=>{
 const graph=decodeFlowDesign(JSON.stringify(provided));
 assert.deepEqual(normalizeFlow(graph,{publish:true}),graph);
 assert.equal(graph.nodes.length,4);assert.equal(new Set(graph.nodes.map(n=>n.x+','+n.y)).size,4);
 assert.equal(evaluateFlow(graph,{body:'horarios'}).answer,provided.nodes[2].text);
 assert.equal(evaluateFlow(graph,{body:'hola'}).source,'fallback');
 assert.deepEqual(decodeFlowDesign('\x60\x60\x60json\n'+JSON.stringify(provided)+'\n\x60\x60\x60'),graph);
 const injected=structuredClone(provided);injected.nodes[2].action='publish';injected.nodes[2].x=999999;assert.deepEqual(decodeFlowDesign(JSON.stringify(injected)),graph);
 for(const bad of ['texto no JSON','{}',JSON.stringify({...provided,nodes:provided.nodes.map(n=>n.id==='condition'?{...n,no:'condition'}:n)}),JSON.stringify({...provided,nodes:provided.nodes.map(n=>n.id==='response'?{...n,type:'webhook'}:n)}),JSON.stringify({...provided,nodes:[...provided.nodes,{id:'unused',type:'fallback'}]})])assert.throws(()=>decodeFlowDesign(bad),{code:'FLOW_DESIGN_OUTPUT'});
});
test('deep valid graphs have distinct bounded node positions',()=>{
 const nodes=[{id:'start',type:'start',next:'n1'}];
 for(let i=1;i<=28;i++)nodes.push({id:'n'+i,type:'condition',mode:'exact',value:String(i),yes:'n'+(i+1),no:'n'+(i+1)});
 nodes.push({id:'n29',type:'fallback'});
 const graph=decodeFlowDesign(JSON.stringify({version:1,nodes}));
 assert.equal(graph.nodes.length,30);assert.equal(new Set(graph.nodes.map(n=>n.x+','+n.y)).size,30);
 for(const n of graph.nodes){assert.ok(n.x>=0&&n.x<=4000);assert.ok(n.y>=0&&n.y<=4000)}
});
test('studio uses a dedicated design prompt, larger bounded output and meters generation without WhatsApp quota',async()=>{
 const requests=[],usage=[];
 const studio=createStudio({env:{AI_GATEWAY_URL:'https://example.com/v1',AI_GATEWAY_KEY:'test-key',AI_MODEL:'model',AI_SYSTEM_PROMPT:'Master prompt should not replace the design contract'},request:async(url,opts)=>{requests.push({url,body:JSON.parse(opts.body)});return response(JSON.stringify(provided))},recordUsage:async(...args)=>usage.push(args)});
 const graph=await studio.designFlow('7',input('new','yes'),{prompt:'Nuestro horario',knowledge:'Atendemos de lunes a viernes'});
 assert.equal(graph.nodes.length,4);assert.equal(requests.length,1);
 assert.equal(requests[0].body.max_tokens,4500);
 assert.match(requests[0].body.messages[0].content,/diseñador de automatizaciones/);
 assert.doesNotMatch(requests[0].body.messages[0].content,/Master prompt/);
 assert.match(requests[0].body.messages[1].content,/Nuestro horario/);
 assert.deepEqual(usage,[['7','flow_design',{model:'model',usage:{input:125,output:80}}]]);
 for(let i=0;i<4;i++)await studio.designFlow('7',input());
 await assert.rejects(studio.designFlow('7',input()),{code:'FLOW_DESIGN_BUSY'});
 await studio.designFlow('8',input());assert.equal(usage.at(-1)[0],'8');
});
test('studio rejects invalid model output and prevents concurrent generation for the same bot',async()=>{
 let finish;
 const studio=createStudio({env:{AI_GATEWAY_URL:'https://example.com/v1',AI_GATEWAY_KEY:'test',AI_MODEL:'model'},request:()=>new Promise(resolve=>{finish=resolve})});
 const waiting=studio.designFlow('7',input());await assert.rejects(studio.designFlow('7',input()),{code:'FLOW_DESIGN_BUSY'});
 finish(response('not JSON'));await assert.rejects(waiting,{code:'FLOW_DESIGN_OUTPUT'});
 const next=studio.designFlow('7',input());finish(response(JSON.stringify(provided)));assert.equal((await next).nodes.length,4);
 const unavailable=createStudio({env:{}});await assert.rejects(unavailable.designFlow('7',input()),{code:'FLOW_DESIGN_UNAVAILABLE'});
});

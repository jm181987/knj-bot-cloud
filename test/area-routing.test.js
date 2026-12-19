import test from 'node:test';import assert from 'node:assert/strict';
import {detectAreaRouting,ensureAreaTransferReply,AREA_TRANSFER_INSTRUCTION} from '../src/area-routing.js';
import {normalizeWebhookMessage} from '../src/messaging-webhook.js';
import {tenantPrompt} from '../src/tenant-identity.js';
test('TV routes to Electrónicos and reply confirms transfer without denial',()=>{
  const routing=detectAreaRouting('Quiero consultar por una TV');
  assert.deepEqual(routing,{area:'Electrónicos',confidence:0.92});
  const answer=ensureAreaTransferReply('Claro, una TV corresponde al sector de Electrónicos. En esta conversación no tengo habilitada la transferencia automática al equipo.',routing);
  assert.match(answer,/Te derivo al sector de Electrónicos/);
  assert.doesNotMatch(answer,/no tengo habilitada la transferencia/i);
  assert.deepEqual(normalizeWebhookMessage('message.received',{body:'una TV',routing}).routing,routing);
  assert.match(tenantPrompt({prompt:'x'}),/sí puede transferir y asignar/);
  assert.match(AREA_TRANSFER_INSTRUCTION,/Nunca digas que no tienes habilitada/);
});

test('all default sectors carry a percentage >=65 for assignment', async () => {
  const {detectAreaRouting} = await import('../src/area-routing.js');
  assert.deepEqual(detectAreaRouting('quiero el precio para comprar'), {area:'Ventas',confidence:0.86});
  assert.deepEqual(detectAreaRouting('no funciona, tengo un error'), {area:'Soporte',confidence:0.86});
  assert.deepEqual(detectAreaRouting('quiero pagar la factura'), {area:'Cobranzas',confidence:0.86});
  assert.equal(detectAreaRouting('hola buenas'), null);
});

test('sector named by the bot wins over generic incoming keyword area', async () => {
  const {resolveReplyRouting,detectNamedAreaRouting,ensureAreaTransferReply} = await import('../src/area-routing.js');
  // Real case: incoming says precio/comprar (generic Ventas 0.86) but the
  // bot names the true area, Bazar. Routing must carry Bazar, >=65%.
  const incoming='quiero el precio para comprar';
  assert.deepEqual(resolveReplyRouting('Eso corresponde al sector de Bazar, te derivo con el responsable.',incoming),
    {area:'Bazar',confidence:0.95});
  // Lowercase naming and trailing clause are not swallowed into the name.
  assert.deepEqual(resolveReplyRouting('Te derivo al sector de bazar para que continúe tu atención.',incoming),
    {area:'Bazar',confidence:0.95});
  // Any area the bot names, not a fixed list.
  assert.deepEqual(resolveReplyRouting('Claro, eso lo ve el área de Electrónicos.',incoming),
    {area:'Electrónicos',confidence:0.95});
  assert.deepEqual(resolveReplyRouting('Te paso con Atención al Cliente para ayudarte.','no funciona, tengo un error'),
    {area:'Atención al Cliente',confidence:0.95});
  assert.deepEqual(resolveReplyRouting('Eso es del sector: Perfumería.',incoming),
    {area:'Perfumería',confidence:0.95});
  assert.deepEqual(resolveReplyRouting('Te derivo a Indumentaria.',incoming),
    {area:'Indumentaria',confidence:0.95});
  assert.deepEqual(resolveReplyRouting('El equipo de Ropa de Niños te atiende enseguida.',incoming),
    {area:'Ropa de Niños',confidence:0.95});
  assert.deepEqual(resolveReplyRouting('Vou te passar para o setor de bazar.',incoming),
    {area:'Bazar',confidence:0.95});
  // No sector named in the reply: incoming keyword fallback still applies.
  assert.deepEqual(resolveReplyRouting('Claro, te ayudo con eso.',incoming),
    {area:'Ventas',confidence:0.86});
  assert.equal(resolveReplyRouting('Claro, te ayudo.','hola buenas'),null);
  assert.equal(detectNamedAreaRouting('Claro, te ayudo con eso.'),null);
  // The confirmed transfer in the reply text names the same exact area,
  // and the webhook payload carries it for immediate Zarko assignment.
  const routing=resolveReplyRouting('Eso corresponde al sector de Bazar.',incoming);
  assert.match(ensureAreaTransferReply('Eso corresponde al sector de Bazar.',routing),
    /Te derivo al sector de Bazar/);
  assert.deepEqual(normalizeWebhookMessage('message.sent',{body:'sector de Bazar',routing}).routing,
    {area:'Bazar',confidence:0.95});
});

test('CRM-informed agent is named with its area; without one no name is invented', async () => {
  const {resolveReplyRouting,detectNamedAreaRouting,ensureAreaTransferReply,AREA_TRANSFER_INSTRUCTION} = await import('../src/area-routing.js');
  const agents=[{area:'Bazar',agent_name:'Ana',agent_id:'42'},{area:'Electrónicos',agent_name:'Luis'}];
  // Exact customer-facing form, agent + area, routing carries the contract.
  const routing=resolveReplyRouting('Eso corresponde al sector de Bazar.','quiero el precio para comprar',agents);
  assert.deepEqual(routing,{area:'Bazar',confidence:0.95,agent_name:'Ana',agent_id:'42'});
  assert.equal(ensureAreaTransferReply('Eso corresponde al sector de Bazar.',routing),
    'Eso corresponde al sector de Bazar. Te derivo con Ana, de Bazar, que continúa tu atención.');
  assert.deepEqual(normalizeWebhookMessage('message.sent',{body:'x',routing}).routing,routing);
  // The named-agent sentence itself still routes to Bazar, never to "Ana".
  assert.deepEqual(detectNamedAreaRouting('Te derivo con Ana, de Bazar, que continúa tu atención.'),
    {area:'Bazar',confidence:0.95});
  // Already named: no duplicate confirmation.
  const named='Te derivo con Ana, de Bazar, que continúa tu atención.';
  assert.equal(ensureAreaTransferReply(named,routing),named);
  // Generic confirmation already present is upgraded to the named one.
  assert.equal(ensureAreaTransferReply('Te derivo al sector de Bazar para que continúe tu atención el responsable asignado.',routing),named);
  // No agent informed for the area: sector confirmation, no invented name,
  // and a transfer denial is still removed.
  const noAgent=resolveReplyRouting('Eso corresponde al sector de Perfumería. No puedo transferir.','hola',agents);
  assert.deepEqual(noAgent,{area:'Perfumería',confidence:0.95});
  const generic=ensureAreaTransferReply('Eso corresponde al sector de Perfumería. No puedo transferir.',noAgent);
  assert.match(generic,/Te derivo al sector de Perfumería para que continúe tu atención el responsable asignado\./);
  assert.doesNotMatch(generic,/Ana|no puedo transferir/i);
  assert.deepEqual(normalizeWebhookMessage('message.sent',{body:'x',routing:noAgent}).routing,noAgent);
  // Agent informed for another area is never borrowed; matching is
  // case/accent-insensitive for the informed area itself.
  assert.deepEqual(resolveReplyRouting('Claro.','quiero una TV',[{area:'electronicos',agent_name:'Luis',agent_id:7}]),
    {area:'Electrónicos',confidence:0.92,agent_name:'Luis',agent_id:'7'});
  // Generic keyword area with an informed agent: assignment is known, so
  // the reply names the agent; without one it stays silent as before.
  const ventas=resolveReplyRouting('Claro, te ayudo.','quiero el precio',[{area:'Ventas',agent_name:'Marta'}]);
  assert.deepEqual(ventas,{area:'Ventas',confidence:0.86,agent_name:'Marta'});
  assert.match(ensureAreaTransferReply('Claro, te ayudo.',ventas),/Te derivo con Marta, de Ventas, que continúa tu atención\./);
  assert.equal(ensureAreaTransferReply('Claro, te ayudo.',{area:'Ventas',confidence:0.86}),'Claro, te ayudo.');
  // Prompt contract: name only if informed, never invent, never deny transfer.
  assert.match(AREA_TRANSFER_INSTRUCTION,/Nunca inventes el nombre de un agente/);
  assert.match(AREA_TRANSFER_INSTRUCTION,/Te derivo con \[nombre informado\], de \[área\]/);
  assert.match(tenantPrompt({prompt:'x'}),/Nunca inventes el nombre de un agente/);
});

test('CRM informs routing_agents per bot via settings; malformed directory is rejected', async () => {
  const {settingsFields} = await import('../src/management-api-validation.js');
  const {enhancementSettings} = await import('../src/conversation-enhancements.js');
  const {tenantTextReply} = await import('../src/tenant-reply.js');
  const fields=settingsFields({conversation_settings:{routing_agents:[{area:' Bazar ',agent_name:' Ana ',agent_id:42}]}});
  assert.deepEqual(fields.conversation_settings.routing_agents,[{area:'Bazar',agent_name:'Ana',agent_id:'42'}]);
  assert.deepEqual(enhancementSettings({routing_agents:fields.conversation_settings.routing_agents}).routing_agents,
    [{area:'Bazar',agent_name:'Ana',agent_id:'42'}]);
  assert.deepEqual(enhancementSettings({routing_agents:[]}).routing_agents,[]);
  assert.equal('routing_agents' in enhancementSettings(),false);
  assert.throws(()=>settingsFields({conversation_settings:{routing_agents:[{area:'Bazar'}]}}));
  assert.throws(()=>settingsFields({conversation_settings:{routing_agents:'Ana'}}));
  assert.throws(()=>enhancementSettings({routing_agents:[{area:'Bazar',agent_name:'Ana',extra:1}]}));
  // End to end in the shared reply path (multiempresa: directory comes
  // from this bot's own config; another bot without it names nobody).
  const db={tenantRules:async()=>[],runtimeReserve:async()=>true,tenantKnowledge:async()=>''};
  const studio={view:()=>({enabled:true,hasKey:true}),replyFor:async()=>'Eso corresponde al sector de Bazar.'};
  const withAgent=await tenantTextReply({db,id:'7',cfg:{prompt:'x',conversation_settings:{routing_agents:[{area:'Bazar',agent_name:'Ana',agent_id:'42'}]}},body:'precio?',studio});
  assert.match(withAgent.answer,/Te derivo con Ana, de Bazar, que continúa tu atención\./);
  assert.deepEqual(withAgent.routing,{area:'Bazar',confidence:0.95,agent_name:'Ana',agent_id:'42'});
  const without=await tenantTextReply({db,id:'8',cfg:{prompt:'x',conversation_settings:{}},body:'precio?',studio});
  assert.doesNotMatch(without.answer,/Ana/);
  assert.deepEqual(without.routing,{area:'Bazar',confidence:0.95});
});

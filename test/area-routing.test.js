import test from 'node:test';import assert from 'node:assert/strict';
import {detectAreaRouting,ensureAreaTransferReply,AREA_TRANSFER_INSTRUCTION} from '../src/area-routing.js';
import {normalizeWebhookMessage} from '../src/messaging-webhook.js';
import {tenantPrompt} from '../src/tenant-identity.js';
test('TV routes to Electrónicos and reply confirms transfer without denial',()=>{
  const routing=detectAreaRouting('Quiero consultar por una TV',['Electrónicos']);
  assert.deepEqual(routing,{area:'Electrónicos',confidence:0.92});
  const answer=ensureAreaTransferReply('Claro, una TV corresponde al sector de Electrónicos. En esta conversación no tengo habilitada la transferencia automática al equipo.',routing,['Electrónicos']);
  assert.match(answer,/Te derivo al sector de Electrónicos/);
  assert.doesNotMatch(answer,/no tengo habilitada la transferencia/i);
  assert.deepEqual(normalizeWebhookMessage('message.received',{body:'una TV',routing}).routing,routing);
  assert.match(tenantPrompt({prompt:'x'}),/sí puede transferir y asignar/);
  assert.match(AREA_TRANSFER_INSTRUCTION,/Nunca digas que no tienes habilitada/);
});

test('all default sectors carry a percentage >=65 for assignment', async () => {
  const {detectAreaRouting} = await import('../src/area-routing.js');
  assert.deepEqual(detectAreaRouting('quiero el precio para comprar',['Ventas']), {area:'Ventas',confidence:0.86});
  assert.deepEqual(detectAreaRouting('no funciona, tengo un error',['Soporte']), {area:'Soporte',confidence:0.86});
  assert.deepEqual(detectAreaRouting('quiero pagar la factura',['Cobranzas']), {area:'Cobranzas',confidence:0.86});
  assert.equal(detectAreaRouting('hola buenas',['Ventas','Soporte','Cobranzas']), null);
  // Keyword area the user never created for this company: no routing,
  // no invalid hint is emitted (precio with no Ventas active, TV with
  // no Electrónicos active). An independent generic signal for an
  // ACTIVE area still applies (precio -> Ventas when Ventas is active).
  assert.equal(detectAreaRouting('quiero el precio para comprar',['Bazar']), null);
  assert.equal(detectAreaRouting('quiero una TV',['Bazar','Ventas']), null);
  assert.deepEqual(detectAreaRouting('quiero una TV, ¿precio?',['Bazar','Ventas']), {area:'Ventas',confidence:0.86});
});

test('sector named by the bot wins over generic incoming keyword area', async () => {
  const {resolveReplyRouting,detectNamedAreaRouting,ensureAreaTransferReply} = await import('../src/area-routing.js');
  // Real case: incoming says precio/comprar (generic Ventas 0.86) but the
  // bot names the true area, Bazar. Routing must carry Bazar, >=65%.
  const incoming='quiero el precio para comprar';
  const areas=['Bazar','Electrónicos','Atención al Cliente','Perfumería','Indumentaria','Ropa de Niños','Ventas','Soporte'];
  assert.deepEqual(resolveReplyRouting('Eso corresponde al sector de Bazar, te derivo con el responsable.',incoming,null,areas),
    {area:'Bazar',confidence:0.95});
  // Lowercase naming and trailing clause are not swallowed into the name.
  assert.deepEqual(resolveReplyRouting('Te derivo al sector de bazar para que continúe tu atención.',incoming,null,areas),
    {area:'Bazar',confidence:0.95});
  // Any area the bot names, not a fixed list.
  assert.deepEqual(resolveReplyRouting('Claro, eso lo ve el área de Electrónicos.',incoming,null,areas),
    {area:'Electrónicos',confidence:0.95});
  assert.deepEqual(resolveReplyRouting('Te paso con Atención al Cliente para ayudarte.','no funciona, tengo un error',null,areas),
    {area:'Atención al Cliente',confidence:0.95});
  assert.deepEqual(resolveReplyRouting('Eso es del sector: Perfumería.',incoming,null,areas),
    {area:'Perfumería',confidence:0.95});
  assert.deepEqual(resolveReplyRouting('Te derivo a Indumentaria.',incoming,null,areas),
    {area:'Indumentaria',confidence:0.95});
  assert.deepEqual(resolveReplyRouting('El equipo de Ropa de Niños te atiende enseguida.',incoming,null,areas),
    {area:'Ropa de Niños',confidence:0.95});
  assert.deepEqual(resolveReplyRouting('Vou te passar para o setor de bazar.',incoming,null,areas),
    {area:'Bazar',confidence:0.95});
  // No sector named in the reply: incoming keyword fallback still applies.
  assert.deepEqual(resolveReplyRouting('Claro, te ayudo con eso.',incoming,null,areas),
    {area:'Ventas',confidence:0.86});
  assert.equal(resolveReplyRouting('Claro, te ayudo.','hola buenas',null,areas),null);
  assert.equal(detectNamedAreaRouting('Claro, te ayudo con eso.'),null);
  // The confirmed transfer in the reply text names the same exact area,
  // and the webhook payload carries it for immediate Zarko assignment.
  const routing=resolveReplyRouting('Eso corresponde al sector de Bazar.',incoming,null,areas);
  assert.match(ensureAreaTransferReply('Eso corresponde al sector de Bazar.',routing,areas),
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
  assert.equal(ensureAreaTransferReply('Eso corresponde al sector de Bazar.',routing,['Bazar','Electrónicos']),
    'Eso corresponde al sector de Bazar. Te derivo con Ana, de Bazar, que continúa tu atención.');
  assert.deepEqual(normalizeWebhookMessage('message.sent',{body:'x',routing}).routing,routing);
  // The named-agent sentence itself still routes to Bazar, never to "Ana".
  assert.deepEqual(detectNamedAreaRouting('Te derivo con Ana, de Bazar, que continúa tu atención.'),
    {area:'Bazar',confidence:0.95});
  // Already named: no duplicate confirmation.
  const named='Te derivo con Ana, de Bazar, que continúa tu atención.';
  assert.equal(ensureAreaTransferReply(named,routing,['Bazar','Electrónicos']),named);
  // Generic confirmation already present is upgraded to the named one.
  assert.equal(ensureAreaTransferReply('Te derivo al sector de Bazar para que continúe tu atención el responsable asignado.',routing,['Bazar','Electrónicos']),named);
  // No agent informed for the area: sector confirmation, no invented name,
  // and a transfer denial is still removed.
  const noAgent=resolveReplyRouting('Eso corresponde al sector de Perfumería. No puedo transferir.','hola',agents,['Bazar','Electrónicos','Perfumería']);
  assert.deepEqual(noAgent,{area:'Perfumería',confidence:0.95});
  const generic=ensureAreaTransferReply('Eso corresponde al sector de Perfumería. No puedo transferir.',noAgent,['Bazar','Electrónicos','Perfumería']);
  assert.match(generic,/Te derivo al sector de Perfumería para que continúe tu atención el responsable asignado\./);
  assert.doesNotMatch(generic,/Ana|no puedo transferir/i);
  assert.deepEqual(normalizeWebhookMessage('message.sent',{body:'x',routing:noAgent}).routing,noAgent);
  // Agent informed for another area is never borrowed; matching is
  // case/accent-insensitive for the informed area itself.
  // The exact area name the CRM created/informed is the one routed.
  assert.deepEqual(resolveReplyRouting('Claro.','quiero una TV',[{area:'electronicos',agent_name:'Luis',agent_id:7}]),
    {area:'electronicos',confidence:0.92,agent_name:'Luis',agent_id:'7'});
  // Generic keyword area with an informed agent: assignment is known, so
  // the reply names the agent; without one it stays silent as before.
  const ventas=resolveReplyRouting('Claro, te ayudo.','quiero el precio',[{area:'Ventas',agent_name:'Marta'}]);
  assert.deepEqual(ventas,{area:'Ventas',confidence:0.86,agent_name:'Marta'});
  assert.match(ensureAreaTransferReply('Claro, te ayudo.',ventas,['Ventas']),/Te derivo con Marta, de Ventas, que continúa tu atención\./);
  assert.equal(ensureAreaTransferReply('Claro, te ayudo.',{area:'Ventas',confidence:0.86},['Ventas']),'Claro, te ayudo.');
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
  assert.doesNotMatch(without.answer,/Ana|Bazar/);
  // No synced list: no area is valid, so no routing hint travels and
  // the customer text is general help with no derivation claim.
  assert.equal(without.routing,null);
  assert.match(without.answer,/Te ayudo con tu consulta/);
  assert.doesNotMatch(without.answer,/derivo|paso|transfiero/i);
});

test('bot naming a sector the user never created (Barão cosméticos): no hint, reply never names it, general help', async () => {
  const {resolveReplyRouting,ensureAreaTransferReply,detectAreaRouting,areaTransferInstruction} = await import('../src/area-routing.js');
  const {tenantTextReply} = await import('../src/tenant-reply.js');
  // Barão-like company: active areas created by the user, no Cosméticos.
  const areas=['Bazar','Electrónicos','Ventas'];
  const reply='Claro, eso corresponde al sector de cosméticos. Te derivo al sector de cosméticos para que continúe tu atención.';
  assert.equal(resolveReplyRouting(reply,'quiero un labial, ¿precio?',null,areas),null); // not created: no hint
  const answer=ensureAreaTransferReply(reply,null,areas);
  assert.doesNotMatch(answer,/cosméticos/i);
  assert.equal(answer,'Te ayudo con tu consulta: contame qué necesitás y lo revisamos.');
  assert.doesNotMatch(answer,/derivo|paso|transfiero/i);
  // Incoming naming/keyword for the missing area does not route either,
  // and a generic keyword area never overrides the invalid named sector.
  assert.equal(detectAreaRouting('quiero el sector de cosméticos',areas),null);
  assert.equal(detectAreaRouting('quiero un labial',areas),null);
  assert.equal(resolveReplyRouting('Te paso con Cosméticos.','quiero el precio para comprar',null,areas),null);
  // End to end: the AI answer naming cosméticos is scrubbed before sending.
  const db={tenantRules:async()=>[],runtimeReserve:async()=>true,tenantKnowledge:async()=>''};
  const studio={view:()=>({enabled:true,hasKey:true}),replyFor:async()=>reply};
  const out=await tenantTextReply({db,id:'4',cfg:{prompt:'x',conversation_settings:{routing_areas:areas}},body:'quiero un labial',studio});
  assert.equal(out.routing,null); // no invalid hint emitted
  assert.doesNotMatch(out.answer,/cosméticos/i);
  assert.match(out.answer,/Te ayudo con tu consulta/);
  assert.doesNotMatch(out.answer,/derivo|paso|transfiero/i);
  // Prompt contract lists only the exact active areas.
  const instruction=areaTransferInstruction(areas);
  assert.match(instruction,/únicas áreas activas de esta empresa son: Bazar, Electrónicos, Ventas/);
  assert.match(instruction,/nunca inventes ni nombres como destino un sector/);
  assert.match(instruction,/te paso a/);
  assert.match(instruction,/categoría de producto no es un área/);
  assert.match(instruction,/no confirmes ninguna derivación: ayuda en general/);
  assert.doesNotMatch(instruction,/Electrónicos, Ventas, Cosméticos/);
  assert.match(tenantPrompt({prompt:'x',conversation_settings:{routing_areas:areas}}),/únicas áreas activas/);
  assert.match(areaTransferInstruction([]),/no tiene áreas activas cargadas: no nombres ningún sector/);
});

test('active created area routes with exact CRM spelling; absent/inactive area never routes or is named', async () => {
  const {resolveReplyRouting,ensureAreaTransferReply,sanitizeRoutingAreas,sanitizeRoutingAgents,activeRoutingAreas} = await import('../src/area-routing.js');
  // Created + active (bot writes it lowercase/unaccented): canonical name.
  assert.deepEqual(resolveReplyRouting('Eso es del sector de electronicos.','hola',null,['Bazar','Electrónicos']),
    {area:'Electrónicos',confidence:0.95});
  assert.match(ensureAreaTransferReply('Eso es del sector de electronicos.',{area:'Electrónicos',confidence:0.95},['Electrónicos']),
    /Te derivo al sector de Electrónicos/);
  // Inactive in the synced list: dropped on sanitize, never routed/named.
  assert.deepEqual(sanitizeRoutingAreas(['Bazar',{area:'Cosméticos',active:false},{name:'Ventas',enabled:true}]),['Bazar','Ventas']);
  assert.equal(resolveReplyRouting('Te derivo al sector de cosméticos.','hola',null,sanitizeRoutingAreas([{area:'Cosméticos',active:false}])),null);
  assert.deepEqual(activeRoutingAreas({routing_areas:['Bazar',{area:'Cosméticos',active:false}]}),['Bazar']);
  // routing_agents deactivation also removes the area (and its agent).
  assert.deepEqual(sanitizeRoutingAgents([{area:'Bazar',agent_name:'Ana'},{area:'Cosméticos',active:false}]),[{area:'Bazar',agent_name:'Ana'}]);
  assert.equal(resolveReplyRouting('Te derivo al sector de cosméticos.','hola',[{area:'Cosméticos',agent_name:'Luis',active:false}]),null); // no agent/area invented
  // Absent from the synced list / no list loaded (stale sync): no hint
  // travels; routing resumes only when the CRM re-syncs active areas.
  assert.equal(resolveReplyRouting('Te derivo al sector de Bazar.','hola',null,['Ventas']),null);
  assert.equal(resolveReplyRouting('Te derivo al sector de Bazar.','hola'),null);
  assert.equal(resolveReplyRouting('Claro.','quiero una TV',null,[]),null);
  assert.deepEqual(resolveReplyRouting('Claro.','quiero bazar',null,['Bazar']),{area:'Bazar',confidence:0.9});
  // Explicit empty routing_areas is authoritative even if agents remain.
  assert.deepEqual(activeRoutingAreas({routing_areas:[],routing_agents:[{area:'Bazar',agent_name:'Ana'}]}),[]);
  assert.deepEqual(activeRoutingAreas({routing_agents:[{area:'Bazar',agent_name:'Ana'}]}),['Bazar']);
});

test('CRM syncs routing_areas per bot via settings; malformed list is rejected', async () => {
  const {settingsFields} = await import('../src/management-api-validation.js');
  const {enhancementSettings} = await import('../src/conversation-enhancements.js');
  const fields=settingsFields({conversation_settings:{routing_areas:[' Bazar ',{area:'Electrónicos',active:true},{area:'Cosméticos',active:false}]}});
  assert.deepEqual(fields.conversation_settings.routing_areas,['Bazar','Electrónicos']);
  assert.deepEqual(enhancementSettings({routing_areas:fields.conversation_settings.routing_areas}).routing_areas,['Bazar','Electrónicos']);
  // Re-sync without a deleted/deactivated area, or [], removes it.
  assert.deepEqual(enhancementSettings({routing_areas:['Bazar']}).routing_areas,['Bazar']);
  assert.deepEqual(enhancementSettings({routing_areas:[]}).routing_areas,[]);
  assert.equal('routing_areas' in enhancementSettings(),false);
  assert.throws(()=>settingsFields({conversation_settings:{routing_areas:'Bazar'}}));
  assert.throws(()=>settingsFields({conversation_settings:{routing_areas:[{area:'Bazar',extra:1}]}}));
  assert.throws(()=>enhancementSettings({routing_areas:[{active:true}]}));
  assert.throws(()=>enhancementSettings({routing_areas:[42]}));
});

test('active areas of two companies/bots never mix', async () => {
  const {tenantTextReply} = await import('../src/tenant-reply.js');
  const db={tenantRules:async()=>[],runtimeReserve:async()=>true,tenantKnowledge:async()=>''};
  const studio={view:()=>({enabled:true,hasKey:true}),replyFor:async()=>'Eso corresponde al sector de Cosméticos.'};
  // Company A never created Cosméticos; company B did.
  const a=await tenantTextReply({db,id:'10',cfg:{prompt:'x',conversation_settings:{routing_areas:['Bazar','Ventas']}},body:'labial?',studio});
  assert.equal(a.routing,null); // no invalid hint for company A
  assert.doesNotMatch(a.answer,/Cosméticos/);
  assert.match(a.answer,/Te ayudo con tu consulta/);
  const b=await tenantTextReply({db,id:'11',cfg:{prompt:'x',conversation_settings:{routing_areas:['Cosméticos'],routing_agents:[{area:'Cosméticos',agent_name:'Luis'}]}},body:'labial?',studio});
  assert.deepEqual(b.routing,{area:'Cosméticos',confidence:0.95,agent_name:'Luis'});
  assert.match(b.answer,/Te derivo con Luis, de Cosméticos, que continúa tu atención\./);
});

test('explicit customer transfer request es/pt routes to the named valid area, beating generic keywords', async () => {
  const {detectAreaRouting,detectCustomerTransferRequest,resolveReplyRouting,ensureAreaTransferReply} = await import('../src/area-routing.js');
  const areas=['Bazar','Electrónicos','Ventas','Perfumería'];
  for(const text of [
    'quiero que me transfieran a Bazar',
    'transferime a bazar por favor',
    'pasame a Bazar, quiero el precio',
    'derivame al sector de bazar',
    'quiero hablar con Bazar',
    'me transfiram para o bazar',
    'me passa para o bazar por favor',
    'quero falar com o bazar',
    'podem me transferir para o setor de bazar',
    'quero ser transferido para o bazar',
  ])assert.deepEqual(detectAreaRouting(text,areas),{area:'Bazar',confidence:0.95},text);
  // Exact CRM spelling for a multiword area; a known sector that is not
  // active for this company never routes (no hint), even explicitly.
  assert.deepEqual(detectAreaRouting('quiero hablar con atencion al cliente',['Atención al Cliente','Ventas']),
    {area:'Atención al Cliente',confidence:0.95});
  assert.equal(detectAreaRouting('necesito hablar con soporte',areas),null);
  assert.deepEqual(detectAreaRouting('necesito hablar con soporte',[...areas,'Soporte']),{area:'Soporte',confidence:0.95});
  assert.equal(detectAreaRouting('pasame a Bazar',[]),null); // empty list: nothing is valid
  // Not transfer requests: objects/money never become area hints.
  assert.deepEqual(detectAreaRouting('pasame el precio',areas),{area:'Ventas',confidence:0.86});
  assert.equal(detectCustomerTransferRequest('quiero transferir dinero a otra cuenta',areas),null);
  assert.equal(detectAreaRouting('quiero transferir dinero a otra cuenta',areas),null);
  // The customer's explicit area wins over a sector the bot named, and
  // the reply names the CRM-informed agent+area only.
  const agents=[{area:'Bazar',agent_name:'Ana',agent_id:'42'}];
  const routing=resolveReplyRouting('Te derivo al sector de Ventas.','quiero que me transfieran a Bazar',agents,areas);
  assert.deepEqual(routing,{area:'Bazar',confidence:0.95,agent_name:'Ana',agent_id:'42'});
  assert.equal(ensureAreaTransferReply('Te derivo al sector de Ventas.',routing,areas),
    'Te derivo con Ana, de Bazar, que continúa tu atención.');
  // No agent informed for that area: sector confirmation, no invented name.
  const noAgent=resolveReplyRouting('Claro.','pasame a Bazar',[{area:'Ventas',agent_name:'Marta'}],areas);
  assert.deepEqual(noAgent,{area:'Bazar',confidence:0.95});
  assert.match(ensureAreaTransferReply('Claro.',noAgent,areas),/Te derivo al sector de Bazar/);
  assert.doesNotMatch(ensureAreaTransferReply('Claro.',noAgent,areas),/Marta/);
});

test('human request es/pt emits routing:{human:true,confidence:0.95} with no area, in received and sent payloads', async () => {
  const {detectAreaRouting,resolveReplyRouting,ensureAreaTransferReply} = await import('../src/area-routing.js');
  const areas=['Bazar','Electrónicos','Ventas'];
  for(const text of [
    'quiero hablar con una persona',
    'quiero hablar con un humano',
    'necesito hablar con un asesor',
    'pasame con una persona',
    'quiero hablar con Ana',
    'que me atienda una persona',
    'no quiero hablar con un bot',
    'quero falar com uma pessoa',
    'quero falar com um atendente',
    'não quero falar com robô',
  ])assert.deepEqual(detectAreaRouting(text,areas),{human:true,confidence:0.95},text);
  // Webhook boundary preserves the human signal (and drops junk routing).
  assert.deepEqual(normalizeWebhookMessage('message.received',{body:'quiero hablar con una persona',routing:{human:true,confidence:0.95}}).routing,
    {human:true,confidence:0.95});
  assert.deepEqual(normalizeWebhookMessage('message.sent',{body:'x',routing:{human:true,confidence:0.95}}).routing,
    {human:true,confidence:0.95});
  assert.equal(normalizeWebhookMessage('message.sent',{body:'x',routing:{human:'yes'}}).routing,undefined);
  assert.equal(normalizeWebhookMessage('message.sent',{body:'x',routing:null}).routing,null);
  // Bot reply carries the same signal and confirms a person/team
  // continues, without naming a sector or an uninformed agent — even
  // when the bot named an invented sector (Barão cosméticos).
  const routing=resolveReplyRouting('Te derivo al sector de cosméticos.','quiero hablar con una persona',null,areas);
  assert.deepEqual(routing,{human:true,confidence:0.95});
  const answer=ensureAreaTransferReply('Te derivo al sector de cosméticos.',routing,areas);
  assert.equal(answer,'Te derivo con nuestro equipo para que continúe tu atención.');
  assert.doesNotMatch(answer,/cosméticos/i);
  // An explicit area in the same breath is more specific than human.
  assert.deepEqual(detectAreaRouting('quiero hablar con Bazar, una persona de ahí',areas),{area:'Bazar',confidence:0.95});
});

test('valid area named directly and product of another active area beat generic Ventas; synced keywords route', async () => {
  const {detectAreaRouting,resolveReplyRouting,sanitizeRoutingAreas,sanitizeRoutingAgents} = await import('../src/area-routing.js');
  const areas=['Bazar','Electrónicos','Ventas','Perfumería'];
  // Area válida nombrada gana sobre precio -> Ventas.
  assert.deepEqual(detectAreaRouting('quiero el precio en Bazar',areas),{area:'Bazar',confidence:0.9});
  // Producto de otra área activa, sin que la IA nombre el sector.
  assert.deepEqual(detectAreaRouting('quiero el precio de una olla',areas),{area:'Bazar',confidence:0.88});
  assert.deepEqual(resolveReplyRouting('Claro, te confirmo el stock.','quiero una olla grande',null,areas),
    {area:'Bazar',confidence:0.88});
  assert.deepEqual(detectAreaRouting('quanto custa uma panela?',['Bazar','Vendas']),{area:'Bazar',confidence:0.88});
  // Equivalent created area wins with its exact spelling (pt variants).
  assert.deepEqual(detectAreaRouting('quiero un labial, ¿precio?',areas),{area:'Perfumería',confidence:0.88});
  assert.deepEqual(detectAreaRouting('quanto custa uma televisão?',['Bazar','Eletrônicos','Vendas']),
    {area:'Eletrônicos',confidence:0.92});
  assert.deepEqual(detectAreaRouting('quiero una remera',['Indumentaria','Ventas']),{area:'Indumentaria',confidence:0.88});
  // Keywords sincronizadas por el CRM (routing_areas / routing_agents).
  assert.deepEqual(sanitizeRoutingAreas([{area:'Bazar',keywords:['yerba mate']},'Ventas']),
    [{area:'Bazar',keywords:['yerba mate']},'Ventas']);
  assert.deepEqual(sanitizeRoutingAgents([{area:'Bazar',agent_name:'Ana',keywords:['olla']}]),
    [{area:'Bazar',agent_name:'Ana',keywords:['olla']}]);
  assert.throws(()=>sanitizeRoutingAreas([{area:'Bazar',keywords:'yerba'}]));
  assert.throws(()=>sanitizeRoutingAgents([{area:'Bazar',agent_name:'Ana',keywords:[42]}]));
  assert.deepEqual(detectAreaRouting('¿tienen yerba mate? precio',
    {routing_areas:[{area:'Bazar',keywords:['yerba mate']},'Ventas']}),{area:'Bazar',confidence:0.9});
  assert.deepEqual(detectAreaRouting('¿tienen olla?',null,[{area:'Bazar',agent_name:'Ana',keywords:['olla']}]),
    {area:'Bazar',confidence:0.9});
  // Synced keyword for an area outside the valid list never routes there.
  assert.deepEqual(detectAreaRouting('¿tienen yerba mate?',
    {routing_areas:['Ventas'],routing_agents:[{area:'Bazar',agent_name:'Ana',keywords:['yerba mate']}]}),null);
});

test('explicit request to a nonexistent area (Barão cosméticos): no hint, never named to the customer', async () => {
  const {detectAreaRouting,resolveReplyRouting,ensureAreaTransferReply} = await import('../src/area-routing.js');
  const areas=['Bazar','Electrónicos','Ventas']; // no Cosméticos created
  assert.equal(detectAreaRouting('quiero que me transfieran a Cosméticos',areas),null);
  assert.equal(detectAreaRouting('me transfiram para cosméticos',areas),null);
  // Generic precio keyword does not silently take over the explicit
  // request to the nonexistent sector.
  assert.equal(detectAreaRouting('quiero que me transfieran a Cosméticos, precio',areas),null);
  const routing=resolveReplyRouting('Te paso a Cosméticos.','quiero que me transfieran a Cosméticos',null,areas);
  assert.equal(routing,null);
  const answer=ensureAreaTransferReply('Te paso a Cosméticos.',routing,areas);
  assert.doesNotMatch(answer,/cosméticos/i);
  assert.match(answer,/Te ayudo con tu consulta/);
  assert.doesNotMatch(answer,/derivo|paso|transfiero/i);
  // With Cosméticos active in the list, the same request does route.
  assert.deepEqual(detectAreaRouting('quiero que me transfieran a Cosméticos',[...areas,'Cosméticos']),
    {area:'Cosméticos',confidence:0.95});
});

test('reactivated AI can transfer to the same or another valid area (pending explicit/human request)', async () => {
  const {tenantTextReply} = await import('../src/tenant-reply.js');
  const db={tenantRules:async()=>[],runtimeReserve:async()=>true,tenantKnowledge:async()=>''};
  const studio={view:()=>({enabled:true,hasKey:true}),replyFor:async()=>'Claro, sigo con tu consulta.'};
  const cfg={prompt:'x',conversation_settings:{routing_areas:['Bazar','Electrónicos','Ventas'],
    routing_agents:[{area:'Bazar',agent_name:'Ana',agent_id:'42'}]}};
  // Pending message after reactivation asks for another area.
  const other=await tenantTextReply({db,id:'7',cfg,body:'quiero que me transfieran a Bazar',studio});
  assert.deepEqual(other.routing,{area:'Bazar',confidence:0.95,agent_name:'Ana',agent_id:'42'});
  assert.match(other.answer,/Te derivo con Ana, de Bazar, que continúa tu atención\./);
  // Pending message asks for a person: human signal, generic confirmation.
  const human=await tenantTextReply({db,id:'7',cfg,body:'quiero hablar con una persona',studio});
  assert.deepEqual(human.routing,{human:true,confidence:0.95});
  assert.match(human.answer,/Te derivo con nuestro equipo/);
  assert.doesNotMatch(human.answer,/Ana|Bazar/);
});

test('invalid-area transfer phrasings es/pt are scrubbed to general help; valid Bazar/Electrónicos/Cosméticos still route', async () => {
  const {detectAreaRouting,resolveReplyRouting,ensureAreaTransferReply,areaTransferInstruction,GENERAL_HELP_REPLY} = await import('../src/area-routing.js');
  const {tenantTextReply} = await import('../src/tenant-reply.js');
  // Barão: user-created active areas, Cosméticos was never created.
  const areas=['Bazar','Electrónicos','Ventas'];
  for(const reply of [
    'Te voy a pasar al área de Cosméticos.',
    'Voy a pasarte a Cosméticos para que te ayuden.',
    'Te paso a Cosméticos.',
    'Te pasaré con Cosméticos.',
    'Voy a derivarte a Cosméticos.',
    'Te transfiero a Cosméticos.',
    'Un momento, te comunico con Cosméticos.',
    'Te dejo con Cosméticos, ya te atienden.',
    'Eso lo ve Cosméticos, ya te derivo.',
    'Cosméticos te va a atender enseguida.',
    'Paso tu consulta a Cosméticos.',
    'Serás transferido a Cosméticos.',
    'Vou te passar para Cosméticos.',
    'Vou transferir você para Cosméticos.',
    'Te encaminho para Cosméticos.',
    'Claro, te ayudo con el labial. Te paso con cosméticos.',
  ]){
    const routing=resolveReplyRouting(reply,'quiero un labial',null,areas);
    assert.equal(routing,null,reply);
    const answer=ensureAreaTransferReply(reply,routing,areas);
    assert.doesNotMatch(answer,/cosméticos/i,reply);
    assert.doesNotMatch(answer,/derivo|paso|pasarte|transfiero|transferido|encaminho/i,reply);
    assert.match(answer,/Te ayudo con tu consulta/,reply);
  }
  // A legacy/invalid routing passed in at any confidence is dropped
  // the same way; helpful text without a transfer claim is kept, and a
  // bare product mention is not a transfer claim.
  assert.equal(ensureAreaTransferReply('Te paso a Cosméticos.',{area:'Cosméticos',confidence:0.88},areas),GENERAL_HELP_REPLY);
  assert.equal(ensureAreaTransferReply('Tenemos cosméticos en oferta.',null,areas),'Tenemos cosméticos en oferta.');
  assert.equal(ensureAreaTransferReply('Te paso el precio del labial: 100.',null,areas),'Te paso el precio del labial: 100.');
  // Customer asks for cosméticos and no active area covers it: no
  // invented sector. Precio alone still signals active Ventas.
  assert.equal(detectAreaRouting('quiero cosméticos',areas),null);
  assert.equal(detectAreaRouting('¿tienen labial?',areas),null);
  assert.deepEqual(detectAreaRouting('¿precio del labial?',areas),{area:'Ventas',confidence:0.86});
  // Bazar / Electrónicos keep routing exactly as before.
  assert.deepEqual(detectAreaRouting('quiero una olla',areas),{area:'Bazar',confidence:0.88});
  assert.deepEqual(detectAreaRouting('quiero una TV',areas),{area:'Electrónicos',confidence:0.92});
  assert.deepEqual(resolveReplyRouting('Te paso a Bazar.','quiero una olla',null,areas),{area:'Bazar',confidence:0.95});
  assert.equal(ensureAreaTransferReply('Te paso a Bazar.',{area:'Bazar',confidence:0.95},areas),'Te paso a Bazar.');
  // With Cosméticos active, the same product/transfer does derive.
  const withCos=[...areas,'Cosméticos'];
  assert.deepEqual(detectAreaRouting('quiero un labial',withCos),{area:'Cosméticos',confidence:0.88});
  const cosRouting=resolveReplyRouting('Te paso a Cosméticos.','quiero un labial',null,withCos);
  assert.deepEqual(cosRouting,{area:'Cosméticos',confidence:0.95});
  assert.match(ensureAreaTransferReply('Te paso a Cosméticos.',cosRouting,withCos),/Cosméticos/);
  // Prompt receives only the valid areas and forbids inventing one.
  const instruction=areaTransferInstruction(areas);
  assert.match(instruction,/únicas áreas activas de esta empresa son: Bazar, Electrónicos, Ventas\./);
  assert.match(instruction,/Solo puedes derivar, pasar o transferir a una de esas áreas exactas/);
  assert.match(instruction,/no inventes ese sector/);
  // End to end: AI answer claiming the invalid transfer is sanitized
  // before sending and emits no routing.
  const db={tenantRules:async()=>[],runtimeReserve:async()=>true,tenantKnowledge:async()=>''};
  const studio={view:()=>({enabled:true,hasKey:true}),replyFor:async()=>'Claro. Te paso a Cosméticos para que te ayuden.'};
  const out=await tenantTextReply({db,id:'4',cfg:{prompt:'x',conversation_settings:{routing_areas:areas}},body:'quiero un labial',studio});
  assert.equal(out.routing,null);
  assert.doesNotMatch(out.answer,/cosméticos/i);
  assert.doesNotMatch(out.answer,/derivo|paso|transfiero/i);
  assert.match(out.answer,/Te ayudo con tu consulta/);
});

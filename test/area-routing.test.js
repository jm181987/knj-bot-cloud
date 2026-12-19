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

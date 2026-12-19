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

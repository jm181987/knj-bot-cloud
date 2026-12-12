import {tenantPrompt} from './tenant-identity.js';
import {aiInput,matchRule} from './tenant-workspace.js';
export async function tenantTextReply({db,id,cfg,body,history=[],studio,kind='text'}){const rule=matchRule(await db.tenantRules(id),body);if(!rule&&(!studio?.view().enabled||!studio.view().hasKey))return {status:'gateway_disabled'};if(!await db.runtimeReserve(id))return {status:'quota'};return {status:'generated',source:rule?'rule':'ai',answer:rule||await studio.replyFor(tenantPrompt(cfg),aiInput(await db.tenantKnowledge(id),body,history),id,kind)}}

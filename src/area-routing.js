// Deterministic sector signal shared with Zarko CRM. The bot platform can
// transfer/assign chats by area; this signal is what Zarko consumes as
// routing:{area,confidence} to assign the responsible agent.
//
// Agent-name contract (optional, informed by the CRM, never invented):
// the CRM tells each bot instance who is responsible per area through
// conversation_settings.routing_agents = [{area,agent_name,agent_id?}]
// (per bot/company, so multiempresa). When a reply routes to an area with
// an informed agent, routing carries agent_name/agent_id back to the CRM
// and the customer-facing reply names that real agent and area, e.g.
// "Te derivo con Ana, de Bazar, que continúa tu atención." When no agent
// was informed for the area, routing keeps only {area,confidence} and the
// reply confirms the transfer to the sector/responsible without a name.
//
// Precedence rule: the sector the bot NAMES in its own reply always wins
// over a generic keyword area (precio -> Ventas), so the keyword fallback
// never overrides the real area the bot stated.
//
// Active-areas rule (never invent an area): the bot may only transfer to
// an area the user created and left active for THIS company/bot. The CRM
// syncs that list per bot through
// conversation_settings.routing_areas = ["Bazar",{area:"Electrónicos"}]
// (entries may carry active:false/enabled:false; deactivating or deleting
// an area in the CRM and re-syncing removes it here). When routing_areas
// was never synced, the areas informed in routing_agents are the valid
// list. With no list loaded at all, no area is valid: no routing is
// emitted and the reply never names a sector (generic team transfer or a
// clarifying question instead). A detected sector that is not in the
// active list (e.g. the bot naming "cosméticos" for a company that never
// created that area) produces no routing to it and is scrubbed from the
// customer-facing reply.
const SECTORS=[
  {area:'Electrónicos',confidence:0.92,keywords:['tv','televisor','televisores','smart tv','smarttv','tvs','tele','televisao','televisão','electronicos','electrónicos','eletronicos','eletrônicos','geladeira','fogao','fogão','celular','celulares','notebook','computadora','auriculares','parlante','parlantes','consola','playstation','xbox']},
  {area:'Ventas',confidence:0.86,keywords:['precio','precios','comprar','compra','cotizacion','cotización','presupuesto','catalogo','catálogo','quiero contratar','preco','preço','orcamento','orçamento','price','buy','quote','catalog']},
  {area:'Soporte',confidence:0.86,keywords:['soporte','no funciona','error','problema','ayuda tecnica','ayuda técnica','suporte','nao funciona','não funciona','problema tecnico','problema técnico','support','not working','broken']},
  {area:'Cobranzas',confidence:0.86,keywords:['factura','pago','pagar','deuda','cobranza','vencimiento','fatura','pagamento','cobranca','cobrança','boleto','invoice','payment','billing','overdue']},
];
const normalize=value=>String(value||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();

// Words that end a sector name: the bot keeps talking after naming the
// area ("sector de Bazar para que continúe...", "sector de bazar te
// atenderá..."), so capture must stop instead of swallowing the clause.
const STOP=new Set(('para que y e o u con en por donde cuando si te tu tus su sus es esta estan sera le les lo '+
  'un una unos unas a ante bajo desde entre hacia hasta segun sin sobre tras durante mediante como mas muy ya '+
  'tambien ahora luego despues antes aqui ahi alli esto eso este estos estas ese esa esos esas aquel aquella '+
  'atiende atendera atenderan contactara contactaran ayuda ayudara responde respondera encarga encargara '+
  'sigue continua continuara tiene tienen puede pueden va van quiero quiere quieren debe deben hace hacen '+
  'sector area departamento seccion rubro equipo responsable encargado encargada').split(' '));
const CONNECTORS=new Set(['de','del','al']);
const ARTICLES=new Set(['el','la','los','las']);
// Markers after which the next words are the sector the bot is naming:
// "sector de Bazar", "área: Perfumería", "equipo de Indumentaria",
// "te derivo a Bazar", "te paso con Hogar".
const MARKERS=[
  /(?:sector|setor|área|area|departamento|sección|seccion|rubro)\s*(?::\s*|de\s+|del\s+|do\s+|da\s+|\s+)/gi,
  /(?:equipo|responsable|encargado|encargada)\s+de\s+/gi,
  /(?:derivo|transfiero|transfiro|redirijo|asigno|encaminho|derivar|transferir|redirigir|asignar)\b[^.!?\n]{0,40}?\b(?:a|al|con|para|pro|pra)\s+(?:el\s+|la\s+|los\s+|las\s+|o\s+|os\s+|as\s+)?/gi,
  /(?:paso|pasar)\s+con\s+(?:el\s+|la\s+|los\s+|las\s+)?/gi,
];
const titleWord=word=>{
  if(word===word.toLowerCase())return word[0].toUpperCase()+word.slice(1);
  if(word.length>3&&word===word.toUpperCase())return word[0]+word.slice(1).toLowerCase();
  return word;
};
// Capture a sector name (1-4 significant words, connectors de/del/al and
// articles allowed inside, e.g. "Atención al Cliente", "Ropa de Niños")
// starting at `rest`. Returns the exact name the bot wrote, title-cased
// when it wrote it in lowercase ("bazar" -> "Bazar"), or null.
function captureAreaName(rest){
  const tokens=[...String(rest).matchAll(/[\p{L}][\p{L}\p{M}'-]*/gu)];
  const words=[];let significant=0,prevEnd=0;
  for(let i=0;i<tokens.length&&words.length<7;i++){
    const token=tokens[i],word=token[0],norm=normalize(word);
    const gap=String(rest).slice(prevEnd,token.index);
    if(words.length&&/[.!?,;:\n]/.test(gap))break;
    prevEnd=token.index+word.length;
    if(!significant&&ARTICLES.has(norm))continue; // "sector de la Cocina"
    if(CONNECTORS.has(norm)||(significant&&ARTICLES.has(norm))){
      // Connector only counts inside the name, followed by a real word:
      // "Atención al Cliente" yes, "Ventas de lunes a viernes" no (de+stop).
      const next=tokens[i+1];
      if(!significant||significant>=4||!next||STOP.has(normalize(next[0]))||CONNECTORS.has(normalize(next[0])))break;
      words.push(norm);continue;
    }
    if(STOP.has(norm)||significant>=4)break;
    words.push(titleWord(word));significant++;
  }
  // Drop a dangling connector/article if capture stopped right after one.
  while(words.length&&(CONNECTORS.has(words[words.length-1])||ARTICLES.has(words[words.length-1])))words.pop();
  return significant?words.join(' '):null;
}
// Sector explicitly named in a text (the bot reply, or an incoming message
// saying "quiero el sector de Bazar"). Confidence 0.95: a named sector is
// a statement, not a keyword guess, and clears Zarko's >=65% assignment.
export function detectNamedAreaRouting(text){
  const raw=String(text||'');
  // "Te derivo con Ana, de Bazar, que continúa tu atención": Ana is the
  // agent, Bazar is the area. This named-agent form must win over the
  // generic "derivo ... con <area>" marker, which would capture "Ana".
  const agentForm=raw.match(/(?:derivo|transfiero|asigno|paso|transfiro|encaminho)\b[^.!?\n]{0,30}?\bcon\s+[\p{L}][^,.!?\n]{0,60}?,\s*de\s+/iu);
  if(agentForm){
    const area=captureAreaName(raw.slice(agentForm.index+agentForm[0].length));
    if(area)return {area,confidence:0.95};
  }
  const hits=[];
  for(const marker of MARKERS){
    marker.lastIndex=0;
    for(const match of raw.matchAll(marker))hits.push({index:match.index,end:match.index+match[0].length});
  }
  hits.sort((a,b)=>a.index-b.index);
  for(const hit of hits){
    const area=captureAreaName(raw.slice(hit.end));
    if(area)return {area,confidence:0.95};
  }
  return null;
}
// Area detection gated by the active-areas list of this bot/company
// (`areas`: array of names/{area}, or a settings object carrying
// routing_areas/routing_agents). No list loaded -> null: an area is never
// invented. The returned area is the exact name the CRM created.
export function detectAreaRouting(text,areas){
  const valid=activeRoutingAreas(areas);
  const named=detectNamedAreaRouting(text);
  if(named){
    const match=matchActiveArea(named.area,valid);
    // Hint for the CRM, which is the authority on active user-created
    // areas: when the synced list is empty/stale (areas created in
    // Zarko after the last sync), dropping the signal here silently
    // killed every assignment. The CRM validates and rejects areas
    // that do not exist (cosméticos); the customer text is scrubbed
    // separately by ensureAreaTransferReply.
    return {area:match||named.area,confidence:named.confidence};
  }
  const haystack=' '+normalize(text).replace(/[^a-z0-9]+/g,' ')+' ';
  for(const sector of SECTORS){
    if(!sector.keywords.some(k=>haystack.includes(' '+normalize(k)+' ')))continue;
    const match=matchActiveArea(sector.area,valid);
    return {area:match||sector.area,confidence:sector.confidence};
  }
  // Customer naming a synced active area directly («quiero bazar»).
  for(const area of valid){
    if(haystack.includes(' '+normalize(area)+' '))return {area,confidence:0.9};
  }
  return null;
}
const cleanField=(value,max)=>{
  if(typeof value==='number'&&Number.isSafeInteger(value))value=String(value);
  if(typeof value!=='string')return null;
  const clean=value.replace(/[\u0000-\u001f\u007f]/g,' ').replace(/\s+/g,' ').trim().slice(0,max).trim();
  return clean||null;
};
// Sanitize one CRM-informed agent: {agent_name,agent_id?} (name/id also
// accepted). Returns null when there is no usable real name; an id alone
// never produces a name to say to the customer.
export function sanitizeRoutingAgent(agent){
  if(!agent||typeof agent!=='object'||Array.isArray(agent))return null;
  const agent_name=cleanField(agent.agent_name??agent.name,80);
  if(!agent_name||!/\p{L}/u.test(agent_name))return null;
  const agent_id=cleanField(agent.agent_id??agent.id,64);
  return {agent_name,...(agent_id?{agent_id}:{})};
}
// Validate/normalize the CRM-informed per-area directory stored in
// conversation_settings.routing_agents. Throws on malformed input so the
// settings API rejects it instead of silently storing a broken directory.
export function sanitizeRoutingAgents(value){
  if(!Array.isArray(value)||value.length>50)throw Error('Invalid routing_agents');
  const out=[],seen=new Set();
  for(const entry of value){
    if(!entry||typeof entry!=='object'||Array.isArray(entry)||Object.keys(entry).some(k=>!['area','agent_name','agent_id','active','enabled'].includes(k)))throw Error('Invalid routing_agents');
    if((entry.active!==undefined&&typeof entry.active!=='boolean')||(entry.enabled!==undefined&&typeof entry.enabled!=='boolean'))throw Error('Invalid routing_agents');
    const area=cleanField(entry.area,60);
    if(!area)throw Error('Invalid routing_agents');
    // Deactivated in the CRM: syncing drops it from the directory, so the
    // bot stops routing/naming that area (no agent name required to drop).
    if(entry.active===false||entry.enabled===false)continue;
    const agent=sanitizeRoutingAgent(entry);
    if(!agent||(entry.agent_id!==undefined&&entry.agent_id!==null&&!agent.agent_id))throw Error('Invalid routing_agents');
    const key=normalize(area);
    if(seen.has(key))continue; // one responsible per area: first informed wins
    seen.add(key);out.push({area,...agent});
  }
  return out;
}
// Validate/normalize the CRM-synced active-areas list stored in
// conversation_settings.routing_areas: ["Bazar",{area:"Electrónicos",
// active:true}] (name also accepted). Inactive entries are dropped, so
// deactivating/deleting an area in the CRM removes it from the bot on the
// next sync; [] clears the list (no area routing until re-synced).
// Throws on malformed input so the settings API rejects it.
export function sanitizeRoutingAreas(value){
  if(!Array.isArray(value)||value.length>50)throw Error('Invalid routing_areas');
  const out=[],seen=new Set();
  for(const entry of value){
    let area,active=true;
    if(typeof entry==='string')area=cleanField(entry,60);
    else if(entry&&typeof entry==='object'&&!Array.isArray(entry)){
      if(Object.keys(entry).some(k=>!['area','name','active','enabled'].includes(k)))throw Error('Invalid routing_areas');
      if((entry.active!==undefined&&typeof entry.active!=='boolean')||(entry.enabled!==undefined&&typeof entry.enabled!=='boolean'))throw Error('Invalid routing_areas');
      area=cleanField(entry.area??entry.name,60);
      active=entry.active!==false&&entry.enabled!==false;
    }else throw Error('Invalid routing_areas');
    if(!area||!/\p{L}/u.test(area))throw Error('Invalid routing_areas');
    if(!active)continue;
    const key=normalize(area);
    if(seen.has(key))continue;
    seen.add(key);out.push(area);
  }
  return out;
}
// Lenient runtime parse of a stored/synced areas list: invalid or inactive
// entries are skipped instead of throwing on already-stored data.
function parseAreas(value){
  if(!Array.isArray(value))return [];
  const out=[],seen=new Set();
  for(const entry of value.slice(0,50)){
    let area=null;
    if(typeof entry==='string')area=cleanField(entry,60);
    else if(entry&&typeof entry==='object'&&!Array.isArray(entry)&&entry.active!==false&&entry.enabled!==false)area=cleanField(entry.area??entry.name,60);
    if(!area||!/\p{L}/u.test(area))continue;
    const key=normalize(area);
    if(seen.has(key))continue;
    seen.add(key);out.push(area);
  }
  return out;
}
// The valid (active, user-created) areas for one bot/company. `source` is
// the areas array itself or the bot's conversation_settings: an explicit
// routing_areas list (even []) is authoritative; without it, the areas
// informed in routing_agents (settings or the `agents` argument) are the
// valid list. Nothing loaded -> []: no area may be named or routed to.
// Per-bot settings keep two companies'/bots' lists from ever mixing.
export function activeRoutingAreas(source=null,agents=null){
  if(Array.isArray(source))return parseAreas(source);
  if(source&&typeof source==='object'){
    if(Array.isArray(source.routing_areas))return parseAreas(source.routing_areas);
    if(agents==null&&Array.isArray(source.routing_agents))agents=source.routing_agents;
  }
  if(Array.isArray(agents))return parseAreas(agents.filter(entry=>entry&&typeof entry==='object'&&entry.active!==false&&entry.enabled!==false).map(entry=>entry.area));
  return [];
}
// Exact CRM-created name for an area, or null when it is not in the active
// list. Matching is case/accent-insensitive ("electronicos" matches the
// created "Electrónicos", which is the spelling that gets routed/said).
export function matchActiveArea(area,areas){
  if(!area)return null;
  const wanted=normalize(area);
  return activeRoutingAreas(areas).find(valid=>normalize(valid)===wanted)||null;
}
// Find the informed agent for an area. `agents` is the directory array
// above, a map {area:{agent_name,agent_id}|"Name"}, or a single agent
// object (with optional area, which must then match). Area matching is
// case/accent-insensitive. No match -> null: the name is never invented.
export function findRoutingAgent(agents,area){
  if(!agents||!area)return null;
  const wanted=normalize(area);
  if(Array.isArray(agents)){
    for(const entry of agents){
      if(entry&&typeof entry==='object'&&entry.active!==false&&entry.enabled!==false&&normalize(entry.area)===wanted)return sanitizeRoutingAgent(entry);
    }
    return null;
  }
  if(typeof agents==='object'){
    if(agents.agent_name!==undefined||agents.name!==undefined){
      if(agents.area!==undefined&&normalize(agents.area)!==wanted)return null;
      return sanitizeRoutingAgent(agents);
    }
    for(const [key,value] of Object.entries(agents)){
      if(normalize(key)!==wanted)continue;
      return sanitizeRoutingAgent(typeof value==='string'?{agent_name:value}:value);
    }
  }
  return null;
}
// Attach the CRM-informed agent to a routing signal, when one was
// informed for its area (or already rides on the routing itself).
export function withRoutingAgent(routing,agents=null){
  if(!routing?.area)return routing||null;
  const agent=sanitizeRoutingAgent(routing)||findRoutingAgent(agents,routing.area);
  if(!agent)return {area:routing.area,confidence:routing.confidence};
  return {area:routing.area,confidence:routing.confidence,...agent};
}
// Routing for a bot reply: the sector named in the reply wins over any
// generic keyword area from the incoming message, but only when that area
// is in this bot/company's active list (`areas`; when omitted, the areas
// informed in `agents` are the list). A named sector that was never
// created / is inactive yields NO routing (never a fallback generic area
// the conversation is not about); the reply text is scrubbed by
// ensureAreaTransferReply. No list loaded -> no routing at all.
export function resolveReplyRouting(answer,incomingText,agents=null,areas=undefined){
  const valid=areas===undefined?activeRoutingAreas(null,agents):activeRoutingAreas(areas);
  const named=detectNamedAreaRouting(answer);
  if(named){
    const match=matchActiveArea(named.area,valid);
    // Same hint contract as detectAreaRouting: the CRM validates
    // against its active user-created areas and rejects invented
    // ones; an empty/stale synced list must not kill assignment.
    // Agent name only attaches when the CRM informed one.
    return withRoutingAgent({area:match||named.area,confidence:named.confidence},agents);
  }
  return withRoutingAgent(detectAreaRouting(incomingText,valid),agents);
}
// Customer-facing confirmation when no valid area applies: generic team
// transfer, never naming a sector that does not exist for this company.
export const GENERIC_TEAM_TRANSFER='Te derivo con nuestro equipo para que continúe tu atención.';
// Prompt contract for one bot/company, listing its exact active areas so
// the model only ever names a sector the user created. With no list
// loaded it must not name any sector at all.
export function areaTransferInstruction(areas){
  const valid=activeRoutingAreas(areas);
  const list=valid.length
    ?`Las únicas áreas activas de esta empresa son: ${valid.join(', ')}. Solo puedes derivar a una de esas áreas exactas, con ese nombre exacto; nunca inventes ni nombres un sector o área que no esté en esa lista (por ejemplo, no digas «sector de cosméticos» si cosméticos no está en la lista). Si el tema no corresponde a ninguna de esas áreas, pide una aclaración o confirma la derivación genérica a nuestro equipo sin nombrar ningún sector. Cuando el tema corresponda a un área activa, confirma al cliente la derivación a ese sector para que continúe la atención el responsable asignado.`
    :'Esta empresa no tiene áreas activas cargadas: no nombres ningún sector ni área. Si hace falta derivar, pide una aclaración o confirma la derivación genérica a nuestro equipo sin nombrar ningún sector.';
  return 'La plataforma sí puede transferir y asignar esta conversación automáticamente al sector o área que corresponda en Zarko. Nunca digas que no tienes habilitada la transferencia automática al equipo ni que no puedes derivar. '+list+' Si el sistema te informó el nombre real del agente responsable de ese sector, inclúyelo junto con su área, por ejemplo: «Te derivo con [nombre informado], de [área], que continúa tu atención». Nunca inventes el nombre de un agente: si no te informaron ninguno, deriva al sector o al responsable asignado sin nombre.';
}
export const AREA_TRANSFER_INSTRUCTION=areaTransferInstruction([]);
const escapeRegExp=value=>String(value).replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
const stripTransferDenials=text=>text.replace(/[^.!?\n]*(?:no tengo habilitada la transferencia automática|no tengo habilitada la transferencia automatica|no puedo transferir|no puedo derivar)[^.!?\n]*[.!?]?/gi,'').replace(/\s{2,}/g,' ').trim();
// Final customer-facing text. `areas` is this bot/company's active list
// (omitted = none loaded): any sentence naming a sector outside the list
// as the transfer target is removed and replaced by the generic team
// confirmation, so the customer is never told they are being sent to an
// area that does not exist. A routing whose area is not active is dropped
// the same way.
export function ensureAreaTransferReply(answer,routing,areas){
  let text=String(answer||'').trim();
  const valid=activeRoutingAreas(areas);
  let scrubbed=false;
  if(text){
    const sentences=text.match(/[^.!?\n]+[.!?]?/g)||[];
    const kept=sentences.filter(sentence=>{
      const named=detectNamedAreaRouting(sentence);
      if(named&&!matchActiveArea(named.area,valid)){scrubbed=true;return false}
      return true;
    });
    if(scrubbed)text=kept.join(' ').replace(/\s{2,}/g,' ').trim();
  }
  if(routing?.area&&!matchActiveArea(routing.area,valid))routing=null;
  if(!routing?.area){
    if(!scrubbed)return text;
    text=stripTransferDenials(text);
    return (text?text+' ':'')+GENERIC_TEAM_TRANSFER;
  }
  const agentName=sanitizeRoutingAgent(routing)?.agent_name||null;
  // Only a sector the bot named (0.95), a high-confidence detection, or
  // an assignment whose agent the CRM already informed forces the
  // transfer confirmation into the text; a generic keyword area
  // (Ventas 0.86) without an informed agent still assigns in Zarko via
  // routing, silently (unless an invented sector had to be scrubbed,
  // which is replaced by the generic team confirmation).
  if(Number(routing.confidence)<0.9&&!agentName){
    if(!scrubbed)return text;
    text=stripTransferDenials(text);
    return (text?text+' ':'')+GENERIC_TEAM_TRANSFER;
  }
  text=stripTransferDenials(text);
  const generic=`Te derivo al sector de ${routing.area} para que continúe tu atención el responsable asignado.`;
  const confirmation=agentName?`Te derivo con ${agentName}, de ${routing.area}, que continúa tu atención.`:generic;
  if(agentName&&text.includes(generic))text=text.replace(generic,confirmation);
  const alreadyNamed=agentName&&new RegExp(`(?:derivo|transfiero|asigno|paso)[^.!?]*${escapeRegExp(agentName)}[^.!?]*${escapeRegExp(routing.area)}`,'i').test(text);
  const alreadyGeneric=!agentName&&new RegExp(`(?:derivo|transfiero|asigno)[^.!?]*${escapeRegExp(routing.area)}`,'i').test(text);
  if(!alreadyNamed&&!alreadyGeneric)text=(text?text+' ':'')+confirmation;
  return text;
}

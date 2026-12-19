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
// Precedence rule: the sector the bot NAMES in its own reply always wins,
// whatever area it is (Bazar, Electrónicos, Atención al Cliente, ...).
// Keyword detection on the incoming message is only a fallback for when
// the reply names no sector, so a generic keyword area (precio -> Ventas)
// never overrides the real area the bot stated.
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
export function detectAreaRouting(text){
  const named=detectNamedAreaRouting(text);
  if(named)return named;
  const haystack=' '+normalize(text).replace(/[^a-z0-9]+/g,' ')+' ';
  for(const sector of SECTORS){
    if(sector.keywords.some(k=>haystack.includes(' '+normalize(k)+' ')))return {area:sector.area,confidence:sector.confidence};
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
    if(!entry||typeof entry!=='object'||Array.isArray(entry)||Object.keys(entry).some(k=>!['area','agent_name','agent_id'].includes(k)))throw Error('Invalid routing_agents');
    const area=cleanField(entry.area,60),agent=sanitizeRoutingAgent(entry);
    if(!area||!agent||(entry.agent_id!==undefined&&entry.agent_id!==null&&!agent.agent_id))throw Error('Invalid routing_agents');
    const key=normalize(area);
    if(seen.has(key))continue; // one responsible per area: first informed wins
    seen.add(key);out.push({area,...agent});
  }
  return out;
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
      if(entry&&typeof entry==='object'&&normalize(entry.area)===wanted)return sanitizeRoutingAgent(entry);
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
// generic keyword area from the incoming message. `agents` is the
// optional CRM-informed directory for this bot/company.
export function resolveReplyRouting(answer,incomingText,agents=null){
  return withRoutingAgent(detectNamedAreaRouting(answer)||detectAreaRouting(incomingText),agents);
}
export const AREA_TRANSFER_INSTRUCTION='La plataforma sí puede transferir y asignar esta conversación automáticamente al sector o área que corresponda en Zarko. Nunca digas que no tienes habilitada la transferencia automática al equipo ni que no puedes derivar. Cuando detectes un sector (por ejemplo, una TV corresponde a Electrónicos), confirma al cliente la derivación a ese sector para que continúe la atención el responsable asignado. Si el sistema te informó el nombre real del agente responsable de ese sector, inclúyelo junto con su área, por ejemplo: «Te derivo con [nombre informado], de [área], que continúa tu atención». Nunca inventes el nombre de un agente: si no te informaron ninguno, deriva al sector o al responsable asignado sin nombre.';
const escapeRegExp=value=>String(value).replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
export function ensureAreaTransferReply(answer,routing){
  let text=String(answer||'').trim();
  if(!routing?.area)return text;
  const agentName=sanitizeRoutingAgent(routing)?.agent_name||null;
  // Only a sector the bot named (0.95), a high-confidence detection, or
  // an assignment whose agent the CRM already informed forces the
  // transfer confirmation into the text; a generic keyword area
  // (Ventas 0.86) without an informed agent still assigns in Zarko via
  // routing, silently.
  if(Number(routing.confidence)<0.9&&!agentName)return text;
  text=text.replace(/[^.!?\n]*(?:no tengo habilitada la transferencia automática|no tengo habilitada la transferencia automatica|no puedo transferir|no puedo derivar)[^.!?\n]*[.!?]?/gi,'').replace(/\s{2,}/g,' ').trim();
  const generic=`Te derivo al sector de ${routing.area} para que continúe tu atención el responsable asignado.`;
  const confirmation=agentName?`Te derivo con ${agentName}, de ${routing.area}, que continúa tu atención.`:generic;
  if(agentName&&text.includes(generic))text=text.replace(generic,confirmation);
  const alreadyNamed=agentName&&new RegExp(`(?:derivo|transfiero|asigno|paso)[^.!?]*${escapeRegExp(agentName)}[^.!?]*${escapeRegExp(routing.area)}`,'i').test(text);
  const alreadyGeneric=!agentName&&new RegExp(`(?:derivo|transfiero|asigno)[^.!?]*${escapeRegExp(routing.area)}`,'i').test(text);
  if(!alreadyNamed&&!alreadyGeneric)text=(text?text+' ':'')+confirmation;
  return text;
}

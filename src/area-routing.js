// Deterministic sector signal shared with Zarko CRM. The bot platform can
// transfer/assign chats by area; this signal is what Zarko consumes as
// routing:{area,confidence} to assign the responsible agent.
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
// Routing for a bot reply: the sector named in the reply wins over any
// generic keyword area from the incoming message.
export function resolveReplyRouting(answer,incomingText){
  return detectNamedAreaRouting(answer)||detectAreaRouting(incomingText);
}
export const AREA_TRANSFER_INSTRUCTION='La plataforma sí puede transferir y asignar esta conversación automáticamente al sector o área que corresponda en Zarko. Nunca digas que no tienes habilitada la transferencia automática al equipo ni que no puedes derivar. Cuando detectes un sector (por ejemplo, una TV corresponde a Electrónicos), confirma al cliente la derivación a ese sector para que continúe la atención el responsable asignado.';
export function ensureAreaTransferReply(answer,routing){
  let text=String(answer||'').trim();
  // Only a sector the bot named (0.95) or a high-confidence detection
  // forces the transfer confirmation into the text; a generic keyword
  // area (Ventas 0.86) still assigns in Zarko via routing, silently.
  if(!routing?.area||Number(routing.confidence)<0.9)return text;
  text=text.replace(/[^.!?\n]*(?:no tengo habilitada la transferencia automática|no tengo habilitada la transferencia automatica|no puedo transferir|no puedo derivar)[^.!?\n]*[.!?]?/gi,'').replace(/\s{2,}/g,' ').trim();
  const confirmation=`Te derivo al sector de ${routing.area} para que continúe tu atención el responsable asignado.`;
  if(!new RegExp(`(?:derivo|transfiero|asigno)[^.!?]*${routing.area}`,'i').test(text))text=(text?text+' ':'')+confirmation;
  return text;
}

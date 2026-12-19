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
// (entries may carry active:false/enabled:false and optional keywords:
// [{area:"Bazar",keywords:["olla","panela"]}]; routing_agents entries may
// carry keywords too. Deactivating or deleting an area in the CRM and
// re-syncing removes it here). When routing_areas was never synced, the
// areas informed in routing_agents are the valid list. HARD RULE: a
// detected sector that is not in that active list NEVER travels as a
// routing hint and is never named to the customer as a transfer target
// (e.g. "cosméticos" for Barão, which never created that area): routing
// is null for it and any outgoing sentence claiming a transfer to it is
// scrubbed and replaced by general help with no derivation at all (see
// ensureAreaTransferReply). A stale/empty sync therefore routes nowhere
// until the CRM re-syncs the real active areas; inventing a sector the
// user did not create is worse than not assigning.
//
// Customer-request precedence (incoming message): an explicit transfer
// request naming an area (es/pt: "quiero que me transfieran a Bazar",
// "me transfiram para o bazar") wins over every generic keyword area; a
// human request ("quiero hablar con una persona", "quero falar com um
// atendente") emits routing:{human:true,confidence:0.95} with no area so
// the CRM assigns a person and pauses the AI; a valid active area named
// directly beats generic Ventas/Soporte/Cobranzas keywords; synced
// per-area keywords and known product lexicons (a product of another
// active area routes there even when the AI never names the sector)
// beat the generic sectors too. Reactivation changes nothing here: the
// same detection runs on the pending/next message, so a reactivated AI
// can transfer to the same or another valid area.
// Known sector/product lexicons. `areas` lists equivalent names the CRM
// may have created (es/pt variants): the first one present in the synced
// active list is routed with its exact spelling; when none is present
// that sector does not route at all (no hint, no invented area) and
// scanning continues, so an independent generic signal for an active
// area (precio -> Ventas, when Ventas is active) can still apply. A
// product category (labial -> cosméticos) is not an area by itself.
// Product lexicons (confidence 0.88) assign silently unless an agent was
// informed.
const SECTORS=[
  {areas:['Electrónicos','Eletrônicos','Eletrodomésticos','Electrodomésticos','Electronics'],confidence:0.92,keywords:['tv','televisor','televisores','smart tv','smarttv','tvs','tele','televisao','televisão','electronicos','electrónicos','eletronicos','eletrônicos','geladeira','heladera','nevera','fogao','fogão','cocina a gas','celular','celulares','notebook','computadora','computador','auriculares','fone','fones','parlante','parlantes','caixa de som','consola','playstation','xbox','lavarropas','lavadora','maquina de lavar','máquina de lavar','aire acondicionado','ar condicionado','ar-condicionado','microondas','licuadora','liquidificador','cafetera','cafeteira','ventilador','impresora','impressora','tablet','smartwatch','cargador','carregador','freezer','secadora','aspiradora','aspirador']},
  {areas:['Cosméticos','Cosmeticos','Perfumería','Perfumaria','Belleza','Beleza'],confidence:0.88,keywords:['labial','batom','perfume','perfumes','maquillaje','maquiagem','shampoo','xampu','esmalte','rimel','rímel','hidratante','protector solar','protetor solar','tintura','cosmeticos','cosméticos','cosmetico','cosmético']},
  {areas:['Indumentaria','Ropa','Roupas','Vestuário','Vestuario','Moda'],confidence:0.88,keywords:['remera','camiseta','camisa','pantalon','pantalón','calca','calça','vestido','campera','jaqueta','buzo','moletom','short','bermuda','pollera','saia','blusa','jean','jeans','abrigo','casaco']},
  {areas:['Calzado','Calçados','Calcados','Zapatos'],confidence:0.88,keywords:['zapatillas','zapatilla','tenis','tênis','zapato','zapatos','sapato','sapatos','sandalia','sandalias','sandália','botas','bota','ojotas','chinelo']},
  {areas:['Bazar','Hogar','Casa','Utilidades','Utilidades Domésticas'],confidence:0.88,keywords:['olla','ollas','panela','panelas','plato','platos','prato','pratos','vaso','vasos','copo','copos','cubiertos','talheres','toalla','toallas','toalha','toalhas','sabana','sábana','sabanas','lencol','lençol','sarten','sartén','frigideira','termo','garrafa termica','garrafa térmica']},
  {areas:['Muebles','Móveis','Moveis','Mobiliario'],confidence:0.88,keywords:['sofa','sofá','mesa','silla','sillas','cadeira','cadeiras','cama','ropero','guarda roupa','guarda-roupa','colchon','colchón','colchao','colchão','escritorio','escrivaninha','estanteria','estante']},
  {areas:['Juguetes','Brinquedos','Juguetería','Brinquedoteca'],confidence:0.88,keywords:['juguete','juguetes','brinquedo','brinquedos','muneca','muñeca','boneca','peluche','pelucia','pelúcia']},
  {areas:['Deportes','Esporte','Esportes','Deporte'],confidence:0.88,keywords:['bicicleta','bicicletas','pelota','bola','mancuernas','halteres','raqueta','raquete','patines','patins']},
  {areas:['Mascotas','Pet','Pet Shop','Animales'],confidence:0.88,keywords:['racion','ración','racao','ração','alimento para perro','alimento para gato','correa para perro','coleira']},
  {areas:['Papelería','Papelaria','Librería','Livraria'],confidence:0.88,keywords:['cuaderno','cuadernos','caderno','cadernos','lapiz','lápiz','lapis','lápis','mochila','mochilas']},
  {areas:['Ferretería','Ferragens','Herramientas','Ferramentas'],confidence:0.88,keywords:['taladro','furadeira','tornillo','tornillos','parafuso','parafusos','martillo','martelo','pintura','tinta','destornillador','chave de fenda']},
  {areas:['Farmacia','Farmácia'],confidence:0.88,keywords:['remedio','remedios','remedio para','medicamento','medicamentos','vitamina','vitaminas']},
  {areas:['Ventas','Vendas','Sales','Comercial'],confidence:0.86,keywords:['precio','precios','comprar','compra','cotizacion','cotización','presupuesto','catalogo','catálogo','quiero contratar','preco','preço','orcamento','orçamento','price','buy','quote','catalog']},
  {areas:['Soporte','Suporte','Support','Servicio Técnico','Assistência Técnica'],confidence:0.86,keywords:['soporte','no funciona','error','problema','ayuda tecnica','ayuda técnica','suporte','nao funciona','não funciona','problema tecnico','problema técnico','support','not working','broken']},
  {areas:['Cobranzas','Cobrança','Cobranças','Finanzas','Financeiro','Billing'],confidence:0.86,keywords:['factura','pago','pagar','deuda','cobranza','vencimiento','fatura','pagamento','cobranca','cobrança','boleto','invoice','payment','billing','overdue']},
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
  'sector setor area departamento seccion secao rubro equipo equipe responsable responsavel encargado encargada '+
  // pt + request filler/human nouns: never part of a captured area name.
  'me mim voce favor gracias obrigado obrigada agora depois hoje amanha porque pois entao quero preciso pode podem '+
  'atende atendera respondera continua pessoa humano humana atendente agente asesor persona alguien alguem '+
  'senhor senhora vendedor vendedora operador operadora nuestro nuestra nuestros nuestras nosso nossa').split(' '));
const CONNECTORS=new Set(['de','del','al']);
const ARTICLES=new Set(['el','la','los','las','un','una','uno','um','uma']);
// Markers after which the next words are the sector the bot is naming:
// "sector de Bazar", "área: Perfumería", "equipo de Indumentaria",
// "te derivo a Bazar", "te paso con Hogar".
const MARKERS=[
  /(?:sector|setor|área|area|departamento|sección|seccion|seção|secao|rubro)\s*(?::\s*|de\s+|del\s+|do\s+|da\s+|\s+)/gi,
  /(?:equipo|equipe|responsable|responsável|encargado|encargada)\s+de\s+/gi,
  // Derivar/transferir/encaminhar in the forms the AI actually writes:
  // "te derivo a…", "voy a derivarte a…", "derivo tu caso a…", "serás
  // transferido a…", "te transfiero con…", "vou transferir você para…".
  /(?:derivo|derivaré|derivare|derivar|derivarte|derivando|transfiero|transferiré|transferire|transferir|transferirte|transferido|transferida|transfiro|transferindo|redirijo|redirigir|asigno|asignar|encaminho|encaminhar|encaminha)\b[^.!?\n]{0,40}?\b(?:a|al|con|com|para|pro|pra|ao|à)\s+(?:el\s+|la\s+|los\s+|las\s+|o\s+|os\s+|as\s+)?/gi,
  // Pasar/passar: "te paso a/con…", "voy a pasarte a…", "te pasaré con…",
  // "paso tu consulta a…", "vou te passar para…", "passo você para…".
  // Bare "paso a <infinitivo>" ("paso a contarte") is not a transfer.
  /(?:te|le|lo|la|você|voce)\s+(?:paso|pasaré|pasare|passo|passarei)\s+(?:a|al|con|com|para|pra|pro|ao|à)\s+(?:el\s+|la\s+|los\s+|las\s+|o\s+|os\s+|as\s+)?/gi,
  /(?:pasarte|passar\s+(?:você|voce)|pasar\s+(?:te|você|voce))\s+(?:a|al|con|com|para|pra|pro|ao|à)\s+(?:el\s+|la\s+|los\s+|las\s+|o\s+|os\s+|as\s+)?/gi,
  /(?:paso|passo|pasar|passar)\s+(?:tu|su|sua|seu|la|el|a|o)?\s*(?:consulta|caso|conversación|conversacion|conversa|atención|atencion|atendimento|chat|mensaje|mensagem)\s+(?:a|al|con|com|para|pra|pro|ao|à)\s+(?:el\s+|la\s+|los\s+|las\s+|o\s+|os\s+|as\s+)?/gi,
  /(?:paso|pasar|passo|passar)\s+(?:con|com|para|pra|pro|ao|à)\s+(?:el\s+|la\s+|los\s+|las\s+|o\s+|os\s+|as\s+)?/gi,
  // Comunicar/conectar/dejar con: "te comunico con…", "te dejo con…".
  /(?:comunico|comunicar|conecto|conectar)\b[^.!?\n]{0,30}?\b(?:con|com)\s+(?:el\s+|la\s+|los\s+|las\s+|o\s+|os\s+|as\s+)?/gi,
  /(?:dejo|deixo)\s+(?:con|com)\s+(?:el\s+|la\s+|los\s+|las\s+|o\s+|os\s+|as\s+)?/gi,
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
  const agentForm=raw.match(/(?:derivo|derivaré|derivare|transfiero|transferiré|transferire|asigno|paso|pasaré|pasare|passo|transfiro|encaminho)\b[^.!?\n]{0,30}?\b(?:con|com)\s+[\p{L}][^,.!?\n]{0,60}?,\s*(?:de|do|da)\s+/iu);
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
    // Money/object targets ("transferir dinero a otra cuenta") are not
    // sectors, whoever wrote the sentence.
    if(area&&!['otra','otro','cuenta','dinero','plata','monto','pix','banco','whatsapp','correo','email','mail','telefono','teléfono','numero','número','descuento','precio','catalogo','catálogo'].includes(normalize(area.split(' ')[0])))
      return {area,confidence:0.95};
  }
  return null;
}
// Human-request signal: routing:{human:true,confidence:0.95} with NO
// area. The CRM consumes it on message.received/message.sent to assign a
// person and pause the AI (same >=65% assignment rule, no sector needed).
export const HUMAN_ROUTING=Object.freeze({human:true,confidence:0.95});
const HUMAN_NOUNS=new Set('persona humano humana asesor asesora agente atendente pessoa alguem alguien vendedor vendedora operador operadora representante encargado encargada responsable responsavel'.split(' '));
// "quiero hablar con una persona", "quero falar com um atendente",
// "que me atienda una persona", "atención humana", "no quiero hablar con
// un bot" (es/pt). A bare question ("¿sos un bot?") is not a request.
export function detectHumanRequest(text){
  const t=' '+normalize(text).replace(/[^a-z0-9]+/g,' ')+' ';
  const noun='(persona|humano|humana|asesor|asesora|agente|atendente|pessoa|alguien|alguem|vendedor|vendedora|operador|operadora|representante|encargado|encargada|responsable|responsavel)';
  const patterns=[
    new RegExp(`\\b(hablar|falar|conversar|charlar)\\s+(con|com)\\s+(un|una|um|uma)?\\s*${noun}\\b`),
    new RegExp(`\\bque me (atienda|atenda)\\s+(un|una|um|uma)?\\s*${noun}\\b`),
    /\b(atencion|atendimento)\s+(humana|humano)\b/,
    new RegExp(`\\b(quiero|necesito|prefiero|quero|preciso|preciso de)\\s+(un|una|um|uma)\\s+${noun}\\b`),
    /\b(no|nao)\s+(quiero|quero)\s+(hablar|falar)\s+(con|com)\s+(un|una|um|uma)?\s*(bot|robot|robo|maquina|ia|inteligencia artificial)\b/,
  ];
  return patterns.some(p=>p.test(t))?{...HUMAN_ROUTING}:null;
}
// Explicit customer transfer request (es/pt), the phrasing customers use
// — not the bot's own "te derivo a…": "quiero que me transfieran a Bazar",
// "transferime/pasame/derivame a Bazar", "quiero hablar con Bazar",
// "me transfiram para o bazar", "me passa para o bazar", "quero falar com
// o bazar". Returns {area,confidence:0.95} only when the area is in the
// synced active list (exact CRM spelling; an es/pt variant name routes
// to the equivalent active area, e.g. Perfumería -> Cosméticos when that
// is the created one), HUMAN_ROUTING when the target is a person
// ("pasame con una persona", "quiero hablar con Ana"), or null when
// there is no explicit request OR the requested area does not exist /
// is not active for this company: an invalid area never travels as a
// routing hint. Internally the invalid case is distinguished so generic
// keyword areas do not silently take over an explicit request to a
// nonexistent sector.
// Weak verbs (pasame/passa) require a preposition, so "pasame el precio"
// is never an area request.
const STRONG_TRANSFER=/\b(?:transferime|transfiereme|transfieranme|transfieran|transfiera|transfieren|transferirme|derivame|derivenme|deriven|derivarme|comunicame|comunicarme|comuniquen|conectame|conectarme|conecten|me\s+transfiram|me\s+transfira|me\s+transfere|transfira-me|transfere-me|me\s+encaminha|me\s+encaminhe|encaminha-me|me\s+transferir|me\s+encaminhar|ser\s+transferid[oa]|ser\s+encaminhad[oa]|ser\s+derivad[oa]|transferir|derivar|encaminhar)\b/gi;
const WEAK_TRANSFER=/\b(?:pasame|pásame|pasenme|pásenme|pasarme|me\s+pasen|me\s+passa|me\s+passe|passa-me|me\s+passar|quero\s+passar|quiero\s+pasar)\b/gi;
const TALK_TO=/\b(?:hablar|falar|conversar|charlar)\s+(?:con|com)\s+/gi;
const TRANSFER_PREP=/^\s*(?:por\s+favor\s+)?(?:me\s+)?(?:a|al|con|com|para|pra|pro|ao|à|aos|às)\s+(?:el\s+|la\s+|los\s+|las\s+|o\s+|a\s+|os\s+|as\s+|un\s+|una\s+|um\s+|uma\s+)?/i;
const SECTOR_PREFIX=/^\s*(?:sector|setor|área|area|departamento|sección|seccion|seção|secao)\s*(?::\s*|de\s+|del\s+|do\s+|da\s+|\s+)/i;
const KNOWN_AREA_NAMES=new Set(SECTORS.flatMap(s=>s.areas.map(normalize)));
// Exact active area for a name, or the equivalent active area when the
// name is an es/pt variant of a known sector (Perfumería when the
// company created Cosméticos, Vendas when it created Ventas). Null when
// neither the name nor any equivalent is active: never invent an area.
function matchSectorVariant(area,valid){
  const exact=matchActiveArea(area,valid);
  if(exact)return exact;
  const wanted=normalize(area);
  const sector=SECTORS.find(s=>s.areas.some(name=>normalize(name)===wanted));
  if(!sector)return null;
  return sector.areas.map(name=>matchActiveArea(name,valid)).find(Boolean)||null;
}
function customerTransferRequest(text,areas,agents=null){
  const raw=String(text||'');
  const valid=activeRoutingAreas(areas,agents);
  const hits=[];
  for(const [marker,kind] of [[STRONG_TRANSFER,'strong'],[WEAK_TRANSFER,'weak'],[TALK_TO,'talk']]){
    marker.lastIndex=0;
    for(const match of raw.matchAll(marker))hits.push({index:match.index,end:match.index+match[0].length,kind});
  }
  hits.sort((a,b)=>a.index-b.index);
  for(const hit of hits){
    let rest=raw.slice(hit.end);
    if(hit.kind!=='talk'){
      const prep=rest.match(TRANSFER_PREP);
      if(prep)rest=rest.slice(prep[0].length);
      else if(hit.kind==='weak')continue; // "pasame el precio": no target
      rest=rest.replace(/^\s*(?:el|la|los|las|o|a|os|as|un|una|um|uma)\s+/i,'');
    }else{
      rest=rest.replace(/^\s*(?:el|la|los|las|o|a|os|as|un|una|um|uma)\s+/i,'');
    }
    const sectorPrefix=rest.match(SECTOR_PREFIX);
    if(sectorPrefix)rest=rest.slice(sectorPrefix[0].length);
    const firstWord=normalize((rest.match(/[\p{L}][\p{L}\p{M}'-]*/u)||[''])[0]);
    if(HUMAN_NOUNS.has(firstWord))return {routing:{...HUMAN_ROUTING}};
    const captured=captureAreaName(rest);
    if(!captured)continue;
    const match=matchSectorVariant(captured,valid);
    if(match)return {routing:{area:match,confidence:0.95}};
    // Known sector that this company never created / deactivated
    // ("transfieran a Cosméticos" in Barão, "hablar con ventas" with no
    // Ventas active): explicit request to an invalid area. No hint.
    if(KNOWN_AREA_NAMES.has(normalize(captured)))return {invalidArea:true};
    // "quiero hablar con Ana": a named person, not an area.
    if(hit.kind==='talk')return {routing:{...HUMAN_ROUTING}};
    // Not an area target: money/objects ("transferir a otra cuenta",
    // "pasame a buscar" style infinitives) never become routing.
    if(['cuenta','dinero','plata','monto','pix','banco','archivo','foto','documento','comprobante'].includes(firstWord))continue;
    if(!captured.includes(' ')&&/(?:ar|er|ir)$/.test(normalize(captured)))continue;
    // Explicit transfer to a name outside the synced active list:
    // invalid area, no hint travels and it is never named back to the
    // customer as a destination (ensureAreaTransferReply scrubs it).
    return {invalidArea:true};
  }
  const human=detectHumanRequest(raw);
  return human?{routing:human}:null;
}
export function detectCustomerTransferRequest(text,areas,agents=null){
  return customerTransferRequest(text,areas,agents)?.routing||null;
}
// Synced per-area keywords (routing_areas/routing_agents entries may
// carry keywords:[...]): a product/term the CRM mapped to one of its
// active areas routes there. Only areas in the valid list count.
function syncedKeywordRouting(haystack,areas,agents,valid){
  const entries=[];
  const collect=list=>{if(Array.isArray(list))for(const e of list)if(e&&typeof e==='object'&&e.active!==false&&e.enabled!==false&&Array.isArray(e.keywords))entries.push(e)};
  if(Array.isArray(areas))collect(areas);
  else if(areas&&typeof areas==='object'){collect(areas.routing_areas);collect(areas.routing_agents)}
  collect(agents);
  for(const entry of entries){
    const area=matchActiveArea(entry.area??entry.name,valid);
    if(!area)continue;
    if(entry.keywords.some(k=>typeof k==='string'&&k.trim()&&haystack.includes(' '+normalize(k).replace(/[^a-z0-9]+/g,' ').trim()+' ')))
      return {area,confidence:0.9};
  }
  return null;
}
// Area/human detection for an incoming message, gated by the active
// areas of this bot/company (`areas`: names/{area,keywords?} array or a
// settings object carrying routing_areas/routing_agents; `agents` adds
// the routing_agents directory when areas came as a plain name list).
// Precedence: explicit customer request / human request > sector named
// in the text > valid active area named directly > synced keywords >
// product lexicons > generic sector keywords. Only an area in the
// synced active list can be returned: an explicit request to, or a
// sector named outside, that list returns null and blocks generic
// keyword fallback, so the chat is never assigned to a wrong/invented
// sector; product lexicons for a sector with no active equivalent are
// skipped (an independent generic signal for an active area may apply).
export function detectAreaRouting(text,areas,agents=null){
  const valid=activeRoutingAreas(areas,agents);
  const customer=customerTransferRequest(text,valid);
  if(customer)return customer.routing||null;
  const named=detectNamedAreaRouting(text);
  if(named){
    const match=matchSectorVariant(named.area,valid);
    return match?{area:match,confidence:named.confidence}:null;
  }
  const haystack=' '+normalize(text).replace(/[^a-z0-9]+/g,' ')+' ';
  // Valid active area named directly («quiero bazar», «precio en Bazar»)
  // beats generic keyword areas (precio -> Ventas). Longest name first.
  for(const area of [...valid].sort((a,b)=>b.length-a.length)){
    if(haystack.includes(' '+normalize(area)+' '))return {area,confidence:0.9};
  }
  const synced=syncedKeywordRouting(haystack,areas,agents,valid);
  if(synced)return synced;
  for(const sector of SECTORS){
    if(!sector.keywords.some(k=>haystack.includes(' '+normalize(k)+' ')))continue;
    // Exact spelling of the equivalent area this company created
    // (Vendas/Eletrônicos/Perfumería…); with no active equivalent this
    // sector does not route (labial with no Cosméticos/Perfumería/Belleza
    // active is a product query, not an area) and scanning continues.
    const match=sector.areas.map(name=>matchActiveArea(name,valid)).find(Boolean);
    if(match)return {area:match,confidence:sector.confidence};
  }
  return null;
}
const cleanField=(value,max)=>{
  if(typeof value==='number'&&Number.isSafeInteger(value))value=String(value);
  if(typeof value!=='string')return null;
  const clean=value.replace(/[\u0000-\u001f\u007f]/g,' ').replace(/\s+/g,' ').trim().slice(0,max).trim();
  return clean||null;
};
// Optional synced per-area keywords: [{area:"Bazar",keywords:["olla"]}].
// Throws on malformed input; returns [] when absent/empty.
function sanitizeKeywords(value,label){
  if(value===undefined)return [];
  if(!Array.isArray(value)||value.length>30)throw Error('Invalid '+label);
  const out=[],seen=new Set();
  for(const item of value){
    const keyword=cleanField(item,40);
    if(!keyword||!/\p{L}/u.test(keyword))throw Error('Invalid '+label);
    const key=normalize(keyword);
    if(seen.has(key))continue;
    seen.add(key);out.push(keyword);
  }
  return out;
}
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
    if(!entry||typeof entry!=='object'||Array.isArray(entry)||Object.keys(entry).some(k=>!['area','agent_name','agent_id','active','enabled','keywords'].includes(k)))throw Error('Invalid routing_agents');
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
    const keywords=sanitizeKeywords(entry.keywords,'routing_agents');
    seen.add(key);out.push({area,...agent,...(keywords.length?{keywords}:{})});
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
    let area,active=true,keywords=[];
    if(typeof entry==='string')area=cleanField(entry,60);
    else if(entry&&typeof entry==='object'&&!Array.isArray(entry)){
      if(Object.keys(entry).some(k=>!['area','name','active','enabled','keywords'].includes(k)))throw Error('Invalid routing_areas');
      if((entry.active!==undefined&&typeof entry.active!=='boolean')||(entry.enabled!==undefined&&typeof entry.enabled!=='boolean'))throw Error('Invalid routing_areas');
      area=cleanField(entry.area??entry.name,60);
      active=entry.active!==false&&entry.enabled!==false;
      keywords=sanitizeKeywords(entry.keywords,'routing_areas');
    }else throw Error('Invalid routing_areas');
    if(!area||!/\p{L}/u.test(area))throw Error('Invalid routing_areas');
    if(!active)continue;
    const key=normalize(area);
    if(seen.has(key))continue;
    seen.add(key);out.push(keywords.length?{area,keywords}:area);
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
  if(!routing?.area){
    // Human signal carries no area/agent: it passes through untouched so
    // the CRM assigns a person and pauses the AI.
    return routing?.human===true?{human:true,confidence:routing.confidence}:routing||null;
  }
  const agent=sanitizeRoutingAgent(routing)||findRoutingAgent(agents,routing.area);
  const human=routing.human===true?{human:true}:{};
  if(!agent)return {area:routing.area,confidence:routing.confidence,...human};
  return {area:routing.area,confidence:routing.confidence,...human,...agent};
}
// Routing for a bot reply. Precedence: the customer's explicit request
// (transfer to a named area, or a human) wins over everything; then the
// sector named in the bot reply wins over any generic keyword area from
// the incoming message; then incoming detection (valid area named,
// synced keywords, product/generic lexicons). `areas` is this
// bot/company's active list (names, {area,keywords?} entries, or the
// conversation_settings object; when omitted, the areas informed in
// `agents` are the list). An area outside the synced active list never
// travels as a routing hint: an explicit customer request to a
// nonexistent area, or a sector the bot named outside the list, routes
// nowhere (null) and blocks generic keyword fallback, and the claim is
// scrubbed from the customer text by ensureAreaTransferReply. The one
// exception is the bot naming a valid active area after the customer
// asked for a nonexistent one: that valid area is what routes and what
// the customer is told. Agent names attach only when informed.
export function resolveReplyRouting(answer,incomingText,agents=null,areas=undefined){
  const valid=activeRoutingAreas(areas,agents);
  const customer=customerTransferRequest(incomingText,valid);
  const named=detectNamedAreaRouting(answer);
  const namedMatch=named?matchSectorVariant(named.area,valid):null;
  if(customer?.routing)return withRoutingAgent(customer.routing,agents);
  if(customer?.invalidArea)
    return namedMatch?withRoutingAgent({area:namedMatch,confidence:named.confidence},agents):null;
  if(named)
    return namedMatch?withRoutingAgent({area:namedMatch,confidence:named.confidence},agents):null;
  return withRoutingAgent(detectAreaRouting(incomingText,areas,agents),agents);
}
// Customer-facing confirmation for an explicit human request: generic
// team transfer, never naming a sector that does not exist.
export const GENERIC_TEAM_TRANSFER='Te derivo con nuestro equipo para que continúe tu atención.';
// Replacement when the AI claimed a transfer to an area that does not
// exist / is not active for this company: general help with NO
// derivation claim and no invented sector named as destination.
export const GENERAL_HELP_REPLY='Te ayudo con tu consulta: contame qué necesitás y lo revisamos.';
// Prompt contract for one bot/company, listing its exact active areas so
// the model only ever names a sector the user created. With no list
// loaded it must not name any sector at all.
export function areaTransferInstruction(areas){
  const valid=activeRoutingAreas(areas);
  const list=valid.length
    ?`Las únicas áreas activas de esta empresa son: ${valid.join(', ')}. Solo puedes derivar, pasar o transferir a una de esas áreas exactas, con ese nombre exacto; nunca inventes ni nombres como destino un sector, área o equipo que no esté en esa lista, en ninguna forma («sector de…», «área de…», «te paso a…», «te derivo a…», «te transfiero a…»). Una categoría de producto no es un área: si el cliente pide un producto cuyo rubro no está en la lista (por ejemplo cosméticos, si Cosméticos no está en la lista), no inventes ese sector ni digas que lo pasás a ese sector. Si el tema no corresponde a ninguna de esas áreas, o el cliente pide que lo transfieran a un área que no está en la lista, no confirmes ninguna derivación: ayuda en general con su consulta y pide una aclaración si hace falta, sin nombrar ningún sector como destino. Cuando el tema corresponda a un área activa, confirma al cliente la derivación a ese sector para que continúe la atención el responsable asignado.`
    :'Esta empresa no tiene áreas activas cargadas: no nombres ningún sector ni área como destino y no digas que derivás, pasás o transferís a ningún sector o equipo. Una categoría de producto no es un área. Ayuda en general con la consulta y pide una aclaración si hace falta.';
  return 'La plataforma sí puede transferir y asignar esta conversación automáticamente al sector o área que corresponda en Zarko. Nunca digas que no tienes habilitada la transferencia automática al equipo ni que no puedes derivar. '+list+' Si el sistema te informó el nombre real del agente responsable de ese sector, inclúyelo junto con su área, por ejemplo: «Te derivo con [nombre informado], de [área], que continúa tu atención». Nunca inventes el nombre de un agente: si no te informaron ninguno, deriva al sector o al responsable asignado sin nombre. Si el cliente pide explícitamente que lo transfieran a un área activa, confirma esa derivación a ese área; si pide hablar con una persona o un humano, confirma la derivación genérica a nuestro equipo sin nombrar ningún sector ni agente.';
}
export const AREA_TRANSFER_INSTRUCTION=areaTransferInstruction([]);
const escapeRegExp=value=>String(value).replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
const stripTransferDenials=text=>text.replace(/[^.!?\n]*(?:no tengo habilitada la transferencia automática|no tengo habilitada la transferencia automatica|no puedo transferir|no puedo derivar)[^.!?\n]*[.!?]?/gi,'').replace(/\s{2,}/g,' ').trim();
// A sentence claiming a transfer/handoff (es/pt), even when the target
// capture in detectNamedAreaRouting misses its exact form: "te paso a
// Cosméticos", "voy a pasarte…", "eso lo ve Cosméticos, ya te derivo",
// "Cosméticos te va a atender". A bare product mention ("tenemos
// cosméticos en oferta", "te paso el precio del labial") is not a claim.
const TRANSFER_CLAIM=/\b(?:derivo|derivar|derivarte|derivando|transfiero|transferir|transferirte|transferido|transferida|encaminho|encaminhar|paso|pasar|pasarte|pasare|passo|passar|comunico|comunicar|conecto|conectar|asigno|asignar)\b[^.!?\n]{0,50}?\b(?:a|al|con|com|para|pra|pro|ao)\b|\b(?:dejo|deixo)\s+(?:con|com)\b|\b(?:te|lo|la|eso|esto)\s+(?:atiende|atendera|ve|maneja)\b|\b(?:se encarga|queda a cargo|te va a atender|vai te atender|te atendera)\b|\b(?:sector|setor|area|departamento|equipo|equipe)\s+(?:de|del|do|da)\b/;
function mentionsInvalidSector(sentence,valid,routedMatch){
  const haystack=' '+normalize(sentence).replace(/[^a-z0-9]+/g,' ')+' ';
  for(const sector of SECTORS)for(const name of sector.areas){
    if(!haystack.includes(' '+normalize(name)+' '))continue;
    const match=matchActiveArea(name,valid);
    // A known sector that is not active here, or a different active
    // sector than the one actually routed, named in a transfer claim.
    if(!match||(routedMatch&&normalize(match)!==normalize(routedMatch)))return true;
  }
  return false;
}
// Final customer-facing text. `areas` is this bot/company's active list
// (omitted = none loaded): any sentence claiming a transfer to a sector
// outside the list (or to a different sector than the one routed) is
// removed and replaced by general help with no derivation, so the
// customer is never told they are being sent to an area that does not
// exist (Barão: "te paso a Cosméticos" with no Cosméticos created). A
// routing whose area is not active is dropped the same way, at any
// confidence. Only an explicit human request gets the generic team
// confirmation, and only a valid routed area gets its confirmation.
export function ensureAreaTransferReply(answer,routing,areas){
  let text=String(answer||'').trim();
  const valid=activeRoutingAreas(areas);
  const routedMatch=routing?.area?matchActiveArea(routing.area,valid):null;
  const invalidRouting=!!routing?.area&&!routedMatch;
  let scrubbed=false;
  if(text){
    const sentences=text.match(/[^.!?\n]+[.!?]?/g)||[];
    const kept=sentences.filter(sentence=>{
      const named=detectNamedAreaRouting(sentence);
      if(named){
        const namedMatch=matchActiveArea(named.area,valid);
        // Never tell the customer a sector outside the synced list, nor
        // a different sector than the one actually routed (the
        // customer's explicit area wins over a sector the bot named).
        if(!namedMatch||(routedMatch&&normalize(namedMatch)!==normalize(routedMatch))){scrubbed=true;return false}
        return true;
      }
      // Transfer claim naming a known sector outside the active list in
      // a form the capture missed ("eso lo ve Cosméticos, ya te derivo").
      if(TRANSFER_CLAIM.test(normalize(sentence))&&mentionsInvalidSector(sentence,valid,routedMatch)){scrubbed=true;return false}
      return true;
    });
    if(scrubbed)text=kept.join(' ').replace(/\s{2,}/g,' ').trim();
  }
  if(invalidRouting)routing=routing.human===true?{human:true,confidence:routing.confidence}:null;
  if(!routing?.area){
    if(routing?.human===true){
      // Human request: confirm a person/team continues (the CRM assigns
      // and pauses the AI from routing.human), without naming a sector
      // or an agent nobody informed.
      text=stripTransferDenials(text);
      if(/(?:derivo|transfiero|paso|asigno)[^.!?]*\b(?:equipo|persona|humano|asesor|atendente|pessoa)\b/i.test(text))return text;
      return (text?text+' ':'')+GENERIC_TEAM_TRANSFER;
    }
    // Invalid-area transfer claim scrubbed (or an invalid routing was
    // dropped): general help, no derivation, no invented destination.
    if(scrubbed){
      text=stripTransferDenials(text);
      if(text.includes(GENERAL_HELP_REPLY))return text;
      return (text?text+' ':'')+GENERAL_HELP_REPLY;
    }
    if(invalidRouting&&!text)return GENERAL_HELP_REPLY;
    return text;
  }
  const agentName=sanitizeRoutingAgent(routing)?.agent_name||null;
  // Only a sector the bot named (0.95), a high-confidence detection, or
  // an assignment whose agent the CRM already informed forces the
  // transfer confirmation into the text; a generic keyword area
  // (Ventas 0.86) without an informed agent still assigns in Zarko via
  // routing, silently (unless an invented sector had to be scrubbed,
  // which is replaced by general help with no derivation claim; the
  // silent valid assignment still travels in routing).
  if(Number(routing.confidence)<0.9&&!agentName){
    if(!scrubbed)return text;
    text=stripTransferDenials(text);
    if(text.includes(GENERAL_HELP_REPLY))return text;
    return (text?text+' ':'')+GENERAL_HELP_REPLY;
  }
  text=stripTransferDenials(text);
  const generic=`Te derivo al sector de ${routing.area} para que continúe tu atención el responsable asignado.`;
  const confirmation=agentName?`Te derivo con ${agentName}, de ${routing.area}, que continúa tu atención.`:generic;
  if(agentName&&text.includes(generic))text=text.replace(generic,confirmation);
  const alreadyNamed=agentName&&new RegExp(`(?:derivo|transfiero|asigno|paso|pasaré|pasare|passo|encaminho)[^.!?]*${escapeRegExp(agentName)}[^.!?]*${escapeRegExp(routing.area)}`,'i').test(text);
  const alreadyGeneric=!agentName&&new RegExp(`(?:derivo|transfiero|asigno|paso|pasaré|pasare|passo|encaminho)[^.!?]*${escapeRegExp(routing.area)}`,'i').test(text);
  if(!alreadyNamed&&!alreadyGeneric)text=(text?text+' ':'')+confirmation;
  return text;
}

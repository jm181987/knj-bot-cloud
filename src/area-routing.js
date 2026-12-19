// Deterministic sector signal shared with Zarko CRM. The bot platform can
// transfer/assign chats by area; this signal is what Zarko consumes as
// routing:{area,confidence} to assign the responsible agent.
const SECTORS=[
  {area:'Electrónicos',confidence:0.92,keywords:['tv','televisor','televisores','smart tv','smarttv','tvs','tele','televisao','televisão','electronicos','electrónicos','eletronicos','eletrônicos','geladeira','fogao','fogão','celular','celulares','notebook','computadora','auriculares','parlante','parlantes','consola','playstation','xbox']},
  {area:'Ventas',confidence:0.86,keywords:['precio','precios','comprar','compra','cotizacion','cotización','presupuesto','catalogo','catálogo','quiero contratar','preco','preço','orcamento','orçamento','price','buy','quote','catalog']},
  {area:'Soporte',confidence:0.86,keywords:['soporte','no funciona','error','problema','ayuda tecnica','ayuda técnica','suporte','nao funciona','não funciona','problema tecnico','problema técnico','support','not working','broken']},
  {area:'Cobranzas',confidence:0.86,keywords:['factura','pago','pagar','deuda','cobranza','vencimiento','fatura','pagamento','cobranca','cobrança','boleto','invoice','payment','billing','overdue']},
];
const normalize=value=>String(value||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
export function detectAreaRouting(text){
  const raw=String(text||'');
  const explicit=raw.match(/(?:sector|área|area|departamento)\s+(?:de\s+)?([A-Za-zÁÉÍÓÚÜÑáéíóúüñ][A-Za-zÁÉÍÓÚÜÑáéíóúüñ ]{1,40})/i);
  if(explicit){
    const area=explicit[1].trim().replace(/\s+/g,' ').replace(/[.!?,;:]+$/,'');
    if(area)return {area:area[0].toUpperCase()+area.slice(1),confidence:0.95};
  }
  const haystack=' '+normalize(raw).replace(/[^a-z0-9]+/g,' ')+' ';
  for(const sector of SECTORS){
    if(sector.keywords.some(k=>haystack.includes(' '+normalize(k)+' ')))return {area:sector.area,confidence:sector.confidence};
  }
  return null;
}
export const AREA_TRANSFER_INSTRUCTION='La plataforma sí puede transferir y asignar esta conversación automáticamente al sector o área que corresponda en Zarko. Nunca digas que no tienes habilitada la transferencia automática al equipo ni que no puedes derivar. Cuando detectes un sector (por ejemplo, una TV corresponde a Electrónicos), confirma al cliente la derivación a ese sector para que continúe la atención el responsable asignado.';
export function ensureAreaTransferReply(answer,routing){
  let text=String(answer||'').trim();
  if(!routing?.area||Number(routing.confidence)<0.9)return text;
  text=text.replace(/[^.!?\n]*(?:no tengo habilitada la transferencia automática|no tengo habilitada la transferencia automatica|no puedo transferir|no puedo derivar)[^.!?\n]*[.!?]?/gi,'').replace(/\s{2,}/g,' ').trim();
  const confirmation=`Te derivo al sector de ${routing.area} para que continúe tu atención el responsable asignado.`;
  if(!new RegExp(`(?:derivo|transfiero|asigno)[^.!?]*${routing.area}`,'i').test(text))text=(text?text+' ':'')+confirmation;
  return text;
}

// Pure extraction of WhatsApp message content kinds that the inbox/API
// historically dropped or flattened to text: sticker, location (incl. live),
// contact card(s) and voice-note (ptt) flag. No I/O: multibot uses this on
// ingest, messaging-webhook uses buildVcard on send.

const clean=(value,max=200)=>{
  if(typeof value!=='string')return null;
  const text=value.replace(/[\u0000-\u001f\u007f]/g,' ').replace(/\s+/g,' ').trim().slice(0,max);
  return text||null;
};
const finite=value=>{
  const n=Number(value);
  return Number.isFinite(n)?n:null;
};

// Unwrap the containers Baileys nests real content in. View-once and
// ephemeral content is private: never extract details from it.
export function unwrapWaContent(message){
  let v=message;
  for(let i=0;i<4&&v;i++){
    if(v.viewOnceMessage||v.viewOnceMessageV2||v.viewOnceMessageV2Extension||v.ephemeralMessage)return null;
    const inner=v.documentWithCaptionMessage?.message||v.editedMessage?.message;
    if(!inner)break;
    v=inner;
  }
  return v||null;
}

export function parseVcard(vcard){
  if(typeof vcard!=='string')return {name:null,phone:null};
  let name=null,phone=null;
  for(const line of vcard.split(/\r?\n/)){
    const [rawKey,...rest]=line.split(':');
    const key=rawKey.split(';')[0].trim().toUpperCase(),value=rest.join(':').trim();
    if(key==='FN'&&value)name=clean(value,120);
    if(key==='TEL'&&value){
      const waid=rawKey.match(/waid=(\d{8,15})/i);
      const digits=(waid?.[1]||value).replace(/\D/g,'');
      if(/^\d{8,15}$/.test(digits))phone=digits;
    }
  }
  return {name,phone};
}

// vCard 3.0 for one contact. Name/phone are pre-validated by the caller;
// escape the vCard structural characters anyway.
export function buildVcard({name,phone}){
  const esc=value=>String(value).replace(/\\/g,'\\\\').replace(/;/g,'\\;').replace(/,/g,'\\,').replace(/\r?\n/g,'\\n');
  return ['BEGIN:VCARD','VERSION:3.0','FN:'+esc(name),
    'TEL;type=CELL;type=VOICE;waid='+phone+':+'+phone,'END:VCARD'].join('\n');
}

function locationOf(part,live=false){
  const latitude=finite(part?.degreesLatitude),longitude=finite(part?.degreesLongitude);
  if(latitude===null||longitude===null||latitude<-90||latitude>90||longitude<-180||longitude>180)return null;
  return {latitude,longitude,name:clean(part.name),address:clean(part.address,300),...(live?{live:true}:{})};
}

function contactCardOf(part){
  if(!part)return null;
  const parsed=parseVcard(part.vcard);
  const name=clean(part.displayName,120)||parsed.name;
  if(!name&&!parsed.phone)return null;
  return {name,phone:parsed.phone};
}

// Returns {type,body,location?,contact_card?,ptt?} for the kinds above, or
// null when the message is none of them (text/media handled elsewhere).
// body is the human-readable history/AI text, never empty for these kinds.
export function extractWaContent(message){
  const v=unwrapWaContent(message);
  if(!v)return null;
  if(v.stickerMessage&&!v.stickerMessage.viewOnce)
    return {type:'sticker',body:'[Sticker]'};
  const location=locationOf(v.locationMessage)||locationOf(v.liveLocationMessage,true);
  if(location){
    const label=location.name||location.address;
    return {type:'location',location,
      body:'[Ubicación'+(location.live?' en vivo':'')+']'+(label?' '+label:'')+
        ' ('+location.latitude+','+location.longitude+')'};
  }
  const card=contactCardOf(v.contactMessage)||
    contactCardOf(v.contactsArrayMessage?.contacts?.[0]);
  if(card){
    const extra=Array.isArray(v.contactsArrayMessage?.contacts)
      ?v.contactsArrayMessage.contacts.length-1:0;
    return {type:'contact',contact_card:card,
      body:'[Contacto] '+(card.name||card.phone||'')+(extra>0?' (+'+extra+' más)':'')};
  }
  if(v.audioMessage?.ptt===true)return {type:'audio',body:'[Audio]',ptt:true};
  return null;
}

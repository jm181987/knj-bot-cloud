import {crc32} from 'node:zlib';
import {readFileSync} from 'node:fs';
import {fallbackIcon,normalizeIcon} from './pwa.js';
import {channelBaseUrl} from './channel-runtime.js';

// Stored ZIP entries. All filenames and sources are local and fixed.
function archive(files){
 const data=[],directory=[];
 let offset=0;
 for(const [path,content] of Object.entries(files)){
  const name=Buffer.from(path),bytes=Buffer.from(content);
  const h=Buffer.alloc(30);
  h.writeUInt32LE(0x04034b50);
  h.writeUInt16LE(20,4);
  h.writeUInt16LE(33,12);
  h.writeUInt32LE(crc32(bytes),14);
  h.writeUInt32LE(bytes.length,18);
  h.writeUInt32LE(bytes.length,22);
  h.writeUInt16LE(name.length,26);
  const record=Buffer.alloc(46);
  record.writeUInt32LE(0x02014b50);
  record.writeUInt16LE(20,4);
  h.copy(record,6,4,30);
  record.writeUInt32LE(offset,42);
  directory.push(record,name);
  data.push(h,name,bytes);
  offset+=h.length+name.length+bytes.length;
 }
 const index=Buffer.concat(directory),end=Buffer.alloc(22);
 end.writeUInt32LE(0x06054b50);
 end.writeUInt16LE(directory.length/2,8);
 end.writeUInt16LE(directory.length/2,10);
 end.writeUInt32LE(index.length,12);
 end.writeUInt32LE(offset,16);
 return Buffer.concat([...data,index,end]);
}

const assets=Object.fromEntries(['panel.html','panel.css','panel.js','worker.js'].map(file=>
 [file,readFileSync(new URL('./side-panel/'+file,import.meta.url))]));
export async function extensionIcon(web,brandAsset){
 const logo=web.widget?.logo;
 if(typeof logo==='string'&&/^data:image\/png;base64,iVBORw0KGgo/.test(logo)){
  try{return await normalizeIcon(Buffer.from(logo.split(',')[1],'base64'),128)}catch{}
 }
 if(brandAsset)for(const kind of ['logo','app512','app192','app180']){
  try{
   const asset=await brandAsset(kind);
   if(asset?.content)return await normalizeIcon(asset.content,128);
  }catch{}
 }
 return fallbackIcon(128);
}
export function chatExtension(origin,bot,name,icon=fallbackIcon(128)){
 if(!/^[1-9][0-9]{0,17}$/.test(bot)||!origin||channelBaseUrl(origin)!==origin)throw Error('invalid_extension');
 const title='Atención · '+String(name||'Asistente').replace(/[\r\n]/g,' ').slice(0,50);
 const manifest={
  manifest_version:3,name:title,version:'3.2.1',minimum_chrome_version:'116',
  description:'Responde a WhatsApp, Telegram y chat web desde la bandeja del equipo.',
  icons:{128:'icon.png'},action:{default_title:title,default_icon:'icon.png'},
  background:{service_worker:'worker.js'},permissions:['sidePanel','alarms','storage'],
  host_permissions:[origin+'/*'],side_panel:{default_path:'panel.html'},
  content_security_policy:{extension_pages:"default-src 'self'; script-src 'self'; object-src 'none'; connect-src 'self' "+origin}
 };
 return archive({...assets,'icon.png':icon,'manifest.json':JSON.stringify(manifest,null,2),
  'config.json':JSON.stringify({origin,bot:String(bot),name:title})});
}

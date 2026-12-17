import {crc32} from 'node:zlib';
import {readFileSync} from 'node:fs';
import {fallbackIcon} from './pwa.js';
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
export function chatExtension(origin,web,name){
 if(!web?.enabled||!/^[a-f0-9]{48}$/.test(web.public_key)||!origin||channelBaseUrl(origin)!==origin)throw Error('invalid_extension');
 const title='Chat · '+String(name||'Asistente').replace(/[\r\n]/g,' ').slice(0,50);
 const manifest={
  manifest_version:3,name:title,version:'1.0.0',minimum_chrome_version:'116',
  description:'Abre tu chat en el panel lateral del navegador.',
  icons:{128:'icon.png'},action:{default_title:title},
  background:{service_worker:'worker.js'},permissions:['sidePanel'],
  host_permissions:[origin+'/*'],side_panel:{default_path:'panel.html'},
  content_security_policy:{extension_pages:"default-src 'self'; script-src 'self'; object-src 'none'; connect-src 'self' "+origin}
 };
 return archive({...assets,'icon.png':fallbackIcon(128),'manifest.json':JSON.stringify(manifest,null,2),
  'config.json':JSON.stringify({url:origin+'/chat-web/'+web.public_key+'?extension=1',name:title})});
}

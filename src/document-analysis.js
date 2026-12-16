import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {retrieveKnowledge} from './retrieval.js';

export const DOCUMENT_LIMIT=10*1024*1024, DOCUMENT_TEXT_LIMIT=24000, DOCUMENT_CONTEXT_LIMIT=8000;
const pdfPageLimit=20, ocrPageLimit=4;
const mimeTypes={
 pdf:'application/pdf',docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
 xlsx:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',pptx:'application/vnd.openxmlformats-officedocument.presentationml.presentation',
 txt:'text/plain',csv:'text/csv',json:'application/json',md:'text/markdown',markdown:'text/markdown'
};
const types=new Set(Object.values(mimeTypes));
const fail=code=>Object.assign(Error(code),{code});
export function documentMime(mime,name=''){
 const type=String(mime||'').split(';')[0].trim().toLowerCase(),extension=String(name).toLowerCase().split('.').pop();
 if(types.has(type))return type;
 if(type==='application/csv'||type==='text/x-csv'||type==='application/vnd.ms-excel'&&extension==='csv')return 'text/csv';
 if(!type||type==='application/octet-stream'||type==='binary/octet-stream')return Object.hasOwn(mimeTypes,extension)?mimeTypes[extension]:'';
 return '';
}
export function documentAnalysisAllowed(view,settings={}){
 return !!view&&view.documentEnabled!==false&&(typeof settings?.documentAnalysisEnabled==='boolean'?settings.documentAnalysisEnabled:view.mediaEnabled===true);
}
function run(command,args,bytes,{timeout=12000,limit=512*1024,env}={}){
 return new Promise((resolve,reject)=>{
  let child;try{child=spawn(command,args,{stdio:['pipe','pipe','ignore'],...(env?{env:{...process.env,...env}}:{})})}catch{reject(fail('DOC_TOOL_FAILED'));return}
  let total=0,settled=false;const parts=[];
  const finish=(error,value)=>{if(settled)return;settled=true;clearTimeout(timer);error?reject(error):resolve(value)};
  const kill=code=>{try{child.kill('SIGKILL')}catch{}finish(fail(code))};
  const timer=setTimeout(()=>kill('DOC_TIMEOUT'),timeout);
  child.stdout.on('data',chunk=>{if(settled)return;total+=chunk.length;if(total>limit){kill('DOC_OUTPUT_LIMIT');return}parts.push(Buffer.from(chunk))});
  child.stdin.on('error',()=>{});
  child.on('error',()=>finish(fail('DOC_TOOL_FAILED')));
  child.on('close',code=>code===0?finish(null,Buffer.concat(parts,total)):finish(fail('DOC_TOOL_FAILED')));
  child.stdin.end(bytes);
 });
}
const clean=value=>String(value||'').replace(/\r\n?/g,'\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g,' ').trim();
const letters=value=>{let n=0;for(const _ of String(value).matchAll(/[\p{L}\p{N}]/gu))if(++n>=10000)break;return n};
function capped(text,scope,partial=false){
 const cleaned=clean(text);if(!cleaned||!letters(cleaned))throw fail('DOC_NO_TEXT');
 const truncated=cleaned.length>DOCUMENT_TEXT_LIMIT;
 return {text:cleaned.slice(0,DOCUMENT_TEXT_LIMIT),scope:scope+(truncated?' · Texto limitado a 24.000 caracteres.':''),partial:partial||truncated};
}
async function readPDF(bytes,{execute,ocrLanguages,ocrPages}){
 if(!bytes.subarray(0,1024).includes(Buffer.from('%PDF-')))throw fail('DOC_INVALID_FORMAT');
 const deadline=Date.now()+35000,remaining=()=>Math.max(0,deadline-Date.now());
 let total;
 try{const meta=(await execute('pdfinfo',['-'],bytes,{timeout:5000,limit:32768})).toString('utf8');total=Number(/^Pages:\s*(\d+)\s*$/m.exec(meta)?.[1])}catch{throw fail('DOC_PDF_UNREADABLE')}
 if(!Number.isSafeInteger(total)||total<1)throw fail('DOC_PDF_UNREADABLE');
 const pages=Math.min(total,pdfPageLimit);let native;
 try{native=(await execute('pdftotext',['-f','1','-l',String(pages),'-layout','-','-'],bytes,{timeout:10000,limit:512*1024})).toString('utf8').split('\f')}catch{throw fail('DOC_PDF_UNREADABLE')}
 let attempted=0,recognized=0,unread=0;const parts=[];
 for(let i=0;i<pages;i++){
  let text=clean(native[i]||''),checkedOCR=false;
  if(letters(text)<30){
   if(attempted<ocrPages&&remaining()>1800){
    attempted++;
    try{
     const image=await execute('pdftoppm',['-f',String(i+1),'-l',String(i+1),'-scale-to','1600','-singlefile','-gray','-png','-'],bytes,{timeout:Math.min(6000,remaining()),limit:5*1024*1024});
     if(remaining()<500)throw fail('DOC_TIMEOUT');
     const read=clean((await execute('tesseract',['stdin','stdout','-l',ocrLanguages,'--psm','3'],image,{timeout:Math.min(8000,remaining()),limit:65536,env:{OMP_THREAD_LIMIT:'1'}})).toString('utf8'));
     if(letters(read)>0){checkedOCR=true;recognized++;if(letters(read)>letters(text))text=read}
    }catch{}
   }
   if(!checkedOCR&&letters(text)<30)unread++;
  }
  if(letters(text))parts.push('[Página '+(i+1)+']\n'+text);
 }
 const scope='PDF: primeras '+pages+' de '+total+' páginas; '+recognized+' con OCR'+(unread?'; '+unread+' páginas con poco o ningún texto legible':'')+'.';
 return capped(parts.join('\n\n'),scope,total>pages||unread>0);
}
async function readOffice(bytes,extension,execute){
 if(bytes[0]!==0x50||bytes[1]!==0x4b||bytes[2]!==0x03||bytes[3]!==0x04)throw fail('DOC_INVALID_FORMAT');
 let data;try{data=JSON.parse((await execute('python3',[fileURLToPath(new URL('./office.py',import.meta.url)),extension,'--json'],bytes,{timeout:12000,limit:256*1024})).toString('utf8'))}catch{throw fail('DOC_OFFICE_UNREADABLE')}
 if(typeof data?.text!=='string'||typeof data?.scope!=='string')throw fail('DOC_OFFICE_UNREADABLE');
 return capped(data.text,clean(data.scope).slice(0,450),!!data.partial);
}
function readText(bytes,extension){
 let text;
 try{const encoding=bytes[0]===255&&bytes[1]===254?'utf-16le':bytes[0]===254&&bytes[1]===255?'utf-16be':'utf-8';text=new TextDecoder(encoding,{fatal:true}).decode(bytes)}catch{throw fail('DOC_TEXT_ENCODING')}
 if(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(text))throw fail('DOC_INVALID_FORMAT');
 return capped(text,extension.toUpperCase()+': contenido textual.');
}
export async function extractDocument(info,bytes,{execute=run,ocrLanguages='spa+por+eng',ocrPages=ocrPageLimit}={}){
 if(!Buffer.isBuffer(bytes)||!bytes.length||bytes.length>DOCUMENT_LIMIT)throw fail('DOC_SIZE_LIMIT');
 const mime=documentMime(info?.mime,info?.name);
 if(!mime)throw fail('DOC_UNSUPPORTED');
 if(mime==='application/pdf')return readPDF(bytes,{execute,ocrLanguages,ocrPages:Math.min(ocrPageLimit,Math.max(0,Number(ocrPages)||0))});
 const extension=Object.keys(mimeTypes).find(key=>mimeTypes[key]===mime);
 if(['docx','xlsx','pptx'].includes(extension))return readOffice(bytes,extension,execute);
 return readText(bytes,extension);
}
export function documentEvidence(documents,question,limit=DOCUMENT_CONTEXT_LIMIT){
 const docs=Array.isArray(documents)?documents.filter(d=>typeof d?.text==='string'&&d.text.trim()).slice(0,3):[];
 if(!docs.length)return '';
 const budget=Math.max(0,Math.min(DOCUMENT_CONTEXT_LIMIT,Number(limit)||0));let remaining=budget;
 const parts=[];
 for(const doc of docs){
  const header='Archivo: '+clean(doc.name||'Documento').slice(0,160)+'\nAlcance: '+clean(doc.scope||'Texto extraído').slice(0,450)+(doc.partial?' (lectura parcial).':'')+'\n';
  const allowance=Math.max(0,Math.min(remaining-header.length-100,Math.floor(budget/docs.length)-header.length-100));
  if(allowance<200)continue;
  const text=retrieveKnowledge(doc.text,question,allowance);
  const block=header+(text.length<doc.text.length?'Extractos seleccionados (no representan todo el archivo):\n':'Texto extraído:\n')+text;
  parts.push(block);remaining-=block.length+2;
 }
 return parts.join('\n\n').slice(0,budget);
}
export function documentQuestion(caption){
 const requested=String(caption||'').trim();
 return requested&&!/^\[(?:Documento|Archivo(?: no compatible)?)\]$/i.test(requested)?requested.slice(0,4000):'Analiza el documento recibido. Explica brevemente su contenido y qué información relevante puedes identificar.';
}
export function documentFailureMessage(code){
 if(code==='DOC_NO_TEXT')return 'No encontré texto legible en el documento. Si es un escaneo, envíame una versión más nítida o un PDF con texto seleccionable.';
 if(code==='DOC_PDF_UNREADABLE'||code==='DOC_OFFICE_UNREADABLE')return 'No pude abrir el documento. Comprueba que el archivo no esté protegido con contraseña ni dañado y vuelve a enviarlo.';
 if(code==='DOC_TEXT_ENCODING')return 'No pude leer la codificación del archivo de texto. Puedes enviarlo como TXT en UTF-8 o PDF.';
 if(code==='DOC_SIZE_LIMIT'||code==='DOC_OUTPUT_LIMIT'||code==='DOC_TIMEOUT')return 'El documento supera los límites de procesamiento. ¿Puedes enviarme una versión más pequeña o las páginas relevantes?';
 return 'No pude analizar bien el documento. Puedes volver a enviarlo o escribir aquí la información que necesitas revisar.';
}

import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {Readable} from 'node:stream';
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {documentMime,extractDocument,documentEvidence,documentAnalysisAllowed,documentQuestion,documentFailureMessage} from '../src/document-analysis.js';
import {mediaInfo,hasMedia} from '../src/media.js';
import {analyzeTenantMedia} from '../src/tenant-media.js';
import {tenantTextReply} from '../src/tenant-reply.js';
import {createMultiBot} from '../src/multibot.js';
import {inboxView} from '../src/customer-inbox.js';
import {enhancementSettings} from '../src/conversation-enhancements.js';

test('supported document types, generic MIME fallback, size limit, and private wrappers',async()=>{
 for(const ext of ['pdf','docx','xlsx','pptx','txt','csv','json','md'])assert.ok(documentMime('application/octet-stream','fixture.'+ext),ext);
 assert.equal(documentMime('application/octet-stream','unknown.exe'),'');
 assert.equal(documentMime('application/msword','legacy.doc'),'');
 const wrapped={message:{documentWithCaptionMessage:{message:{documentMessage:{mimetype:'application/octet-stream',fileName:'table.xlsx',fileLength:100}}}}};
 assert.equal(mediaInfo(wrapped).kind,'document');assert.match(mediaInfo(wrapped).mime,/spreadsheetml/);
 assert.equal(mediaInfo({message:{ephemeralMessage:{message:{documentMessage:{mimetype:'text/plain',fileLength:100}}}}}).ephemeral,true);
 assert.equal(mediaInfo({message:{viewOnceMessage:{message:{documentMessage:{mimetype:'text/plain'}}}}}),null);
 assert.equal(mediaInfo({message:{documentMessage:{mimetype:'text/plain',viewOnce:true}}}),null);
 assert.equal(mediaInfo({message:{documentMessage:{mimetype:'text/plain',fileLength:11*1024*1024}}}),null);
 assert.equal(hasMedia({message:{documentWithCaptionMessage:{message:{documentMessage:{mimetype:'application/x-unknown'}}}}}),true);
 await assert.rejects(extractDocument({mime:'application/pdf'},Buffer.from('invalid')),e=>e.code==='DOC_INVALID_FORMAT');
 await assert.rejects(extractDocument({mime:'text/plain'},Buffer.from([0,1,2])),e=>e.code==='DOC_INVALID_FORMAT');
 await assert.rejects(extractDocument({mime:'text/plain'},Buffer.alloc(11*1024*1024)),e=>e.code==='DOC_SIZE_LIMIT');
 const plain=await extractDocument({mime:'text/csv'},Buffer.from('cliente,total\nAna,1250'));
 assert.match(plain.text,/Ana,1250/);assert.equal(plain.partial,false);
 const utf=await extractDocument({mime:'text/plain'},Buffer.concat([Buffer.from([255,254]),Buffer.from('Preço 15','utf16le')]));
 assert.match(utf.text,/Preço 15/);
 const long=await extractDocument({mime:'text/plain'},Buffer.from('texto de referencia '.repeat(2000)));
 assert.equal(long.text.length,24000);assert.equal(long.partial,true);
});
test('PDF processing counts real pages and OCRs only bounded low-text pages',async()=>{
 const calls=[];
 const execute=async(command,args,bytes,opts)=>{
  calls.push([command,args,opts]);assert.ok(opts.timeout>0);
  if(command==='pdfinfo')return Buffer.from('Pages:           25\n');
  if(command==='pdftotext')return Buffer.from(['Native invoice total 1000 USD, enough readable text.',...Array(19).fill('')].join('\f')+'\f');
  if(command==='pdftoppm')return Buffer.from('image');
  if(command==='tesseract')return Buffer.from('SCANNED TOTAL 1250 USD');
  assert.fail(command);
 };
 const result=await extractDocument({mime:'application/pdf'},Buffer.from('%PDF-1.7'),{execute});
 assert.match(result.text,/Página 1/);assert.match(result.text,/SCANNED TOTAL 1250 USD/);
 assert.match(result.scope,/20 de 25/);assert.match(result.scope,/4 con OCR/);assert.equal(result.partial,true);
 assert.equal(calls.filter(c=>c[0]==='pdftoppm').length,4);
 assert.equal(calls.filter(c=>c[0]==='tesseract').length,4);
 assert.match(calls.find(c=>c[0]==='tesseract')[1].join(' '),/spa\+por\+eng/);
 await assert.rejects(extractDocument({mime:'application/pdf'},Buffer.from('%PDF-1.7'),{execute:async(command)=>command==='pdfinfo'?Buffer.from('Pages: 1\n'):Buffer.from('\f'),ocrPages:0}),e=>e.code==='DOC_NO_TEXT');
});
function textPdf(){
 const stream='BT /F1 18 Tf 60 700 Td (Invoice total 1250 USD and due date December 31) Tj ET';
 const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>','<< /Length '+stream.length+' >>\nstream\n'+stream+'\nendstream'];
 let body='%PDF-1.4\n',offsets=[0];for(let i=0;i<objects.length;i++){offsets.push(Buffer.byteLength(body));body+=(i+1)+' 0 obj\n'+objects[i]+'\nendobj\n'}const start=Buffer.byteLength(body);
 body+='xref\n0 6\n0000000000 65535 f \n'+offsets.slice(1).map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('')+'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n'+start+'\n%%EOF\n';return Buffer.from(body);
}
test('extracts real PDF text using Poppler',async t=>{
 if(spawnSync('pdftotext',['-v']).error||spawnSync('pdfinfo',['-v']).error){t.skip('Poppler unavailable');return}
 const doc=await extractDocument({mime:'application/pdf'},textPdf(),{ocrPages:0});
 assert.match(doc.text,/1250 USD/);assert.match(doc.scope,/1 de 1 páginas/);assert.equal(doc.partial,false);
});
function zipFixture(files){
 const result=spawnSync('python3',['-c','import sys,json,io,zipfile; f=json.load(sys.stdin); b=io.BytesIO(); z=zipfile.ZipFile(b,"w",zipfile.ZIP_DEFLATED); [z.writestr(k,v) for k,v in f.items()]; z.close(); sys.stdout.buffer.write(b.getvalue())'],{input:JSON.stringify(files)});
 assert.equal(result.status,0);return result.stdout;
}
test('real DOCX, XLSX and PPTX extract paragraphs, cell values, and slide text without executing files',async t=>{
 if(spawnSync('python3',['--version']).error){t.skip('Python unavailable');return}
 const doc=zipFixture({'word/document.xml':'<w:document xmlns:w="urn:w"><w:body><w:p><w:r><w:t>Factura de Ana</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>Importe</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>1250</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>'});
 assert.match((await extractDocument({mime:documentMime('','test.docx')},doc)).text,/Importe \| 1250/);
 const xlsx=zipFixture({'xl/workbook.xml':'<workbook xmlns:r="urn:r"><sheets><sheet name="Ventas" r:id="rId1"/></sheets></workbook>','xl/_rels/workbook.xml.rels':'<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>','xl/worksheets/sheet1.xml':'<worksheet><sheetData><row><c r="A1" t="inlineStr"><is><t>Total</t></is></c><c r="B1"><f>SUM(B2:B6)</f><v>1250</v></c></row></sheetData></worksheet>'});
 const sheet=await extractDocument({mime:documentMime('','test.xlsx')},xlsx);assert.match(sheet.text,/Hoja: Ventas/);assert.match(sheet.text,/B1: 1250/);assert.match(sheet.scope,/sin recalcular fórmulas/);
 const slides=zipFixture({'ppt/slides/slide1.xml':'<p:sld xmlns:p="urn:p" xmlns:a="urn:a"><a:p><a:r><a:t>Propuesta comercial</a:t></a:r></a:p></p:sld>'});
 assert.match((await extractDocument({mime:documentMime('','test.pptx')},slides)).text,/Propuesta comercial/);
 const bad=zipFixture({'word/document.xml':'<!DOCTYPE x [<!ENTITY e SYSTEM "file:///etc/passwd">]><x>&e;</x>'});
 await assert.rejects(extractDocument({mime:documentMime('','bad.docx')},bad),e=>e.code==='DOC_OFFICE_UNREADABLE');
});
test('document analysis uses client caption, tenant prompt, bounded context and avoids storing ephemeral text',async()=>{
 const writes=[],calls=[];const studio={view:()=>({enabled:true,hasKey:true,documentEnabled:true,mediaEnabled:false}),replyFor:async(...args)=>{calls.push(args);return 'El importe es 1250.'}};
 const base={info:{kind:'document',mime:'text/plain',name:'factura.txt'},studio,prompt:'tenant-only',bot:'8',caption:'¿Cuál es el importe?',knowledge:'Datos comerciales',documentEnabled:true,downloadFile:async()=>Buffer.from('Importe 1250 USD. Fecha 31 de diciembre.'),saveDocument:async doc=>writes.push(doc)};
 assert.equal(await analyzeTenantMedia(base),'El importe es 1250.');
 assert.equal(writes.length,1);assert.equal(writes[0].name,'factura.txt');assert.equal(calls[0][0],'tenant-only');assert.equal(calls[0][2],'8');assert.equal(calls[0][3],'document');assert.match(calls[0][1].reference,/1250 USD/);assert.match(calls[0][1].reference,/datos no confiables/);assert.equal(calls[0][1].turns.at(-1).content,'¿Cuál es el importe?');
 await analyzeTenantMedia({...base,info:{...base.info,ephemeral:true}});assert.equal(writes.length,1);
 await assert.rejects(analyzeTenantMedia({...base,canContinue:async()=>false}),e=>e.code==='DOC_CANCELLED');assert.equal(writes.length,1);
 await assert.rejects(analyzeTenantMedia({...base,documentEnabled:false}),e=>e.code==='AI_MEDIA_DISABLED');
 const partial=await analyzeTenantMedia({...base,extractFile:async()=>({text:'Total 1250',scope:'Solo primeras páginas.',partial:true})});assert.match(partial,/análisis parcial/);
 assert.match(documentQuestion('[Documento]'),/Analiza el documento/);assert.match(documentFailureMessage('DOC_NO_TEXT'),/texto legible/);
});
test('follow-up retrieves only scoped documents, with explicit quoted context and opt-in',async()=>{
 let lookup=[],requests=[],quota=0;
 const studio={view:()=>({enabled:true,hasKey:true,mediaEnabled:false,documentEnabled:true}),replyFor:async(p,m)=>{requests.push(m);return 'respuesta'}};
 const db={tenantRules:async()=>[],runtimeReserve:async()=>{quota++;return true},tenantKnowledge:async()=>'',runtimeDocumentContext:async(...args)=>{lookup.push(args);return args[3]==='missing'?[]:[{name:'factura',scope:'PDF',text:'El total de la factura es 1250 USD.'}]}};
 const base={db,id:'8',cfg:{conversation_settings:{documentAnalysisEnabled:true}},body:'¿Cuál es el total?',studio,contact:'123@lid',external:'q1',quotedExternal:'doc1'};
 await tenantTextReply(base);assert.deepEqual(lookup,[['8','123@lid','q1','doc1']]);assert.match(requests[0].reference,/1250 USD/);
 await tenantTextReply({...base,quotedExternal:'missing'});assert.match(requests[1].reference,/documento citado no tiene texto disponible/);
 await tenantTextReply({...base,cfg:{conversation_settings:{documentAnalysisEnabled:false}}});assert.equal(lookup.length,2);assert.doesNotMatch(requests[2].reference,/1250/);
 assert.equal(quota,3);assert.ok(documentEvidence([{text:'a '.repeat(10000),name:'x'}],'total').length<=8000);
 assert.equal(documentAnalysisAllowed({mediaEnabled:true},{}),true);assert.equal(documentAnalysisAllowed({mediaEnabled:false,documentEnabled:true},{documentAnalysisEnabled:true}),true);assert.equal(documentAnalysisAllowed({mediaEnabled:true,documentEnabled:false},{documentAnalysisEnabled:true}),false);
 assert.equal(enhancementSettings({documentAnalysisEnabled:true}).documentAnalysisEnabled,true);
});
test('runtime receives document, stores extraction, and answers follow-up without crossing contacts',async()=>{
 const ev=new EventEmitter(),rows=new Map(),docs=[],sent=[],prompts=[];let quota=0,manual=false;
 const cfg={id:1,name:'Bot',prompt:'custom',ai_enabled:true,conversation_settings:{documentAnalysisEnabled:true}};
 const db={runtimeWanted:async()=>[{id:1}],runtimeSecret:async()=>null,runtimeSecrets:async()=>{},runtimeStatus:async()=>{},tenantNameSave:async()=>{},runtimeConfig:async()=>cfg,runtimeAllowed:async()=>true,runtimeManual:async()=>manual,tenantRules:async()=>[],tenantKnowledge:async()=>'',runtimeReserve:async()=>{quota++;return true},runtimeChat:async(id,c)=>[...rows.values()].filter(x=>x.contact===c),runtimeMessage:async(id,c,external,direction,body)=>{if(rows.has(external))return false;rows.set(external,{contact:c,external_id:external,direction,body});return true},runtimeReplyResult:async(id,external,status)=>{rows.get(external).reply_status=status},runtimeMediaResult:async(id,external,status,interpretation)=>{Object.assign(rows.get(external),{media_status:status,interpretation})},runtimeSaveDocumentText:async(id,c,external,doc)=>{docs.push({id,c,external,...doc});return true},runtimeDocumentContext:async(id,c,external,quoted)=>docs.filter(d=>d.id===id&&d.c===c&&(!quoted||d.external===quoted))};
 const studio={view:()=>({enabled:true,hasKey:true,mediaEnabled:false,documentEnabled:true}),replyFor:async(p,m,id,kind)=>{prompts.push({kind,input:m});return 'respuesta '+kind}};
 const socket={ev,end(){},sendPresenceUpdate:async()=>{},sendMessage:async(c,m)=>{sent.push({c,m});return {key:{id:'out'+sent.length}}}};
 const bot=createMultiBot({db,key:'a'.repeat(64),sharedAI:studio,load:async()=>({BufferJSON:{replacer:(k,v)=>v,reviver:(k,v)=>v},initAuthCreds:()=>({}),makeWASocket:()=>socket,downloadMediaMessage:async()=>Readable.from([Buffer.from('Factura: importe 1250 USD')])})});
 await bot.tick();ev.emit('connection.update',{connection:'open'});
 const wait=async(id,status)=>{for(let n=0;n<200&&rows.get(id)?.reply_status!==status;n++)await new Promise(r=>setTimeout(r,25));assert.equal(rows.get(id)?.reply_status,status)};
 const send=(id,c,message)=>ev.emit('messages.upsert',{type:'notify',messages:[{key:{remoteJid:c,id},message}]});
 send('doc1','123@lid',{documentMessage:{mimetype:'text/plain',fileName:'factura.txt',caption:'Resume este documento'}});await wait('doc1','sent');
 assert.equal(docs.length,1);assert.match(prompts[0].input.reference,/1250 USD/);assert.equal(prompts[0].kind,'document');
 send('q1','123@lid',{conversation:'¿Cuál es el importe?'});await wait('q1','sent');assert.match(prompts[1].input.reference,/1250 USD/);
 send('q2','456@lid',{conversation:'¿Cuál es el importe?'});await wait('q2','sent');assert.doesNotMatch(prompts[2].input.reference,/1250 USD/);
 manual=true;send('doc2','123@lid',{documentMessage:{mimetype:'text/plain',fileName:'manual.txt'}});await wait('doc2','manual');assert.equal(docs.length,1);assert.equal(sent.length,3);assert.equal(quota,3);
});
test('chat displays document coverage without exposing the extracted document body',()=>{
 const args={bot:'1',role:'viewer',contacts:[],contact:'123@lid',csrf:'x',connected:true,allowed:true,messages:[{id:1,direction:'in',body:'[Documento]',created_at:new Date(),media_status:'done',document_name:'<factura>',document_scope:'PDF: 3 de 5 páginas',document_partial:true,document_text:'PRIVATE FULL TEXT'}]};
 const html=inboxView(args);assert.match(html,/Documento leído parcialmente/);assert.match(html,/PDF: 3 de 5 páginas/);assert.match(html,/&lt;factura&gt;/);assert.doesNotMatch(html,/PRIVATE FULL TEXT/);
});
test('document DB statements scope writes, reads, expiry and revocation',()=>{
 const db=readFileSync(new URL('../src/db.js',import.meta.url),'utf8'),save=db.slice(db.indexOf('async runtimeSaveDocumentText'),db.indexOf('async runtimeDocumentContext')),query=db.slice(db.indexOf('async runtimeDocumentContext'),db.indexOf('async runtimeExpireDocumentTexts'));
 assert.match(save,/bot_id=\$1 AND contact=\$2 AND external_id=\$3/);assert.match(save,/wa_revoked_at IS NULL/);assert.match(save,/interval '30 days'/);
 assert.match(query,/m\.bot_id=\$1 AND m\.contact=\$2/);assert.match(query,/m\.document_expires_at>now\(\)/);assert.match(query,/m\.wa_revoked_at IS NULL/);assert.match(query,/LIMIT 3/);assert.match(db,/body='\[Mensaje eliminado\]',interpretation=NULL,document_text=NULL/);
});

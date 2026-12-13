import test from 'node:test';
import assert from 'node:assert/strict';
import {attachmentMeta,prepareAttachment,MAX_ATTACHMENT,readAttachment} from '../src/chat-attachments.js';
test('allow only supported uploads and sanitize filenames',()=>{assert.equal(attachmentMeta('audio/webm;codecs=opus','voice.webm').kind,'audio');assert.equal(attachmentMeta('application/pdf','../a.pdf').filename,'.._a.pdf');assert.throws(()=>attachmentMeta('text/html','a.html'));assert.throws(()=>attachmentMeta('image/svg+xml','a.svg'))});
test('native WhatsApp payloads for attachments',async()=>{for(const [mime,kind] of [['image/png','image'],['video/mp4','video'],['application/pdf','document']]){const content=Buffer.from('example');const item=await prepareAttachment({mime,filename:'test',content});assert.equal(item.kind,kind);assert.deepEqual(item.payload[kind],content)}});
test('reject oversized and empty bodies',async()=>{await assert.rejects(prepareAttachment({mime:'application/pdf',content:Buffer.alloc(MAX_ATTACHMENT+1)}));await assert.rejects(prepareAttachment({mime:'application/pdf',content:Buffer.alloc(0)}));await assert.rejects(readAttachment({headers:{'content-type':'application/pdf','content-length':MAX_ATTACHMENT+1}}))});

import {optedIn,optedOut} from '../src/conversation-enhancements.js';
test('consent is explicit and revocable',()=>{assert.equal(optedIn('Acepto recibir seguimientos comerciales'),true);assert.equal(optedIn('Hola, quiero información'),false);assert.equal(optedIn('No acepto recibir seguimientos comerciales'),false);assert.equal(optedOut('BAJA'),true)});

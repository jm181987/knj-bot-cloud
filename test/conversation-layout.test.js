import test from 'node:test';
import assert from 'node:assert/strict';
import {page,pageContext} from '../src/layout.js';
import {inboxView} from '../src/customer-inbox.js';
import {readFileSync} from 'node:fs';

const args={bot:'1',role:'owner',contacts:[],messages:[],contact:'123@s.whatsapp.net',csrf:'test-token',connected:true,allowed:true};
test('compact conversation toolbar and composer retain action values',()=>{
  const html=inboxView(args);
  assert.match(html,/class="tenant-mode-form"[^>]*method="post"[^]*?value="manual"/);
  assert.match(html,/class="tenant-consent-menu"[^]*?value="followup-allow"/);
  assert.match(html,/class="tenant-reply-form"[^>]*method="post"[^]*?class="tenant-reply-row"[^]*?value="send"/);
  assert.equal((html.match(/name="csrf" value="test-token"/g)||[]).length,3);
  const manual=inboxView({...args,manual:true,followupConsent:true});
  assert.match(manual,/value="auto"/);
  assert.match(manual,/value="followup-revoke"/);
  assert.match(manual,/Seguimientos permitidos/);
  assert.match(html,/Seguimientos desactivados/);
  const disabled=inboxView({...args,allowed:false});
  assert.doesNotMatch(disabled,/class="tenant-reply-form"|value="followup-allow"/);
  assert.match(disabled,/disabled name="action" value="manual"/);
  assert.doesNotMatch(inboxView({...args,role:'viewer'}),/class="tenant-mode-form"|class="tenant-reply-form"/);
});
test('plan alerts occupy the desktop and mobile nav, not the main conversation column',()=>{
  const html=pageContext.run({role:'owner',portal:true,bot:'1',customerAlerts:true,csrf:'test-token'},()=>page('Conversaciones','<p>Inbox</p>'));
  assert.match(html,/<aside class="desktop-nav" id="desktop-nav">[^]*?<section id="plan-alerts" data-plan-alerts[^]*?<nav aria-label="Menú principal"/);
  assert.match(html,/<dialog id="mobile-menu"[^]*?<section data-plan-alerts[^]*?<nav aria-label="Menú móvil"/);
  assert.match(html,/<details class="fallback-nav">[^]*?<section data-plan-alerts/);
  assert.equal((html.match(/id="plan-alerts"/g)||[]).length,1);
  assert.equal((html.match(/data-plan-alerts/g)||[]).length,3);
  assert.doesNotMatch(html.slice(html.indexOf('<div class="shell">'),html.indexOf('<details class="fallback-nav">')),/id="plan-alerts"/);
  assert.match(html,/id="plan-limit-modal"/);
  assert.doesNotMatch(page('Acceso',''),/data-plan-alerts/);
});
test('compact sidebar updates all navigation copies and preserves the detailed modal',()=>{
  const js=readFileSync(new URL('../src/customer-alerts.js',import.meta.url),'utf8');
  const css=readFileSync(new URL('../src/app.css',import.meta.url),'utf8');
  assert.match(js,/querySelectorAll\('\[data-plan-alerts\]'\)/);
  assert.match(js,/alerts\.map\(u=>usageCard\(u,true\)\)/);
  assert.match(js,/fresh\.map\(u=>usageCard\(u\)\)/);
  assert.match(js,/\/customer-upgrade-request/);
  assert.match(css,/\.tenant-chat-actions\{[^}]*align-items:center/);
  assert.match(css,/\.tenant-reply-row\{[^}]*align-items:flex-end/);
  assert.match(css,/\.sidebar-plan-alerts\{[^}]*max-block-size/);
});
test('toolbar is before history and plain messages have no empty diagnostics',()=>{
  const html=inboxView({...args,messages:[
    {id:1,direction:'out',body:'Hola',created_at:new Date()},
    {id:2,direction:'in',body:'[Audio]',media_status:'queued',reply_status:'processing',created_at:new Date()}
  ]});
  assert.ok(html.indexOf('id="tenant-chat-actions"')<html.indexOf('id="tenant-messages"'));
  assert.ok(html.indexOf('id="tenant-messages"')<html.indexOf('id="tenant-compose"'));
  assert.equal((html.match(/class="message-diagnostics"/g)||[]).length,1);
  assert.doesNotMatch(html,/class="message-diagnostics" open/);
  assert.match(html,/Detalles · Procesando/);
  assert.match(html,/rows="2"/);
});
test('polling refreshes toolbar and preserves disclosures and draft',()=>{
  const js=readFileSync(new URL('../src/customer-inbox-ui.js',import.meta.url),'utf8');
  assert.match(js,/'tenant-chat-actions'/);
  assert.match(js,/old\?\.open&&fresh/);
  assert.match(js,/Never replace an existing composer/);
  assert.match(js,/blocked=!newDraft/);
});

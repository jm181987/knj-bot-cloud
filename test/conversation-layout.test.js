import test from 'node:test';
import assert from 'node:assert/strict';
import {page,pageContext} from '../src/layout.js';
import {inboxView} from '../src/customer-inbox.js';
import {readFileSync} from 'node:fs';

const args={bot:'1',role:'owner',contacts:[],messages:[],contact:'123@s.whatsapp.net',csrf:'test-token',connected:true,allowed:true};
test('conversation actions have separate aligned rows and retain action values',()=>{
  const html=inboxView(args);
  assert.match(html,/class="tenant-action-row"[^>]*method="post"[^]*?value="manual"/);
  assert.match(html,/class="tenant-action-row"[^>]*method="post"[^]*?value="followup-allow"/);
  assert.match(html,/class="tenant-reply-form"[^>]*method="post"[^]*?class="tenant-reply-footer"[^]*?value="send"/);
  assert.equal((html.match(/name="csrf" value="test-token"/g)||[]).length,3);
  const manual=inboxView({...args,manual:true,followupConsent:true});
  assert.match(manual,/value="auto"/);
  assert.match(manual,/value="followup-revoke"/);
  const disabled=inboxView({...args,allowed:false});
  assert.doesNotMatch(disabled,/class="tenant-reply-form"|value="followup-allow"/);
  assert.match(disabled,/disabled name="action" value="manual"/);
  assert.doesNotMatch(inboxView({...args,role:'viewer'}),/class="tenant-action-row"|class="tenant-reply-form"/);
});
test('plan alerts occupy the desktop and mobile nav, not the main conversation column',()=>{
  const html=pageContext.run({role:'owner',portal:true,bot:'1',customerAlerts:true,csrf:'test-token'},()=>page('Conversaciones','<p>Inbox</p>'));
  assert.match(html,/<aside class="desktop-nav">[^]*?<section id="plan-alerts" data-plan-alerts[^]*?<nav aria-label="Menú principal"/);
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
  assert.match(css,/\.tenant-action-row\{[^}]*align-items:center/);
  assert.match(css,/\.tenant-reply-footer\{[^}]*justify-content:space-between/);
  assert.match(css,/\.sidebar-plan-alerts\{[^}]*max-block-size/);
});

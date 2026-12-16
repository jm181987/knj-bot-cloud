import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {page,pageContext} from '../src/layout.js';
const css=readFileSync(new URL('../src/app.css',import.meta.url),'utf8');
const responsive=css.split('/* Responsive workspace: final overrides')[1];
test('mobile overrides retain accessible controls and contained scroll areas',()=>{
  assert.ok(responsive);
  assert.match(responsive,/@media \(max-width: 63\.99rem\)/);
  assert.match(responsive,/\.topbar button \{[^}]*min-height:44px/);
  assert.match(responsive,/\.scroll \{[^}]*overflow:auto/);
  assert.match(responsive,/\.composer textarea \{[^}]*flex:1 1 100%/);
  assert.match(responsive,/#pwa-help,\.plan-limit-modal \{[^}]*margin:auto/);
});
test('mobile clients receive updated stylesheet and keep logout',()=>{
  const html=pageContext.run({role:'owner',csrf:'token'},()=>page('Panel','content'));
  const version=html.match(/app\.css\?v=audio-(\d+)"/);
  assert.ok(version&&Number(version[1])>=23);
  assert.ok(html.includes('app.js?v=audio-'+version[1]+'"'));
  assert.match(html,/class="topbar-logout"/);
  assert.match(html,/id="open-menu"/);
});

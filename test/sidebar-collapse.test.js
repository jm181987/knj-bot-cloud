import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {page,pageContext} from '../src/layout.js';

const read=file=>readFileSync(new URL('../src/'+file,import.meta.url),'utf8');
test('desktop rail is optional and named links stay accessible',()=>{
  const html=pageContext.run({role:'agent',portal:true,bot:'1',path:'/customer-inbox',csrf:'token'},()=>page('Conversaciones','content'));
  assert.match(html,/id="sidebar-toggle"[^>]*aria-controls="desktop-nav" aria-expanded="true"[^>]*hidden/);
  assert.match(html,/<aside class="desktop-nav" id="desktop-nav">/);
  assert.match(html,/title="Conversaciones" aria-current="page"[^]*?<span>Conversaciones<\/span>/);
  assert.match(html,/id="open-menu"[^>]*aria-controls="mobile-menu"/);
  assert.doesNotMatch(page('Acceso','content'),/id="sidebar-toggle"/);
  assert.match(read('app-ui.js'),/knj-sidebar-collapsed/);
  assert.match(read('app-ui.js'),/aria-expanded',String\(!collapsed\)/);
  assert.match(read('app.css'),/@media\(min-width:64rem\)\{[^]*?\.signed\.sidebar-collapsed\{grid-template-columns:4\.5rem minmax\(0,1fr\)/);
});
test('collapsed plan usage keeps a percentage shortcut to the full panel',()=>{
  const js=read('customer-alerts.js'),css=read('app.css');
  assert.match(js,/mini\.textContent=most\.percent\+'%'/);
  assert.match(js,/mini\.addEventListener\('click',\(\)=>\{document\.getElementById\('sidebar-toggle'\)\?\.click\(\)/);
  assert.match(css,/\.sidebar-collapsed \.desktop-nav \.sidebar-plan-alerts>\.plan-usage-card\{display:none\}/);
  assert.match(css,/\.sidebar-collapsed \.desktop-nav \.sidebar-usage-mini\{display:block/);
});

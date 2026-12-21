import test from 'node:test';import assert from 'node:assert/strict';import {page,pageContext} from '../src/layout.js';
test('agent navigation hides privileged links and identifies current route',()=>{const html=pageContext.run({role:'agent',path:'/inbox',csrf:'test'},()=>page('Conversaciones','<h1>Inbox</h1>'));assert.match(html,/aria-current="page"/);assert.match(html,/href="\/inbox"/);assert.doesNotMatch(html,/href="\/ai-studio"/);assert.match(html,/<main id="content"/)});
test('guest page does not expose authenticated navigation',()=>{const html=page('Acceso','<h1>Login</h1>');assert.doesNotMatch(html,/<nav/);assert.match(html,/\/assets\/app.css/)});

test('guest root page carries Meta domain verification tag in head',()=>{const html=page('Acceso','<h1>Login</h1>');assert.match(html,/<head>[^]*<meta name="facebook-domain-verification" content="idvkoc1emd5jmwa494w22jz3ycvwrb">[^]*<\/head>/)});

import test from 'node:test';import assert from 'node:assert/strict';
import {legalPage,serveLegal} from '../src/legal-pages.js';
test('páginas legales ES/PT existen con y sin barra final',()=>{
 for(const p of ['/privacidad','/terminos','/eliminacion-de-datos','/pt/privacidade','/pt/termos','/pt/exclusao-de-dados']){
  assert.match(legalPage(p),/KNJ/);assert.equal(legalPage(p+'/'),legalPage(p));
 }
 assert.equal(legalPage('/no-existe'),null);
});
test('serveLegal responde 200 html y HEAD sin cuerpo',()=>{
 const calls=[];const res={writeHead:(c,h)=>calls.push([c,h]),end:b=>calls.push(b)};
 assert.equal(serveLegal({method:'GET'},res,'/privacidad/'),true);
 assert.equal(calls[0][0],200);assert.match(calls[1],/<html/);
 const calls2=[];const res2={writeHead:(c,h)=>calls2.push(c),end:b=>calls2.push(b)};
 assert.equal(serveLegal({method:'HEAD'},res2,'/pt/termos'),true);assert.equal(calls2[1],'');
 assert.equal(serveLegal({method:'POST'},res2,'/privacidad'),false);
});

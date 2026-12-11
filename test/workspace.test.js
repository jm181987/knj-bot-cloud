import test from 'node:test';import assert from 'node:assert/strict';import {crmInput,ruleInput,matchRule,buildContext} from '../src/workspace.js';
test('CRM validates stage and tags',()=>{assert.deepEqual(crmInput({tags:'a,b',stage:'ganado'}).tags,['a','b']);assert.throws(()=>crmInput({stage:'invalid'}))});
test('rules use first matching normalized keyword',()=>{assert.equal(matchRule([ruleInput({keyword:' Precio ',answer:'100'})],'¿PRECIO?'),'100');assert.equal(matchRule([],'hola'),null)});
test('context contains recent messages and bounded knowledge',()=>{const s=buildContext([{direction:'in',body:'hola'}],'faq','precio');assert.ok(s.includes('Cliente: hola'));assert.ok(s.includes('faq'));assert.ok(s.includes('precio'))});

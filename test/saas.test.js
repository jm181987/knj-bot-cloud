import test from 'node:test';import assert from 'node:assert/strict';import {companyInput,paymentInput} from '../src/saas.js';
test('company record validation',()=>{const f=new URLSearchParams({name:'Demo',slug:'demo',domain:'demo.example.com',plan:'pro',status:'trial',currency:'USD',fee:'10.50'});assert.equal(companyInput(f).fee,1050);f.set('domain','https://example.com');assert.throws(()=>companyInput(f))});
test('manual payment validation',()=>{assert.equal(paymentInput(new URLSearchParams({company:'1',reference:'ref',currency:'UYU',value:'100'})).value,10000)});

import test from 'node:test';import assert from 'node:assert/strict';import {inboxView} from '../src/customer-inbox.js';
const args={bot:'1',contacts:[],messages:[],contact:'123@lid',csrf:'x',connected:true,allowed:true};
test('agent and owner can send, viewer sees explicit reason',()=>{for(const role of ['agent','owner'])assert.match(inboxView({...args,role}),/id="tenant-reply-body"/);const html=inboxView({...args,role:'viewer'});assert.doesNotMatch(html,/name="body"/);assert.match(html,/solo|no enviar mensajes/)});
test('offline composer has a refreshable status container',()=>{const html=inboxView({...args,role:'agent',connected:false});assert.match(html,/id="tenant-compose"/);assert.match(html,/automáticamente al reconectar/);assert.doesNotMatch(html,/name="body"/)});

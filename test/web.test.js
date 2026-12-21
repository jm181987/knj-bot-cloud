import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {adminContentSecurityPolicy,createAdmin} from '../src/admin.js';
test('login stays available with no administrator or database',async()=>{
 const admin=createAdmin({db:{},aiEnabled:false,env:{}});
 const server=createServer((req,res)=>admin(req,res));
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 try{const response=await fetch('http://127.0.0.1:'+server.address().port+'/login');assert.equal(response.status,200);assert.match(await response.text(),/KNJ BOT CLOUD/)}finally{server.close()}
});
test('dashboard is protected when the database is unavailable',async()=>{
 const admin=createAdmin({db:{},aiEnabled:false,env:{ADMIN_EMAIL:'admin@example.com',ADMIN_PASSWORD:'test-only-password-123'}});
 const server=createServer((req,res)=>admin(req,res));
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 try{const base='http://127.0.0.1:'+server.address().port;const response=await fetch(base+'/dashboard',{redirect:'manual'});assert.equal(response.status,303);assert.equal(response.headers.get('location'),'/login');assert.equal((await fetch(base+'/login')).status,200)}finally{server.close()}
});
test('channels CSP form-action allows explicit public origin and Facebook OAuth redirect',()=>{
 const csp=adminContentSecurityPolicy('/channels',{});
 assert.match(csp,/form-action 'self' https:\/\/bots\.knjpro\.site https:\/\/www\.facebook\.com https:\/\/facebook\.com;/);
 assert.doesNotMatch(adminContentSecurityPolicy('/dashboard',{}),/facebook\.com/);
 assert.match(adminContentSecurityPolicy('/channels',{CHANNEL_PUBLIC_BASE_URL:'https://panel.example.com/base'}),/form-action 'self' https:\/\/panel\.example\.com https:\/\/www\.facebook\.com/);
});

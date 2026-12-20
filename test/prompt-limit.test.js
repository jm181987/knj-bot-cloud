import test from 'node:test';import assert from 'node:assert/strict';
import {PROMPT_MAX_LENGTH} from '../src/prompt-limit.js';
import {settingsFields} from '../src/management-api-validation.js';
import {assistantView} from '../src/bot-settings.js';

test('prompt limit is 20000 across API validation and editor UI',()=>{
 assert.equal(PROMPT_MAX_LENGTH,20000);
 assert.equal(settingsFields({prompt:'a'.repeat(20000)}).prompt.length,20000);
 assert.throws(()=>settingsFields({prompt:'a'.repeat(20001)}),/prompt/);
 const html=assistantView({c:{prompt:'hola',model:'m',enabled:true,editable:true},csrf:'x'});
 assert.match(html,/id="assistant-prompt"[^>]*maxlength="20000"/);
 assert.match(html,/id="prompt-count">4 \/ 20\.000</);
});

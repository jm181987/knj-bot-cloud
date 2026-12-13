import test from 'node:test';
import assert from 'node:assert/strict';
import {speechWithFallback} from '../src/speech.js';
test('unsupported gateway speech uses local synthesis',async()=>{
 const audio=Buffer.from('OggS example');let reason;
 assert.equal(await speechWithFallback(async()=>{throw Object.assign(Error(),{code:'AI_TTS_HTTP_404'})},async()=>audio,v=>reason=v),audio);
 assert.equal(reason,'AI_TTS_HTTP_404');
});
test('successful remote speech skips local synthesis',async()=>{
 assert.equal(await speechWithFallback(async()=> 'remote',async()=>{throw Error('unexpected')}),'remote');
});
test('both failures propagate for text fallback',async()=>{
 await assert.rejects(speechWithFallback(async()=>{throw Error('remote')},async()=>{throw Error('local')}),/local/);
});

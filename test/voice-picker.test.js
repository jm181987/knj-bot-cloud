import test from 'node:test';
import assert from 'node:assert/strict';
import {voices,sampleVoice,sampleText} from '../src/voice-picker.js';
test('only prebuilt local voices can be previewed',()=>{
 assert.equal(sampleVoice('neural-female'),'neural-female');
 assert.equal(sampleVoice('neural-male'),'neural-male');
 for(const value of ['../secret','alloy','',null,'neural-female.ogg'])assert.equal(sampleVoice(value),null);
 assert.equal(new Set(voices.map(v=>v.id)).size,voices.length);
 assert.ok(sampleText.length>20);
});

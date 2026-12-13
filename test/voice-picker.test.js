import test from 'node:test';
import assert from 'node:assert/strict';
import {voices,sampleVoice,sampleText,voiceSpeed,sampleFor} from '../src/voice-picker.js';
test('only prebuilt local voices can be previewed',()=>{
 assert.equal(sampleVoice('neural-female'),'neural-female');
 assert.equal(sampleVoice('neural-male'),'neural-male');
 for(const value of ['../secret','alloy','',null,'neural-female.ogg'])assert.equal(sampleVoice(value),null);
 assert.equal(new Set(voices.map(v=>v.id)).size,voices.length);
 assert.ok(sampleText.length>20);
});

test('local Brazilian voices and bounded speed',()=>{assert.equal(sampleVoice('br-faber'),'br-faber');assert.match(sampleFor('br-cadu'),/Olá/);assert.equal(voiceSpeed(),0.85);assert.equal(voiceSpeed('0.75'),0.75);assert.throws(()=>voiceSpeed(2));assert.throws(()=>voiceSpeed('bad'))});

test('Daniela is selectable and has a Rioplatense sample',()=>{assert.equal(sampleVoice('ar-daniela'),'ar-daniela');assert.match(sampleFor('ar-daniela'),/andás/);const v=voices.find(x=>x.id==='ar-daniela');assert.equal(v.model,'es_AR-daniela-medium');assert.equal(v.speaker,0)});

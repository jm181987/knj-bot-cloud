import test from 'node:test';
import assert from 'node:assert/strict';
import {renderHome} from '../src/home.js';
test('home contains product identity and health link',()=>{assert.match(renderHome(),/KNJ BOT CLOUD/);assert.match(renderHome(),/href="\/health"/);assert.match(renderHome(),/facebook-domain-verification/);});

import test from 'node:test';
import assert from 'node:assert/strict';
import {databasePoolMax} from '../src/pool-config.js';

test('database pool size defaults to the historical 4 and is bounded',()=>{
 assert.equal(databasePoolMax({}),4);
 assert.equal(databasePoolMax({DATABASE_POOL_MAX:''}),4);
 assert.equal(databasePoolMax({DATABASE_POOL_MAX:'12'}),12);
 assert.equal(databasePoolMax({DATABASE_POOL_MAX:'32'}),32);
 for(const bad of ['0','33','-1','1.5','abc',' 8'])assert.throws(()=>databasePoolMax({DATABASE_POOL_MAX:bad}),/DATABASE_POOL_MAX/);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { market, kntqPerBlob } from './blob-market.mjs';
const word = n => n.toString(16).padStart(64,'0');
const log = {address:market.manager,topics:[market.swap,market.pool],data:'0x'+[0n,0n,2n<<96n,0n,0n,0n].map(word).join('')};
test('currency1 per currency0 uses squared sqrt price',()=>assert.equal(kntqPerBlob(log),'4.'+'0'.repeat(36)));
for (const [name, change] of Object.entries({removed:{removed:true},manager:{address:market.token},pool:{topics:[market.swap,'0x00']},malformed:{data:'0x'},zero:{data:'0x'+'0'.repeat(384)}})) {
  test('rejects '+name,()=>assert.throws(()=>kntqPerBlob({...log,...change})));
}

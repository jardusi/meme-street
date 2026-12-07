import test from 'node:test';
import assert from 'node:assert/strict';
import {feeds,trigger} from './feeds.mjs';
test('unique directional identities and exact thresholds from last accepted price',()=>{
 assert.equal(new Set(feeds.map(f=>f.poolId)).size,feeds.length);
 for(const deviationBps of [50n,200n]){
  const state={policy:{deviationBps,heartbeat:300n,staleAfter:420n},price:10000n,observedAt:1n};
  const check=(price,observedAt=2n)=>trigger(state,{price,observedAt});
  assert.equal(check(10000n+deviationBps-1n),null);
  assert.equal(check(10000n+deviationBps),'deviation');
  assert.equal(check(10000n-deviationBps),'deviation');
  assert.equal(check(10000n,300n),null);
  assert.equal(check(10000n,301n),'heartbeat');
  assert.equal(check(20000n,1n),null);
 }
});

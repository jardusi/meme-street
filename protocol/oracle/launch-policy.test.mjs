import test from 'node:test';
import assert from 'node:assert/strict';
import {debtLimit,closedMarketPlan} from './launch-policy.mjs';
test('draft native ceilings reject excess and rehearsal starts closed',()=>{
 for(const [unit,n] of [['HYPE',10000],['KNTQ',100000]]){
  assert.equal(debtLimit(unit,String(n)),BigInt(n)*10n**18n);
  assert.throws(()=>debtLimit(unit,n+'.000000000000000001'));
  const plan=closedMarketPlan('0x'+'11'.repeat(20),'0x'+'22'.repeat(20),'0x'+'33'.repeat(32),unit);
  assert.ok(plan[2].data.endsWith('0'.repeat(64)));
 }
 assert.throws(()=>debtLimit('USDC','1'));
});

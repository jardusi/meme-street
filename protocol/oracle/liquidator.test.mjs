import {test} from 'node:test';
import assert from 'node:assert/strict';
import {sweep} from './liquidator.mjs';

test('skip stale, cleared and boundary loans, deduplicate, enforce per-call cap',async()=>{
 const errors=[],calls=[];
 await sweep({wallets:['stale','done','boundary','due','due'],cap:100n,
  read:async(name,[who])=>{
   if(name==='outstanding')return who==='done'?0n:200n;
   if(name==='pledgedBalance')return 1000n;
   if(name==='liquidationBonusBps')return 500n;
   if(who==='stale')throw Error('expired');
   return who==='boundary'?10n**18n:1n;
  },valuation:async()=>300n,onError:w=>errors.push(w),submit:(...a)=>calls.push(a)});
 assert.deepEqual(errors,['stale']);
 assert.deepEqual(calls,[['due',100n,350n]]);
});

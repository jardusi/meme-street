import test from 'node:test';
import assert from 'node:assert/strict';
import {unsafe} from './safety.mjs';
test('guardian detects missing, stale, blocked and invalid spot in both directions',()=>{
 const w=10n**18n,s={price:w},q={checkedAt:100,state:'ready',spot:String(w)};
 for(const reverse of [false,true]){
   for(const n of [6n,10n,14n])assert.equal(unsafe({...q,spot:String(w*n/10n)},s,reverse,101),false);
   for(const bad of [null,{...q,state:'blocked'},{...q,spot:'0'}])
     assert.equal(unsafe(bad,s,reverse,101),true);
   assert.equal(unsafe(q,s,reverse,45100),true);
 }
});

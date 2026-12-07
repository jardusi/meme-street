import test from 'node:test';
import assert from 'node:assert/strict';
import {average} from './window.mjs';
const series=()=>Array.from({length:11},(_,i)=>({time:i*30,price:1000n}));
test('clips the first interval and weights by elapsed seconds',()=>{
 const p=series();p[0].time=-10;p[0].price=1100n;assert.equal(average(p),1010n);
});
test('blocks gaps, missing history, replay and zero price',()=>{
 for(const edit of [p=>p.shift(),p=>p.splice(4,1),p=>p[2].time=30,p=>p.at(-1).price=0n]){
   const p=series();edit(p);assert.throws(()=>average(p));
 }
});

test('rallies and crashes remain valid observations',()=>{for(const spot of [600n,1400n]){const p=series();p.at(-1).price=spot;assert.equal(average(p),1000n)}});

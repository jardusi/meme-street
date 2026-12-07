import assert from 'node:assert/strict';
import test from 'node:test';
import {observe} from './rank-worker.mjs';
const tokens=Array.from({length:6},(_,i)=>({symbol:'T'+i,address:'0x'+String(i+1).padStart(40,'0'),poolId:'0x'+String(i+1).padStart(64,'0'),quote:{symbol:'HYPE'},marketCapUsd:6-i}));
test('requires continuous observations across the full 48 hours in each direction',()=>{
 let s={},now=100000,interval=300000;
 const sample=(top)=>{s=observe(s,top,{},now);now+=interval};
 for(let i=0;i<576;i++)sample(tokens);
 assert.equal(s.markets[tokens[0].address].listed,false);
 sample(tokens);assert.equal(s.markets[tokens[0].address].tag,'New pool');
 sample(tokens.slice(1));assert.ok(s.markets[tokens[0].address].windDownAt);
 sample(tokens);assert.equal(s.markets[tokens[0].address].windDownAt,null);
 sample(tokens.slice(1));now+=3600000;sample(tokens.slice(1));
 for(let i=0;i<575;i++)sample(tokens.slice(1));
 assert.equal(s.markets[tokens[0].address].listed,true);
 sample(tokens.slice(1));assert.equal(s.markets[tokens[0].address].listed,false);
});

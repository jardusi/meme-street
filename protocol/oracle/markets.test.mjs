import test from 'node:test';
import assert from 'node:assert/strict';
import { topFive, tokenIsFirst, quotePrice, manager } from './markets.mjs';

const address=i=>'0x'+i.toString(16).padStart(40,'0');
const word=i=>BigInt(i).toString(16).padStart(64,'0');
const markets=Array.from({length:6},(_,i)=>({address:address(i+1),poolId:'0x'+word(i),symbol:'BLOB',marketCapUsd:10-i,quote:{address:address(0)}}));
const m=markets[0];
const init={address:manager,topics:['0xdd466e674ea557f56295e2d0218a125ea4b4f0f6f3307b95f85e6110838d6438',m.poolId,'0x'+word(0),'0x'+word(1)]};
const swap={address:manager,topics:['0x40e9cecb9f5f1f1c5b9c97dec2917b7ee92e57ba5563708daca94dd84ad7112f',m.poolId],data:'0x'+[0,0,2n<<96n,0,0,0].map(word).join('')};
test('ranking follows addresses even when symbols collide',()=>assert.deepEqual(topFive(markets),markets.slice(0,5)));
test('rejects duplicate addresses, incomplete and unordered rankings',()=>{
  for(const list of [[m,...markets],[m],markets.toReversed()]) assert.throws(()=>topFive(list));
});
test('initialize event pins token and quote; wrong same-symbol token fails',()=>{
  assert.equal(tokenIsFirst([init],m),false);
  assert.throws(()=>tokenIsFirst([init],{...m,address:markets[1].address}));
  assert.throws(()=>tokenIsFirst([{...init,address:address(7)}],m));
});
test('decimal adjustment and both price directions',()=>{
  assert.equal(Number(quotePrice(swap,m.poolId,true,18,18)),4);
  assert.equal(Number(quotePrice(swap,m.poolId,false,18,18)),0.25);
  assert.equal(Number(quotePrice(swap,m.poolId,true,6,18)),4e-12);
});
test('rejects wrong pool, removed event and invalid encoding',()=>{
  assert.throws(()=>quotePrice(swap,markets[1].poolId,true,18,18));
  for(const change of [{removed:true},{data:'0x'}]) assert.throws(()=>quotePrice({...swap,...change},m.poolId,true,18,18));
});

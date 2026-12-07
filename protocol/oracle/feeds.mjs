import {readFileSync} from 'node:fs';
import {getAddress,id,keccak256,toBeHex,ZeroAddress} from 'ethers';
export const registry=JSON.parse(readFileSync(new URL('../../dist/elysium-markets.json',import.meta.url)));
export const usdc=getAddress('0xb47c4c8f73f009cc0c0d3f92b388d13e293f0b65');
export const books={
 [ZeroAddress]:['@107','0x0d01dc56dcaaca66ad901c959b4011ec'],
 '0xe45a355d9e9cad2ad85f2d03e3ee3102a036acf0':['@334','0xbd31bd605c0a1b82c72aae3587f9061f']
};
export const nativePairs=process.argv.includes('--native');
export const nativeHype=getAddress('0x'+'ee'.repeat(20));
export const assets=JSON.parse(readFileSync(new URL('./assets.json',import.meta.url))).map(m=>{
 const base=getAddress(m.address),bridge=getAddress(m.quote.address).toLowerCase();
 if(!books[bridge]||base===usdc)throw Error('Unsupported route');
 const slot=BigInt(keccak256(m.poolId+toBeHex(6,32).slice(2)));
 const feeds=[false,true].map(reverse=>{
   const unit=nativePairs?(bridge===ZeroAddress?nativeHype:getAddress(bridge)):usdc;
   const [collateral,asset]=reverse?[unit,base]:[base,unit];
   const poolId=nativePairs&&!reverse?m.poolId:id([nativePairs?'MS:99901:direct300:v1':'MS:99901:arithmetic300:v2',m.poolId,bridge,books[bridge][1],collateral,asset].join('/'));
   return {collateral,asset,poolId,reverse,slot,enabled:(nativePairs?m.publishNative:m.publish)===true&&m.directions?.includes(reverse?'reverse':'direct'),
     floor:BigInt(m.minActiveLiquidity||0),market:Object.values(registry.markets).find(x=>x.collateral===collateral&&x.asset===asset)};
 });
 return {...m,bridge,feeds,slot};
});
if(new Set(assets.map(m=>m.address.toLowerCase())).size!==assets.length)throw Error('Duplicate token');
export const feeds=assets.flatMap(m=>m.feeds);
export function trigger(state,report){
 const {heartbeat,deviationBps,staleAfter}=state.policy;
 if(!heartbeat||!deviationBps||staleAfter<=heartbeat)throw Error('Missing policy');
 const time=BigInt(report.observedAt),price=BigInt(report.price);
 if(price<=0n||time<=state.observedAt)return null;
 if(!state.price)return 'initial';
 const delta=price>state.price?price-state.price:state.price-price;
 if(delta*10000n>=state.price*deviationBps)return 'deviation';
 return time-state.observedAt>=heartbeat?'heartbeat':null;
}


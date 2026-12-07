import {readFileSync,writeFileSync,renameSync,existsSync} from 'node:fs';
import {setTimeout as delay} from 'node:timers/promises';
import {pathToFileURL} from 'node:url';
import {topFive} from './markets.mjs';
const period=48*3600000,interval=5*60000;
export function observe(prior,tokens,deployed,now){
 const ranked=topFive(tokens);
 const byAddress=new Map(ranked.map((token,i)=>[token.address.toLowerCase(),{token,rank:i+1}]));
 const markets={};
 for(const address of new Set([...byAddress.keys(),...Object.keys(prior.markets||{}),...Object.keys(deployed)])){
  const hit=byAddress.get(address),old=prior.markets?.[address];
  const inside=!!hit,continuous=now>=prior.checked&&now-prior.checked<=interval*2;
  const since=continuous&&old?.inside===inside?old.since:now;
  let listed=old?.listed??!!deployed[address],listedAt=old?.listedAt||0;
  if(now-since>=period&&listed!==inside){listed=inside;if(listed)listedAt=now}
  const symbol=hit?.token.symbol||old?.symbol||deployed[address]?.split('/')[0];
  const quote=hit?.token.quote?.symbol||old?.quote||deployed[address]?.split('/')[1];
  markets[address]={symbol,quote,rank:hit?.rank||null,inside,since,listed,listedAt,
   windDownAt:listed&&!inside?since+period:null,
   tag:listed?(listedAt&&now-listedAt<period?'New pool':hit?.rank===1?'Hot pool':''):''};
 }
 return {checked:now,markets};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const file='../dist/market-ranking.json';
 for(;;){
  try{
   const r=await fetch('https://montraxyz.com/api/tokens?sort=mcap&limit=10',{headers:{Accept:'application/json','User-Agent':'MemeStreetOracle/0.1'},signal:AbortSignal.timeout(15000)});
   if(!r.ok)throw Error('Montra HTTP '+r.status);
   const markets=JSON.parse(readFileSync('../dist/elysium-markets.json')).markets;
   const deployed=Object.fromEntries(Object.entries(markets).map(([name,m])=>[m.collateral.toLowerCase(),name]));
   const prior=existsSync(file)?JSON.parse(readFileSync(file)):{};
   const result=observe(prior,(await r.json()).tokens,deployed,Date.now());
   writeFileSync(file+'.tmp',JSON.stringify(result));renameSync(file+'.tmp',file);
  }catch(e){console.error(new Date().toISOString(),e.message)}
  if(process.argv.includes('--once'))break;
  await delay(interval);
 }
}

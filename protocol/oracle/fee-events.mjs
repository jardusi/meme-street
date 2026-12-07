import {Interface,getAddress,formatUnits} from 'ethers';
export const events=new Interface(['event PoolTopup(address indexed pool,uint8 indexed source,address indexed asset,uint256 amount)']);
export function decode(log,reg,time){
 const {pool,source,asset,amount}=events.parseLog(log).args;
 const entry=Object.entries(reg.markets).find(([,m])=>getAddress(m.market)===pool&&getAddress(m.asset)===asset);
 if(!entry||![1n,2n].includes(source)||amount<=0n||log.removed)throw Error('Unknown funding event');
 return {pool:entry[0],asset:entry[0].split('/')[1],amount:formatUnits(amount,18),funder:source===1n?'Token fees':'Platform fees',date:new Date(time*1000).toISOString().slice(0,10),txHash:log.transactionHash,index:log.index};
}

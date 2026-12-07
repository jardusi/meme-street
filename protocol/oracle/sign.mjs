import { parseUnits } from 'ethers';

export const reportTypes = {Report: [
  ['poolId','bytes32'], ['base','address'], ['quote','address'], ['price','uint256'],
  ['observedAt','uint64'], ['sourceBlockHash','bytes32']
].map(([name,type])=>({name,type}))};

export function observation(snapshot, market) {
  const [whole, fraction = ''] = market.quotePrice.split('.');
  return {poolId:market.poolId, base:market.address, quote:market.quoteAddress,
    price:parseUnits(whole+'.'+fraction.slice(0,18),18),
    observedAt:Math.floor(Date.parse(snapshot.blockTime)/1000), sourceBlockHash:snapshot.blockHash};
}

export function signObservation(wallet, verifyingContract, report, chainId=99901) {
  return wallet.signTypedData({name:'Meme Street Spot Oracle',version:'1',chainId,verifyingContract},reportTypes,report);
}

export async function signGuarded(wallet, verifyingContract, report, anchor, chainId=99901){
  const {TypedDataEncoder}=await import('ethers');
  return wallet.signTypedData({name:'Meme Street Spot Oracle',version:'1',chainId,verifyingContract},
    {Guarded:[{name:'reportHash',type:'bytes32'},{name:'anchor',type:'uint160'}]},
    {reportHash:TypedDataEncoder.hashStruct('Report',reportTypes,report),anchor});
}

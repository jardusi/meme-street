import {parseUnits, getAddress, Interface} from 'ethers';
import {readFileSync} from 'node:fs';
// Draft ceilings for outstanding principal per isolated market. No default activation.
export const ceilings=Object.freeze({HYPE:parseUnits('10000',18),KNTQ:parseUnits('100000',18)});
export function debtLimit(unit,reviewedAmount){
 if(!Object.hasOwn(ceilings,unit))throw Error('Unsupported debt asset');
 const requested=parseUnits(reviewedAmount,18);
 if(requested<0n||requested>ceilings[unit])throw Error('Outside proposed ceiling');
 return requested;
}
// Unsigned configuration for closed-pool rehearsals only.
export function closedMarketPlan(market,oracle,feed,unit){
 const abi=new Interface(JSON.parse(readFileSync(new URL('../artifacts/contracts_MarketFactory_sol_IsolatedMarket.abi',import.meta.url))));
 return [['setDepositCap',[0n]],['configurePricing',[200,7000,600,3000,1000,500]],
 ['configureLimits',[market,oracle,feed,2500,5000,debtLimit(unit,'0')]]].map(([fn,args])=>({to:getAddress(market),data:abi.encodeFunctionData(fn,args)}));
}

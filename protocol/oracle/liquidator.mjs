import {renameSync} from 'node:fs';
import assert from 'node:assert/strict';
import { Contract, JsonRpcProvider, Wallet, getAddress } from 'ethers';
import { readFileSync,writeFileSync,unlinkSync,existsSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
const W=10n**18n, native='0x'+'ee'.repeat(20);
const min=(a,b)=>a<b?a:b;

// Recheck even without new Borrowed events: prices and interest change.
export async function sweep({wallets,read,valuation,cap,submit,onError}){
 for(const who of new Set(wallets)){
  try{
   const owed=await read('outstanding',[who]);
   if(!owed)continue;
   const pledged=await read('pledgedBalance',[who]);
   if(await read('healthFactor',[who,pledged])>=W)continue;
   const value=await valuation(pledged);
   const factor=10000n+await read('liquidationBonusBps',[]);
   const cover=value*10000n/factor;
   const amount=min(min(owed,cap),cover);
   if(!amount)throw Error('No recoverable amount');
   const floor=pledged*(amount*factor/10000n)/value;
   if(!floor)throw Error('Collateral rounds to zero');
   // Allow accrued interest through inclusion, bounded by operator limit.
   const maximum=min(min(owed+owed/10000n+1n,cap),cover);
   await submit(who,maximum,floor);
  }catch(e){if(!onError||e.fatal)throw e;onError(who,e);}
 }
}

const abi=name=>JSON.parse(readFileSync(new URL('../artifacts/'+name+'.abi',import.meta.url)));
const token=['function decimals() view returns(uint8)','function balanceOf(address) view returns(uint256)','function allowance(address,address) view returns(uint256)'];
const logError=(id,e)=>console.error(new Date().toISOString(),id,e.code|| (e.local?e.message:'check position, oracle and RPC'));
function check(ok,msg){if(!ok)throw Object.assign(Error(msg),{local:true})}
export async function start(env,once=false){
 // Separate explicit allowlist. Amounts in smallest debt units. Never use deployer keys implicitly.
 const configs=JSON.parse(readFileSync(env.LIQUIDATOR_MARKETS));
 assert(Array.isArray(configs)&&configs.length);
 const p=new JsonRpcProvider(env.ELYSIUM_RPC_URL,99901,{batchMaxCount:1});
 assert.equal((await p.getNetwork()).chainId,99901n);
 const live=env.LIQUIDATOR_BROADCAST==='yes';
 const wallet=live?new Wallet(env.LIQUIDATOR_KEY,p):null;
 const journal=new URL(once?'../fork.pending.local.json':'../liquidator.pending.local.json',import.meta.url);
 if(once)check(new URL(env.ELYSIUM_RPC_URL).hostname==='127.0.0.1' && (await p.send('web3_clientVersion',[])).toLowerCase().includes('anvil'),'Fork only');
 if(live)check(!existsSync(journal),'Reconcile pending transaction before restart');
 const gasCap=BigInt(env.LIQUIDATOR_MAX_GAS_WEI||0);
 assert(!live||gasCap>0n);
 const markets=configs.map(c=>{
  assert(Number.isSafeInteger(c.fromBlock)&&c.fromBlock>0&&typeof c.maxRepay==='string'&&BigInt(c.maxRepay)>0n);
  for(const k of ['market','collateral','debt','oracle'])c[k]=getAddress(c[k]);
  assert(/^0x[0-9a-f]{64}$/i.test(c.poolId));
  return {...c,next:c.fromBlock,wallets:new Set(),m:new Contract(c.market,abi('contracts_MarketFactory_sol_IsolatedMarket'),wallet||p)};
 });
 async function tick(c){
  const {m}=c, head=await p.getBlock('latest');
  check(head&&head.number>=c.fromBlock,'Invalid deployment block');
  const checkpoint='scan-'+c.market+'.local.json';
  if((!once||env.USE_FORK_CHECKPOINT)&&!c.last&&existsSync(checkpoint)){
   const saved=JSON.parse(readFileSync(checkpoint));
   if(saved.from===c.fromBlock&&saved.number<=head.number){
    c.last=saved;c.next=saved.number+1;c.wallets=new Set(saved.wallets.map(getAddress));
   }
  }
  if(c.last&&(await p.getBlock(c.last.number))?.hash!==c.last.hash){c.next=c.fromBlock;c.wallets.clear()}
  const tag={blockTag:head.number};
  const read=async(name,args=[])=>{
   const result=await m[name](...args,tag);
   if(name==='outstanding'&&result===0n)c.wallets.delete(args[0]);
   return result;
  };
  for(let i=c.next;i<=head.number;i+=10000){
   const events=await m.queryFilter(m.filters.Borrowed(),i,Math.min(head.number,i+9999));
   for(const e of events)c.wallets.add(e.args.borrower);
  }
  check((await p.getBlock(head.number)).hash===head.hash,'Chain changed during scan');
  c.last=head;c.next=head.number+1;
  if(!once){
   writeFileSync(checkpoint+'.tmp',JSON.stringify({from:c.fromBlock,number:head.number,hash:head.hash,wallets:[...c.wallets]}));
   renameSync(checkpoint+'.tmp',checkpoint);
  }
  const isNative=a=>a.toLowerCase()===native;
  const unit=async a=>isNative(a)?W:10n**await new Contract(a,token,p).decimals(tag);
  const oracle=new Contract(c.oracle,abi('contracts_SpotOracle_sol_SpotOracle'),p);
  await sweep({wallets:c.wallets,read,cap:BigInt(c.maxRepay),onError:once?undefined:logError,
   valuation:async pledged=>{
  for(const [field,key] of Object.entries({collateralToken:'collateral',debtToken:'debt',priceOracle:'oracle',oraclePool:'poolId'}))
   check((await read(field)).toLowerCase()===c[key].toLowerCase(),'Market configuration mismatch');
    return pledged*await oracle.liquidationPrice(c.poolId,c.collateral,c.debt,tag)/await unit(c.collateral)*await unit(c.debt)/W},
   submit:async(who,maximum,floor)=>{
    console.log('Eligible',c.market,who,String(maximum),String(floor));
    if(!live)return;
    const sale=new Contract(getAddress(c.executor),abi(c.fundedSale?'contracts_CollateralSale_sol_CollateralSale':'contracts_LiquidationSale_sol_LiquidationSale'),wallet);
    check(await sale.market()===c.market && await sale.operator()===wallet.address && await sale.manager()===getAddress(c.manager),'Wrong sale executor');
    let tx;
    if(c.fundedSale){
     // Try smaller fills when the DEX cannot cover the complete sale.
     let args,gasLimit;
     for(let n=maximum,attempt=0;n>0n&&attempt<6;n/=2n,attempt++){
      const candidate=[who,n,head.timestamp+60];
      try{
       await sale.execute.staticCall(...candidate);
       gasLimit=(await sale.execute.estimateGas(...candidate))*125n/100n;
       args=candidate;break;
      }catch(e){if(e.code!=='CALL_EXCEPTION')throw e}
     }
     check(args,'No executable collateral sale');
     const fees=await p.getFeeData();
     const maxPriorityFeePerGas=1000000n,maxFeePerGas=fees.maxFeePerGas??fees.gasPrice;
     check(maxFeePerGas>0n&&maxFeePerGas*gasLimit<=gasCap,'Execution gas ceiling exceeded');
     check(await p.getBalance(wallet.address)>=maxFeePerGas*gasLimit,'Insufficient gas');
     tx=await wallet.populateTransaction({...await sale.execute.populateTransaction(...args),type:2,gasLimit,maxFeePerGas,maxPriorityFeePerGas});
    }else{
    check(typeof c.minProfit==='string' && BigInt(c.minProfit)>0n,'Missing minimum profit');
    const value=isNative(c.debt)?maximum:0n;
    if(!value){
     const debt=new Contract(c.debt,token,p);
     check(await debt.balanceOf(wallet.address)>=maximum&&await debt.allowance(wallet.address,sale.target)>=maximum,'Insufficient debt token balance or allowance');
    }
    const args=[who,maximum,floor,BigInt(c.minProfit),head.timestamp+60,{value}];
    await sale.execute.staticCall(...args);
    const gasLimit=(await sale.execute.estimateGas(...args))*12n/10n;
    const gasPrice=(await p.getFeeData()).gasPrice;
    check(gasPrice>0n&&gasPrice*gasLimit<=gasCap,'Execution gas ceiling exceeded');
    if(value){
     args[3]+=gasLimit*gasPrice;
     await sale.execute.staticCall(...args);
    }
    check(await p.getBalance(wallet.address)>=value+gasCap,'Insufficient HYPE');
    tx=await wallet.populateTransaction({...await sale.execute.populateTransaction(...args),type:0,gasLimit,gasPrice});
    }
    const raw=await wallet.signTransaction(tx);
    const {keccak256}=await import('ethers');
    try{
     writeFileSync(journal,JSON.stringify({hash:keccak256(raw),market:c.market,who}),{flag:'wx'});
     const receipt=await (await p.broadcastTransaction(raw)).wait(1,60000);
     check(receipt?.status===1,'Failed liquidation');
     console.log('Liquidated',who,receipt.hash);
     unlinkSync(journal);
    }catch{throw Object.assign(Error('Reconcile pending liquidation journal'),{fatal:true,local:true})}
   }});
 }
 if(once){try{for(const c of markets)await tick(c)}finally{p.destroy()}return}
 for(;;){
  for(const c of markets)try{await tick(c)}catch(e){if(e.fatal)throw e;logError(c.market,e)}
  await delay(5000);
 }
}
if(import.meta.main)start(process.env).catch(e=>{logError('Worker stopped',e);process.exit(1)});

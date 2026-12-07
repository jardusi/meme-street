import solc from 'solc';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Wallet, Interface, AbiCoder, concat, hexlify, getBytes } from 'ethers';
import { createVM } from '@ethereumjs/vm';
import { createBlock } from '@ethereumjs/block';
import { createAddressFromString } from '@ethereumjs/util';
import { observation, signObservation, signGuarded } from './sign.mjs';

const fixture={blockTime:'2026-12-02T16:10:38Z',blockHash:'0x'+'ab'.repeat(32),
  prices:[{poolId:'0x'+'12'.repeat(32),address:'0x'+'11'.repeat(20),quoteAddress:'0x'+'22'.repeat(20),quotePrice:'0.00123456789'}]};
const snapshot=process.env.ORACLE_TEST_SNAPSHOT ? JSON.parse(readFileSync(process.env.ORACLE_TEST_SNAPSHOT)) : fixture;
const artifact=name=>readFileSync(new URL('../artifacts/'+name,import.meta.url),'utf8').trim();
test('proxy verifies quorum reports and enforces freshness for consumers',async()=>{
  const vm=await createVM();
  const signers=[Wallet.createRandom(),Wallet.createRandom()].sort((a,b)=>a.address.toLowerCase().localeCompare(b.address.toLowerCase()));
  const sender=createAddressFromString(signers[0].address);
  const abi=new Interface(JSON.parse(artifact('contracts_SpotOracle_sol_SpotOracle.abi')));
  const now=Math.floor(Date.parse(snapshot.blockTime)/1000);
  const chain=vm.common.chainId();
  async function call(data,to,time=now,caller=sender) {
    const block=createBlock({header:{timestamp:BigInt(time)}},{common:vm.common});
    return vm.evm.runCall({block,caller,to,data:getBytes(data),gasLimit:15000000n});
  }
  function success(result){assert.equal(result.execResult.exceptionError,undefined);return result}
  const impl=success(await call('0x'+artifact('contracts_SpotOracle_sol_SpotOracle.bin'))).createdAddress.toString();
  const init=abi.encodeFunctionData('initialize',[sender.toString(),signers.map(s=>s.address),2,60]);
  const proxyCode='0x'+artifact('@openzeppelin_contracts_proxy_ERC1967_ERC1967Proxy_sol_ERC1967Proxy.bin');
  const proxy=success(await call(concat([proxyCode,AbiCoder.defaultAbiCoder().encode(['address','bytes'],[impl,init])]))).createdAddress;
  const send=(name,args,time)=>call(abi.encodeFunctionData(name,args),proxy,time);
  async function rejects(name,args,time,error){
    const result=await send(name,args,time);
    assert.equal(result.execResult.exceptionError?.error,'revert');
    assert.equal(abi.parseError(hexlify(result.execResult.returnValue)).name,error);
  }
  success(await send('setTransmitter',[sender.toString(),true]));
  for(const market of snapshot.prices){
    const report=observation(snapshot,market);
    const sigs=await Promise.all(signers.map(s=>signObservation(s,proxy.toString(),report,chain)));
    const key=[report.poolId,report.base,report.quote];
    await rejects('publish',[report,[sigs[0],sigs[0]]],now,'UnauthorizedSignature');
    await rejects('publish',[{...report,price:report.price+1n},sigs],now,'UnauthorizedSignature');
    await rejects('publish',[report,sigs],now+61,'Expired');
    await rejects('publish',[report,sigs],now-1,'Expired');
    success(await send('publish',[report,sigs]));
    const stored=success(await send('latest',key));
    assert.equal(abi.decodeFunctionResult('latest',stored.execResult.returnValue)[0].price,report.price);
    await rejects('publish',[report,sigs],now,'InvalidReport');
    await rejects('latest',key,now+61,'Expired');
  }
  for(const [byte,bps] of [['cd',50],['de',200]]){
    const key=['0x'+byte.repeat(32),'0x'+byte.repeat(20),fixture.prices[0].quoteAddress];
    success(await send('setPolicy',[...key,bps,300,420]));
    const submit=async(t,price,reject=false)=>{
      const r={poolId:key[0],base:key[1],quote:key[2],sourceBlockHash:fixture.blockHash,price,observedAt:t};
      const sigs=await Promise.all(signers.map(s=>signObservation(s,proxy.toString(),r,chain)));
      if(reject)await rejects('publish',[r,sigs],t,'NotDue');
      else success(await send('publish',[r,sigs],t));
    };
    await submit(now,10000);
    await submit(now+1,10000+bps-1,true);
    await submit(now+2,10000+bps);
    await submit(now+3,9500);
    await submit(now+302,9500,true);
    await submit(now+303,9500);
    success(await send('latest',key,now+723));
    await rejects('latest',key,now+724,'Expired');
    await rejects('setPolicy',[...key,bps,300,900],now+724,'InvalidConfiguration');
  }
  {
    const dex=createAddressFromString('0x'+'87'.repeat(20));
    const setWord=n=>vm.stateManager.putCode(dex,getBytes('0x61'+n.toString(16).padStart(4,'0')+'60005260206000f3'));
    await setWord(1000);
    const r={...observation(fixture,fixture.prices[0]),base:'0x'+'ba'.repeat(20),poolId:'0x'+'bb'.repeat(32),observedAt:now};
    const key=[r.poolId,r.base,r.quote];
    success(await send('setPolicy',[...key,50,300,420]));
    success(await send('setRoute',[...key,dex.toString(),r.poolId,990]));
    const sigs=await Promise.all(signers.map(s=>signGuarded(s,proxy.toString(),r,1000,chain)));
    await rejects('publish',[r,sigs],now,'InvalidReport');
    await rejects('publishGuarded',[r,sigs,1001],now,'UnauthorizedSignature');
    success(await send('setTransmitter',[sender.toString(),false]));
    await rejects('publishGuarded',[r,sigs,1000],now,'UnauthorizedSignature');
    success(await send('setTransmitter',[sender.toString(),true]));
    success(await send('publishGuarded',[r,sigs,1000]));
    success(await send('latest',key,now+1));
    await setWord(1300);success(await send('latest',key,now+2));
    for(const n of [775,989]){
      await setWord(n);await rejects('latest',key,now+2,'UnsafePrice');
    }
    const guardian=createAddressFromString(signers[1].address);
    success(await send('setGuardian',[guardian.toString()]));
    const guardianHalt=t=>call(abi.encodeFunctionData('halt',key.slice(1)),proxy,t,guardian);
    const recovered=async(t)=>{
      const next={...r,observedAt:t};
      const sigs=await Promise.all(signers.map(s=>signGuarded(s,proxy.toString(),next,1000,chain)));
      return [next,sigs,1000];
    };
    success(await guardianHalt(now+3));
    await rejects('publishGuarded',await recovered(now+4),now+4,'UnsafePrice');
    await setWord(1000);
    await rejects('latest',key,now+5,'UnsafePrice');
    success(await send('publishGuarded',await recovered(now+5),now+5));
    success(await send('latest',key,now+5));
    success(await send('halt',key.slice(1),now+6));
    success(await guardianHalt(now+7));
    success(await send('publishGuarded',await recovered(now+8),now+8));
    await rejects('latest',key,now+8,'UnsafePrice');
  }
  const replacement=Wallet.createRandom().address;
  success(await send('replaceReporter',[signers[0].address,replacement]));
  const blocked={...observation(fixture,fixture.prices[0]),poolId:'0x'+'ee'.repeat(32),observedAt:now};
  const oldSigs=await Promise.all(signers.map(s=>signObservation(s,proxy.toString(),blocked,chain)));
  await rejects('publish',[blocked,oldSigs],now,'UnauthorizedSignature');
  success(await send('replaceReporter',[replacement,signers[0].address]));
  // Deterministic series, independent of the optional live single-block snapshot.
  const report = observation(fixture,fixture.prices[0]);
  report.poolId = '0x'+'ac'.repeat(32);
  const key = [report.poolId,report.base,report.quote];
  const wad = 10n**18n;
  async function publish(time,price) {
    const r = {...report,observedAt:time,price};
    const sigs = await Promise.all(signers.map(s=>signObservation(s,proxy.toString(),r,chain)));
    success(await send('publish',[r,sigs],time));
  }
  const expiry = now+300;
  await publish(now,wad);
  for (let t=60;t<=300;t+=60) await publish(now+t,t<180 ? wad : 2n*wad);
  const settled = success(await send('expiryPrice',[...key,expiry],expiry+900));
  assert.equal(abi.decodeFunctionResult('expiryPrice',settled.execResult.returnValue)[0],14n*wad/10n);
  await rejects('expiryPrice',[...key,expiry+1],expiry+1,'MissingCoverage');
  await publish(expiry+121,wad);
  await rejects('expiryPrice',[...key,expiry+121],expiry+121,'MissingCoverage');

  const marketAbi = new Interface(JSON.parse(artifact('contracts_MarketFactory_sol_IsolatedMarket.abi')));

  // Stub ERC-20 metadata: collateral has 18 decimals and debt has 6.
  for(const [token,decimals] of [[report.base,'12'],[report.quote,'06']]){
    await vm.stateManager.putCode(createAddressFromString(token),getBytes('0x60'+decimals+'60005260206000f3'));
  }
  const factoryAbi=new Interface(JSON.parse(artifact('contracts_MarketFactory_sol_MarketFactory.abi')));
  const factoryImpl=success(await call('0x'+artifact('contracts_MarketFactory_sol_MarketFactory.bin'))).createdAddress;
  const factoryInit=factoryAbi.encodeFunctionData('initialize',[sender.toString()]);
  const factory=success(await call(concat([proxyCode,AbiCoder.defaultAbiCoder().encode(['address','bytes'],[factoryImpl.toString(),factoryInit])]))).createdAddress;
  success(await call(factoryAbi.encodeFunctionData('createMarket',[report.base,report.quote]),factory));
  const registered=success(await call(factoryAbi.encodeFunctionData('markets',[report.base,report.quote]),factory));
  const marketProxy=createAddressFromString(factoryAbi.decodeFunctionResult('markets',registered.execResult.returnValue)[0]);
  // A real ERC-20 balance transition exercises both transfer and capacity accounting.
  const source = 'pragma solidity ^0.8.30; contract Token {uint8 public constant decimals=6; mapping(address=>uint256) public balanceOf; mapping(address=>mapping(address=>uint256)) public allowance; function approve(address to,uint256 n) external returns(bool){allowance[msg.sender][to]=n;return true;} function mint(address a,uint256 n) external {balanceOf[a]+=n;} function transfer(address to,uint256 n) external returns(bool){balanceOf[msg.sender]-=n;balanceOf[to]+=n;return true;} function transferFrom(address from,address to,uint256 n) external returns(bool){allowance[from][msg.sender]-=n;balanceOf[from]-=n;balanceOf[to]+=n;return true;}}';
  const compiled=JSON.parse(solc.compile(JSON.stringify({language:'Solidity',sources:{'Token.sol':{content:source}},settings:{outputSelection:{'*':{'*':['abi','evm.deployedBytecode.object']}}}}))).contracts['Token.sol'].Token;
  const assetAddress=createAddressFromString(report.quote);
  await vm.stateManager.putCode(assetAddress,getBytes('0x'+compiled.evm.deployedBytecode.object));
  success(await call(new Interface(compiled.abi).encodeFunctionData('mint',[sender.toString(),100n]),assetAddress));
  const approve=(asset,owner)=>vm.evm.runCall({caller:owner,to:asset,data:getBytes(new Interface(compiled.abi).encodeFunctionData('approve',[marketProxy.toString(),2n**256n-1n])),gasLimit:100000n});
  success(await approve(assetAddress,sender));
  const current=expiry+121;
  const marketCall=(method,args,caller=sender,time=current)=>vm.evm.runCall({block:createBlock({header:{timestamp:BigInt(time)}},{common:vm.common}),caller,to:marketProxy,data:getBytes(marketAbi.encodeFunctionData(method,args)),gasLimit:5000000n});
  assert.ok((await marketCall('deposit',[1])).execResult.exceptionError);
  success(await marketCall('setDepositCap',[50]));
  success(await marketCall('deposit',[45]));
  assert.ok((await marketCall('deposit',[6])).execResult.exceptionError);
  success(await marketCall('deposit',[5]));
  assert.ok((await marketCall('deposit',[1])).execResult.exceptionError);
  success(await marketCall('withdraw',[10]));
  const room=success(await marketCall('remainingDepositCapacity',[]));
  assert.equal(marketAbi.decodeFunctionResult('remainingDepositCapacity',room.execResult.returnValue)[0],10n);
  const user=signers[1].address, usdc=10n**6n;
  const borrower=createAddressFromString(user);
  const token=new Interface(compiled.abi);
  const collateral=createAddressFromString(report.base);
  await vm.stateManager.putCode(collateral,getBytes('0x'+compiled.evm.deployedBytecode.object));
  const mint=async(asset,account,n)=>success(await call(token.encodeFunctionData('mint',[account.toString(),n]),asset));
  const balance=async(asset,account)=>token.decodeFunctionResult('balanceOf',success(await call(token.encodeFunctionData('balanceOf',[account.toString()]),asset)).execResult.returnValue)[0];
  const read=async(name,args=[],t=current)=>marketAbi.decodeFunctionResult(name,success(await marketCall(name,args,sender,t)).execResult.returnValue)[0];
  await mint(assetAddress,sender,200n*usdc);
  await mint(collateral,borrower,100n*usdc);
  success(await approve(collateral,borrower));
  success(await approve(assetAddress,borrower));
  success(await marketCall('setDepositCap',[200n*usdc]));
  success(await marketCall('deposit',[100n*usdc]));
  success(await marketCall('configureLimits',[marketProxy.toString(),proxy.toString(),report.poolId,3000,6000,100n*usdc]));
  success(await marketCall('configurePricing',[250,8000,800,3200,1000,500]));
  success(await marketCall('pledge',[100n*usdc],borrower));
  assert.equal(await balance(collateral,marketProxy),100n*usdc);
  assert.ok((await marketCall('borrow',[31n*usdc],borrower)).execResult.exceptionError);
  success(await marketCall('borrow',[30n*usdc],borrower));
  assert.equal(await balance(assetAddress,borrower),30n*usdc);
  assert.equal(await read('healthFactor',[user,100n*usdc]),2n*wad);
  assert.ok((await marketCall('release',[1n],borrower)).execResult.exceptionError);
  assert.ok((await marketCall('liquidate',[user,usdc,0])).execResult.exceptionError);
  // Halt from the reverse direction. Leave ample borrowing headroom.
  await mint(collateral,borrower,10n*usdc);
  success(await send('halt',[key[2],key[1]],current));
  success(await marketCall('pledge',[10n*usdc],borrower));
  await rejects('latest',key,current,'UnsafePrice');
  await rejects('resume',key,current,'UnsafePrice');
  assert.ok((await marketCall('borrow',[usdc],borrower)).execResult.exceptionError);
  assert.ok((await marketCall('release',[usdc],borrower)).execResult.exceptionError);
  await publish(current+1,wad);
  await rejects('latest',key,current+1,'UnsafePrice');
  success(await send('resume',key,current+1));
  await rejects('latest',[key[0],key[2],key[1]],current+1,'UnsafePrice');
  // Leave a small margin for one second of accrued interest.
  success(await marketCall('release',[9n*usdc],borrower,current+1));
  success(await send('halt',[key[1],key[2]],current+2));
  const later=current+86400;
  assert.ok((await marketCall('borrow',[1],borrower,later)).execResult.exceptionError);
  const owed=await read('outstanding',[user],later);
  assert.ok(owed>30n*usdc);
  await mint(assetAddress,borrower,owed-30n*usdc);
  success(await marketCall('repay',[user,owed],borrower,later));
  assert.equal(await read('outstanding',[user],later),0n);
  assert.equal(await read('protocolFees',[],later),(owed-30n*usdc)/10n);
  assert.ok(await read('claimable',[sender.toString()],later)>0n);
  success(await marketCall('claimInterest',[],sender,later));
  success(await marketCall('release',[101n*usdc],borrower,later));
  assert.equal(await balance(collateral,borrower),110n*usdc);
  await publish(later,wad);
  success(await send('resume',key,later));
  success(await marketCall('pledge',[100n*usdc],borrower,later));
  success(await marketCall('borrow',[30n*usdc],borrower,later));
  await publish(later+1,wad*4n/10n);
  success(await marketCall('liquidate',[user,10n*usdc,26n*usdc],sender,later+1));
  assert.equal(await balance(collateral,sender),26250000n);
  assert.ok(await read('outstanding',[user],later+1)<21n*usdc);
  const receiverName='contracts_FeeReceiver_sol_FeeReceiver';
  const rx=new Interface(JSON.parse(artifact(receiverName+'.abi')));
  const rImpl=success(await call('0x'+artifact(receiverName+'.bin'))).createdAddress;
  const initRx=rx.encodeFunctionData('initialize',[sender.toString(),factory.toString(),report.quote]);
  const receiver=success(await call(concat([proxyCode,AbiCoder.defaultAbiCoder().encode(['address','bytes'],[rImpl.toString(),initRx])]))).createdAddress;
  const receiverCall=(name,args=[],value=0n,caller=sender,when=later+1)=>vm.evm.runCall({caller,to:receiver,value,data:getBytes(name?rx.encodeFunctionData(name,args):'0x'),block:createBlock({header:{timestamp:BigInt(when)}},{common:vm.common}),gasLimit:5000000n});
  const reserve=marketProxy.toString();
  success(await receiverCall('setSource',[reserve,2]));
  success(await receiverCall('setLimit',[reserve,100]));
  success(await marketCall('routeProtocolFees',[receiver.toString(),100],sender,later+1));
  assert.ok((await receiverCall('topUp',[reserve,1,100])).execResult.exceptionError);
  success(await receiverCall('topUp',[reserve,2,50]));
  success(await receiverCall('recover',[reserve,2,50]));
  success(await marketCall('setStatus',[1],sender,later+1));
  assert.ok((await marketCall('borrow',[1],borrower,later+1)).execResult.exceptionError);
  success(await marketCall('repay',[user,30n*usdc],borrower,later+100));
  success(await marketCall('withdraw',[100n*usdc+40n],sender,later+100));
  assert.equal(await read('totalDeposited',[],later+100),0n);

  // Two borrowers, one native reserve. A fresh lower rate changes each limit separately.
  const native='0x'+'ee'.repeat(20), f='0x'+'fe'.repeat(32), k=[f,report.base,native];
  const t=later+200;
  success(await call(factoryAbi.encodeFunctionData('createMarket',k.slice(1)),factory,t));
  const addr=success(await call(factoryAbi.encodeFunctionData('markets',k.slice(1)),factory,t));
  const m=createAddressFromString(factoryAbi.decodeFunctionResult('markets',addr.execResult.returnValue)[0]);
  let clock=t;
  const act=(name,args,caller=sender,value=0n)=>vm.evm.runCall({block:createBlock({header:{timestamp:BigInt(clock)}},{common:vm.common}),caller,value,to:m,data:getBytes(marketAbi.encodeFunctionData(name,args)),gasLimit:5000000n});
  const acc=await vm.stateManager.getAccount(sender);acc.balance=500n*wad;await vm.stateManager.putAccount(sender,acc);
  success(await act('configureLimits',[m.toString(),proxy.toString(),f,4500,6000,100n*wad]));
  success(await act('configurePricing',[250,8000,800,3200,1000,500]));
  success(await act('setDepositCap',[100n*wad]));
  assert.ok((await act('deposit',[100n*wad])).execResult.exceptionError);
  success(await act('deposit',[100n*wad],sender,100n*wad));
  for(const who of [sender,borrower]){
    await mint(collateral,who,100n*usdc);
    success(await vm.evm.runCall({caller:who,to:collateral,data:getBytes(token.encodeFunctionData('approve',[m.toString(),100n*usdc])),gasLimit:500000n}));
    success(await act('pledge',[100n*usdc],who));
  }
  const dex=createAddressFromString('0x'+'88'.repeat(20));
  const one=(1n<<96n)/1000000n;
  const down=one*11952286n/10000000n;
  const mark=n=>vm.stateManager.putCode(dex,getBytes('0x7f'+n.toString(16).padStart(64,'0')+'60005260206000f3'));
  await mark(one);
  success(await send('setPolicy',[...k,50,300,420],clock));
  success(await send('setRoute',[...k,dex.toString(),f,500],clock));
  async function update(price,anchor){
    const r={...report,poolId:f,quote:native,observedAt:clock,price};
    const sigs=await Promise.all(signers.map(s=>signGuarded(s,proxy.toString(),r,anchor,chain)));
    success(await send('publishGuarded',[r,sigs,anchor],clock));
  }
  await update(wad,one);
  success(await act('borrow',[42n*wad],borrower));
  await mark(one/2n);
  assert.ok((await act('borrow',[46n*wad])).execResult.exceptionError);
  await mark(down);
  assert.ok((await act('borrow',[33n*wad])).execResult.exceptionError);
  success(await act('borrow',[wad]));
  success(await act('repay',[sender.toString(),wad],sender,wad));
  clock+=3600;
  await update(7n*wad/10n,down);
  assert.ok((await act('borrow',[wad],borrower)).execResult.exceptionError);
  success(await act('borrow',[20n*wad]));
  success(await send('halt',k.slice(1),clock));
  assert.ok((await act('liquidate',[user,wad,1],sender,wad)).execResult.exceptionError);
  clock++;await update(7n*wad/10n,down);
  success(await act('liquidate',[user,wad,1],sender,wad));
  assert.ok((await act('borrow',[wad])).execResult.exceptionError);
  success(await act('repay',[sender.toString(),21n*wad],sender,21n*wad));
  success(await act('withdraw',[wad]));
  const fund=(name,args=[],value=0n,caller=sender)=>receiverCall(name,args,value,caller,clock);
  const target=m.toString();
  success(await fund(null,[],1n));
  success(await fund(null,[],1n));
  assert.ok((await fund('payTreasury',[native])).execResult.exceptionError);
  success(await fund('setSource',[sender.toString(),1]));
  success(await fund(null,[],2n*wad));
  success(await fund('setLimit',[target,wad]));
  assert.ok((await fund('topUp',[target,1,2n*wad])).execResult.exceptionError);
  assert.ok((await fund('topUp',[target,1,wad],0n,borrower)).execResult.exceptionError);
  const funded=success(await fund('topUp',[target,1,wad]));
  const {decode}=await import('./fee-events.mjs');
  const [,topics,data]=funded.execResult.logs.at(-1);
  const row=decode({topics:topics.map(x=>hexlify(x)),data:hexlify(data)}, {markets:{'TEST/HYPE':{market:target,asset:native}}},clock);
  assert.equal(row.amount,'1.0');assert.equal(row.funder,'Token fees');
  success(await fund('recover',[target,1,wad]));
  assert.equal(rx.decodeFunctionResult('available',success(await fund('available',[1,native])).execResult.returnValue)[0],wad+1n);
  assert.equal(rx.decodeFunctionResult('treasuryOwed',success(await fund('treasuryOwed',[native])).execResult.returnValue)[0],wad+1n);
  assert.ok((await fund('setTreasury',[user],0n,borrower)).execResult.exceptionError);
  success(await fund('setTreasury',[user]));
  success(await fund('payTreasury',[native]));
  success(await fund('payTreasury',[report.quote]));
  assert.ok((await fund('payTreasury',[native])).execResult.exceptionError);
  const replacementRx=success(await call('0x'+artifact(receiverName+'.bin'),undefined,clock)).createdAddress.toString();
  assert.ok((await fund('upgradeToAndCall',[replacementRx,'0x'],0n,borrower)).execResult.exceptionError);
  success(await fund('upgradeToAndCall',[replacementRx,'0x']));
  assert.equal(rx.decodeFunctionResult('available',success(await fund('available',[1,native])).execResult.returnValue)[0],wad+1n);
});
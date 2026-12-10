import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createServer} from 'node:http';
import {readFileSync,writeFileSync,unlinkSync} from 'node:fs';
import {setTimeout as sleep} from 'node:timers/promises';
import {Wallet,Contract,ContractFactory,JsonRpcProvider,AbiCoder,keccak256,toBeHex,formatEther} from 'ethers';
import {manager} from './markets.mjs';
import {start} from './liquidator.mjs';
import {topups} from './topup-worker.mjs';
import {signGuarded} from './sign.mjs';
const W=10n**18n,coder=AbiCoder.defaultAbiCoder();
const upstream=process.env.ELYSIUM_RPC_URL;
const proxy=createServer(async(req,res)=>{
 try{
  let body='';for await(const part of req)body+=part;
  for(const q of [JSON.parse(body)].flat())assert(/^(eth_get\w+|eth_chainId|eth_blockNumber|eth_gasPrice|net_version|eth_call)$/.test(q.method));
  const r=await fetch(upstream,{method:'POST',headers:{'content-type':'application/json'},body,signal:AbortSignal.timeout(20000)});
  res.writeHead(r.status,{'content-type':'application/json'});const content=await r.text();if(content.includes('"error"'))console.log("RPC error",JSON.parse(body).method);res.end(content);
 }catch{res.writeHead(502);res.end();}
});
await new Promise(r=>proxy.listen(0,'127.0.0.1',r));
const url='http://127.0.0.1:'+proxy.address().port;
const src=new JsonRpcProvider(url,99901,{batchMaxCount:1});
const port=30000+Math.floor(Math.random()*20000),local='http://127.0.0.1:'+port;
const p=new JsonRpcProvider(local,99901,{cacheTimeout:-1,batchMaxCount:1,pollingInterval:100});
const config='fork-'+port+'.local.json';
let child;
try{
 assert.equal((await src.getNetwork()).chainId,99901n);
 const head=await src.getBlock(process.env.FORK_BLOCK?Number(process.env.FORK_BLOCK):'latest');
 console.log('Fork block',head.number);
 child=spawn('node_modules/package/bin/anvil.exe',['--host','127.0.0.1','--port',String(port),'--fork-url',url,'--fork-block-number',String(head.number),'--no-storage-caching','--chain-id','99901','--silent','--accounts','0'],{windowsHide:true,stdio:['ignore','ignore','inherit'],env:{PATH:process.env.PATH,SystemRoot:process.env.SystemRoot}});
 for(let i=0;;i++){
  assert(child.exitCode===null&&i<200,'Fork failed to start');
  try{await fetch(local,{signal:AbortSignal.timeout(500)});break}catch{await sleep(200)}
 }
 assert.match(await p.send('web3_clientVersion',[]),/anvil/i);
 assert.equal((await p.getBlock(head.number)).hash,head.hash);
 const read=f=>JSON.parse(readFileSync(f));
 const worker=Wallet.createRandom(),admin=Wallet.createRandom().connect(p);
 for(const w of [worker,admin])await p.send('anvil_setBalance',[w.address,toBeHex(w===worker?W/100n:W)]);
 const sale='artifacts/contracts_CollateralSale_sol_CollateralSale';
 const factory=new ContractFactory(read(sale+'.abi'),'0x'+readFileSync(sale+'.bin','utf8').trim(),admin);
 const configs=read('workers.local.json');
 const solc=(await import('solc')).default;
 const file='contracts/MarketFactory.sol';
 const compiled=JSON.parse(solc.compile(JSON.stringify({language:'Solidity',sources:{[file]:{content:readFileSync(file,'utf8')}},settings:{outputSelection:{'*':{'*':['storageLayout']}}}}),{import:f=>({contents:readFileSync((f.startsWith('@')?'node_modules/':'')+f,'utf8')})}));
 const layout=compiled.contracts[file].IsolatedMarket.storageLayout.storage;
 for(const c of configs){
  const m=new Contract(c.market,read('artifacts/contracts_MarketFactory_sol_IsolatedMarket.abi'),p);
  const token=new Contract(c.collateral,['function balanceOf(address) view returns(uint256)'],p);
  const who=read('../dist/history-'+c.market+'.json').borrowers[0];
  const a=read('oracle/assets.json').find(x=>x.poolId===c.poolId);
  const receipt=await src.getTransactionReceipt(a.launchTx);
  const init=receipt.logs.find(l=>l.address.toLowerCase()===manager&&l.topics[1]===c.poolId&&l.topics.length===4);
  const key=[...init.topics.slice(2).map(t=>'0x'+t.slice(-40)),...coder.decode(['uint24','int24','address'],init.data)];
  const state=()=>Promise.all(['totalDebt','totalDeposited','interestIndex','borrowRateBps','priceOracle','liquidationBps','debtCap','depositCap','ltvBps','lossReserve'].map(k=>m[k]()).concat([m.debt(who),m.pledgedBalance(who)]));
  const before=await state();
  const executor=await factory.deploy(c.market,manager,worker.address,key);await executor.waitForDeployment();
  assert.deepEqual(await state(),before);
  console.log(a.symbol,'deployment preserved state',String(before.at(-2)),String(before.at(-1)));
  const action=executor.connect(worker.connect(p));
  const args=[who,W,head.timestamp+10000];
  assert(await m.healthFactor(who,await m.pledgedBalance(who))>=W);
  await assert.rejects(action.execute.staticCall(...args));
  // Fork only: move the stored observation below the actual loan threshold.
  const oracleLayout=compiled.contracts['contracts/SpotOracle.sol'].SpotOracle.storageLayout.storage;
  const reports=oracleLayout.find(x=>x.label==='reports');
  const feed=keccak256(coder.encode(['bytes32','address','address'],[c.poolId,c.collateral,c.asset]));
  const priceSlot=toBeHex(BigInt(keccak256(coder.encode(['bytes32','uint256'],[feed,reports.slot])))+3n,32);
  const originalPrice=BigInt(await p.getStorage(c.oracle,priceSlot));
  const setPrice=async price=>{await p.send('anvil_setStorageAt',[c.oracle,priceSlot,toBeHex(price,32)]);await p.send('evm_mine',[])};
  const shock=await p.send('evm_snapshot',[]);
  const pledged=await m.pledgedBalance(who),health=await m.healthFactor(who,pledged);
  await setPrice(originalPrice*95n*W/(100n*health));
  assert(await m.healthFactor(who,pledged)<W);
  await (await action.execute(who,await m.outstanding(who)*2n,head.timestamp+10000)).wait();
  assert.equal(await m.debt(who),0n);
  assert(await m.pledgedBalance(who)>0n);
  await p.send('evm_revert',[shock]);
  console.log('PASS simulated price drop at original liquidation threshold');
  const slot=layout.find(x=>x.label==='liquidationBps'),shift=BigInt(slot.offset*8),word=BigInt(await p.getStorage(c.market,BigInt(slot.slot)));
  assert.equal((word>>shift)&65535n,5000n);
  await p.send('anvil_setStorageAt',[c.market,toBeHex(BigInt(slot.slot),32),toBeHex((word&~(65535n<<shift))|(1n<<shift),32)]);
  await p.send('evm_mine',[]);
  assert.equal(await m.liquidationBps(),1n);
  await assert.rejects(executor.execute.staticCall(...args));
  await assert.rejects(action.execute.staticCall(who,W,1));
  await assert.rejects(action.unlockCallback.staticCall('0x'));
  const adverse=await p.send('evm_snapshot',[]);
  await setPrice(originalPrice*2n);
  const unchanged=await state();
  const bad=[who,await m.debt(who),head.timestamp+10000];
  await assert.rejects(action.execute.staticCall(...bad),/sale exceeds collateral allowance/);
  await assert.rejects(async()=>await (await action.execute(...bad,{gasLimit:1500000})).wait());
  assert.deepEqual(await state(),unchanged);
  await p.send('evm_revert',[adverse]);
  console.log('PASS adverse swap rollback');
  const original=await m.pledgedBalance(who),walletBefore=await token.balanceOf(who),principal=await m.debt(who);
  const snap=await p.send('evm_snapshot',[]);
  await (await action.execute(who,principal/3n,head.timestamp+10000)).wait();
  assert(await m.debt(who)>0n&&await m.debt(who)<principal);
  await p.send('evm_revert',[snap]);
  writeFileSync(config,JSON.stringify([{...c,executor:executor.target,fundedSale:true,fromBlock:head.number}]));
  // Include historic borrowers via the same checkpoint format as production.
  const checkpoint='scan-'+c.market+'.local.json';
  writeFileSync(checkpoint,JSON.stringify({from:head.number,number:head.number,hash:head.hash,wallets:[who]}),{flag:'wx'});
  try{
   for(let i=0;i<4&&await m.debt(who);i++)await start({USE_FORK_CHECKPOINT:true,ELYSIUM_RPC_URL:local,LIQUIDATOR_MARKETS:config,LIQUIDATOR_KEY:worker.privateKey,LIQUIDATOR_BROADCAST:'yes',LIQUIDATOR_MAX_GAS_WEI:'2000000000000000'},true);
  }finally{unlinkSync(checkpoint)}
  assert.equal(await m.debt(who),0n);
  const events=await executor.queryFilter(executor.filters.Sold(),head.number);
  const sum=k=>events.reduce((v,e)=>v+e.args[k],0n);
  assert.equal(await token.balanceOf(who)-walletBefore,sum('returned'));
  assert.equal(original-await m.pledgedBalance(who),sum('sold')+sum('returned'));
  assert(sum('repaid')>=principal&&sum('returned')>0n);
  assert.equal(await token.balanceOf(executor.target),0n);
  console.log('PASS',a.symbol,events.length,String(sum('repaid')),String(sum('returned')));
 }
}finally{child?.kill();p.destroy();src.destroy();proxy.closeAllConnections();proxy.close()}

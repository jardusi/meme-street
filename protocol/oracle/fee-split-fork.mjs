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
 child=spawn(process.env.ANVIL_BIN||'anvil',['--port',String(port),'--fork-url',url,'--fork-block-number',String(head.number),'--no-storage-caching','--chain-id','99901','--silent','--accounts','0'],{windowsHide:true,stdio:['ignore','ignore','inherit'],env:{PATH:process.env.PATH,SystemRoot:process.env.SystemRoot}});
 for(let i=0;;i++){
  assert(child.exitCode===null&&i<200,'Fork failed to start');
  try{await fetch(local,{signal:AbortSignal.timeout(500)});break}catch{await sleep(200)}
 }
 assert.match(await p.send('web3_clientVersion',[]),/anvil/i);
 assert.equal((await p.getBlock(head.number)).hash,head.hash);
 const reg=JSON.parse(readFileSync('../dist/elysium-markets.json'));
 const name='artifacts/contracts_FeeReceiver_sol_FeeReceiver';
 const abi=JSON.parse(readFileSync(name+'.abi'));
 const f=new Contract(reg.feeReceiver.address,abi,p);
 const owner=await f.owner();
 await p.send('anvil_impersonateAccount',[owner]);
 await p.send('anvil_setBalance',[owner,toBeHex(W)]);
 const signer=await p.getSigner(owner);
 const current=f.connect(signer);
 const native=await f.HYPE();
 const assets=[native,await f.kntq()];
 const snapshot=()=>Promise.all([f.owner(),f.keeper(),f.hypePool(),f.kntqPool(),f.swapBps(),
 ...assets.flatMap(a=>[1,2].flatMap(s=>[f.available(s,a),f.pending(s,a)]))]);
 const before=await snapshot();
 const impl=await new ContractFactory(abi,'0x'+readFileSync(name+'.bin','utf8').trim(),signer).deploy();
 await impl.waitForDeployment();
 await (await current.upgradeToAndCall(impl.target,'0x')).wait();
 assert.deepEqual(await snapshot(),before);
 assert.equal(BigInt(await f.treasury()),0n);
 const op=Wallet.createRandom().connect(p);
 await p.send('anvil_setBalance',[op.address,toBeHex(W)]);
 const slot=keccak256(coder.encode(['bytes32','uint256'],[await f.PAIR(),6]));
 const sqrt=BigInt(await p.getStorage(manager,slot))&((1n<<160n)-1n);
 const forward=W*sqrt*sqrt/(1n<<192n),reverse=(W<<192n)/(sqrt*sqrt);
 const hPool=await f.hypePool(),kPool=await f.kntqPool();
 const mined=async(tx)=>assert.equal((await (await tx).wait()).status,1);
 await mined(current.configureAutomation(op.address,hPool,kPool,5000,forward*99n/100n,W));
 await mined(current.configureKntqSwap(reverse*99n/100n,100n*W));
 await mined(current.setSource(owner,1));
 const token=new Contract(assets[1],['function transfer(address,uint256) returns(bool)','function approve(address,uint256) returns(bool)'],signer);
 const hypeIn=W/100n,kntqIn=W;
 await p.send('anvil_impersonateAccount',[manager]);
 await p.send('anvil_setBalance',[manager,toBeHex((await p.getBalance(manager))+W)]);
 await mined(token.connect(await p.getSigner(manager)).transfer(owner,kntqIn));
 await p.send('anvil_stopImpersonatingAccount',[manager]);
 for(const [asset,gross] of [[native,hypeIn],[assets[1],kntqIn]]){
  const isHype=asset===native;
  const owed=await f.treasuryOwed(asset),pending=await f.pending(1,asset);
  if(isHype)await mined(signer.sendTransaction({to:f.target,value:gross}));
  else{await mined(token.approve(f.target,gross));await mined(current.collectKntq(gross))}
  assert.equal(await f.pending(1,asset),pending+gross/2n);
  assert.equal(await f.treasuryOwed(asset),owed+gross/2n);
  const pools=[hPool,kPool];
  const principals=()=>Promise.all(pools.map(pool=>f.principal(pool,1)));
  const prior=await principals(),otherOwed=await f.treasuryOwed(isHype?assets[1]:native);
  const keeper=f.connect(op),args=[1,asset,gross/2n];
  await assert.rejects(keeper.distribute.staticCall(...args,2n**200n,2**40));
  const minimum=gross/4n*(isHype?forward:reverse)*99n/(W*100n);
  const receipt=await(await keeper.distribute(...args,minimum,2**40,{gasLimit:1800000})).wait();
  assert.equal(receipt.status,1);
  const event=receipt.logs.map(log=>{try{return f.interface.parseLog(log)}catch{return null}}).find(e=>e?.name===(isHype?'Converted':'KntqConverted'));
  assert.equal(event.args[1],gross/4n);
  const output=event.args[2];assert(output>=minimum);
  const after=await principals();
  assert.equal(after[0]-prior[0],isHype?gross/4n:output);
  assert.equal(after[1]-prior[1],isHype?output:gross/4n);
  assert.equal(await f.pending(1,asset),pending);
  assert.equal(await f.treasuryOwed(asset),owed+gross/2n);
  assert.equal(await f.treasuryOwed(isHype?assets[1]:native),otherOwed);
  const amount=gross/4n,pool=isHype?hPool:kPool;
  const dst=Wallet.createRandom().address;
  const balance=()=>isHype?p.getBalance(dst):new Contract(asset,['function balanceOf(address) view returns(uint256)'],p).balanceOf(dst);
  const argsOut=[1,asset,amount];
  const prev=await f.available(1,asset);
  await mined(current.recover(pool,1,amount));
  await assert.rejects(current.withdrawRecovered.staticCall(...argsOut));
  await mined(current.setTreasury(dst));
  await assert.rejects(keeper.withdrawRecovered.staticCall(...argsOut));
  await assert.rejects(current.withdrawRecovered.staticCall(1,asset,prev+amount-pending+1n));
  await mined(current.withdrawRecovered(...argsOut));
  assert.equal(await balance(),amount);
  assert.equal(await f.available(1,asset),prev);
  assert.equal(await f.pending(1,asset),pending);
  assert.equal(await f.treasuryOwed(asset),owed+gross/2n);
  await mined(current.setTreasury('0x'+'0'.repeat(40)));
  console.log('Recovery passed',asset);
  console.log(isHype?'HYPE':'KNTQ','gross',formatEther(gross),'treasury',formatEther(gross/2n),'HYPE pool',formatEther(after[0]-prior[0]),'KNTQ pool',formatEther(after[1]-prior[1]));
 }
}finally{child?.kill();p.destroy();src.destroy();proxy.closeAllConnections();proxy.close()}

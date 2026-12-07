function borrowRatePercent(utilization){
 const u=Math.max(0,Math.min(1,utilization));
 return 2.5+8*Math.min(u/.8,1)+32*Math.max(0,(u-.8)/.2);
}
function reserveApr(r){return borrowRatePercent(r.supply?r.debt/r.supply:0)}
function supplyApr(r){return r.supply>0 ? reserveApr(r)*Math.min(1,Math.max(0,r.debt/r.supply)) : 0}
function earnRate(m){return supplyApr({supply:deposits(m),debt:loans(m)})}
function poolCollateral(m){return stableAssets.includes(m.asset)?[m.s]:backing(m.asset).filter(a=>a!==m.asset)}
function rateDetails(){return '<details class="reserveDisclosure"><summary>How rates work</summary><p>Borrow APR starts at 2.5%, reaches 10.5% when 80% of deposits are on loan, and rises to 42.5% at full utilization. Estimated supply APR is borrow APR multiplied by utilization.</p></details>'}
function borrowAprLabel(r){return reserveApr(r).toFixed(2)+'%'}
const stableAssets=['USDC','USDT'];
function backing(asset){return stableAssets.includes(asset)?coins:['USDC','USDT','MONTRA']}
function reserveTotals(asset){
 const pools=allPools().filter(m=>m.asset===asset);
 const sum=fn=>pools.reduce((n,m)=>n+fn(m),0);
 const supply=sum(deposits),seed=sum(seedDeposits);
 const positions=state.positions.filter(p=>(p.type==='Collateral loan'&&p.receive.asset===asset)||(p.type==='Borrow'&&p.c===asset));
 const own=positions.reduce((n,p)=>n+(p.receive?.amount??p.credit)*price(asset),0);
 const debt=seed*.35+own,cap=seed*.8;
 return {supply,debt,cap,own,positions,liquid:supply-debt,remaining:Math.max(0,Math.min(supply-debt,cap-debt))};
}
const tokenName=a=>({USDC:'USD Coin',USDT:'Tether USD'}[a]||a);
const icons=list=>list.map(a=>'<img class="badgeCoin" src="icons/'+a+'.png" alt="'+a+'" title="'+a+'">').join('');
async function borrowMarkets(){
 const pending=document.createElement('small');pending.className='valueSkeleton';pending.setAttribute('aria-label','Loading markets');pending.setAttribute('role','status');app.append(pending);
 let keys;
 try{const response=await fetch('elysium-markets.json',{cache:'no-store'});keys=Object.keys((await response.json()).markets)}
 catch{pending.textContent='Market list unavailable. Reload to retry.';return}
 if(!pending.isConnected)return;
 pending.remove();
 const groups=new Map();
 for(const key of keys.filter(k=>directMarkets[k])){
 const unit=directMarkets[key]?key.split('/')[1]:key;
 if(!groups.has(unit))groups.set(unit,[]);
 groups.get(unit).push(key);
 }
 for(const group of groups.values()){
 const key=group[0];
 const [market,asset]=key.split('/');
 if(!coins.includes(market)||![market,'USDC','HYPE','KNTQ'].includes(asset))continue;
 const name=directMarkets[key]?asset:asset===market?'Memes':'Stables';
 const cells=['Borrow','Your loans','Borrow APR','Total borrows','Liquidity','Borrow capacity',''];
 const header='<h2>'+(directMarkets[key]?name:'Legacy · '+name)+'</h2><p class="groupMeta">Supported collateral '+icons(group.map(k=>name==='Memes'?'USDC':k.split('/')[0]))+' <span>Total borrowed <b>0</b></span></p>';
 const table=group.map(key=>{const a=asset;
 const url='#Borrow/'+key;
 const fields=['<div class="coinCell">'+logo(a)+'<b>'+tokenName(a)+'<small>'+(directMarkets[key]?key.split('/')[0]+' pool':a)+'</small></b></div>','0','0','0','0','0','<button disabled type="button" class="rowAction">Borrow</button> <a class="reserveMore" href="'+url+'" aria-label="View reserve">···</a>'];
 return '<tr data-reserve="'+url+'" data-name="'+a+'">'+fields.map((v,i)=>'<td data-label="'+cells[i]+'">'+v+'</td>').join('')+'</tr>';
 }).join('');
 app.insertAdjacentHTML('beforeend','<section class="assetGroup" data-market="'+name+'">'+header+'<div class="scroll panel"><table><tr>'+cells.map(c=>'<th>'+c+'</th>').join('')+'</tr>'+table+'</table></div></section>');
 }
 app.querySelectorAll('[data-reserve]').forEach(row=>{
   row.onclick=e=>{if(!e.target.closest('button,a,dialog'))appRoute.hash=row.dataset.reserve};
   void mountMainnetReserve(row.dataset.reserve.split('/')[1],row.dataset.name,true,row);
 });
 void showPoolRanking();
}
function borrowReserve(asset,preferred){
 const r=reserveTotals(asset),unit=price(asset);
 const metrics=[['Total deposits',r.supply],['Total borrows',r.debt],['Available liquidity',r.liquid],['Borrow capacity',r.cap]];
 app.innerHTML='<div class="earnDetail"><a href="/Borrow">← Back</a><div class="earnIdentity">'+logo(asset)+'<div><h1>'+tokenName(asset)+'</h1><small>'+ (coins.includes(asset)?'Memes':'Stables')+' market · Elysium</small></div><button id="openLoan">Borrow</button></div><div class="earnMetrics">'+metrics.map(([k,v])=>'<div><small>'+k+'</small><strong>$'+fmt(v)+'</strong><small>'+fmt(v/unit)+' '+asset+'</small></div>').join('')+'</div><h2>Interest rates</h2><div class="historyPanel">'+rows([['Supply APR','4.2%'],['Borrow APR',borrowAprLabel(r)]])+'<svg viewBox="0 0 600 100" role="img" aria-label="Fixed supply and borrow rates"><path d="M0 25H600 M0 75H600" stroke="#aaa"/></svg></div><h2>Protocol parameters</h2>'+rows([['Supported collateral',icons(backing(asset))],['Borrow capacity','$'+fmt(r.cap)],['Remaining borrowable','$'+fmt(r.remaining)],['Utilization',fmt(100*r.debt/r.supply)+'%'],['Initial LTV','30%'],['Liquidation threshold','60%']])+'<h2>Oracle configuration</h2>'+rows([['Reference price','$'+fmt(unit)],['Oracle contract','Unconfigured']])+'<h2>Your positions</h2>'+rows([['Borrowed',fmt(r.own/unit)+' '+asset]])+'</div>';
 openLoan.onclick=()=>openBorrowTicket(asset,preferred);
}
// Single-loan boundaries hold the other asset price and token quantities constant.
function loanRiskRows(pledge,quantity,asset,amount){
 const adjusted=quantity*price(pledge)*.6, debtValue=amount*price(asset);
 if(!(adjusted>0 && debtValue>0))return [['Health factor','0']];
 const health=adjusted/debtValue;
 const result=[['Health factor',exact(health)+(health<1?' · liquidatable':'')]];
 if(pledge!==asset){
   if(coins.includes(pledge))result.push([pledge+' downside boundary','$'+exact(debtValue/(quantity*.6))]);
   if(coins.includes(asset))result.push([asset+' upside boundary','$'+exact(adjusted/amount)]);
 }
 return result;
}
function openBorrowTicket(asset,preferred){
 const r=reserveTotals(asset),unit=price(asset),eligible=backing(asset);
 const collateral=eligible.includes(preferred)?preferred:eligible[0];
 app.insertAdjacentHTML('beforeend','<dialog id="loanDialog"><button id="cancelLoan" aria-label="Close">×</button>'+ticket('Borrow '+asset,select('pledgeAsset','Collateral asset',eligible,collateral)+number('qty','Collateral quantity','')+number('debt','Borrow quantity · '+asset,''),'Confirm')+'</dialog>');
 const dialog=document.getElementById('loanDialog');
 dialog.addEventListener('close',()=>dialog.remove(),{once:true});
 cancelLoan.onclick=()=>dialog.close();dialog.showModal();
 pledgeAsset.onchange=()=>{qty.dispatchEvent(new Event('input',{bubbles:true}))};
 wireQuote(()=>{selected=pledgeAsset.value;const n=qty.valueAsNumber||0,d=debt.valueAsNumber||0,max=Math.min(n*price(selected)*.3,r.remaining)/unit;
 return {type:'Collateral loan',title:'Borrow '+asset,asset:selected,cost:n,amount:n,receive:{asset,amount:d},exit:'Repay and unlock',invalid:!(d>0&&d<=max)?'Maximum available: '+fmt(max)+' '+asset:'',lines:[['Collateral',fmt(n)+' '+selected],['Debt',fmt(d)+' '+asset+' ($'+fmt(d*unit)+')'],['Borrow limit',fmt(max)+' '+asset],['Borrow APR',borrowAprLabel(r)],['Est. daily interest',Number.isFinite(d)&&d>0?exact(d*reserveApr(r)/100/365)+' '+asset:'0'],...loanRiskRows(selected,n,asset,d)] }},()=>dialog.close());
}

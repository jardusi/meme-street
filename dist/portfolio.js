function portfolioPage(requestedTab){
 const products=['Earn','Borrow','Options','Transactions'];
 let tab=products.includes(requestedTab)?requestedTab:'Earn';
 const stats=rows=>'<dl class="holdingMetrics">'+rows.map(([k,v])=>'<div><dt>'+k+'</dt><dd>'+v+'</dd></div>').join('')+'</dl>';
 const symbol=a=>'<span class="asset">'+logo(a)+'<strong>'+a+'</strong></span>';
 const number=n=>new Intl.NumberFormat('en-US',{maximumSignificantDigits:6}).format(n);
 const qty=(n,a)=>n==null?'Unavailable':number(n)+' '+a;
 let root,revision=0,previous='', pending=false, cached=new Map();
 let lastMessage="";
 function paint(rows,message){
  lastMessage=message;
 const options=tab==='Options',earn=tab==='Earn';
 const title=options?'Options positions':earn?'Your supplies':'Your borrows';
 const nav=products.map(n=>'<a href="#Portfolio/'+n+'" '+(n===tab?'aria-current="page"':'')+'>'+n+'</a>').join('');

  if(root?.querySelector(".portfolioRepayment"))return;
  const expanded=new Set(Array.from(root?.querySelectorAll('.healthTime[open]')||[],el=>el.dataset.market));
  const loading=/^(Checking wallet|Loading positions)/.test(message||'');
  const skeleton='<span class="valueSkeleton" role="status" aria-label="Loading"></span>';
  const assetMetric=(asset,value)=>'<span class="portfolioAmount"><small>'+asset+'</small><span>'+value+'</span></span>';
  function amounts(key, denomination="asset"){
   if(loading)return skeleton;
   const totals=new Map();
   for(const row of rows){
    const token=row[denomination];
    const previous=totals.get(token)??0;
    if(totals.get(token)===null)continue;
    totals.set(token,row[key]==null?null:previous+row[key]);
   }
   return [...totals].filter(([,value])=>value!==0).map(([asset,value])=>
    assetMetric(asset,value==null?'Unavailable':number(value))).join('')||'0';
  }
  const loans=rows.filter(r=>r.debt||r.stake);
  const active=loans.filter(r=>r.debt);
  const healthLabel=r=>r.health!=null?number(r.health):r.lastHealth?
    ('<details class="healthTime" data-market="'+r.key+'" '+(expanded.has(r.key)?'open':'')+'><summary>'+number(r.lastHealth.value)+' <small>Last confirmed</small></summary><time>'+new Date(r.lastHealth.time).toLocaleString()+'</time></details>'):'Awaiting verified price';
  let hf;
  if(!active.length)hf=loading?skeleton:message||'No active loan';
  else if(active.length===1)hf=healthLabel(active[0]);
  else if(active.every(r=>r.health!=null))hf=number(Math.min(...active.map(r=>r.health)));
  else hf='See individual loans';
  if(message&&active.length)hf='Updating';
  const overall=[['Pledged collateral',amounts('stake','base')],['Total supplied',amounts('supplied')],['Total borrowed',amounts('debt')],['Health factor',hf]];
  const positions=earn?rows.filter(r=>r.supplied||r.claim):loans;
  const apr=r=>(earn?r.supplyAPR:r.rate).toFixed(2)+'%';
  const rates=positions.map(r=>assetMetric(r.asset,apr(r))).join('')||(loading?skeleton:'0%');
  const records=positions.map(r=>{
   const action=earn?(r.supplied?'Withdraw':'Claim interest'):(r.debt?'Repay':'Release');
   const button='<button data-position="'+r.key+'" data-action="'+action+'">'+action+'</button>';
   return earn?[symbol(r.asset),qty(r.supplied,r.asset)+(r.claim?'<small>Interest '+qty(r.claim,r.asset)+'</small>':''),apr(r),symbol(r.base),button]:
    [symbol(r.asset),qty(r.debt,r.asset),apr(r),'<span class="asset">'+logo(r.base)+'<strong>'+qty(r.stake,r.base)+'</strong></span>',(r.debt?'Health factor '+healthLabel(r):'No active loan'),button];
  });
  const detail=options?'<p>Coming soon</p>':stats(earn?[['Supplied balance',amounts('supplied')],['Supply APR',rates],['<span class="longEstimate">Estimated</span><span class="shortEstimate">Est.</span> annual interest',amounts('annual')]]:
   [['Outstanding debt',amounts('debt')],['Borrow APR',rates],['Collateral value',amounts('value')]])+
   terminalTable(earn?['Asset','Supplied balance','Supply APR','Pool','Manage']:['Asset','Debt','Borrow APR','Collateral','Loan risk','Manage'],records,loading?skeleton:message||(earn?'No supplied assets.':'No outstanding loans.'));
  const activity=rows.flatMap(r=>(r.transactions||[]).map(t=>({...t,asset:r.asset}))).sort((a,b)=>b.time-a.time);
  const history='<section class="holdingCard"><h2>Transactions</h2>'+terminalTable(['Activity','Amount','Date','Txn link'],activity.map(t=>[t.name,qty(Number(t.amount)/1e18,t.asset),new Date(t.time*1000).toLocaleString(),elysiumTxnLink(t.hash)]),loading?skeleton:message||'No transactions yet.')+'</section>';
  app.innerHTML='<section class="holdingPage" aria-label="Portfolio">'+stats(overall)+'<nav aria-label="Portfolio products" class="holdingTabs">'+nav+'</nav>'+(tab==='Transactions'?history:'<section class="holdingCard"><div class="holdingHeading"><h2>'+title+'</h2><a class="shiny-cta holdingCta" href="#'+tab+'"><span>'+(options?'Trade options':earn?'Supply assets':'Borrow assets')+'</span></a></div>'+detail+'</section>')+'</section>';
  root=app.querySelector('.holdingPage');
  root.querySelectorAll('.holdingTabs a').forEach(link=>link.onclick=e=>{
   if(e.ctrlKey||e.metaKey||e.shiftKey||e.altKey)return;
   e.preventDefault();
   if(link.textContent===tab)return;
   tab=link.textContent;
   window.history.pushState(null,'',routeURL(linkRoute(link)));
   paint([...cached.values()],lastMessage);
  });
  if(options)root.querySelector('.holdingCta').remove();
  root.querySelectorAll('[data-position]').forEach(b=>b.onclick=()=>{
   if(b.dataset.action==='Repay'){
    const host=document.createElement('div'),note=document.createElement('small');
    if(root.querySelector('.portfolioRepayment'))return;
    b.disabled=true;host.className='portfolioRepayment';note.setAttribute('role','status');
    host.append(note);root.append(host);
    const [market,asset]=b.dataset.position.split('/');
    void mountMainnetReserve(market,asset,true,null,{host,button:b,note,account:previous});
    return;
   }
   window.positionAction={key:b.dataset.position,action:b.dataset.action,account:previous,time:Date.now()};
   appRoute.hash=tab+'/'+b.dataset.position;
  });
 }
 paint([],'Checking wallet…');
 async function refresh(){
  if(!root.isConnected||pending)return;
  pending=true;
  const current=++revision;
  const valid=()=>current===revision&&root.isConnected;
  let provider;
  try{
   const accounts=()=>streetWallet.provider?.request({method:'eth_accounts'})||[];
   const [account]=await accounts();
   if(!valid())return;
   if(!account){previous='';cached.clear();return paint([],'Connect wallet to see your positions.')}
   if(account!==previous){previous=account;cached.clear();paint([],'Loading positions…')}
   const {Contract,JsonRpcProvider,formatEther}=await import('./ethers.min.js');
   provider=publicReserveProvider(JsonRpcProvider);
   const reg=await(await fetch('elysium-markets.json',{cache:'no-store'})).json();
   const at={blockTag:await provider.getBlockNumber()};
   const markets=Object.entries(reg.markets);
   const results=await Promise.allSettled(markets.map(async ([key,c])=>{
    if(!directMarkets[key])throw Error();
    const [base,asset]=key.split('/');
    const fields=['deposited','outstanding','pledgedBalance','claimable','borrowRateBps','totalDebt','totalDeposited','reserveFeeBps'];
    const m=new Contract(c.market,[...fields.map((k,i)=>'function '+k+'('+(i<4?'address':'')+') view returns(uint256)'),'function healthFactor(address,uint256) view returns(uint256)'],provider);
    const [balances,activity]=await Promise.all([
     Promise.all(fields.map((k,i)=>i<4?m[k](account,at):m[k](at))),
     fetch('holders-'+c.market+'.json',{cache:'no-store'}).then(r=>r.json()).then(h=>h.transactions?.filter(t=>t.wallet.toLowerCase()===account.toLowerCase())).catch(()=>null)
    ]);
    const [a,b,t,j,r,d,s,f]=balances;
    const units=x=>Number(formatEther(x));
    const rate=Number(r)/100,supplyAPR=s?rate*Number(d)/Number(s)*(1-Number(f)/10000):0;
    let health=null,value=t?null:0;
    if(b)try{health=units(await m.healthFactor(account,t,at))}catch{}
    if(t)try{
     const o=new Contract(c.oracleBinding.oracle,['function liquidationPrice(bytes32,address,address) view returns(uint256)'],provider);
     value=units(t)*units(await o.liquidationPrice(c.oracleBinding.sourceId,c.collateral,c.asset,at));
    }catch{}
    const cacheKey='health:99901:'+c.market.toLowerCase()+':'+account.toLowerCase();
    let lastHealth;
    try{
      if(!b)localStorage.removeItem(cacheKey);
      else if(health!=null)localStorage.setItem(cacheKey,JSON.stringify({value:health,time:Date.now()}));
      else lastHealth=JSON.parse(localStorage.getItem(cacheKey));
      if(!Number.isFinite(lastHealth?.value)||!Number.isFinite(lastHealth?.time))lastHealth=null;
    }catch{}
    return {transactions:activity||cached.get(key)?.transactions||[],key,asset,base,rate,supplyAPR,health,lastHealth,value,supplied:units(a),debt:units(b),stake:units(t),claim:units(j),annual:units(a)*supplyAPR/100};
   }));
   const [latest]=await accounts();
   if(valid()&&latest===account){
    results.forEach((result,i)=>{if(result.status==='fulfilled')cached.set(markets[i][0],result.value)});
    paint([...cached.values()],results.some(r=>r.status==='rejected')?'Some pool data is unavailable. Retrying�':'');
   }
  }catch{if(valid())paint([...cached.values()],'Unable to read positions. Retrying…')}
  finally{pending=false;provider?.destroy()}
 }
 window.refreshLivePortfolio=refresh;
 marketTimer=setInterval(refresh,15000);
 void refresh();
}
streetWallet.provider?.on?.('accountsChanged',()=>window.refreshLivePortfolio?.());

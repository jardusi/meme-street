function historicalRate(current,days,index,count,series=0){
 const age=days*(count-1-index)/(count-1);
 const offset=series===0?Math.round(Math.sin(age*.8)*4)/4:Math.sin(age*.7)+.4*Math.sin(age*2.9);
 return current+offset*.34+.18*Math.sin(age*.09);
}
function reserveAnalytics(root,asset,r){
 const grid=root.querySelector('.ratePanel');
 grid.innerHTML='<div class="rateHeader"><div class="aprPair"><small>Supply APR</small><strong>4.20%</strong></div><div class="aprPair"><small>Borrow APR</small><strong>'+borrowAprLabel(r)+'</strong></div><div class="ratePeriods" role="group" aria-label="Interest rate history range"></div></div><div class="rateGraph"><div class="historyDrawing"></div><div class="chartLegend"><span>● Supply APR</span><span>● Borrow APR</span></div></div>';
 const periods=['1D','1W','1M','6M','1Y','All'],days=[1,7,30,180,365,540];
 const toggles=grid.querySelector('.ratePeriods');
 toggles.innerHTML=periods.map(label=>'<button>'+label+'</button>').join('');

 const utilization=r.debt/r.supply,optimal=.8,base=2.5,slope=8,upper=32;
 const rate=borrowRatePercent;
 const xy=u=>[34+550*u,172-3.45*rate(u)];
 const tokenList=assets=>assets.map(s=>'<span class="termToken">'+logo(s)+s+'</span>').join('');
 const section=root.querySelector('.ratePanel');section.insertAdjacentHTML('afterend','<h2>Interest Rate Model</h2><p>Borrow APR rises more quickly after the reserve reaches optimal utilization.</p><div class="modelGrid"><div><small>Utilization rate</small><strong>'+fmt(utilization*100)+'%</strong>'+rows([['Optimal utilization','80%'],['Slope below optimal','8%'],['Slope above optimal','32%'],['Base borrow rate','2.5%']])+'</div><div class="rateGraph"><svg viewBox="0 0 600 200" role="img" aria-label="Borrow rate versus utilization">'+[0,10,20,30,40].map(n=>'<text x="0" y="'+(172-n*3.45)+'">'+n+'%</text><path class="guide" d="M32 '+(172-n*3.45)+'H585"/>').join('')+'<polyline fill="none" stroke="#f78a55" stroke-width="2" points="'+[0,optimal,1].map(u=>xy(u).join(',')).join(' ')+'"/>'+[[utilization,'Current'],[optimal,'Optimal']].map(([u,label],i)=>'<path class="guide" d="M'+xy(u)[0]+' 12V174"/><text x="'+xy(u)[0]+'" y="'+(24+i*15)+'" text-anchor="middle">'+label+' '+fmt(u*100)+'%</text>').join('')+'</svg></div></div><h2>Borrowing assets and collateral</h2><div class="reserveTerms">'+[['Asset you can borrow',tokenList([asset])],['Eligible collateral',tokenList(backing(asset))],['Available liquidity',fmt(r.liquid/price(asset))+' '+asset]].map(([k,v])=>'<div><small>'+k+'</small><b>'+v+'</b></div>').join('')+'</div>');
}
function protocolAnalytics(live=null){
  const reserves=['HYPE','KNTQ',...coins].map(asset=>({asset,supply:0,debt:0,...live?.[asset]}));
  const sum=(items,key)=>items.reduce((amount,row)=>amount+row[key],0);
  const supply=sum(reserves,'supply'), debt=sum(reserves,'debt');
  const usd=n=>live?fmt(n):'0';
  const byUnit=fn=>live?reserves.slice(0,2).map(r=>fmt(fn(r))+' '+r.asset).join(' / '):'0';
  const collateral=positions=>positions.reduce((value,p)=>{
    if(p.type==='Collateral loan')return value+p.cost*price(p.asset);
    if(p.type==='Borrow')return value+p.n*price(p.debit);
    return value;
  },0);
  const since=Date.now()-86400000; const trades=[]; const fills=trades.filter(f=>f.time>=since);
  const volume=entries=>entries.reduce((n,f)=>n+f.size*f.price*price(f.currency),0);
  const ratio=(part,total)=>total?100*part/total:0;
  const percent=n=>n.toFixed(1)+'%';
  const utilization=ratio(debt,supply);
  const topups=live?.topups||[];
  const funding=[
    ['HYPE pool',reserves.find(r=>r.asset==='HYPE').supply,'#b4a2ef'],
    ['KNTQ pool',reserves.find(r=>r.asset==='KNTQ').supply,'#82b7ab'],
    ['Meme pools',sum(reserves.filter(r=>coins.includes(r.asset)),'supply'),'#e2b581']
  ];
  const row=(label,value)=>`<div class="adRow"><span>${label}</span><b>${value}</b></div>`;
  const metric=(label,value)=>`<div class="adMetric"><span>${label}</span><strong>${value}</strong></div>`;
  const feeNumber=n=>new Intl.NumberFormat('en-US',{maximumSignificantDigits:3}).format(n);
  const nativeAmount=t=>fmt(Number(t.amount))+' '+t.asset;
  const transferValue=entries=>!live||live.indexMissing?'Awaiting index':['HYPE','KNTQ'].map(asset=>feeNumber(entries.filter(t=>t.asset===asset).reduce((n,t)=>n+Number(t.amount),0))+' '+asset).join(' / ');
  const topupTotal=transferValue(topups);
  const sources=['Token fees','Platform fees'].map(label=>[label,transferValue(topups.filter(t=>t.funder===label))]);
  const feeAmount=field=>live?.fees?['HYPE','KNTQ'].map(asset=>feeNumber(live.fees[asset]?.[field]||0)+' '+asset).join('<br>'):(live?'Index unavailable':'<span class="valueSkeleton" role="status" aria-label="Loading fees"></span>');
  const assetBar='';
  const tradingMetric=(label,recent,total)=>`<div class="adMetric"><span>${label}</span><strong>${recent}</strong><small>All-time: ${total}</small></div>`;
  const breakdown=(items,total)=>`<div class="adFundingBar" aria-hidden="true">${items.map(([,n,color])=>`<i style="width:${ratio(n,total)}%;background:${color}"></i>`).join('')}</div>
    ${items.map(([label,n,color])=>row(`<i class="adKey" style="background:${color}"></i>${label}`,`${usd(n)} <small>${percent(ratio(n,total))}</small>`)).join('')}`;
  app.innerHTML=`<div class="analyticsDashboard">
    <section class="adOverview"><h2>Total pool deposits</h2><div class="poolBalances"><small>Asset</small><small>Deposited</small><small>Borrowed</small><small>Available</small>${reserves.slice(0,2).map(r=>`<b>${r.asset}</b>${[r.supply,r.debt,r.supply-r.debt].map(n=>`<strong>${usd(n)}</strong>`).join('')}`).join('')}</div></section>
    <section><h2>Pool funding</h2>${reserves.slice(0,2).map(r=>`<div class="utilRow"><div><b>${r.asset} pool</b><strong>${usd(r.supply)} ${r.asset}</strong></div><div class="utilTrack" role="meter" aria-label="${r.asset} utilization" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${ratio(r.debt,r.supply)}"><i class="shiny-cta" style="width:${Math.min(100,ratio(r.debt,r.supply))}%"></i></div><small>${live?percent(ratio(r.debt,r.supply)):'0'} utilized</small></div>`).join('')}</section>
    <section><div class="adTopupHeading"><h2>Pool Topup</h2><strong>${topupTotal}</strong></div><div class="adAssetBar">${assetBar}</div>${sources.map(([label,value])=>row(label==='Platform fees'?'Loan fees':label,value)).join('')}</section>
    <section class="loanFeePanel"><div class="desktopFees"><h2>Protocol fees</h2>${row('Lending fees generated',feeAmount('generated'))}${row('Protocol fees paid',feeAmount('paid'))}</div><div class="mobileFees"><h2>Loan fees</h2>${live?.fees ? '<dl class="loanFeeAmounts">'+['HYPE','KNTQ'].map(asset=>'<div><dt>'+asset+'</dt><dd>'+feeNumber(live.fees[asset]?.generated||0)+'</dd></div>').join('')+'</dl>' : feeAmount('generated')}</div></section>
    <section class="adTransactions"><h2>Pool top-up transactions</h2><div class="adTabs" role="group" aria-label="Filter transactions by funder"></div>
    <div class="adTableScroll"><table><thead><tr><th>Amount</th><th>Pool</th><th>Funder</th><th>Date</th><th>Txn link</th></tr></thead><tbody></tbody></table></div></section>
  </div>`;
  const panel=app.querySelector('.adTransactions');
  if(live?.indexBlock)panel.querySelector('h2').title='Indexed through block '+live.indexBlock;
  const filters=['All','Token fees','Platform fees'];
  function showFunding(source){
    panel.querySelector('.adTabs').innerHTML=filters.map(f=>`<button type="button" aria-pressed="${source===f}">${f==='Platform fees'?'Loan fees':f}</button>`).join('');
    const matches=topups.filter(t=>source==='All'||t.funder===source);
    const empty=!live?'Loading top-ups…':live.indexMissing?'Top-up index unavailable.':source==='All'?'No pool top-ups yet.':'No pool top-ups from '+source.toLowerCase()+' yet.';
    panel.querySelector('tbody').innerHTML=matches.map(t=>`<tr><td>${nativeAmount(t)}</td><td>${t.pool}</td><td>${t.funder}</td><td>${t.date}</td><td>${elysiumTxnLink(t.txHash)}</td></tr>`).join('')||`<tr><td colspan="5">${empty}</td></tr>`;
  }
  panel.onclick=e=>{
    const button=e.target.closest('button');
    if(!button)return;
    showFunding(button.textContent==='Loan fees'?'Platform fees':button.textContent);
    panel.querySelector('[aria-pressed="true"]').focus();
  };
  showFunding('All');
  if(!live)readPoolTotals().then(data=>{if(panel.isConnected)protocolAnalytics(data)}).catch(()=>{if(panel.isConnected)app.querySelector('.poolBalances').textContent='Reserve data unavailable'});

}
async function readPoolTotals(){
  const {Contract,JsonRpcProvider,formatUnits}=await import('./ethers.min.js');
  const reg=await (await fetch('elysium-markets.json',{cache:'no-store'})).json();
  const p=publicReserveProvider(JsonRpcProvider);
  try{
    if((await p.getNetwork()).chainId!==99901n)throw Error();
    const at={blockTag:await p.getBlockNumber()},out={};
    const factory=new Contract(reg.factory,['function markets(address,address) view returns(address)'],p);
    await Promise.all(Object.entries(reg.markets).map(async ([key,m])=>{
      const asset=key.split('/')[1];
      const c=new Contract(m.market,['function totalDeposited() view returns(uint256)','function totalDebt() view returns(uint256)'],p);
      const [address,s,d]=await Promise.all([factory.markets(m.collateral,m.asset,at),c.totalDeposited(at),c.totalDebt(at)]);
      if(address!==m.market)throw Error();
      if(!directMarkets[key])return;
      const value=n=>Number(formatUnits(n,18));
      out[asset]={supply:(out[asset]?.supply||0)+value(s),debt:(out[asset]?.debt||0)+value(d)};
    }));
    try{
      const fees=await (await fetch('lending-fees.json',{cache:'no-store'})).json();
      if(!Number.isSafeInteger(fees.block)||fees.block>at.blockTag||Date.now()/1000-fees.time>300)throw Error();
      const totals={};
      for(const [key,m] of Object.entries(reg.markets)){
        const asset=key.split('/')[1],v=totals[asset]??={generated:0,paid:0};
        for(const field of ['generated','paid'])v[field]+=Number(formatUnits(fees.totals[m.market][field],18));
      }
      out.fees=totals;
    }catch{}
    if(reg.feeReceiver){
      out.indexMissing=true;
      try{
        const x=await(await fetch('pool-topups.json',{cache:'no-store'})).json();
        if(x.address!==reg.feeReceiver.address||x.start!==reg.feeReceiver.block||!Number.isSafeInteger(x.block)||x.block>at.blockTag)throw Error();
        if(!x.rows.every(t=>Object.hasOwn(directMarkets,t.pool)&&t.pool.split('/')[1]===t.asset&&['Token fees','Platform fees'].includes(t.funder)&&/^0x[0-9a-f]{64}$/i.test(t.txHash)&&/^[0-9-]{10}$/.test(t.date)&&Number.isFinite(Number(t.amount))&&Number(t.amount)>0))throw Error();
        out.topups=x.rows.reverse();out.indexMissing=false;out.indexBlock=x.block;
      }catch{}
    }
    return out;
  }finally{p.destroy()}
}

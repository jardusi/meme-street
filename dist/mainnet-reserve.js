function publicReserveProvider(JsonRpcProvider) {
  if(location.origin==='http://127.0.0.1:49677'){
    class LocalReserveProvider extends JsonRpcProvider {
      async _send(payload){
        for(let attempt=0;;attempt++)try{return await super._send(payload)}
        catch(e){
          if(attempt>=2||!/(502|503|504|429|timeout)/i.test(String(e)))throw e;
          await new Promise(done=>setTimeout(done,500*(attempt+1)));
        }
      }
    }
    return new LocalReserveProvider('http://127.0.0.1:49678',99901,{batchMaxCount:10});
  }
  // The shared public endpoint throttles bursts, including JSON-RPC batches.
  class ReserveProvider extends JsonRpcProvider {
    queue=Promise.resolve();
    _send(payload) {
      const run=async()=>{
        for(let attempt=0;;attempt++){
          await new Promise(done=>setTimeout(done,attempt?1200*2**attempt:250));
          try {
            const replies=await super._send(payload);
            if(attempt<3 && replies.some(r=>r.error?.code===-32017))continue;
            return replies;
          } catch(error) {
            if(attempt>=3 || !/429|rate limit/i.test(String(error)))throw error;
          }
        }
      };
      const result=this.queue.then(run);
      this.queue=result.catch(()=>{});
      return result;
    }
  }
  return new ReserveProvider('https://rpc.elysium.kinetiq.xyz',undefined,{batchMaxCount:1});
}
async function mountMainnetReserve(market, asset, borrowing=false,row=null,position=null) {
  const root = position?.host || row || document.querySelector('.earnDetail');
  const action = position?document.createElement('button'):root?.querySelector(row?'.rowAction':borrowing?'#openLoan':'#openDeposit');
  if (!action) return;
  if(!row&&!position)root.classList.add('liveReservePending');
  root.setAttribute('aria-busy','true');
  const reveal=()=>{root.classList.remove('liveReservePending');root.setAttribute('aria-busy','false')};
  const dialog = document.querySelector('#depositDialog');
  dialog?.remove();
  action.onclick = null;
  action.disabled = true;
  const note = position?.note || (row?document.createElement('small'):root.querySelector('.earnIdentity small:not(.rankLabel)'));
  note.textContent='';
  note.classList.toggle('valueSkeleton',!!position);
  try {
    const [response,ethers] = await Promise.all([fetch('elysium-markets.json',{cache:'no-store'}),import('./ethers.min.js')]);
    if (!response.ok) throw Error('Deployment registry unavailable');
    const registry = await response.json();
    if (!root.isConnected) return;
    const legacy=borrowing&&['Memes','Stables'].includes(market);
    const keys=Object.keys(registry.markets).filter(k=>k.split('/')[1]===asset);
    const key=legacy?(keys.length===1?keys[0]:null):market+'/'+asset;
    const direct=directMarkets[key],inactive=direct&&!registry.markets[key];
    const entry=registry.markets[key]||direct;
    const unit=direct?asset:'USDC';
    if(direct&&['asset','collateral'].some(k=>entry[k].toLowerCase()!==direct[k].toLowerCase()))throw Error('Wrong market');
    const meme=key?.split('/')[0];
    const badge=root.querySelector('.networkBadge');
    if(entry&&badge){
      const paired=asset===unit?meme:unit;
      badge.src='icons/'+encodeURIComponent(paired)+(['HYPE','KNTQ'].includes(paired)?'.svg':'.png');
      badge.alt=badge.title=paired+' collateral';badge.hidden=false;
    }
    const deposit=root.querySelector('a[href^="#Earn/"],a[href*="?view=Earn"]');
    if(entry&&deposit)deposit.href=routeURL('Earn/'+key);
    if (!entry||!direct) {
      appRoute.hash=borrowing?'Borrow':'Earn';
      return;
    }
    const {BrowserProvider, JsonRpcProvider, Contract, formatUnits, parseUnits, getAddress} = ethers;
    if (!root.isConnected) return;
    note.textContent='';
    const provider = publicReserveProvider(JsonRpcProvider);
    async function verifyNetwork() {
      if (BigInt(await streetWallet.provider.request({method:'eth_chainId'})) !== 99901n)
        throw Error('Switch your wallet to Elysium mainnet.');
    }
    if (!inactive && (await provider.getNetwork()).chainId!==99901n) throw Error('Unexpected reserve network.');
    const factory = new Contract(registry.factory,['function markets(address,address) view returns(address)'],provider);
    const address = getAddress(entry.market||'0x'+'00'.repeat(20));
    const collateral = getAddress(entry.collateral);
    const tokenAddress = getAddress(entry.asset);
    const getters = ['depositCap','totalDeposited','remainingDepositCapacity','totalDebt','debtCap','ltvBps','liquidationBps','status','borrowRateBps','availablePrincipal','reserveFeeBps','pricingConfigured','baseRateBps','optimalUtilizationBps','firstSlopeBps','secondSlopeBps'];
    const pool = new Contract(address,[...getters.map(k=>'function '+k+'() view returns(uint256)'),
      ...['collateralToken','debtToken','priceOracle'].map(k=>'function '+k+'() view returns(address)'),
      'function claimable(address) view returns(uint256)','function borrowLimit(address,uint256,uint256) view returns(uint256)','function oraclePool() view returns(bytes32)','function pledge(uint256)','function release(uint256)','function borrow(uint256)','function repay(address,uint256) payable','function claimInterest()', 'event IncomeClaimed(address indexed recipient,uint256 amount,bool protocol)', 'event Repaid(address indexed borrower,address indexed payer,uint256 principal,uint256 interest)', 'function outstanding(address) view returns(uint256)','function pledgedBalance(address) view returns(uint256)','function deposited(address) view returns(uint256)','function deposit(uint256) payable','function withdraw(uint256)'],provider);
    const token = new Contract(tokenAddress,['function decimals() view returns(uint8)','function balanceOf(address) view returns(uint256)',
      'function allowance(address,address) view returns(uint256)','function approve(address,uint256) returns(bool)'],provider);
    const collateralAsset = new Contract(collateral,token.interface,provider);
    const shortId=value=>value?value.slice(0,6)+'…'+value.slice(-4):'—';
    const displayValue=value=>new Intl.NumberFormat('en-US',{notation:Number(value)>=10000?'compact':'standard',maximumSignificantDigits:6}).format(Number(value));
    const quoteText=value=>displayValue(value)+' '+unit;
    const oracleState=error=>String(error.data??error.info?.error?.data??error.error?.data).startsWith('0x45042df8')||error.revert?.name==='UnsafePrice'?'Safety pause':(error.revert?.name==='Expired'||String(error.data??error.info?.error?.data??error.error?.data).startsWith('0x203d82d8'))?'Report expired':'Price read unavailable';
    const reportAbi='function latest(bytes32,address,address) view returns(tuple(bytes32 poolId,address base,address quote,uint256 price,uint64 observedAt,bytes32 sourceBlockHash))';
    let liquidityMetric=3;
    const chartRanges={yieldPlot:'1D',liquidityPlot:'1D'};
    let history,selectedRange='1W';
    async function loadHistory(){
      try{
        const response=await fetch('reserve-history-'+address+'.json',{cache:'no-store'});
        if(response.ok)history=await response.json();
      }catch{}
    }
    function plotRates(){
      const plot=root.querySelector('.historyDrawing');
      if(!plot)return;
      if(!history?.points.length){plot.textContent='Waiting for rate history';return}
      const rates=history.points,end=history.time;
      const days={'1D':1,'1W':7,'1M':30,'6M':180,'1Y':365};
      const start=Math.max(rates[0][0],end-(days[selectedRange]||Infinity)*86400);
      const before=rates.filter(point=>point[0]<=start).at(-1)||rates[0];
      const points=[[start,...before.slice(1)],...rates.filter(point=>point[0]>start)];
      points.push([end,...points.at(-1).slice(1)]);
      const ceiling=Math.max(1,Math.ceil(Math.max(...points.map(p=>Math.max(p[1],p[2])))));
      const x=t=>40+548*(t-start)/Math.max(1,end-start),y=v=>104-94*v/ceiling;
      const axis=[0,ceiling/2,ceiling].map(v=>'<text x="0" y="'+(y(v)+4)+'">'+v+'%</text><path class="guide" d="M40 '+y(v)+'H588"/>').join('');
      const lines=[1,2].map(i=>'<path fill="none" stroke="'+(i===1?'#f78a55':'#aba2ef')+'" stroke-width="2" d="M40 '+y(points[0][i])+points.slice(1).map(p=>' H'+x(p[0])+' V'+y(p[i])).join('')+'"/>').join('');
      plot.innerHTML='<svg viewBox="0 0 600 120" role="img" aria-label="Historical supply and borrow APR">'+axis+lines+'</svg>';
      const svg=plot.querySelector('svg');
      plot.insertAdjacentHTML('beforeend','<output class="ratePointTip" hidden></output>');
      svg.insertAdjacentHTML('beforeend','<path class="rateCursor" stroke="currentColor" stroke-dasharray="3 3" visibility="hidden"/>');
      const tip=plot.lastElementChild,cursor=svg.lastElementChild;
      function inspect(event){
        const matrix=svg.getScreenCTM();
        if(!matrix)return;
        const local=new DOMPoint(event.clientX,event.clientY).matrixTransform(matrix.inverse());
        const px=Math.min(588,Math.max(40,local.x));
        const time=start+(px-40)*(end-start)/548;
        const point=points.filter(p=>p[0]<=time).at(-1)||points[0];
        cursor.setAttribute('d','M'+px+' 10V104');
        cursor.setAttribute('visibility','visible');
        tip.hidden=false;
        tip.textContent=new Date(time*1000).toLocaleString()+' · Supply '+point[2].toFixed(2)+'% · Borrow '+point[1].toFixed(2)+'%';
      }
      svg.onpointerdown=svg.onpointermove=inspect;
      svg.onpointerleave=e=>{if(e.pointerType==='mouse'){tip.hidden=true;cursor.setAttribute('visibility','hidden')}};

      for(const button of root.querySelectorAll('.ratePanel .ratePeriods button')){
        button.disabled=false;
        button.setAttribute('aria-pressed',String(button.textContent===selectedRange));
        button.onclick=()=>{selectedRange=button.textContent;plotRates()};
      }
    }
    async function snapshot(account) {
      if(inactive)return {...Object.fromEntries(getters.map(k=>[k,0n])),dec:18,collateralDecimals:18,balance:null,owed:0n,pledged:0n,oracle:'0',oracleQuote:'Not deployed'};
      const blockTag = Number(BigInt(await provider.send('eth_blockNumber',[])));
      const at = {blockTag};
      const [balance,owed,pledged,collateralDecimals,registered,c,d,dec,cash,oracle,...values] = await Promise.all([
        account?pool.deposited(account,at):null,account?pool.outstanding(account,at):0n,account?pool.pledgedBalance(account,at):0n,collateralAsset.decimals(at),
        factory.markets(collateral,tokenAddress,at),pool.collateralToken(at),pool.debtToken(at),asset==='HYPE'?18:token.decimals(at),
        asset==='HYPE'?provider.getBalance(address,blockTag):token.balanceOf(address,at),pool.priceOracle(at),...getters.map(k=>pool[k](at))]);
      if (registered !== address || c !== collateral || d !== tokenAddress) throw Error('Reserve deployment mismatch.');
      let liqPrice=0n,borrowPrice=0n,fresh=false,oracleQuote='Unconfigured',sourceId,admin,maxAge,policy;
      if(BigInt(oracle)){
        const feed=new Contract(oracle,[reportAbi,'function liquidationPrice(bytes32,address,address) view returns(uint256)','function borrowingPrice(bytes32,address,address,uint256,uint256) view returns(uint256)','function feedState(bytes32,address,address) view returns(tuple(uint16 deviationBps,uint64 heartbeat,uint64 staleAfter) policy,uint256 price,uint64 observedAt)','error UnsafePrice()','error Expired()','function owner() view returns(address)','function maxAge() view returns(uint64)'],provider);
        [sourceId,admin,maxAge]=await Promise.all([pool.oraclePool(at),feed.owner(at),feed.maxAge(at)]);
        const [state,liquidation,limitPrice,result]=await Promise.all([
          feed.feedState(sourceId,collateral,tokenAddress,at).catch(()=>null),
          borrowing?feed.liquidationPrice(sourceId,collateral,tokenAddress,at).catch(()=>0n):0n,
          borrowing?feed.borrowingPrice(sourceId,collateral,tokenAddress,10n**collateralDecimals,10n**BigInt(dec),at).catch(()=>0n):0n,
          feed.latest(sourceId,collateral,tokenAddress,at).then(report=>({report}),error=>({error}))
        ]);
        liqPrice=liquidation;borrowPrice=limitPrice;policy=state?.policy;
        if(policy?.heartbeat)maxAge=policy.staleAfter;
        try {
          if(result.error)throw result.error;
          const report=result.report;
          fresh=report.price>0n; oracleQuote=quoteText(formatUnits(asset===unit?report.price:10n**36n/report.price,18));
        } catch(error){oracleQuote=state?.observedAt===0n?"Awaiting first report":oracleState(error)}
      }
      return {liqPrice,borrowPrice,claim:account&&!borrowing?await pool.claimable(account,at):0n,...Object.fromEntries(getters.map((k,i)=>[k,values[i]])),dec,cash,oracle,fresh,oracleQuote,sourceId,admin,maxAge,policy,balance,owed,pledged,collateralDecimals,blockTag};
    }
    const accounts=await streetWallet.provider?.request({method:'eth_accounts'}).catch(()=>[]);
    let [s] = await Promise.all([snapshot(accounts?.[0]),row||position?null:loadHistory()]);
    if (!root.isConnected) return;
    function paint() {
      if(position)return;
      const units = n=>displayValue(formatUnits(n,s.dec))+' '+asset;
      if(row){
        [units(s.owed),s.pricingConfigured?Number(s.borrowRateBps)/100+'%':'0%',units(s.totalDebt),units(s.availablePrincipal),units(s.debtCap)].forEach((v,i)=>row.cells[i+1].textContent=v);
        row.dataset.debt=String(s.totalDebt);
        const group=row.closest('.assetGroup'),rows=[...group.querySelectorAll('[data-reserve]')];
        group.querySelector('.groupMeta b').textContent=rows.every(r=>r.dataset.debt)?units(rows.reduce((n,r)=>n+BigInt(r.dataset.debt),0n)):'—';
        return;
      }
      const collateralSymbol=asset===unit?meme:'USDC';
      const pct=(x,y)=>y?Number(x*10000n/y)/100+'%':'0%';
      const values={
        'Market':meme+' / '+unit,'Total deposits':units(s.totalDeposited),'Total borrows':units(s.totalDebt),
        'Available liquidity':units(s.availablePrincipal),'Capacity filled':pct(s.totalDeposited,s.depositCap),
        'Borrow capacity':units(s.debtCap),'Deposit capacity':units(s.depositCap),
        'Remaining borrowable':units(s.availablePrincipal<s.debtCap-s.totalDebt?s.availablePrincipal:s.debtCap-s.totalDebt),
        'Initial collateral factor':Number(s.ltvBps)/100+'%','Liquidation threshold':Number(s.liquidationBps)/100+'%',
        'Utilization':pct(s.totalDebt,s.totalDeposited),'Liquidity fee':Number(s.reserveFeeBps)/100+'%',
        'Borrow APR':Number(s.borrowRateBps)/100+'%','Supply APR':s.totalDeposited?Number(s.borrowRateBps*s.totalDebt*(10000n-s.reserveFeeBps)/s.totalDeposited)/1000000+'%':'0%',
        'Oracle contract':BigInt(s.oracle)?shortId(s.oracle):'Unconfigured','Source since':entry.oracleBinding?.oracle===s.oracle && entry.oracleBinding.sourceId===s.sourceId?new Date(entry.oracleBinding.since*1000).toISOString().slice(0,10):'—','Provider':s.admin?'Meme Street signed oracle':'—','Source ID':shortId(s.sourceId),
        'Heartbeat / deviation':s.policy?.heartbeat?s.policy.heartbeat+'s / '+Number(s.policy.deviationBps)/100+'%':s.maxAge?s.maxAge+'s max age':'—','Administration':shortId(s.admin),'Health factor at max LTV':s.ltvBps?String(Number(s.liquidationBps)/Number(s.ltvBps)):'—'
      };
      for(const label of root.querySelectorAll('.earnMetrics small:first-child,.parameterGrid small,.oracleGrid small,.aprPair small')){
        const key=label.firstChild?.textContent.trim(),field=label.nextElementSibling;
        if(!field)continue;
        if(key==='Supported collateral')field.innerHTML=icons([collateralSymbol]);
        else if(key in values)field.textContent=values[key];
        if(key==='Capacity filled' && s.depositCap){
          const fill=Math.min(100,100*Number(s.totalDeposited)/Number(s.depositCap));
          const ring=document.createElement('span');
          ring.setAttribute('aria-hidden','true');
          ring.style.cssText='display:inline-block;width:19px;height:19px;margin-left:8px;vertical-align:middle;border-radius:50%;background:conic-gradient(#aba2ef '+fill+'%,#393939 0);mask:radial-gradient(circle,transparent 49%,black 53%)';
          field.append(ring);
        }
        const full={'Oracle contract':s.oracle,'Source ID':s.sourceId,'Administration':s.admin}[key];if(full)field.title=full;
        if(key==='Heartbeat / deviation' && s.maxAge)field.title='Reports expire after '+s.maxAge+' seconds.';
        if(field.nextElementSibling?.tagName==='SMALL' && label.closest('.earnMetrics'))
          field.nextElementSibling.textContent=key==='Capacity filled'?units(s.depositCap)+' cap':'';
      }
      const empty=(selector,message)=>root.querySelectorAll(selector).forEach(el=>el.textContent=message);
      function drawEarn(plot, column, headline, label) {
        if (!plot) return;
        const observations=history?.points || [];
        plot.innerHTML='<strong></strong>';
        plot.firstChild.textContent=headline;
        if (!observations.length) {
          plot.insertAdjacentHTML('beforeend','<small>Waiting for indexed observations</small>');
          return;
        }
        const ranges={'1D':1,'1W':7,'1M':30,'1Y':365,'All':Infinity};
        const selected=chartRanges[plot.id],end=history.time;
        const start=Math.max(observations[0][0],end-ranges[selected]*86400);
        const prior=observations.filter(p=>p[0]<=start).at(-1);
        const points=[[start,...prior.slice(1)],...observations.filter(p=>p[0]>start)];
        const nav=document.createElement('div');
        nav.className='historyRanges';nav.setAttribute('role','group');nav.setAttribute('aria-label',label+' timeframe');
        for(const name of Object.keys(ranges)){
          const button=document.createElement('button');button.type='button';button.textContent=name;
          button.setAttribute('aria-pressed',String(name===selected));
          button.onclick=()=>{chartRanges[plot.id]=name;drawEarn(plot,column,headline,label);plot.querySelector('[aria-pressed="true"]').focus()};
          nav.append(button);
        }
        plot.append(nav);
        const value=p=>column===2?p[column]:Number(formatUnits(p[column],s.dec));
        const peak=points.reduce((m,p)=>Math.max(m,value(p)),0);
        const step=10**Math.floor(Math.log10(peak||1)-1);
        const max=peak?Math.ceil(peak*1.1/(2*step))*2*step:1;
        const x=t=>100*(t-start)/Math.max(1,end-start);
        const y=p=>100-100*value(p)/max;
        const path='M0 '+y(points[0])+points.slice(1).map(p=>' H'+x(p[0])+' V'+y(p)).join('')+' H100';
        const suffix=column===2?'%':' '+asset;
        const levels=[max,max/2,0].map(n=>'<span>'+new Intl.NumberFormat(undefined,{maximumSignificantDigits:3}).format(n)+suffix+'</span>').join('');
        const formatter=new Intl.DateTimeFormat(undefined,end-start<86400?{hour:'2-digit',minute:'2-digit',hour12:false}:{month:'short',day:'numeric',hour:'2-digit',hour12:false});
        const ticks=[0,0.5,1].map(f=>{
          const date=new Date((start+f*(end-start))*1000);
          return '<time title="'+date.toLocaleString()+'">'+formatter.format(date)+'</time>';
        }).join('');
        plot.insertAdjacentHTML('beforeend','<div class="earnChartAxes"><svg viewBox="0 0 100 100" preserveAspectRatio="none" role="img" aria-label="'+label+' history"><path d="M0 0H100 M0 50H100 M0 100H100" vector-effect="non-scaling-stroke" stroke="#363438" stroke-dasharray="3 5"/><path d="'+path+'" vector-effect="non-scaling-stroke" stroke="#aba2ef" stroke-width="2" fill="none"/></svg><div class="earnValueAxis">'+levels+'</div><div class="earnTimeAxis">'+ticks+'</div></div>');
        const svg=plot.querySelector('svg');
        svg.tabIndex=0;
        svg.querySelector('path').setAttribute('d','M0 0H100 M0 50H100 M0 100H100 M0 0V100 M50 0V100 M100 0V100');
        const tip=document.createElement('output');
        tip.className='chartPointTip';tip.hidden=true;
        const cursor=document.createElement('i');cursor.className='chartCursor';cursor.hidden=true;
        const axes=svg.parentElement;axes.append(cursor,tip);
        let fraction=0;
        function inspect(f){
          fraction=Math.max(0,Math.min(1,f));
          const time=start+fraction*(end-start);
          const point=points.filter(p=>p[0]<=time).at(-1)||points[0];
          cursor.hidden=tip.hidden=false;
          const offset=svg.clientWidth*fraction;
          cursor.style.left=offset+'px';
          tip.textContent=new Date(time*1000).toLocaleString()+' · '+displayValue(value(point))+suffix;
          tip.style.left=Math.max(0,Math.min(offset+8,axes.clientWidth-tip.offsetWidth))+'px';
        }
        const hide=()=>{cursor.hidden=tip.hidden=true};
        svg.onpointermove=svg.onpointerdown=e=>inspect((e.clientX-svg.getBoundingClientRect().left)/svg.clientWidth);
        svg.onpointerleave=svg.onblur=hide;
        svg.onfocus=()=>inspect(1);
        svg.onkeydown=e=>{if(e.key==='Escape')hide();if(['ArrowLeft','ArrowRight'].includes(e.key)){e.preventDefault();inspect(fraction+(e.key==='ArrowLeft'?-.01:.01))}};

      }
      drawEarn(root.querySelector('#yieldPlot'),2,Number.parseFloat(values['Supply APR']).toFixed(2)+'%','Supply APR');
      function drawLiquidity(){
        const deposits=liquidityMetric===3;
        drawEarn(root.querySelector('#liquidityPlot'),liquidityMetric,units(deposits?s.totalDeposited:s.availablePrincipal),deposits?'Total deposits':'Available liquidity');
        root.querySelectorAll('.metricToggle button').forEach((button,i)=>{
          button.disabled=false;
          button.setAttribute('aria-pressed',String(i===liquidityMetric-3));
          button.onclick=()=>{liquidityMetric=3+i;drawLiquidity()};
        });
      }
      drawLiquidity();

      for(const label of root.querySelectorAll('.oracleLayout small'))if(label.textContent.trim()==='Market price')label.textContent=meme+' market price';
      const priceField=root.querySelector('.oracleLayout h3');if(priceField)priceField.textContent=s.oracleQuote;
      for(const name of ['Your positions']){
        const h=[...root.querySelectorAll('h2')].find(el=>el.textContent.toLowerCase()===name.toLowerCase());
        if(!h)continue;
        for(let el=h.nextElementSibling;el && el.tagName!=='H2' && !el.classList.contains('sectionControls');el=el.nextElementSibling){
          if(el.tagName==='DIALOG')break;
          if(el.tagName==='P')continue;
          el.textContent=name==='Collateral Exposure'?(s.totalDebt?'Exposure history unavailable':'No outstanding loans'):
            name==='Your positions'?(s.balance===null?'Connect wallet':units(s.owed)+' borrowed'):'Rate model unconfigured';
        }
      }
      const terms=root.querySelectorAll('.reserveTerms > div > b');
      if(terms.length===3){
        terms[1].innerHTML=logo(collateralSymbol)+' '+collateralSymbol;
        terms[2].textContent=units(s.availablePrincipal);
      }
      const exposure=[...root.querySelectorAll('h2')].find(h=>h.textContent.toLowerCase()==='collateral exposure');
      if(exposure){
        exposure.nextElementSibling.textContent='Collateral backing '+asset+' loans in the '+meme+' / '+unit+' pool.';
        const panel=exposure.nextElementSibling.nextElementSibling;
        const share=history&&BigInt(history.collateral)>0n?'100%':'0%';
        const exposureValue=history?displayValue(formatUnits(history.collateral,s.collateralDecimals))+' '+collateralSymbol:'Loading…';
        if(history)panel.title='Indexed through block '+history.block;
        panel.innerHTML='<small>Total exposure</small><strong>'+exposureValue+'</strong><div class="shareTrack" style="background:#302e31"><span style="width:'+share+';background:#aba2ef"></span></div><div class="allocationLegend">'+collateralSymbol+' · '+share+'</div>';
        const table=panel.nextElementSibling.querySelector('table');
        if(table){
          while(table.rows.length>1)table.deleteRow(-1);
          const tr=table.insertRow();
          for(const value of [logo(collateralSymbol)+' '+collateralSymbol,exposureValue,values['Initial collateral factor'],share])tr.insertCell().innerHTML=value;
        }
      }
      const model=root.querySelector('.modelGrid');
      if(model){
        const [opt,first,second,base]=[s.optimalUtilizationBps,s.firstSlopeBps,s.secondSlopeBps,s.baseRateBps].map(n=>Number(n)/100);
        model.querySelector('strong').textContent=values.Utilization;
        model.querySelectorAll('dd').forEach((el,i)=>el.textContent=[opt,first,second,base][i]+'%');
        const top=Math.max(4,Math.ceil((base+first+second)/4)*4);
        model.querySelector('svg').innerHTML=[0,1,2,3,4].map(i=>'<text x="0" y="'+(172-34*i)+'">'+top*i/4+'%</text><path class="guide" d="M40 '+(172-34*i)+'H585"/>').join('')+
          '<polyline stroke="#f78a55" stroke-width="2" fill="none" points="'+[[0,base],[opt,base+first],[100,base+first+second]].map(([x,y])=>(40+5.45*x)+','+(172-136*y/top)).join(' ')+'"/><text x="40" y="22">'+(s.pricingConfigured?'Current utilization '+values.Utilization:'Inactive')+'</text>';
      }
      root.querySelectorAll('.usageSummary>div').forEach((el,i)=>{
        const used=i?s.totalDebt:s.totalDeposited,cap=i?s.debtCap:s.depositCap;
        el.querySelector('.usageAmount').innerHTML='<span class="usageRing" style="--tone:#aba2ef;--percent:'+pct(used,cap)+'"><b>'+pct(used,cap)+'</b></span>'+units(used)+' of '+units(cap);
      });
      const holders=root.querySelector('#holderList table');
      if(holders){
        const tabs=[...root.querySelectorAll('#holderTabs button')];
        async function show(i){
          const request=holders.request=Symbol();
          tabs.forEach((b,j)=>b.setAttribute('aria-pressed',String(i===j)));
          const total=i?s.totalDebt:s.totalDeposited;
          const clear=()=>{while(holders.rows.length>1)holders.deleteRow(-1)};
          function message(text){
            clear();
            const cell=holders.insertRow().insertCell();
            cell.colSpan=holders.rows[0].cells.length;
            cell.textContent=text;
          }
          const previous=holders.group;
          holders.group=i;
          if(!total)return message(i?'0 borrowers':'0 depositors');
          if(previous!==i)message('Loading positions…');
          try{
            const data=await (await fetch('holders-'+address+'.json',{cache:'no-store'})).json();
            if(request!==holders.request)return;
            const group=data.rows[i];
            if(BigInt(group.total)!==total||Date.now()-data.checked>120000)return message('Updating positions…');
            clear();
            for(const pos of group.positions){
              const row=holders.insertRow();
              const wallet=row.insertCell();
              wallet.textContent=shortId(pos.wallet);
              wallet.title=pos.wallet;
              const share=Number(BigInt(pos.amount)*10000n/total)/100;
              row.insertCell().innerHTML='<progress max="100" value="'+share+'"></progress> '+share+'%';
              row.insertCell().textContent=units(pos.amount);
              row.insertCell().textContent=new Date(pos.time*1000).toLocaleString();
              row.insertCell().innerHTML=elysiumTxnLink(pos.hash);
            }
          }catch{if(request===holders.request)message('Position data unavailable. Retrying…')}
        }
        tabs.forEach((b,i)=>{b.disabled=false;b.onclick=()=>show(i)});
        void show(holders.group||0);
      }
      root.querySelectorAll('.ratePeriods button').forEach(b=>b.disabled=true);
      plotRates();
      root.dataset.verifiedBlock=s.blockTag;
      note.textContent='';
    }
    paint();
    reveal();
    let last;
    async function refreshPrices(){
      if(!root.isConnected)return;
      const fields=root.querySelectorAll('.oracleLayout h3');
      try{
        const response=await fetch(direct?'direct-live-assets.json':'live-assets.json',{cache:'no-store',signal:AbortSignal.timeout(4000)});
        if(!response.ok)throw Error();
        const data=await response.json();
        const raw=data[(asset===unit?collateral:tokenAddress).toLowerCase()];
        const q={...raw,rate:formatUnits(raw.spot,18),observedAt:new Date(raw.checkedAt).toISOString()};
        if(Number.isFinite(q.expiresAt)&&Number.isFinite(Number(q.rate))&&Number(q.rate)>0&&(!last||q.block>=last.block))last=q;
      }catch{}
      if(fields[1]){
        fields[1].textContent=last?quoteText(last.rate)+(Date.now()>=last.expiresAt?' · Stale':''):'Waiting for quote';
        fields[1].title=last?meme+' · '+last.observedAt+' · Block '+last.block:'';
      }
      if(root.isConnected)setTimeout(refreshPrices,5000);
    }
    if(!row&&!position)void refreshPrices();
    if(inactive){
      action.disabled=true;action.textContent=borrowing?'Borrow':'Deposit';action.title='Market not deployed';
      note.textContent=meme+' / '+asset+' · Not deployed';provider.destroy();return;
    }
    const ticket=document.createElement('dialog');
    ticket.innerHTML='<form><h2></h2><label>Amount <input required inputmode="decimal" autocomplete="off"></label><p role="status"></p><button type="submit">Confirm</button><button type="button">Close</button></form>';
    (position?.host || app).append(ticket);
    const form=ticket.firstChild, input=form.querySelector('input'), status=form.querySelector('p');
    let mode, busy=false;
    function open(next) { chooser.value=mode=next; input.value=''; status.textContent=reason(); input.parentElement.hidden=next==='Claim interest'; input.required=next!=='Claim interest'; form.querySelector('h2').textContent=next+' '+(['Pledge','Release'].includes(next)?(asset===unit?meme:'USDC'):asset); ticket.showModal(); chooser.dispatchEvent(new Event('change')); }
    let offline=false;
    function reason(){
      if(!direct)return 'Legacy market. Closed to new positions in this app.';
      if(offline)return 'Reserve refresh failed. Retrying.';
      if(s.status!==0n)return 'Market closed to new positions.';
      if(borrowing&&s.oracleQuote==='Safety pause')return 'Safety pause. Repay or add collateral.';
      if(!borrowing)return s.remainingDepositCapacity?'':'No deposit capacity.';
      const missing=[];
      if(!s.debtCap)missing.push('debt cap is zero');
      if(!s.pricingConfigured)missing.push('rates are unset');
      if(!s.ltvBps)missing.push('collateral limit is unset');
      if(!s.availablePrincipal)missing.push('no '+asset+' available');
      if(missing.length)return 'Borrowing closed · '+missing.join(' · ');
      if(s.totalDebt>=s.debtCap)return 'Borrow cap reached.';
      if(!s.availablePrincipal)return 'No liquidity available.';
      return s.fresh?'':'Waiting for a valid oracle price.';
    }
    let syncActionToggle=()=>{};
    function updateAction(){
      const why=reason();
      action.disabled=false;
      action.title=why;
      const exit=borrowing?(s.owed?'Repay':s.pledged?'Release':''):(s.balance?'Withdraw':s.claim?'Claim interest':'');
      action.textContent=why&&exit?exit:borrowing?'Borrow':'Deposit';
      action.disabled=!!why&&!exit;
      if(!row&&!position)note.textContent='';
      for(const option of chooser.options)option.disabled=!!why&&(['Deposit','Borrow'].includes(option.value)||option.value==='Pledge'&&!s.owed||option.value==='Release'&&s.owed>0n&&!s.fresh);
      syncActionToggle();
    }
    action.onclick=()=>open(reason()?action.textContent:(borrowing?'Borrow':'Deposit'));
    // Position-specific actions belong inside the wallet dialog.
    const chooser=document.createElement('select');
    for(const name of (borrowing?['Borrow','Pledge','Repay','Release']:['Deposit','Withdraw','Claim interest'])){
      chooser.add(new Option(name,name));
    }
    updateAction();
    async function refreshReserve(){
      if(!root.isConnected){provider.destroy();return}
      if(!busy){
        try{
          const wallet=await streetWallet.provider?.request({method:'eth_accounts'}).catch(()=>[]);
          const [next]=await Promise.all([snapshot(wallet?.[0]),row||position?null:loadHistory()]);
          if(!busy&&root.isConnected&&next.blockTag>=s.blockTag){s=next;offline=false;paint();updateAction();if(ticket.open)previewLoan()}
        }catch{offline=true;updateAction();note.textContent=reason()}
      }
      setTimeout(refreshReserve,20000);
    }
    setTimeout(refreshReserve,20000);
    chooser.onchange=()=>{input.value='';status.textContent=reason();mode=chooser.value;input.required=mode!=='Claim interest';input.parentElement.hidden=!input.required;form.querySelector('h2').textContent=mode+' '+(['Pledge','Release'].includes(mode)?(asset===unit?meme:'USDC'):asset)};
    form.querySelector('label').before(chooser);
    let refreshWallet=()=>{},previewLoan=()=>{},extraInput;
    const defaults=[];
    const min=(a,b)=>a<b?a:b;
    async function sliderLimit(account,at,settlementBuffer=false){
      if(mode==='Borrow'){
        const [pledged,cash]=await Promise.all([pool.pledgedBalance(account,at),pool.availablePrincipal(at)]);
        return pool.borrowLimit(account,pledged+parseUnits(extraInput.value.trim()||'0',s.collateralDecimals),cash,at);
      }
      if(mode==='Pledge')return collateralAsset.balanceOf(account,at);
      if(mode==='Release'){
        const state=await snapshot(account);
        if(!state.owed)return state.pledged;
        if(!state.borrowPrice||!state.ltvBps)return 0n;
        // Undo each floor in the contract's collateral valuation, rounding up.
        const ceil=(n,d)=>(n+d-1n)/d;
        const requiredValue=ceil(state.owed*10000n,state.ltvBps);
        const requiredWad=ceil(requiredValue*10n**18n,10n**BigInt(state.dec));
        const requiredTokens=ceil(requiredWad*10n**BigInt(state.collateralDecimals),state.borrowPrice);
        return state.pledged-min(state.pledged,requiredTokens);
      }
      if(mode==='Withdraw'){
        const [supplied,cash]=await Promise.all([pool.deposited(account,at),pool.availablePrincipal(at)]);
        return min(supplied,cash);
      }
      const native=asset==='HYPE';
      const wallet=native?new BrowserProvider(streetWallet.provider):null;
      if(native)await verifyNetwork();
      const [limit,balance]=await Promise.all([
        mode==='Repay'?pool.outstanding(account,at):pool.remainingDepositCapacity(at),
        native?wallet.getBalance(account,at.blockTag):token.balanceOf(account,at)
      ]);
      // repay() settles the mined debt and returns any unused native amount.
      // Bound the maximum to five minutes of accrual while the wallet confirms.
      const maximum=settlementBuffer&&limit?limit+(limit*s.borrowRateBps*300n+315360000000n-1n)/315360000000n:limit;
      if(!native||!limit||!balance)return min(maximum,balance);
      const probe=min(limit,min(balance,1000000000000n));
      const tx={from:account,value:probe};
      const [gas,fees]=await Promise.all([
        mode==='Repay'?pool.connect(wallet).repay.estimateGas(account,probe,tx):pool.connect(wallet).deposit.estimateGas(probe,tx),
        wallet.getFeeData()
      ]);
      const reserve=(gas*125n/100n)*(fees.maxFeePerGas??fees.gasPrice);
      return min(maximum,balance>reserve?balance-reserve:0n);
    }
      function addShortcuts(label,field,isCollateral){
        let revision=0,collateralQuote;
        const bar=document.createElement('div');bar.className='loanShortcuts historyRanges';
        bar.setAttribute('role','group');
        bar.setAttribute('aria-label',isCollateral?'Collateral percentage':'Amount percentage');
        function mark(active){
          bar.classList.toggle('hasSelection',!!active);
          for(const [i,button] of [...bar.children].entries()){
            button.setAttribute('aria-pressed',String(button===active));
            if(button===active)bar.style.setProperty('--segment',i);
          }
        }
        function reset(){revision++;mark(null)}
        field.addEventListener('input',reset);
        label.after(bar);
        const group=document.createElement('div');label.before(group);group.append(label,bar);
        for(const percent of [5,10,25,50,100]){
          const button=document.createElement('button');button.type='button';button.textContent=percent===100?'All':percent+'%';
          button.onclick=()=>apply(false);
          if(percent===5)defaults.push(async()=>{if(!group.hidden&&!bar.hidden)await apply(true)});
          async function apply(initial){
            if(busy)return;
            const selected=mode,request=++revision;
            mark(button);
            field.value='';previewLoan();
            try{
              const [account]=await streetWallet.provider?.request({method:'eth_accounts'})||[];
              if(initial&&!account)return;
              if(!account)throw Error('Connect your wallet to use a shortcut.');
              if(request!==revision||mode!==selected||!ticket.open)return;
              let available;
              if(isCollateral||selected==='Pledge'||selected==='Release'){
                const key=[account,selected,s.blockTag].join('/');
                if(collateralQuote?.key!==key){
                  const at={blockTag:s.blockTag};
                  const value=isCollateral||selected==='Pledge'?collateralAsset.balanceOf(account,at):sliderLimit(account,at);
                  const quote={key,value};
                  collateralQuote=quote;
                  value.catch(()=>{if(collateralQuote===quote)collateralQuote=null});
                }
                available=await collateralQuote.value;
              }else available=await sliderLimit(account,{blockTag:await provider.getBlockNumber()});
              if(request!==revision||mode!==selected||busy||!ticket.open)return;
              field.value=formatUnits(available*BigInt(percent)/100n,(isCollateral||mode==='Pledge'||mode==='Release')?s.collateralDecimals:s.dec);mark(button);
              status.textContent='';previewLoan();field.dispatchEvent(new Event('change'));
            }catch(error){if(request!==revision||mode!==selected||!ticket.open||initial)return;status.classList.add('loanError');status.textContent=error.shortMessage||error.message}
          };
          button.setAttribute('aria-pressed','false');bar.append(button);
        }
        let startX,dragged=false;
        bar.onpointerdown=e=>{startX=e.clientX;dragged=false};
        bar.onpointercancel=()=>{startX=undefined};
        bar.onpointerup=e=>{
          if(startX!==undefined&&Math.abs(e.clientX-startX)>5){
            const button=document.elementFromPoint(e.clientX,e.clientY)?.closest('button');
            if(button?.parentElement===bar){button.click();dragged=true}
          }
          startX=undefined;
        };
        bar.addEventListener('click',e=>{if(dragged&&e.detail){e.stopImmediatePropagation();dragged=false}},true);
        bar.onkeydown=e=>{
          if(!['ArrowRight','ArrowLeft'].includes(e.key))return;
          e.preventDefault();
          const buttons=[...bar.children],i=buttons.indexOf(e.target);
          const next=buttons[Math.max(0,Math.min(4,i+(e.key==='ArrowRight'?1:-1)))];
          next.focus();next.click();
        };
        mark(bar.firstChild);
        chooser.addEventListener('change',()=>{revision++;mark(bar.firstChild)});
        return group;
      }
    if(borrowing){
      ticket.classList.add('liveLoanDialog');
      const heading=form.querySelector('h2');
      heading.id='loan-heading-'+meme+'-'+asset;
      ticket.setAttribute('aria-labelledby',heading.id);
      chooser.setAttribute('aria-label','Position action');
      const close=form.lastElementChild;
      close.className='loanClose';
      close.innerHTML='&times;';
      close.setAttribute('aria-label','Close');
      form.querySelector('[type=submit]').classList.add('primary');
      chooser.dataset.dropdown='hidden';
      chooser.hidden=true;
      const collateralLabel=document.createElement('label');
      collateralLabel.textContent='Add collateral ('+meme+')';
      extraInput=document.createElement('input');
      extraInput.inputMode='decimal';
      collateralLabel.append(extraInput);
      input.parentElement.before(collateralLabel);
      const fields=document.createElement('div'),amountLabel=input.parentElement;
      fields.className='loanAmountGrid';collateralLabel.before(fields);fields.append(collateralLabel,amountLabel);
      function fieldLabel(label,field,title,symbol){
        label.firstChild.remove();
        const caption=document.createElement('span');caption.className='loanCaption';
        caption.innerHTML=logo(symbol);caption.append(title);label.prepend(caption);
        field.setAttribute('aria-label',title+' ('+symbol+')');
        return caption;
      }
      fieldLabel(collateralLabel,extraInput,'Add collateral',meme);
      const amountCaption=fieldLabel(amountLabel,input,'Borrow amount',asset);
      const collateralGroup=addShortcuts(collateralLabel,extraInput,true);
      const amountGroup=addShortcuts(amountLabel,input,false);
      const details=document.createElement('dl'),controls=document.createElement('div');
      controls.className='loanSecondaryActions';status.before(details);close.before(controls);
      const names={Pledge:'Add collateral',Release:'Withdraw collateral',Repay:'Repay',Borrow:'Borrow'};
      const units=(n,d)=>Number(formatUnits(n,d));
      previewLoan=()=>{
        if(!mode)return;
        const collAction=['Pledge','Release'].includes(mode);
        collateralGroup.hidden=mode!=='Borrow';amountGroup.lastChild.hidden=false;amountGroup.lastChild.setAttribute('aria-label',collAction?'Collateral amount percentage':'Amount percentage');fields.classList.toggle('paired',mode==='Borrow');
        heading.textContent=names[mode]+' '+(collAction?meme:asset);
        amountCaption.innerHTML=logo(collAction?meme:asset);amountCaption.append(names[mode]+' amount');input.setAttribute('aria-label',names[mode]+' amount ('+(collAction?meme:asset)+')');
        const n=Math.max(0,Number(input.value)||0),extra=mode==='Borrow'?Math.max(0,Number(extraInput.value)||0):0;
        const collateralAfter=Math.max(0,units(s.pledged,s.collateralDecimals)+extra+(mode==='Pledge'?n:mode==='Release'?-n:0));
        const owed=units(s.owed,s.dec);
        let repayment=0n;
        if(mode==='Repay')try{repayment=parseUnits(input.value.trim()||'0',s.dec)}catch{}
        const after=mode==='Repay'?units(s.owed-min(s.owed,repayment>0n?repayment:0n),s.dec):owed+(mode==='Borrow'?n:0);
        const threshold=Number(s.liquidationBps)/10000,price=units(s.liqPrice||0n,18);
        const limit=Math.max(0,Math.min(units(s.availablePrincipal,s.dec),units(s.debtCap-s.totalDebt,s.dec),collateralAfter*units(s.borrowPrice||0n,18)*Number(s.ltvBps)/10000-owed));
        const riskDebt=mode==='Repay'?owed:after;
        const metrics=[['Collateral after confirmation',displayValue(collateralAfter)+' '+meme],['Debt after confirmation',displayValue(after)+' '+asset],['Borrow limit',s.borrowPrice?displayValue(limit)+' '+asset:'Price unavailable'],['Borrow APR',displayValue(Number(s.borrowRateBps)/100)+'%'],['Estimated daily interest',displayValue(after*Number(s.borrowRateBps)/3650000)+' '+asset],[mode==='Repay'?'Current health factor':'Health factor',riskDebt&&price?new Intl.NumberFormat('en-US',{maximumFractionDigits:2}).format(collateralAfter*price*threshold/riskDebt):riskDebt?'Awaiting price':'No debt'],['Liquidation price',riskDebt&&collateralAfter&&threshold?displayValue(riskDebt/(collateralAfter*threshold)):'—']];
        details.replaceChildren(...metrics.map(([label,value])=>{
          const row=document.createElement('div');row.append(document.createElement('dt'),document.createElement('dd'));row.firstChild.textContent=label;row.lastChild.textContent=value;if(label==='Liquidation price')row.lastChild.classList.add('liqValue');return row;
        }));
        controls.replaceChildren();
        for(const item of ['Borrow','Pledge','Repay','Release']){
          if(item===mode||item==='Pledge'&&mode==='Borrow'&&!s.owed||item==='Repay'&&!s.owed||item==='Release'&&!s.pledged)continue;
          const button=document.createElement('button');button.type='button';button.textContent=names[item];button.disabled=busy;
          button.onclick=()=>{chooser.value=item;chooser.dispatchEvent(new Event('change'))};controls.append(button);
        }
      };
      chooser.addEventListener('change',()=>{extraInput.value='';previewLoan()});
      form.addEventListener('input',previewLoan);
    }
    if(!borrowing){
      ticket.id='depositDialog';
      ticket.setAttribute('aria-labelledby','depositHeading');
      form.querySelector('h2').id='depositHeading';
      const close=form.lastElementChild;
      close.id='cancelDeposit';
      close.textContent='×';
      close.setAttribute('aria-label','Close');
      const actions=document.createElement('div');
      chooser.before(actions);
      chooser.hidden=true;
      chooser.dataset.dropdown='hidden';
      actions.className='supplyActionToggle historyRanges';
      actions.setAttribute('role','group');
      actions.setAttribute('aria-label','Position action');
      for(const option of chooser.options){
        const button=document.createElement('button');
        button.type='button';button.textContent=option.textContent;
        button.onclick=()=>{
          if(busy||option.disabled||chooser.value===option.value)return;
          chooser.value=option.value;chooser.dispatchEvent(new Event('change'));
        };
        actions.append(button);
      }
      syncActionToggle=()=>Array.from(actions.children).forEach((button,i)=>{
        button.disabled=busy||chooser.options[i].disabled;
        button.setAttribute('aria-pressed',String(chooser.value===chooser.options[i].value));
      });
      syncActionToggle();
      chooser.setAttribute('aria-label','Position action');
      const walletLine=document.createElement('small');
      status.before(walletLine);
      status.id='error';
      status.style.overflowWrap='anywhere';
      form.querySelector('[type=submit]').classList.add('primary');
      const supplyGroup=addShortcuts(input.parentElement,input,false);
      const summary=document.createElement('dl');
      summary.id='calculation';
      form.append(summary);
      const amountText=n=>displayValue(formatUnits(n,s.dec))+' '+asset;
      function preview(){
        supplyGroup.hidden=mode==='Claim interest';
        syncActionToggle();
        input.parentElement.firstChild.textContent=mode+' amount';
        input.parentElement.style.display=mode==='Claim interest'?'none':'block';
        let amount=0n;
        try{amount=parseUnits(input.value.trim(),s.dec)}catch{}
        const rows=[[mode,amountText(mode==='Claim interest'?s.claim:amount)],['Pool',meme]];
        if(mode==='Deposit'){
          const interest=s.totalDeposited?amount*s.borrowRateBps*s.totalDebt*(10000n-s.reserveFeeBps)/(100000000n*s.totalDeposited):0n;
          rows.push(['Estimated annual interest',amountText(interest)]);
        }
        summary.replaceChildren();
        for(const [title,value] of rows){
          const line=document.createElement('div');
          line.append(document.createElement('dt'),document.createElement('dd'));
          line.firstChild.textContent=title;
          line.lastChild.textContent=value;
          summary.append(line);
        }
      }
      let revision=0;
      const connect=document.createElement('a');
      connect.href='#';
      connect.textContent='Connect wallet';
      connect.onclick=async event=>{
        event.preventDefault();
        try{
          streetWallet.open();
        }catch(error){status.textContent=error.message}
      };
      async function updateWallet(){
        const current=++revision;
        const show=text=>{if(current===revision)walletLine.textContent='Wallet balance · '+text};
        try{
          const [who]=await streetWallet.provider?.request({method:'eth_accounts'})||[];
          if(!who){
            
            if(current===revision)walletLine.replaceChildren('Wallet balance · ',connect);
            return;
          }
          let balance;
          if(asset==='HYPE'){
            const onChain=BigInt(await streetWallet.provider.request({method:'eth_chainId'}))===99901n;
            if(onChain)balance=BigInt(await streetWallet.provider.request({method:'eth_getBalance',params:[who,'latest']}));
            else {
              const rpc=new JsonRpcProvider('https://rpc.elysium.kinetiq.xyz',99901);
              try{balance=await rpc.getBalance(who)}finally{rpc.destroy()}
            }
          }else balance=await token.balanceOf(who);
          show(formatUnits(balance,s.dec)+' '+asset);
        }catch{show('Unable to read Elysium balance')}
      }
      refreshWallet=updateWallet;
      action.addEventListener('click',()=>{
        preview();input.focus();
        const changed=()=>{walletLine.textContent='Reading wallet balance…';void updateWallet()};
        changed();
        window.addEventListener('street-wallet-connected',updateWallet,{once:true});
        const wallet=streetWallet.provider;
        const events=['accountsChanged','chainChanged'];
        events.forEach(event=>wallet?.on?.(event,changed));
        const timer=setInterval(()=>ticket.isConnected&&ticket.open?updateWallet():cleanup(),15000);
        function cleanup(){
          clearInterval(timer);
          events.forEach(event=>wallet?.removeListener?.(event,changed));
        }
        ticket.addEventListener('close',cleanup,{once:true});
      });
      chooser.addEventListener('change',preview);
      input.addEventListener('input',preview);input.addEventListener('change',preview);
      new MutationObserver(()=>{if(status.textContent.startsWith('Confirmed'))void updateWallet()}).observe(status,{childList:true});
    }
    let run=0;
    chooser.addEventListener('change',async()=>{
      const current=++run;
      if(!['Borrow','Repay','Deposit','Withdraw','Pledge','Release'].includes(mode))return;
      for(const apply of defaults){if(current!==run||!ticket.open)return;await apply()}
    });
    (borrowing?form.querySelector('.loanClose'):form.querySelector('#cancelDeposit')).onclick=()=>{if(!busy)ticket.close()};
    if(position){
      if(accounts?.[0]?.toLowerCase()!==position.account.toLowerCase())throw Error('Wallet changed');
      ticket.addEventListener('close',()=>{position.host.remove();window.refreshLivePortfolio?.()},{once:true});
      position.note.remove();
      open('Repay');
    }
    const requested=window.positionAction;
    if(!position&&!row&&requested?.key===key&&requested.account===accounts?.[0]&&Date.now()-requested.time<30000){
      delete window.positionAction;
      if([...chooser.options].some(o=>o.value===requested.action&&!o.disabled)){
        open(requested.action);
        void refreshWallet();
      }
    }
    ticket.oncancel=e=>{if(busy)e.preventDefault()};
    form.onsubmit=async e=>{
      e.preventDefault(); if(busy)return; status.classList.remove('loanError');busy=true;if(extraInput){extraInput.disabled=true;previewLoan()} chooser.disabled=input.disabled=true; syncActionToggle();form.querySelector('[type=submit]').disabled=true;
      try {
        if(!streetWallet.provider?.request){streetWallet.open();return;}
        if(mode==='Deposit'||borrowing){
          status.textContent='Checking wallet…';
          if(!(await streetWallet.provider.request({method:'eth_accounts'})).length)
            await streetWallet.provider.request({method:'eth_requestAccounts'});
          if(BigInt(await streetWallet.provider.request({method:'eth_chainId'}))!==99901n){
            const chainId='0x1863d';
            const switchChain=()=>streetWallet.provider.request({method:'wallet_switchEthereumChain',params:[{chainId}]});
            try{await switchChain()}catch(error){
              if(Number(error.code)!==4902)throw error;
              await streetWallet.provider.request({method:'wallet_addEthereumChain',params:[{chainId,chainName:'Elysium',nativeCurrency:{name:'HYPE',symbol:'HYPE',decimals:18},rpcUrls:['https://rpc.elysium.kinetiq.xyz']}]});
              await switchChain();
            }
          }
          void refreshWallet();
        }
        await verifyNetwork();
        const signer=await new BrowserProvider(streetWallet.provider).getSigner(), account=await signer.getAddress();
        const pendingKey='ms-pending:'+address.toLowerCase()+':'+account.toLowerCase();
        const pending=JSON.parse(localStorage.getItem(pendingKey)||'null');
        if(pending){
          const receipt=await signer.provider.getTransactionReceipt(pending.hash);
          if(!receipt)throw Error('Waiting for confirmation of '+pending.hash+'. Check the receipt before trying again.');
          localStorage.removeItem(pendingKey);
          if(receipt.status===1 && pending.step==='Collateral added' && extraInput)extraInput.value='';
          status.textContent=(receipt.status===1?pending.step+' confirmed. Review the updated position.':'Previous transaction reverted.')+' '+pending.hash;
          s=await snapshot(account);paint();updateAction();previewLoan();return;
        }
        async function waitForStep(tx,step){
          localStorage.setItem(pendingKey,JSON.stringify({hash:tx.hash,step}));
          status.textContent='Submitted '+tx.hash;
          try{
            const receipt=await tx.wait();
            if(receipt)localStorage.removeItem(pendingKey);
            return receipt;
          }catch(error){
            if(error.receipt)localStorage.removeItem(pendingKey);
            if(error.receipt)throw error;
            throw Error('Confirmation pending. Check the transaction before retrying: '+tx.hash);
          }
        }
        async function check() {
          await verifyNetwork();
          if (!root.isConnected || getAddress((await streetWallet.provider.request({method:'eth_accounts'}))[0])!==account) throw Error('Wallet or reserve changed.');
          s=await snapshot(account);offline=false;
        }
        await check();
        if((['Deposit','Borrow'].includes(mode)||mode==='Pledge'&&!s.owed)&&reason())throw Error(reason());
        const isCollateral=mode==='Pledge'||mode==='Release';
        const repayAll=mode==='Repay'&&input.parentElement.nextElementSibling?.lastElementChild?.getAttribute('aria-pressed')==='true';
        const amount=repayAll?await sliderLimit(account,{blockTag:s.blockTag},true):mode==='Claim interest'?0n:parseUnits(input.value.trim(),isCollateral?s.collateralDecimals:s.dec);
        if(mode!=='Claim interest' && amount<=0n)throw Error('Enter a positive amount.');
        if(mode==='Borrow'){
          const extra=extraInput.value.trim()?parseUnits(extraInput.value.trim(),s.collateralDecimals):0n;
          if(extra<0n)throw Error('Enter a positive collateral amount.');
          const limit=await pool.borrowLimit(account,s.pledged+extra,s.availablePrincipal,{blockTag:s.blockTag});
          if(amount>limit)throw Error('Borrow limit is '+displayValue(formatUnits(limit,s.dec))+' '+asset+'. Add collateral or lower the amount.');
          if(extra){
            if(extra>await collateralAsset.balanceOf(account))throw Error('Insufficient '+meme+' balance.');
            if(await collateralAsset.allowance(account,address)<extra){
              status.textContent='Approve '+meme+' in your wallet.';
              await waitForStep(await collateralAsset.connect(signer).approve(address,extra),'Allowance');
            }
            await check();
            status.textContent='Confirm adding collateral in your wallet.';
            await waitForStep(await pool.connect(signer).pledge(extra),'Collateral added');
            extraInput.value='';
            await check();previewLoan();
            if(amount>await pool.borrowLimit(account,s.pledged,s.availablePrincipal))throw Error('Collateral added. Review the updated borrowing limit.');
          }
        }
        if(mode==='Deposit' && amount>s.remainingDepositCapacity)throw Error('Amount exceeds remaining deposit capacity.');
        const nativePayment=asset==='HYPE'&&['Deposit','Repay'].includes(mode);
        if(mode==='Deposit'){
          const cash=await signer.provider.getBalance(account);
          if(cash<=(nativePayment?amount:0n))throw Error('Keep enough HYPE in your wallet for the deposit and network fees.');
        }
        if(!nativePayment&&['Deposit','Pledge','Repay'].includes(mode)){
          const payment=isCollateral?collateralAsset:token;
          const required=mode==='Repay' && amount>s.owed?s.owed:amount;
          if(required>await payment.balanceOf(account))throw Error('Insufficient wallet balance.');
          if(await payment.allowance(account,address)<amount){
            status.textContent='Approve the token allowance in your wallet.';
            await waitForStep(await payment.connect(signer).approve(address,amount),'Allowance');
            await check();
          }
        }
        const name=mode==='Claim interest'?'claimInterest':mode.toLowerCase();
        const method=pool.connect(signer)[name];
        const args=mode==='Repay'?[account,amount]:mode==='Claim interest'?[]:[amount];
        if(nativePayment)args.push({value:amount});
        await method.staticCall(...args);
        if(name==='deposit'){
          const gasLimit=(await method.estimateGas(...args))*125n/100n;
          if(nativePayment)args[1].gasLimit=gasLimit;
          else args.push({gasLimit});
        }
        if(name==='borrow'){
          const estimate=await method.estimateGas(...args);
          const padded=estimate*125n/100n;
          args.push({gasLimit:padded>600000n?padded:600000n});
        }
        status.textContent='Confirm the transaction in your wallet.';
        const tx=await method(...args);
        status.textContent='Submitted '+tx.hash;
        const receipt=await waitForStep(tx,mode);
        if(receipt?.status!==1)throw Error('Transaction was not confirmed.');
        status.textContent='Confirmed '+receipt.hash;
        if(['Deposit','Withdraw','Borrow','Repay','Claim interest','Pledge','Release'].includes(mode)){
          const oldHeading=ticket.getAttribute('aria-labelledby');
          const success=document.createElement('section');
          success.style.cssText='display:grid;justify-items:center;gap:14px;padding:18px 4px 4px;text-align:center';
          success.innerHTML='<svg aria-hidden="true" width="56" height="56" viewBox="0 0 56 56"><circle cx="28" cy="28" r="27" fill="#173b34"/><path d="m16 28 8 8 16-17" fill="none" stroke="#79e2bd" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg><h2 id="depositSuccess" style="margin:0">Congratulations!</h2><strong style="font-size:22px;overflow-wrap:anywhere;max-width:100%"></strong><small></small>'+elysiumTxnLink(receipt.hash)+'<button class="primary" type="button" style="width:100%;height:32px;min-height:0;padding:3px">Done</button>';
          const claiming=mode==='Claim interest';
          let confirmedAmount=amount;
          if(claiming||mode==='Repay'){
            const events=receipt.logs.filter(log=>log.address.toLowerCase()===address.toLowerCase())
              .map(log=>pool.interface.parseLog(log)).filter(Boolean);
            if(claiming){
              const payout=events.find(e=>e.name==='IncomeClaimed'&&!e.args.protocol&&getAddress(e.args.recipient)===account);
              confirmedAmount=payout?.args.amount;
            }else{
              const repaid=events.find(e=>e.name==='Repaid');
              if(repaid)confirmedAmount=repaid.args.principal+repaid.args.interest;
            }
          }
          success.querySelector('strong').textContent=confirmedAmount==null?'Claim confirmed':(claiming?'+':'')+formatUnits(confirmedAmount,isCollateral?s.collateralDecimals:s.dec)+' '+(isCollateral?meme:asset);
          success.querySelector('small').textContent=({Deposit:'Deposited into',Withdraw:'Withdrawn from',Borrow:'Borrowed from',Repay:'Repaid to',Pledge:'Collateral added to',Release:'Collateral withdrawn from','Claim interest':'Interest earned from'})[mode]+' the '+meme+' pool';
          const link=success.querySelector('a');
          link.className='';
          link.style.cssText='display:flex;align-items:center;gap:6px;font-size:13px';
          link.append('View transaction');
          form.style.display='none';
          ticket.append(success);
          ticket.setAttribute('aria-labelledby','depositSuccess');
          const done=success.querySelector('button');
          done.onclick=()=>ticket.close();
          done.focus();
          ticket.addEventListener('close',()=>{
            success.remove();
            form.style.removeProperty('display');
            ticket.setAttribute('aria-labelledby',oldHeading);
          },{once:true});
        }
        try{await check(); paint(); updateAction()}catch{status.textContent='Confirmed '+receipt.hash+' · Balances will refresh automatically.'}if(borrowing){input.value='';previewLoan()}
      }catch(error){status.classList.add('loanError');status.textContent=error.shortMessage||error.message}
      finally{busy=false;if(extraInput){extraInput.disabled=false;previewLoan()}chooser.disabled=input.disabled=false;updateAction();form.querySelector('[type=submit]').disabled=false}
    };
  } catch(error) { if(position){position.host.remove();position.button.disabled=false;position.button.textContent='Retry repay';return}reveal();if(root.isConnected){note.textContent='Reserve unavailable';action.textContent='Retry';action.disabled=false;action.onclick=()=>mountMainnetReserve(market,asset,borrowing,row)} }
}

async function syncEarnCards(){

  const cards=new Map([...app.querySelectorAll('.poolCard')].map(card=>[linkRoute(card).slice(6),card]));
  const totals=app.querySelector('.protocolTotals');
  const loadingValue='<span class="valueSkeleton" role="status" aria-label="Loading"></span>';
  if(totals)totals.innerHTML='Total deposits '+loadingValue;
  const balances=[];
  const groupTotals=new Map();
  for(const group of app.querySelectorAll('.assetGroup')){
    const asset=group.querySelector('.poolCard')?.dataset.assetFilter;
    if(!asset)continue;
    const stat=document.createElement('small');
    stat.className='earnAssetTotal';
    stat.innerHTML='Total deposits '+loadingValue;
    group.querySelector('h2').append(stat);
    groupTotals.set(asset,stat);
  }
  for(const [key,card] of cards){
    card.style.display='none';
    card.querySelector('.cardRate').innerHTML='<div><small>Earn APR</small><strong>'+loadingValue+'</strong></div>';
    const [amount,backing]=card.querySelectorAll('dd');
    amount.innerHTML=loadingValue;
    const symbol=(directMarkets[key]||key.endsWith('/USDC'))?key.split('/')[0]:'USDC';
    backing.outerHTML='<dd>'+logo(symbol)+' '+symbol+'</dd>';
  }
  for(const group of app.querySelectorAll('.assetGroup'))if(!group.querySelector('.poolCard'))group.remove();
  let provider;
  try{
    const registry=await (await fetch('elysium-markets.json',{cache:'no-store'})).json();
    for(const [key,card] of cards){
      if(!registry.markets[key]&&!directMarkets[key])card.remove();
      else{
        card.style.display='';
        if(!directMarkets[key]){card.dataset.status='Wind-down';card.querySelector('.asset').insertAdjacentHTML('beforeend','<small style="margin-left:auto">Legacy</small>')}
        if(!registry.markets[key]){
          card.dataset.status='Inactive';
          card.querySelector('.cardRate strong').textContent='0%';
          card.querySelector('dd').textContent='0 '+key.split('/')[1];
          card.querySelector('.asset').insertAdjacentHTML('beforeend','<small style="margin-left:auto">Not deployed</small>');
        }
      }
    }
    for(const group of app.querySelectorAll('.assetGroup'))if(!group.querySelector('.poolCard'))group.remove();
    const counts=new Map();
    for(const key of Object.keys(registry.markets)){
      const asset=key.split('/')[1];counts.set(asset,(counts.get(asset)||0)+1);
    }
    for(const [asset,stat] of groupTotals)if(!counts.has(asset))stat.textContent='Total deposits · 0 '+asset;
    if(!Object.keys(registry.markets).length){if(totals)totals.textContent='Total deposits · 0 HYPE / 0 KNTQ';return}
    const totalsByAsset=new Map();
    const {Contract,JsonRpcProvider,formatUnits}=await import('./ethers.min.js');
    provider=publicReserveProvider(JsonRpcProvider);
    if((await provider.getNetwork()).chainId!==99901n)return;
    const factory=new Contract(registry.factory,['function markets(address,address) view returns(address)'],provider);
    const at={blockTag:await provider.getBlockNumber()};
    await Promise.all(Object.entries(registry.markets).map(async ([key,entry])=>{
      const card=cards.get(key);if(!card?.isConnected)return;
      const amount=card.querySelector('dd'),rate=card.querySelector('.cardRate strong');
      amount.innerHTML=rate.innerHTML=loadingValue;
      if(await factory.markets(entry.collateral,entry.asset,at)!==entry.market)return;
      const pool=new Contract(entry.market,['totalDeposited','totalDebt','reserveFeeBps','borrowRateBps'].map(k=>'function '+k+'() view returns(uint256)'),provider);
      const token=new Contract(entry.asset,['function decimals() view returns(uint8)'],provider);
      const [supply,debt,fee,apr,dec]=await Promise.all([pool.totalDeposited(at),pool.totalDebt(at),pool.reserveFeeBps(at),pool.borrowRateBps(at),key.endsWith('/HYPE')?18:token.decimals(at)]);
      amount.textContent=fmt(Number(formatUnits(supply,dec)))+' '+key.split('/')[1];balances.push(key);
      const asset=key.split('/')[1];totalsByAsset.set(asset,(totalsByAsset.get(asset)||0)+Number(formatUnits(supply,dec)));
      if(groupTotals.has(asset)&&balances.filter(key=>key.split('/')[1]===asset).length===counts.get(asset))
        groupTotals.get(asset).textContent='Total deposits · '+fmt(totalsByAsset.get(asset))+' '+asset;
      if(totals&&balances.length===Object.keys(registry.markets).length)totals.textContent='Total deposits · '+[...totalsByAsset].map(([a,n])=>fmt(n)+' '+a).join(' / ');
      rate.textContent=(supply?Number(apr*debt*(10000n-fee)/supply)/1000000:0).toFixed(2)+'%';
    }));
  }catch(error){console.warn('Earn reserve read unavailable',error.shortMessage||error.message)}
  finally{provider?.destroy()}
}

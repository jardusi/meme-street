const directMarkets={"MONTRA/KNTQ": {"collateral": "0x063f7cc5339f92a5fd7baf3d22233044fda1f327", "asset": "0xe45a355d9e9cad2ad85f2d03e3ee3102a036acf0"}, "LiquidV/HYPE": {"collateral": "0xd12609ddb1cd18280c7c14fb2cb5091cfea37f2d", "asset": "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee"}, "UNSEEN/HYPE": {"collateral": "0x6d1523348ad84210ee51d08676618ff5dd2b2819", "asset": "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee"}, "BLOB/KNTQ": {"collateral": "0x547a2a9c5af6e4372ead794e80eaf3f42dbbaaac", "asset": "0xe45a355d9e9cad2ad85f2d03e3ee3102a036acf0"}, "EACCAT/HYPE": {"collateral": "0x32193afd14c53f12c45a4c04eca9f7ba98e3ec71", "asset": "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee"}};
const coins=['MONTRA','LiquidV','EACCAT','BLOB','UNSEEN'], prices=[.0226,.0031,.0018,.0012,.0011],changes=[28.6,6.4,39.3,9.2,127.5],caps=['22.6M','3.1M','1.8M','1.2M','1.1M'],pairs=['KNTQ','HYPE','HYPE','KNTQ','HYPE'];
const tabs=['Portfolio','Earn','Borrow','Analytics','Options','Treasury'],fmt=n=>n.toLocaleString('en-US',Math.abs(n)>=1000?{notation:'compact',maximumFractionDigits:2}:{maximumFractionDigits:4}),price=s=>prices[coins.indexOf(s)]||1;
const fresh={balances:Object.fromEntries([...coins,'USDC','USDT'].map(s=>[s,coins.includes(s)?Math.ceil(600/price(s)):2500])),positions:[]};
const previewTerminal = new URLSearchParams(location.search).get('surface') === 'options-preview';
if(previewTerminal) document.documentElement.classList.add('previewTerminal');
let state=previewTerminal ? fresh : JSON.parse(localStorage.getItem('street-terminal-v1')||'null')||fresh,selected='EACCAT',page;
const logo=s=>'<img alt="" src="icons/'+s+(['HYPE','KNTQ'].includes(s)?'.svg':'.png')+'">', opts=(arr,s)=>arr.map(x=>'<option '+(s===x?'selected':'')+'>'+x+'</option>').join('');
const rows=items=>'<dl>'+items.map(([a,b])=>'<div><dt>'+a+'</dt><dd>'+b+'</dd></div>').join('')+'</dl>';
function save(){if(previewTerminal)return;localStorage.setItem('street-terminal-v1',JSON.stringify(state))}
function popup(title,body,action){modal.innerHTML='<h2>'+title+'</h2>'+body+'<button id="dismiss">Close</button> '+(action?'<button class="accent" id="confirm">Confirm</button>':'');dismiss.onclick=()=>modal.close();if(action)document.getElementById('confirm').onclick=()=>{modal.close();action()};modal.showModal()}
fees.onclick=()=>{appRoute.hash='Treasury'};
function trade(){const verbs={Borrow:'Borrow stablecoins',Options:'Write a covered call',Earn:'Supply liquidity',Hedge:'Open a short hedge'};
app.innerHTML+='<div class="grid trade"><form class="panel" id="ticket"><h2>'+verbs[page]+'</h2><label>Market<select id="coin">'+opts(coins,selected)+'</select></label><label>'+(page==='Earn'?'Supply asset':'Settlement currency')+'<select id="unit">'+opts(page==='Earn'?['USDC','USDT','Market token']:['USDC','USDT'])+'</select></label><label id="amountLabel"></label><input aria-labelledby="amountLabel" id="amount" type="number" min="0.000001" step="any" required><p><small id="available"></small></p><p id="notice"></p><button class="accent">Review '+page.toLowerCase()+'</button></form><aside class="panel"><h2>Order details</h2><div id="details"></div></aside></div>';
function setup(){selected=coin.value;amount.value=page==='Hedge'||page==='Earn'?100:Math.floor(100/price(selected));update()}
function update(){let s=coin.value,c=unit.value==='Market token'?s:unit.value,n=Number(amount.value),p=price(s),v=n*p;
let debit=page==='Hedge'||page==='Earn'?c:s;
amountLabel.textContent=page==='Borrow'?'Collateral amount · '+s:page==='Options'?'Covered quantity · '+s:page==='Hedge'?'Margin amount · '+c:'Supply amount · '+c;
available.textContent='Available '+fmt(state.balances[debit])+' '+debit;
let credit=page==='Borrow'?v*.3:page==='Options'?v*.02:page==='Hedge'?n*.5:0;
let lines=page==='Borrow'?[['Collateral value','$'+fmt(v)],['Receive',fmt(credit)+' '+c],['Liquidation price','$'+fmt(p*.5)]]:page==='Hedge'?[['Short quantity',fmt(credit/p)+' '+s],['Sale proceeds (locked)',fmt(credit)+' '+c],['Margin',fmt(n)+' '+c]]:page==='Options'?[['Strike price','$'+fmt(p*1.1)],['Term','7 days'],['Premium received',fmt(credit)+' '+c]]:[['Supply',fmt(n)+' '+c],['Indicative supply APR','4.2%'],['Estimated yearly interest',fmt(n*.042)+' '+c]];
details.innerHTML='<p class="asset">'+logo(s)+'<b>'+s+'</b></p>'+rows(lines);
let valid=Number.isFinite(n)&&n>0&&n<=state.balances[debit];notice.textContent=n>state.balances[debit]?'Amount exceeds wallet balance.':'';return {s,c,n,debit,credit,lines,valid}}
coin.onchange=setup;unit.onchange=setup;amount.oninput=update;setup();
ticket.onsubmit=e=>{e.preventDefault();const q=update();if(!q.valid)return;popup('Review '+page.toLowerCase(),rows(q.lines),()=>{state.balances[q.debit]-=q.n;if(page==='Borrow'||page==='Options')state.balances[q.c]+=q.credit;state.positions.push({...q,type:page,opened:Date.now()});save();appRoute.hash='Portfolio'})}}
function portfolio(){app.innerHTML+='<section class="panel"><h2>Open positions</h2>'+(state.positions.length?state.positions.map((p,i)=>'<div class="panel"><h2 class="asset">'+logo(p.s)+p.s+' · '+p.type+'</h2>'+rows(p.lines)+(p.type==='Options'?'<small>Settlement at expiry</small>':'<button data-close="'+i+'">'+({Borrow:'Repay loan',Hedge:'Close hedge',Earn:'Withdraw supply'}[p.type])+'</button>')+'</div>').join(''):'<p>No open positions in this wallet.</p><button data-route="Markets">Browse markets</button>')+'</section>'}
menuToggle.onclick=()=>menuToggle.setAttribute('aria-expanded',String(menuToggle.getAttribute('aria-expanded')!=='true'));
function feeDestinationPage(staking){
 if(staking){
   app.innerHTML='<section class="stakingSoon" aria-label="Options"><svg aria-hidden="true" width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="5" y="10" width="14" height="11" rx="3"/><path d="M8 10V7a4 4 0 1 1 8 0v3"/><circle cx="12" cy="15" r="1"/></svg><h2>Coming soon</h2></section>';return;
 }
 const entries=[];
 const incoming=entries.filter(e=>e.amount>0).reduce((sum,e)=>sum+e.amount,0);
 const balance=entries.reduce((sum,e)=>sum+e.amount,0);
 const withdrawal=entries.find(e=>e.amount<0);
 const metric=(label,value,note='')=>'<div class="adMetric"><span>'+label+'</span><strong>'+value+'</strong><small>'+note+'</small></div>';
 app.innerHTML='<div class="analyticsDashboard"><section class="adTrading"><h2>Treasury</h2><div class="adTradingFigures">'+metric('Balance','0')+metric('Indexed receipts',fmt(incoming)+' HYPE')+metric('Last withdrawal',withdrawal?fmt(-withdrawal.amount)+' HYPE':'0',withdrawal?.date||'No indexed withdrawals')+'</div></section><section class="adTransactions"><h2>Transactions</h2><div class="adTableScroll"><table><thead><tr><th>Date</th><th>Activity</th><th>Amount</th><th>Txn link</th></tr></thead><tbody>'+entries.map(e=>'<tr><td>'+e.date+'</td><td>'+e.source+'</td><td>'+(e.amount>0?'+':'')+fmt(e.amount)+' HYPE</td><td>'+elysiumTxnLink(e.txHash)+'</td></tr>').join('')+'</tbody></table></div></section></div>';
}
document.addEventListener('pointerdown',event=>{if(!nav.contains(event.target)&&!menuToggle.contains(event.target))menuToggle.setAttribute('aria-expanded','false')});
document.addEventListener('keydown',event=>{if(event.key==='Escape'&&menuToggle.getAttribute('aria-expanded')==='true'){menuToggle.setAttribute('aria-expanded','false');menuToggle.focus()}});
function render(){clearInterval(marketTimer);window.disposeOrderSlider?.();menuToggle.setAttribute('aria-expanded','false');const [route,marketId,assetId]=decodeURIComponent(appRoute.hash.slice(1)).split('/');page=route==='Markets'?'Analytics':route;if(!tabs.includes(page))page='Home';document.body.classList.toggle('home',page==='Home');if(page==='Home'){nav.innerHTML='';homePage();return}nav.innerHTML=tabs.map(t=>'<a class="'+(page===t?'active':'')+'" href="/'+t+'">'+t+'</a>').join('');app.innerHTML='<div class="mast"></div>';if(page==='Treasury')feeDestinationPage(false);else if(page==='Analytics')protocolAnalytics();else if(page==='Portfolio'){portfolioPage(marketId);}else if(page==='Vaults')vaultDesk();else if(page==='Options'){feeDestinationPage(true);app.querySelector('.stakingSoon').setAttribute('aria-label','Options')}else if(page==='Hedge')hedgeDesk();else if(page==='Borrow'){if([...coins,...stableAssets,'HYPE','KNTQ'].includes(assetId))borrowReserve(assetId,marketId);else borrowMarkets()}else if(coins.includes(marketId)&&(['USDC','USDT','HYPE','KNTQ'].includes(assetId)||(page==='Earn'&&marketId===assetId)))reservePage({s:marketId,asset:assetId});else lendingDirectory();decorateReserve();if((page==="Earn"||page==="Borrow")&&assetId)void mountMainnetReserve(marketId,assetId,page==="Borrow")}
app.onclick=e=>{let d=e.target.dataset;if(d.pick){selected=d.pick;render()}if(d.route)appRoute.hash=d.route;if(d.close!==undefined){let i=Number(d.close),p=state.positions[i];if(p.type==='Borrow'&&state.balances[p.c]<p.credit)return popup('Repayment unavailable','Insufficient '+p.c+' balance.');popup('Close '+p.type.toLowerCase()+' position',rows(p.lines),()=>{if(p.type==='Borrow')state.balances[p.c]-=p.credit;state.balances[p.debit]+=p.n;state.positions.splice(i,1);save();render()})}};
window.addEventListener('app-route',render);render();




const initialLots=optionLedger().lots.length;
mergeFills(optionLedger());
if(initialLots!==optionLedger().lots.length)save();
window.addEventListener('storage',e=>{
 if(e.key==='street-terminal-v1'&&e.newValue){state=JSON.parse(e.newValue);render()}
});
setInterval(()=>{
 if(document.hidden)return;
 const indices=state.optionIndices??={};
 for(const asset of coins){
  const next=optionIndex(asset)*Math.exp((Math.random()-.5)*.075);
  indices[asset]=Math.max(price(asset)*.15,Math.min(price(asset)*5,next));
 }
 const db=optionLedger(),before=db.lots.length;
 applyLiquidations(db);
 if(before!==db.lots.length)save();
},1100);

if(previewTerminal && window.frameElement){
 const frame=window.frameElement;
 const stage=frame.parentElement;
 const size=()=>{
   const width=stage.clientWidth;
   if(!width)return;
   const nativeWidth=Math.max(1100,width);
   
   frame.style.width=nativeWidth+'px';
   const height=Math.ceil(app.scrollHeight+12);
   const scale=width/nativeWidth;
   frame.style.left=(width-nativeWidth*scale)/2+'px';
   frame.style.height=height+'px';
   frame.style.transform='scale('+scale+')';
   stage.style.height=Math.ceil(height*scale)+'px';
 };
 const observer=new ResizeObserver(size);
 observer.observe(app);observer.observe(stage);size();
}

document.addEventListener('click', event => {
 const topic = event.target.closest('[data-learn]')?.dataset.learn;
 const pages = {Docs:'/doc',Privacy:'/privacy',Disclosure:'/disclosure'};
 if (pages[topic]) location.assign(pages[topic]);
});

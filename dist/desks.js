const ui = { cadence:'Daily', mode:'Trade options', kind:'Call', side:'Buy', tif:'GTC', days:1, strike:1.1, currency:'USDC', strategy:'Protective put', supply:'USDC' };
const exact = n => Number(n.toPrecision(8)).toString();
const select = (id,title,values,value) => '<label>'+title+'<select id="'+id+'">'+opts(values,value)+'</select></label>';
const number = (id,title,value) => '<label>'+title+'<input id="'+id+'" type="number" step="any" min="0" value="'+value+'" required></label>';
const section = (title,body) => '<section class="panel"><h2>'+title+'</h2>'+body+'</section>';
const segment = (key,values) => '<div class="switch">'+values.map(v=>'<button type="button" data-setting="'+key+'" data-value="'+v+'" aria-pressed="'+(ui[key]===v)+'">'+v+'</button>').join('')+'</div>';
const marketSelect = () => select('marketChoice','Underlying',coins,selected);
const currencySelect = () => select('currencyChoice','Settlement', ['USDC','USDT'],ui.currency);
const expiry = () => previewTerminal ? new Date("2026-12-02T16:00:00Z") : new Date(Date.UTC(new Date().getUTCFullYear(),new Date().getUTCMonth(),new Date().getUTCDate()+Number(ui.days),16));
const labelDate = () => expiry().toISOString().slice(0,10);
function bindControls(){
 app.querySelectorAll('[data-setting]').forEach(b=>b.onclick=()=>{ui[b.dataset.setting]=b.dataset.value;render()});
 for(const [id,key] of [['marketChoice','market'],['currencyChoice','currency'],['expiryChoice','days'],['typeChoice','kind'],['supplyChoice','supply']]){
 const el=document.getElementById(id);if(el)el.onchange=()=>{if(key==='market')selected=el.value;else ui[key]=el.value;render()};
 }}
function ticket(title,fields,action){return section(title,'<form id="deskForm">'+fields+'<p role="status" id="error"></p><button type="submit" class="accent">'+action+'</button><div id="calculation"></div></form>')}
function wireQuote(build,confirmLoan){
 const form=document.querySelector('#deskForm');const calculate=()=>{let q=build();let valid=q.amount>0&&Number.isFinite(q.amount)&&q.cost>0&&Number.isFinite(q.cost)&&q.cost<=state.balances[q.asset]&&!q.invalid;
 calculation.innerHTML=rows(page==='Options'?q.lines.filter(([label])=>label!=='Expiry (UTC)'):q.lines);error.textContent=valid||(confirmLoan&&!form.checkValidity())?'':q.invalid||('Check amount and available '+q.asset+' balance.');form.querySelector('[type=submit]').disabled=!confirmLoan&&!valid;return valid?q:null};
 form.oninput=calculate;calculate();form.onsubmit=e=>{e.preventDefault();let q=calculate();if(!q)return;const commit=()=>{if(q.type==='Pool supply'){const room=poolRoom({s:q.market??selected,asset:q.asset});if(q.cost>room)return popup('Deposit cap reached','Remaining capacity: '+fmt(room)+' '+q.asset)}state.balances[q.asset]-=q.cost;if(q.receive)state.balances[q.receive.asset]+=q.receive.amount;
 state.positions.push({type:q.type,s:selected,lines:q.lines,opened:Date.now(),desk:true,asset:q.asset,cost:q.cost,receive:q.receive,exit:q.exit});save();appRoute.hash='Portfolio'};if(confirmLoan){confirmLoan();commit()}else popup(q.title,rows(q.lines),commit)}}
const CONTRACT_UNIT = 1000;
const contractPrice = perToken => exact(perToken * CONTRACT_UNIT);
const contracts = tokens => tokens / CONTRACT_UNIT;
let quoteShift=0, volumeScale=1, bidShare=.55, marketTimer;
const consumed=new Map(), marketTape=new Map();
function recordPrint(symbol,currency,side,px,size){
 const key=symbol+'|'+currency, prints=marketTape.get(key)||[];
 prints.unshift([new Date().toISOString().slice(11,19),side,contractPrice(px),fmt(contracts(size))]);
 marketTape.set(key,prints.slice(0,30));
}
function optionActivity(){
 const symbol=selected+'-'+labelDate().slice(2).replaceAll('-','')+'-'+exact(price(selected)*ui.strike)+'-'+ui.kind[0];
 return terminalTable(['Time UTC','Side','Premium · '+ui.currency,'Contracts'],marketTape.get(symbol+'|'+ui.currency)||[],'Awaiting first trade');
}
function optionPremium(spot,strike,kind,buy,days=ui.days){
 const intrinsic=Math.max(0,kind==='Call'?spot-strike:strike-spot);
 return intrinsic+spot*(.021*Math.sqrt(days)+quoteShift+(buy?.003:-.003));
}
// European option sensitivities at the volatility implied by the local midpoint.
function contractMetrics(spot,strike,kind,days){
 const t=days/365,root=Math.sqrt(t),call=kind==='Call';
 const mark=(optionPremium(spot,strike,kind,true,days)+optionPremium(spot,strike,kind,false,days))/2;
 const density=x=>Math.exp(-x*x/2)/Math.sqrt(2*Math.PI);
 function normal(x){
  const z=1/(1+.2316419*Math.abs(x));
  const tail=density(x)*z*(.31938153+z*(-.356563782+z*(1.781477937+z*(-1.821255978+z*1.330274429))));
  return x<0?tail:1-tail;
 }
 const d1=v=>Math.log(spot/strike)/(v*root)+v*root/2;
 const value=v=>{const d=d1(v),e=d-v*root;return call?spot*normal(d)-strike*normal(e):strike*normal(-e)-spot*normal(-d)};
 if(mark<=Math.max(0,call?spot-strike:strike-spot)||mark>=(call?spot:strike))return null;
 let low=0,high=1;
 while(value(high)<mark&&high<1024)high*=2;
 for(let i=0;i<40;i++){const mid=(low+high)/2;if(value(mid)<mark)low=mid;else high=mid}
 const d=d1(high),delta=normal(d)-(call?0:1),phi=density(d);
 return [delta,phi/(spot*high*root),-spot*phi*high/(2*root*365)*CONTRACT_UNIT,spot*phi*root*.01*CONTRACT_UNIT,delta*spot/mark];
}
function metricsStrip(spot,strike){
 const values=contractMetrics(spot,strike,ui.kind,+ui.days);
 const labels=['Delta','Gamma','Theta','Vega','Eff. lev'];
 const tips=['Estimated premium change per token when the underlying price rises by one unit of settlement currency.','How much Delta changes when the underlying price rises by one unit of settlement currency.','Estimated change in one contract’s premium as one day passes, holding other inputs fixed.','Estimated change in one contract’s premium when implied volatility rises by one percentage point.','Estimated percentage change in the long option’s premium for a 1% rise in the underlying price.'];
 return labels.map((label,i)=>'<div class="greek">'+label+' <button type="button" aria-label="About '+label+'" aria-describedby="greekTip'+i+'">ⓘ</button><span class="greekTip" role="tooltip" id="greekTip'+i+'">'+tips[i]+'</span><b>'+metricValue(values,i)+'</b></div>').join('');
}
function metricValue(values,i){return values?Number(values[i].toPrecision(4))+(i===4?'×':''):'0';
}
function marketLevels(spot,strike,kind,buy,days,currency,asset){
 const best=optionPremium(spot,strike,kind,buy,days);
 const share=buy?1-bidShare:bidShare;
 const bidCount=Math.round(14*bidShare);
 const count=buy?14-bidCount:bidCount;
 return Array.from({length:count},(_,i)=>{
  const base=1800+i*620;
  const key=[asset,strike,kind,buy,days,currency,i].join('|');
  const depth=Math.max(0,Math.round(base*volumeScale*(.65+share))-(consumed.get(key)||0));
  return {key,depth,px:Number(exact(best+(buy?1:-1)*spot*.001*i))};
 }).filter(l=>l.depth>0&&l.px>0);
}
function depthPanel(spot,strike,currency){
 const quotes=buy=>marketLevels(spot,strike,ui.kind,buy,+ui.days,currency,selected);
 const askQuotes=quotes(true),bidQuotes=quotes(false);
 const peak=Math.max(1,...[askQuotes,bidQuotes].map(side=>side.reduce((sum,l)=>sum+l.depth,0)));
 const levels=(buy)=>{
  let total=0;
  return (buy?askQuotes:bidQuotes).map(({depth:size,px})=>{
   total+=size;
   const premium=contractPrice(px);
   return '<tr class="depthLevel '+(buy?'asks':'bids')+'" style="--depth:'+total/peak*100+'%"><td><button type="button" data-depth="'+premium+'" data-side="'+(buy?'Buy':'Sell')+'" title="'+premium+' '+currency+'">'+Number(Number(premium).toPrecision(6))+'</button></td><td>'+fmt(contracts(size))+'</td><td>'+fmt(contracts(total))+'</td></tr>';
  });
 };
 const asks=levels(true).reverse(),bids=levels(false);
 return '<section class="panel depthPanel"><h2>Order book</h2><small>'+selected+' '+ui.kind+' · '+exact(strike)+' '+currency+'</small><table><thead><tr><th>Premium</th><th>Quantity</th><th>Total qty</th></tr></thead><tbody>'+asks.join('')+'<tr><td colspan="3">Spread · '+(askQuotes.length&&bidQuotes.length?contractPrice(askQuotes[0].px-bidQuotes[0].px):'0')+' '+currency+'</td></tr>'+bids.join('')+'</tbody></table></section>';
}
function renderExpiryTable(term,p,anchor,activeTerm,activeStrike,dateLabel,preview=false){
 const strikes=Array.from({length:17},(_,i)=>(80+i*2.5)/100);
 const matrix=strikes.map(m=>{
 const quote=(kind,buy)=>{const v=contractPrice(optionPremium(p,anchor*m,kind,buy,term));if(preview)return '<td class="'+(buy?'askPrice':'bidPrice')+'">'+v+'</td>';return '<td><button class="'+(buy?'askPrice':'bidPrice')+'" data-term-id="'+term+'" data-strike="'+m+'" data-kind="'+kind+'" data-direction="'+(buy?'Buy':'Sell')+'" data-limit="'+v+'">'+v+'</button></td>'};
 const mark=kind=>'<td>'+contractPrice((optionPremium(p,anchor*m,kind,false,term)+optionPremium(p,anchor*m,kind,true,term))/2)+'</td>';
 return '<tr class="'+(term===activeTerm&&m===activeStrike?'currentStrike':'')+'"><td>2.5</td>'+quote('Call',true)+mark('Call')+quote('Call',false)+'<th>'+exact(anchor*m)+'</th>'+quote('Put',false)+mark('Put')+quote('Put',true)+'<td>2.5</td></tr>';
 }).join('');
 return '<div class="expiryBand"><b>Calls</b>'+(dateLabel?'<span>'+dateLabel+'</span>':'')+'<b>Puts</b></div><div class="scroll"><table class="contractMatrix"><thead><tr>'+['Ask size','Ask','Mark','Bid','Strike','Bid','Mark','Ask','Ask size'].map(x=>'<th>'+x+'</th>').join('')+'</tr></thead><tbody>'+matrix+'</tbody></table></div>';
 }
function optionsDesk(){


 let p=optionIndex(selected);
 const anchor=price(selected),k=anchor*ui.strike,c=ui.currency;
 const terms=[1,2,3,4,7,14,21,28,60,90];
 const dateFor=n=>{const d=previewTerminal?new Date("2026-12-01T00:00:00Z"):new Date();d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10)};
 const ticker=coins.map(s=>'<button data-underlying="'+s+'" aria-pressed="'+(s===selected)+'">'+logo(s)+'<b>'+s+'</b> '+'<span data-index="'+s+'">'+exact(optionIndex(s))+'</span></button>').join('');
 const dates='<button data-term="all" aria-pressed="'+!!ui.allTerms+'">All</button>'+terms.map(n=>'<button data-term="'+n+'" aria-pressed="'+(!ui.allTerms&&+ui.days===n)+'">'+dateFor(n)+'</button>').join('');
 const expiryTable=term=>renderExpiryTable(term,p,anchor,+ui.days,ui.strike,ui.allTerms?dateFor(term):null);

 const contract=selected+'-'+labelDate().slice(2).replaceAll('-','')+'-'+exact(k)+'-'+ui.kind[0];
 const coveredCall=ui.side==='Sell'&&ui.kind==='Call';
 const collateralKey=coveredCall?contract+'|'+c:null;
 if(!collateralKey||ui.marginContract!==collateralKey)ui.marginContract=null;
 let stableMargin=!!collateralKey&&ui.marginContract===collateralKey;
 const fields = `<section class="panel orderEntry" aria-label="Limit order"><form id="deskForm" data-direction="${ui.side || ''}">
  ${segment('side',['Buy','Sell'])}
  <div class="orderMeta"><strong>Limit order</strong><select id="currencyChoice" aria-label="Settlement currency">${opts(['USDC','USDT'],c)}</select></div>
  <div class="orderMeta availableRow"><span>Available</span><output id="orderAvailable"></output>${coveredCall?`<button type="button" id="switchCollateral" aria-label="Switch sell collateral" title="Switch sell collateral">⇄</button><output id="alternateCollateral">${fmt(state.balances[c])} ${c}</output>` :''}</div><label for="premium">Premium per contract</label><div class="unitField"><input id="premium" type="number" step="any" min="0" required value="${contractPrice(optionPremium(p,k,ui.kind,ui.side==='Buy'))}"><span>${c}</span></div>
  <label for="qty">Amount</label><div class="unitField"><input id="qty" type="number" step="any" min="0" required value="0"><span>contracts</span></div><small>1 contract = 1,000 ${selected}</small>
  <div id="orderSizeMount"></div><small id="sizeReason" hidden></small>
  <div class="orderMeta"><span>Max amount</span><output id="maxAmount"></output></div>
  <div class="orderMeta orderPolicy"><span>Time in force</span><select id="orderPolicy" aria-label="Time in force">${opts(["GTC","IOC","FOK"],ui.tif)}</select></div>
  <small id="policyHelp"></small><button type="submit" class="accent"></button><div class="orderMeta"><span>Total premium</span><output id="premiumTotal"></output></div>
 </form></section>`;
 const activityTabs=['Positions','Open orders','Trades','Trade history'];
 const footer='<section class="orderFooter"><div class="switch activityTabs" role="group" aria-label="Options activity">'+activityTabs.map(t=>'<button data-activity="'+t+'">'+t+'</button>').join('')+'</div><div id="activityContent"></div></section>';
 app.innerHTML='<div class="exchange"><div class="deskHeader"><div class="exchangeTicker" aria-label="Underlying markets">'+ticker+'</div><h2>'+logo(selected)+contract+' <small class="sideBadge" title="Long and short supported">L&amp;S</small><span class="headerPrices"><span>Index <b class="liveIndex">'+exact(p)+'</b></span><span>Strike <b>'+exact(k)+'</b></span></span></h2></div><div class="contractToolbar"><div class="expirySlider"><button type="button" data-shift="-1" aria-label="Earlier expiries">‹</button><div class="dateRail" aria-label="Contract expiries">'+dates+'</div><button type="button" data-shift="1" aria-label="Later expiries">›</button></div><div class="optionMetrics">'+metricsStrip(p,k)+'</div></div><div class="exchangeGrid"><section class="chainPane">'+(ui.allTerms?terms:[+ui.days]).map(expiryTable).join('')+'</section><aside class="contractPane"><div class="executionGrid"><div>'+depthPanel(p,k,c)+'</div>'+fields+'</div></aside></div>'+footer+'</div>';
 function showActivity(name){
  ui.activity=name;
  app.querySelectorAll('[data-activity]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.activity===name)));
  activityContent.innerHTML=ledgerView(name,contract);ledgerActions();

 }
 app.querySelectorAll('[data-activity]').forEach(b=>b.onclick=()=>showActivity(b.dataset.activity));showActivity(ui.activity||'Positions');
 app.querySelectorAll('[data-underlying]').forEach(b=>b.onclick=()=>{selected=b.dataset.underlying;render()});
 app.querySelectorAll('[data-term]').forEach(b=>b.onclick=()=>{ui.allTerms=b.dataset.term==='all';if(!ui.allTerms)ui.days=Number(b.dataset.term);render()});
 app.querySelectorAll('.greek button').forEach(b=>{b.onclick=()=>b.focus();b.onkeydown=e=>{if(e.key==='Escape')b.blur()}});
 const rail=app.querySelector('.dateRail');
 rail.scrollLeft=ui.expiryScroll||0;
 rail.onscroll=()=>{ui.expiryScroll=rail.scrollLeft};
 app.querySelectorAll('[data-shift]').forEach(b=>b.onclick=()=>rail.scrollBy({left:Number(b.dataset.shift)*rail.clientWidth*.75,behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'}));

 bindControls();const depthHost=app.querySelector('.depthPanel').parentElement;
 depthHost.onclick=e=>{const b=e.target.closest('[data-depth]');if(!b)return;const size=qty.value;ui.side=b.dataset.side;render();qty.value=size;premium.value=b.dataset.depth;premium.dispatchEvent(new Event('input',{bubbles:true}))};
 app.querySelectorAll('[data-strike]').forEach(b=>b.onclick=()=>{ui.days=Number(b.dataset.termId);ui.strike=Number(b.dataset.strike);ui.kind=b.dataset.kind;ui.side=b.dataset.direction;render();premium.value=b.dataset.limit;premium.dispatchEvent(new Event('input',{bubbles:true}))});
 const form=document.querySelector('#deskForm');
 const submit=form.querySelector('[type=submit]');
 const slider=form.querySelector('#orderSizeMount');
 const policy=form.querySelector('#orderPolicy');
 const describePolicy=()=>{ui.tif=policy.value;form.querySelector('#policyHelp').textContent={GTC:'Keep the unfilled amount open.',IOC:'Fill immediately and cancel the remainder.',FOK:'Fill the entire amount immediately or cancel.'}[ui.tif]};
 policy.onchange=describePolicy;describePolicy();
 function quote(percent){
 const buy=ui.side==='Buy',limit=premium.valueAsNumber,reserve=buy||ui.kind==='Put'||stableMargin?c:selected,unitReserve=buy?limit:(ui.kind==='Put'?k:stableMargin?p:1)*CONTRACT_UNIT,max=state.balances[reserve]/unitReserve;
 if(typeof percent==="number" && Number.isFinite(max))qty.value=String(max*(percent/100));
 const visibleReserve=stableMargin?c:reserve;
 form.querySelector('#orderAvailable').textContent=fmt(state.balances[visibleReserve])+' '+visibleReserve;
 if(coveredCall)form.querySelector('#alternateCollateral').textContent=stableMargin?fmt(state.balances[selected])+' '+selected:fmt(state.balances[c])+' '+c;
 const n=qty.valueAsNumber;
 qty.max=String(max);qty.setCustomValidity(n>max?'Amount exceeds the maximum for this order.':'');
 submit.disabled=!ui.side||!(n>0&&limit>0&&n<=max);submit.textContent=ui.side?ui.side+' '+ui.kind.toLowerCase():'Select Buy or Sell';
 form.querySelector('#maxAmount').textContent=ui.side&&Number.isFinite(max)?fmt(max)+' contracts':'0';
 form.querySelector('#premiumTotal').textContent=Number.isFinite(n*limit)?fmt(n*limit)+' '+c:'0';
 const reason=form.querySelector('#sizeReason');
 reason.textContent=!buy&&max===0?'No '+reserve+' available to secure this sale.':'';
 if(stableMargin&&max>0)reason.innerHTML='Liq index: '+liqValue(callRisk(k,unitReserve/CONTRACT_UNIT,labelDate(),p).trigger,c,selected);
 reason.hidden=!reason.textContent;
 renderOrderSlider(slider,max>0?Math.min(100,100*n/max)||0:0,!(max>0&&Number.isFinite(max)),quote);
 return {id:crypto.randomUUID(),symbol:contract,s:selected,kind:ui.kind,expiry:labelDate(),currency:c,strike:k,tif:ui.tif,side:ui.side,limit:limit/CONTRACT_UNIT,remaining:n*CONTRACT_UNIT,reserve,unitReserve:unitReserve/CONTRACT_UNIT};
 }
 if(coveredCall)form.querySelector('#switchCollateral').onclick=()=>{
  if(stableMargin){stableMargin=false;ui.marginContract=null;qty.value=0;quote();return}
  popup('Use '+c+' as margin?', '<p>A short call can lose more than its initial margin if '+selected+' rises. The position can be liquidated when your margin falls below the maintenance requirement.</p><p>Initial margin uses the current value of 1,000 underlying tokens per contract.</p>',()=>{stableMargin=true;ui.marginContract=collateralKey;qty.value=0;quote()});
 };
 marketTimer=setInterval(()=>{
  p=optionIndex(selected);
  for(const el of app.querySelectorAll('[data-index]'))el.textContent=exact(optionIndex(el.dataset.index));
  for(const el of app.querySelectorAll('.liveIndex'))el.textContent=exact(p);
  if(document.hidden||modal.open)return;
  if(stableMargin)quote();
  quoteShift=Math.max(-.009,Math.min(.009,quoteShift*.85+(Math.random()-.5)*.008));
  volumeScale=.55+Math.random()*.9;
  bidShare=Math.max(.25,Math.min(.75,.5+(bidShare-.5)*.75+(Math.random()-.5)*.32));
  consumed.clear();
  const db=optionLedger();
  for(const order of [...db.orders]){
   if(order.symbol!==contract||order.currency!==c||!order.remaining)continue;
   const before=order.remaining;
   bookFill(order);
   if(order.remaining!==before){db.orders=db.orders.filter(o=>o.remaining>0);save();quote()}
  }
  const buy=Math.random()<.5,level=marketLevels(p,k,ui.kind,buy,+ui.days,c,selected)[0];
  if(level){const size=Math.min(level.depth,Math.ceil(Math.random()*1300));consumed.set(level.key,(consumed.get(level.key)||0)+size);recordPrint(contract,c,buy?'Buy':'Sell',level.px,size)}
  const metrics=contractMetrics(p,k,ui.kind,+ui.days);
  app.querySelectorAll('.greek b').forEach((el,i)=>el.textContent=metricValue(metrics,i));
  depthHost.innerHTML=depthPanel(p,k,c);
  for(const row of app.querySelectorAll('.contractMatrix tbody tr')){
   const buttons=row.querySelectorAll('[data-strike]');
   for(const btn of buttons){
    const strike=anchor*Number(btn.dataset.strike),days=Number(btn.dataset.termId),kind=btn.dataset.kind,isAsk=btn.dataset.direction==='Buy';
    const levels=marketLevels(p,strike,kind,isAsk,days,c,selected);
    if(!levels.length)continue;
    btn.textContent=btn.dataset.limit=contractPrice(levels[0].px);
    if(isAsk){const call=kind==='Call';row.cells[call?0:8].textContent=fmt(contracts(levels[0].depth));row.cells[call?2:6].textContent=contractPrice((optionPremium(p,strike,kind,false,days)+levels[0].px)/2)}
   }
  }
  if(!activityContent.contains(document.activeElement)){
   const html=ledgerView(ui.activity,contract);
   if(ui.activity==='Positions'&&activityContent.querySelector('[data-close-lot]')){
    const temp=document.createElement('div');temp.innerHTML=html;
    const oldRows=activityContent.querySelectorAll('tbody tr'),newRows=temp.querySelectorAll('tbody tr');
    if(oldRows.length===newRows.length&&[...oldRows].every((r,i)=>r.querySelector('[data-close-lot]')?.dataset.closeLot===newRows[i].querySelector('[data-close-lot]')?.dataset.closeLot)){
     oldRows.forEach((r,i)=>{for(let j=1;j<=7;j++)if(r.cells[j].innerHTML!==newRows[i].cells[j].innerHTML)r.cells[j].innerHTML=newRows[i].cells[j].innerHTML});
    }else showActivity(ui.activity);
   }else if(activityContent.innerHTML!==html)showActivity(ui.activity);
  }
 },1100);
 form.oninput=()=>quote();quote();
 form.onsubmit=e=>{e.preventDefault();const o=quote();if(submit.disabled)return;popup('Review '+o.side.toLowerCase()+' limit order',rows([['Symbol',o.symbol],['Time in force',o.tif],['Reserved on placement',fmt(o.remaining*o.unitReserve)+' '+o.reserve],['Contracts',fmt(contracts(o.remaining))],['Premium per contract',contractPrice(o.limit)+' '+c]]),()=>{state.balances[o.reserve]-=o.remaining*o.unitReserve;bookFill(o);ui.activity=o.remaining&&o.tif==='GTC'?'Open orders':'Trade history';save();render()})};
}

function vaultDesk(){
 app.innerHTML+='<div class="grid">'+('<section class="panel"><div class="vaultHeading"><h2>Available vaults</h2>'+segment('cadence',['Daily','Weekly','Monthly'])+'</div><div class="scroll"><table><tr><th>Deposit asset</th><th>Strategy</th><th>Wallet balance</th><th></th></tr>'+coins.map(s=>'<tr class="'+(s===selected?'chosen':'')+'"><td><span class="asset">'+logo(s)+s+'</span></td><td>'+ui.cadence+' covered call</td><td>'+fmt(state.balances[s])+'</td><td><button data-vault="'+s+'">Select</button></td></tr>').join('')+'</table></div></section>')+ticket('Deposit '+selected,'<p>Next '+ui.cadence.toLowerCase()+' round · collecting deposits</p>'+number('qty','Token quantity',1000)+'<small>Premiums accrue if the vault sells calls. Gains above the strike go to the option buyer.</small>','Review deposit')+'</div>';
 bindControls();app.querySelectorAll('[data-vault]').forEach(b=>b.onclick=()=>{selected=b.dataset.vault;render()});
 wireQuote(()=>({title:'Queue vault deposit',type:'Vault deposit queue',amount:qty.valueAsNumber,asset:selected,cost:qty.valueAsNumber,exit:'Cancel deposit',lines:[['Queued',fmt(qty.valueAsNumber)+' '+selected],['Round',ui.cadence],['Position','Awaiting next round'],['Available balance',fmt(state.balances[selected])]]}))}
function hedgeDesk(){
 const put=ui.strategy==='Protective put',p=price(selected),c=ui.currency;
 app.innerHTML+='<div class="hedgeChoices"><strong>Hedging strategy</strong>'+segment('strategy',['Protective put','Short hedge'])+'</div>'+'<div class="grid">'+section('Exposure at expiry','<p>'+ (put?'Buy downside protection while keeping the upside on your holdings.':'Sell borrowed tokens to offset gains and losses on part of your holdings.')+'</p><div id="scenarios"></div>')+ticket(put?'Buy protection':'Size a short',marketSelect()+currencySelect()+number('qty','Tokens to hedge',1000)+(put?select('floorLevel','Protection strike (% of spot)',[80,90,100],90):''),'Review hedge')+'</div>';bindControls();
 wireQuote(()=>{let n=qty.valueAsNumber,k=put?p*Number(floorLevel.value)/100:p,fee=put?n*p*.025:0,cost=put?fee:n*p*2;
 scenarios.innerHTML='<table><tr><th>Price move</th><th>Holdings P&L</th><th>Hedged P&L</th></tr>'+[-.5,-.2,0,.2,.5].map(move=>{let delta=n*p*move,protectedPnl=put?delta+n*Math.max(0,k-p*(1+move))-fee:0;return '<tr><td>'+Math.round(move*100)+'%</td><td>'+fmt(delta)+'</td><td>'+fmt(protectedPnl)+'</td></tr>'}).join('')+'</table><small>For the selected quantity, in '+c+'. Short assumes unchanged borrowing costs of zero for this position.</small>';
 return {title:ui.strategy,type:ui.strategy,asset:c,cost,amount:n,invalid:n>state.balances[selected]?'Quantity exceeds underlying wallet holdings.':'',exit:put?'':'Close short',lines:[['Underlying',fmt(n)+' '+selected],[put?'Strike':'Borrow quantity',put?exact(k)+' '+c:fmt(n)+' '+selected],[put?'Expiry':'Sale proceeds locked',put?labelDate():fmt(n*p)+' '+c],[put?'Premium':'Required margin',fmt(cost)+' '+c]]}})}
function lendingDesk(){
 const borrow=page==='Borrow',p=price(selected);
 app.innerHTML+='<div class="grid">'+section(borrow?'Collateral markets':'Lending pools','<div class="scroll"><table><tr><th>Market</th><th>'+(borrow?'Max LTV':'Supply APR')+'</th><th>'+(borrow?'Liquidation LTV':'Pool model')+'</th></tr>'+coins.map(s=>'<tr class="'+(s===selected?'chosen':'')+'"><td><button class="asset" data-market="'+s+'">'+logo(s)+s+'</button></td><td>'+(borrow?'30%':'4.2%')+'</td><td>'+(borrow?'60%':'Isolated')+'</td></tr>').join('')+'</table></div>')+ticket(borrow?'Open a '+selected+' loan':'Supply to '+selected+' market',(borrow?currencySelect():select('supplyChoice','Supply asset',['USDC','USDT','Market token'],ui.supply))+number('qty',borrow?'Pledge '+selected:'Supply amount',borrow?Math.ceil(300/p):100)+(borrow?number('debt','Borrow amount',90):''),borrow?'Review loan':'Review supply')+'</div>';
 bindControls();app.querySelectorAll('[data-market]').forEach(b=>b.onclick=()=>{selected=b.dataset.market;render()});
 wireQuote(()=>{const n=qty.valueAsNumber,c=ui.currency,a=borrow?selected:ui.supply==='Market token'?selected:ui.supply,d=borrow?debt.valueAsNumber:0;
 return {title:borrow?'Open loan':'Supply liquidity',type:borrow?'Collateral loan':'Pool supply',asset:a,amount:n,cost:n,receive:borrow?{asset:c,amount:d}:null,exit:borrow?'Repay and unlock':'Withdraw supply',invalid:borrow&&(!(d>0)||d>n*p*.3)?'Borrow up to '+fmt(n*p*.3)+' '+c+'.':'',lines:borrow?[['Collateral',fmt(n)+' '+selected],['Debt',fmt(d)+' '+c],['Loan to value',fmt(100*d/(n*p))+'%'],['Liquidation price',exact(d/(n*.6))+' '+c]]:[['Supply',fmt(n)+' '+a],['Pool',selected],['Estimated annual interest',fmt(n*.042)+' '+a]]}})}
function deskPortfolio(){
 if(!state.positions.some(p=>p.desk)){portfolio();document.querySelector('#accountPositions').append(app.lastElementChild);return}
 app.innerHTML+=section('Positions & orders',state.positions.map((p,i)=>'<article><h2 class="asset">'+logo(p.s)+p.s+' · '+p.type+'</h2>'+rows(p.lines)+(p.desk?(p.exit?'<button data-exit="'+i+'">'+p.exit+'</button>':'<small>Held to expiry · settlement pending</small>'):(p.type==='Options'?'':'<button data-close="'+i+'">Close position</button>'))+'</article>').join(''));
 document.querySelector('#accountPositions').append(app.lastElementChild);app.querySelectorAll('[data-exit]').forEach(b=>b.onclick=()=>{let i=Number(b.dataset.exit),p=state.positions[i];if(p.receive&&state.balances[p.receive.asset]<p.receive.amount)return popup('Insufficient repayment balance',rows([['Required',fmt(p.receive.amount)+' '+p.receive.asset]]));popup(p.exit,rows(p.lines),()=>{if(p.receive)state.balances[p.receive.asset]-=p.receive.amount;state.balances[p.asset]+=p.cost;state.positions.splice(i,1);save();render()})})}


ui.workspace='Contracts';
function tradeWorkspace(){
 app.innerHTML+=segment('workspace',['Contracts','Hedge holdings']);
 if(ui.workspace==='Contracts')optionsDesk();else hedgeDesk();
}
function accountOverview(){
 const walletValue=Object.entries(state.balances).reduce((v,[symbol,n])=>v+n*price(symbol),0);
 const debt=state.positions.reduce((v,p)=>v+(p.type==='Collateral loan'?p.receive.amount*price(p.receive.asset):p.type==='Borrow'?p.credit:0),0);
 const supplied=state.positions.reduce((v,p)=>v+(p.type==='Pool supply'?p.cost*price(p.asset):p.type==='Earn'?p.n*price(p.debit):0),0);
 const collateral=state.positions.filter(p=>p.type==='Collateral loan'||p.type==='Borrow').reduce((v,p)=>v+(p.cost??p.n)*price(p.s),0);
 const health=debt?fmt(.6*collateral/debt):'No debt';
 const equity=supplied+collateral-debt;
 const netRate=equity>0?fmt(100*(supplied*.042-debt*.06)/equity)+'%':'0';
 const summary=(title,types,route,value)=>section(title,'<strong class="summaryValue">$'+fmt(value)+'</strong>'+rows(state.positions.filter(p=>types.includes(p.type)).map(p=>[p.s,p.lines[0][1]]))+'<a class="rowAction" href="/'+route+'">'+(route==='Earn'?'Supply assets':'Borrow assets')+'</a>');
 app.innerHTML+='<div class="stats">'+[['Net lending value','$'+fmt(equity)],['Net lending APR',netRate],['Health factor',health],['Wallet balance','$'+fmt(walletValue)]].map(([k,v])=>'<div><small>'+k+'</small><b>'+v+'</b></div>').join('')+'</div><div class="accountColumns">'+summary('Your supplies',['Pool supply','Earn'],'Earn',supplied)+summary('Your borrows',['Collateral loan','Borrow'],'Borrow',debt)+'</div><div class="portfolioGrid">'+section('Wallet assets','<table><tr><th>Asset</th><th>Balance</th><th>Value</th></tr>'+Object.entries(state.balances).map(([asset,n])=>'<tr><td><span class="asset">'+(coins.includes(asset)?logo(asset):'')+asset+'</span></td><td>'+fmt(n)+'</td><td>$'+fmt(n*price(asset))+'</td></tr>').join('')+'</table>')+'<div id="accountPositions"></div></div>';
}
 const seedDeposits=m=>[18400,12200,9600,7800,4300][coins.indexOf(m.s)]*(m.asset==='USDT'?.75:m.asset===m.s?.4:1);
 const poolDepositCap=m=>2*seedDeposits(m)/price(m.asset);
 const poolRoom=m=>Math.max(0,poolDepositCap(m)-deposits(m)/price(m.asset));
 const personalLoan=m=>state.positions.filter(p=>p.s===m.s&&p.type==='Collateral loan'&&p.receive.asset===m.asset).reduce((sum,p)=>sum+p.receive.amount,0);
 const deposits=m=>seedDeposits(m)+state.positions.filter(p=>p.s===m.s&&p.type==='Pool supply'&&p.asset===m.asset).reduce((sum,p)=>sum+p.cost*price(m.asset),0);
 const loans=m=>deposits(m)/reserveTotals(m.asset).supply*reserveTotals(m.asset).debt;

 const allPools=()=>coins.flatMap(s=>['USDC','USDT',s].map(asset=>({s,asset})));
 const total=(list,metric)=>'$'+fmt(list.reduce((sum,m)=>sum+metric(m),0));

function poolDepositChart(m){
 const now=Date.now(),positions=state.positions.filter(p=>p.type==='Pool supply'&&p.s===m.s&&p.asset===m.asset);
 const points=Array.from({length:7},(_,i)=>seedDeposits(m)+positions.reduce((v,p)=>v+((p.opened||0)<=now-(6-i)*86400000?p.cost*price(m.asset):0),0));
 const min=Math.min(...points),range=Math.max(...points)-min;
 const y=v=>range?34-26*(v-min)/range:22;
 const label=m.s+' / '+m.asset+' deposits · 7D · $'+fmt(points[0])+' to $'+fmt(points[6]);
 return '<div class="poolTrend"><small>Deposits · 7D</small><svg viewBox="0 0 126 42" role="img" aria-label="'+label+'"><title>'+label+'</title><polyline fill="none" stroke="#aba1e8" stroke-width="2" points="'+points.map((v,i)=>(3+i*20)+','+y(v)).join(' ')+'"/><circle cx="123" cy="'+y(points[6])+'" r="2.5" fill="#aba1e8"/></svg></div>';
}
async function lendingDirectory(){
 const borrow=page==='Borrow',anchor=app.querySelector('.mast');
 let registry;
 try{registry=await (await fetch('elysium-markets.json',{cache:'no-store'})).json()}catch{if(anchor?.isConnected)anchor.textContent='Market list unavailable';return}
 if(!anchor?.isConnected)return;
 const markets=Object.keys(registry.markets).filter(k=>directMarkets[k]).map(key=>{const [s,asset]=key.split('/');return {s,asset}});
 const mast=app.querySelector('.mast');
 mast.insertAdjacentHTML('beforeend','<div class="protocolTotals"><div><small>Total deposits</small><b>'+total(allPools(),deposits)+'</b></div>'+(borrow?'<div><small>Stablecoin loans</small><b>'+total(markets,loans)+'</b></div>':'')+'</div>');
 app.insertAdjacentHTML('beforeend','<div class="exploreTools"><select id="scopeFilter" aria-label="Market filter">'+opts(['All markets',...new Set(markets.map(m=>m.s))],'All markets')+'</select><select id="assetFilter" aria-label="Asset filter">'+opts(['All assets',...new Set(markets.map(m=>m.asset))],'All assets')+'</select></div>');
 app.querySelector('.exploreTools').insertAdjacentHTML('beforeend','<select id="statusFilter" aria-label="Market status">'+opts(['All statuses','Inactive','Active','Wind-down','Archived'],'All statuses')+'</select>');
 app.querySelector('.exploreTools').append(mast.querySelector('.protocolTotals'));mast.remove();
 const groups=borrow?coins:['HYPE','KNTQ'];
 for(const group of groups){
 const entries=markets.map((m,i)=>({...m,i})).filter(m=>(borrow?m.s:m.asset)===group);
 const tag=logo(group);
 const stableName={USDC:'USD Coin',USDT:'Tether USD'}[group];
 const heading='<h2 class="asset">'+tag+(stableName?stableName+' <small>'+group+'</small>':group)+(borrow?' market':'')+'</h2>'+(borrow?'<p class="groupMeta">Borrow stablecoins against '+group+'. <span>Supported collateral '+logo(group)+' · Total borrowed <b>'+total(entries,loans)+'</b></span></p>':'');
 const href=m=>'#'+[page,m.s,m.asset].join('/');
 const action=m=>'<a class="rowAction" href="'+href(m)+'">Borrow</a>';
 const key=m=>'data-status="'+(state.marketStatuses?.[m.s]||'Active')+'" data-asset-filter="'+m.asset+'" data-key="'+(m.asset+' '+m.s).toLowerCase()+'" data-scope="'+m.s+'"';
 const content=borrow?'<div class="scroll panel"><table><tr><th>Borrow asset</th><th>Your loans</th><th>Borrow APR</th><th>Total borrowed</th><th>Liquidity</th><th>Borrow capacity</th><th></th></tr>'+entries.map(m=>'<tr data-reserve="'+href(m)+'" '+key(m)+'><td><div class="coinCell">'+logo(m.asset)+'<div><strong>'+(m.asset==='USDC'?'USD Coin':'Tether USD')+'</strong><small class="ticker">'+m.asset+'</small></div></div></td><td>'+(personalLoan(m)?fmt(personalLoan(m)):'0')+'</td><td>6.0%</td><td>'+fmt(loans(m))+' '+m.asset+'<small>$'+fmt(loans(m))+'</small></td><td>'+fmt(deposits(m)-loans(m))+' '+m.asset+'<small>$'+fmt(deposits(m)-loans(m))+'</small></td><td>'+fmt(seedDeposits(m)*.8)+' '+m.asset+'<small>$'+fmt(seedDeposits(m)*.8)+'</small></td><td>'+action(m)+'</td></tr>').join('')+'</table></div>':'<div class="earnCards">'+entries.map(m=>'<a href="'+href(m)+'" class="poolCard" '+key(m)+'><div class="asset">'+logo(m.s)+'<b>'+m.s+' pool</b></div><div class="cardRate"><div><small>Earn APR</small><strong>'+earnRate(m).toFixed(2)+'%</strong></div>'+poolDepositChart(m)+'</div>'+rows([['Total deposits',fmt(deposits(m)/price(m.asset))+' '+m.asset],['Supported collateral',icons(poolCollateral(m))]])+'</a>').join('')+'</div>';
 app.insertAdjacentHTML('beforeend','<section class="assetGroup">'+heading+content+'</section>');
 }
 function filter(){for(const group of app.querySelectorAll('.assetGroup')){const items=[...group.querySelectorAll('[data-key]')];for(const item of items)item.hidden=(statusFilter.value!=='All statuses'&&item.dataset.status!==statusFilter.value)||(assetFilter.value!=='All assets'&&item.dataset.assetFilter!==assetFilter.value)||(scopeFilter.value!=='All markets'&&item.dataset.scope!==scopeFilter.value);group.hidden=items.every(item=>item.hidden)}document.getElementById('emptyMarkets').hidden=!!app.querySelector('.assetGroup:not([hidden])')}
 for(const table of app.querySelectorAll('.assetGroup table')){
 const labels=Array.from(table.rows[0].cells,cell=>cell.textContent);
 for(const row of Array.from(table.rows).slice(1)) Array.from(row.cells).forEach((cell,i)=>cell.dataset.label=labels[i]);
 }
 app.insertAdjacentHTML('beforeend','<p id="emptyMarkets" hidden>No pools match these filters.</p>');
 statusFilter.onchange=assetFilter.onchange=scopeFilter.onchange=filter;
 [ [scopeFilter,"Markets"], [assetFilter,"Assets"], [statusFilter,"Statuses"] ].forEach(([select,title]) => mountDropdown(select,title,true));
 app.querySelectorAll('[data-reserve]').forEach(row=>row.onclick=e=>{if(!e.target.closest('a'))appRoute.hash=row.dataset.reserve});
 void syncEarnCards();void showPoolRanking();
}
function reservePage(m){
 const borrow=page==='Borrow';selected=m.s;if(borrow)ui.currency=m.asset;else ui.supply=coins.includes(m.asset)?'Market token':m.asset;
 if(!borrow)return earnDetail(m); const pool=deposits(m),debtValue=loans(m),liquid=pool-debtValue;
 app.innerHTML='<a href="/'+page+'">‹ '+page+'</a><div class="reserveHead"><h1>'+m.asset+'</h1><p>'+m.s+' pool on Elysium</p></div><div class="reserveMetrics">'+[['Total deposits',pool],['Total borrowed',debtValue],['Available liquidity',liquid]].map(([label,value])=>'<div><small>'+label+'</small><strong>$'+fmt(value)+'</strong></div>').join('')+'<div><small>Utilization</small><strong>'+fmt(100*debtValue/pool)+'%</strong></div></div>';
 lendingDesk();app.querySelector('#currencyChoice,#supplyChoice').disabled=true;
 const overview=app.querySelector('.grid > section');
 overview.innerHTML='<h2>Reserve overview</h2>'+rows([['Total deposits','$'+fmt(pool)],['Total borrows','$'+fmt(debtValue)],['Available liquidity','$'+fmt(liquid)],['Utilization',fmt(100*debtValue/pool)+'%']])+'<h2>Interest rates</h2>'+rows([['Supply APR','4.2%'],['Borrow APR','6.0%']])+'<h2>Collateral exposure</h2>'+rows([['Backing asset',m.s===m.asset?'Stablecoins':m.s],['Max starting LTV','30%'],['Liquidation threshold','60%'],['Reference price','$'+exact(price(m.asset))],['Wallet balance',fmt(state.balances[m.asset]??0)+' '+m.asset]]);

}

function homePage(){
 document.title='Meme Street | Elysium memecoin markets';
 const tiles=[['Borrow','Borrow','Planned markets will let you borrow HYPE or KNTQ against eligible top 5 Montra tokens. Repay the loan and interest to unlock your tokens. A drop in collateral value can trigger liquidation.'],['Earn','Lend','Deposit HYPE or KNTQ into a lending pool to earn a share of the interest borrowers pay. Borrowers use eligible memecoins as collateral.'],['Options','Options','Trade calls and puts on the top 5 Montra tokens. A call pays out when the index finishes above the strike. A put pays out below the strike. Each contract covers 1,000 tokens.']];
 app.innerHTML='<section class="hero"><div>'+landingHeadline()+'<div class="heroActions"><a class="shiny-cta" href="/Earn"><span>Open app</span></a><button type="button" class="shiny-cta light" data-learn="Docs"><span>Doc</span></button></div></div></section><section class="productBento" aria-label="Products">'+tiles.map(([route,title,description])=>route==='Options'?'<section class="productTile productOptions" style="grid-column:1/-1;min-height:0;padding:24px"><h2>Options</h2><p>Coming soon</p></section>':'<a class="productTile product'+route+'" href="/'+route+'"><div class="productCopy"><h2>'+title+'</h2><p>'+description+'</p></div>'+productArt(route)+'</a>').join('')+'</section>';
 app.insertAdjacentHTML('beforeend',ecosystemSection());
}
function earnDetail(m) {
 const pool = deposits(m), liquidity = pool - loans(m), unit = price(m.asset);
 const name = {USDC:'USD Coin', USDT:'Tether USD'}[m.asset] || m.asset;
 const exposure = icons(backing(m.asset));
 const icon = logo(m.asset);
 const metric = (label,value,note) => '<div><small>'+label+'</small><strong>'+value+'</strong><small>'+note+'</small></div>';
 const holders = state.positions.filter(p=>p.type==='Pool supply' && p.s===m.s && p.asset===m.asset);
 const personal = holders.reduce((sum,p)=>sum+p.cost,0);
 const quantity = value => fmt(value/unit)+' '+m.asset;
 app.innerHTML = '<div class="earnDetail"><a href="/Earn">← Back</a><div class="earnIdentity">'+icon+'<div><h1>'+name+' <span>'+ (name===m.asset?'':m.asset)+'</span></h1><small>Asset on '+m.s+' pool · Elysium</small></div><button id="openDeposit">↓ Deposit</button></div><div class="earnMetrics">'+metric('Total deposits','$'+fmt(pool),quantity(pool))+metric('Available liquidity','$'+fmt(liquidity),quantity(liquidity))+metric('Capacity filled',fmt(100*pool/(unit*poolDepositCap(m)))+'%',fmt(poolDepositCap(m))+' '+m.asset+' cap')+metric('Supported collateral',exposure,'Eligible assets')+'</div><h2>Earn APR</h2><p>'+m.asset+' earns interest from borrowers.</p><div class="historyPanel" id="yieldPlot"></div><h2>Collateral exposure</h2>'+rows([['Supported assets',exposure],['Recorded pledged collateral',reserveTotals(m.asset).positions.length?icons([...new Set(reserveTotals(m.asset).positions.map(p=>p.s))]):'No recorded positions'],['Outstanding borrows','$'+fmt(loans(m))],['Max starting LTV','30%'],['Liquidation threshold','60%']])+'<h2>Liquidity history</h2><div class="historyPanel"><div class="metricToggle" aria-label="Liquidity history metric" role="group"><button aria-pressed="true">Total deposits</button><button aria-pressed="false">Available liquidity</button></div><div id="liquidityPlot"></div></div><h2>Oracle configuration</h2><p>Price feed for this reserve.</p><div class="historyPanel"><small>Oracle price</small><strong>$'+exact(unit)+'</strong>'+rows([['Oracle contract','Unconfigured'],['Source since','0']])+'</div><h2>Top depositors</h2><p>Deposits and shares of this pool.</p><div class="historyPanel scroll"><table><tr><th>Holder</th><th>Share of deposits</th><th>Deposited</th></tr>'+[['Seed pool',seedDeposits(m)/unit],['Your wallet',personal]].filter(([,n])=>n>0).sort((a,b)=>b[1]-a[1]).map(([label,n])=>'<tr><td>'+label+'</td><td>'+fmt(n*unit/pool*100)+'%</td><td>'+fmt(n)+' '+m.asset+'</td></tr>').join('')+'</table></div>'+'</div><dialog id="depositDialog"><button id="cancelDeposit" aria-label="Close deposit">×</button>'+ticket('Deposit '+m.asset,number('qty','Deposit amount',100)+'<small>Wallet balance · '+fmt(state.balances[m.asset]??0)+' '+m.asset+'</small>','Review deposit')+'</dialog>';
 const plot = (el,label,current,isRate,period=7) => {
  const days=[1,7,30,180,365], names=['1D','1W','1M','6M','1Y'];
  const samples=isRate?Array.from({length:7},(_,i)=>historicalRate(current,period,i,7)):[.89,.93,.92,.96,.94,.99,1].map(n=>n*current);
  const value=n=>isRate?fmt(n)+'%':'$'+fmt(n);
  const controls=isRate?'<div class="ratePeriods">'+days.map((day,i)=>'<button data-days="'+day+'" aria-pressed="'+(day===period)+'">'+names[i]+'</button>').join('')+'</div>':'';
  el.innerHTML=controls+'<small>'+label+'</small><strong>'+value(current)+'</strong><svg tabindex="0" viewBox="0 0 600 130" preserveAspectRatio="none" role="img" aria-label="'+label+' history, use left and right arrows"><path d="M0 30H600 M0 65H600 M0 100H600" stroke="#343438" stroke-dasharray="3 5"/><path d="'+Bklit.path(samples,600,130)+'" fill="none" stroke="#ada4ff" stroke-width="2"/><line y1="0" y2="130" stroke="#aaa" visibility="hidden"/></svg><div class="axis"><span>'+period+(period===1?' day':' days')+' ago</span><span>Today</span></div><output class="chartReadout" hidden></output>';
  el.querySelectorAll('[data-days]').forEach(b=>b.onclick=()=>plot(el,label,current,true,Number(b.dataset.days)));
  const chart=el.querySelector('svg'),line=chart.querySelector('line'),out=el.querySelector('output');let index=6;
  function show(i){index=Math.min(6,Math.max(0,i));const date=new Date(Date.now()-(6-index)*period*86400000/6);out.textContent=date.toLocaleString(undefined,{month:'short',day:'numeric',hour:'2-digit'})+' · '+label+' '+value(samples[index]);out.hidden=false;line.setAttribute('visibility','visible');line.setAttribute('x1',index*100);line.setAttribute('x2',index*100)}
  chart.onpointermove=chart.onpointerdown=e=>{const rect=chart.getBoundingClientRect();show(Math.round((e.clientX-rect.left)/rect.width*6))};chart.onfocus=()=>show(index);
  chart.onkeydown=e=>{if(['ArrowLeft','ArrowRight'].includes(e.key)){e.preventDefault();show(index+(e.key==='ArrowLeft'?-1:1))}};
  chart.onpointerleave=chart.onblur=()=>{out.hidden=true;line.setAttribute('visibility','hidden')};
 };
 plot(yieldPlot,'Earn APR',4.2,true);
 const metrics=app.querySelectorAll('.metricToggle button');
 metrics.forEach((button,i)=>button.onclick=()=>{
  metrics.forEach(other=>other.setAttribute('aria-pressed',String(other===button)));
  plot(liquidityPlot,button.textContent,i?liquidity:pool,false);
 });
 metrics[0].click();
 openDeposit.onclick=()=>depositDialog.showModal();
 cancelDeposit.onclick=()=>depositDialog.close();
 wireQuote(()=>({title:'Deposit '+m.asset,type:'Pool supply',amount:qty.valueAsNumber,cost:qty.valueAsNumber,asset:m.asset,market:m.s,invalid:qty.valueAsNumber>poolRoom(m)?'Remaining deposit capacity: '+fmt(poolRoom(m))+' '+m.asset:'',exit:'Withdraw supply',lines:[['Deposit',fmt(qty.valueAsNumber)+' '+m.asset],['Pool',m.s],['Remaining deposit capacity',fmt(poolRoom(m))+' '+m.asset],['Estimated annual interest',fmt(qty.valueAsNumber*.042)+' '+m.asset]]}));
 const form = document.getElementById('deskForm'), review = form.onsubmit;
 form.onsubmit=e=>{
   depositDialog.close();
   review(e);
   if(modal.open){
     modal.classList.add('depositReview');
     modal.addEventListener('close',()=>modal.classList.remove('depositReview'),{once:true});
   }
 };
}
function ecosystemSection(){
 function diagram(mobile){
  const id=mobile?'compactFlow':'fullFlow';
  const w=mobile?354:1220,h=mobile?363:465;
  const start=mobile?108:278,split=mobile?199:632;
  const nodes=mobile?[[263,165,26],[237,289,23]]:[[934,213,71],[810,370,50]];
  const sources=mobile?[103,179,255]:[122,220,318];
  const ends=mobile?[55]:[83];
  const defs=['#35d99a','#91959e','#287ca4','#52bbcb'].map((c,i)=>`<linearGradient gradientUnits="userSpaceOnUse" x1="${start}" x2="${i<2?split:nodes[i-2][0]}" id="${id}g${i}"><stop stop-color="#245165"/><stop offset=".65" stop-color="#28647b"/><stop offset="1" stop-color="${c}"/></linearGradient>`).join('');
  function ribbon(x,y,X,Y,width,g){
   const mid=(x+X)/2,d=`M${x} ${y} C${mid} ${y} ${mid} ${Y} ${X} ${Y}`;
   return `<path d="${d}" fill="none" stroke="url(#${id}g${g})" opacity=".78" stroke-width="${width}"/><path class="feePulse" d="${d}" fill="none" pathLength="100" stroke="#a4e7ed" stroke-width="${width*.42}" opacity=".58"/>`;
  }
  const text=(x,y,content,cls,anchor='start')=>`<text x="${x}" y="${y}" text-anchor="${anchor}" class="${cls}">${content}</text>`;
  const names=['$MEMESTREET fees','Loan fees','Options trading fees'];
  const notes=['Token activity','Borrowing activity','Coming soon'];
  const outputs=[[split,ends[0]],...nodes.map(([x,y])=>[x,y])];
  const lane=mobile?4:9;
  const widths=[lane*2,lane,lane];
  const offsets=[-lane,lane/2,lane*1.5];
  const paths=outputs.map(([x,y],dest)=>sources.map((sourceY,source)=>
   ribbon(start,sourceY+offsets[dest],x,y+(source-1)*widths[dest],widths[dest],dest===0?0:dest+1)
  ).join('')).join('');
  function emblem(i){
   const [x,y,r]=nodes[i],symbol=['HYPE','KNTQ'][i];
   const labelX=mobile?x:x+r+14;
   return `<g transform="translate(${x} ${y})"><circle r="${r*1.54}" class="flowOrbit"/><circle r="${r*1.26}" class="flowOrbit"/><circle r="${r+2}" fill="#122832" stroke="#6bbeca"/><image href="icons/${symbol}.svg" x="${-r*.68}" y="${-r*.68}" width="${r*1.36}" height="${r*1.36}"/></g>`+
    text(labelX,mobile?y+r+23:y+4,symbol+' pools','poolLabel',mobile?'middle':'start')+
    text(labelX,mobile?y+r+39:y+29,'25% of fees','flowNote',mobile?'middle':'start');
  }
  return `<svg class="feeDiagram ${mobile?'narrow':'wide'}" viewBox="0 0 ${w} ${h}" aria-hidden="true"><defs>${defs}</defs>${paths}
  ${sources.map((y,i)=>text(start-12,y-2,names[i],'flowName','end')+text(start-12,y+16,notes[i],'flowNote','end')+`<rect x="${start}" y="${y-2*lane}" width="6" height="${4*lane}" rx="2" fill="#80d2df"/>`).join('')}
  ${ends.map((y,i)=>`<circle cx="${split}" cy="${y}" r="4" fill="${i?'#989ba3':'#3bd99b'}"/>`+text(split+9,y+4,'50% Treasury','flowName')).join('')}${emblem(0)}${emblem(1)}</svg>`;
 }
 return `<section class="ecosystem" aria-labelledby="ecosystemTitle"><h2 id="ecosystemTitle">How Fees are put to work</h2><p>The fee distribution is structured to make the platform self-sustaining. For every 1,000 HYPE received in fees, 500 HYPE is reserved for the treasury and 500 HYPE goes back into the loan pools. Of that pool share, 250 HYPE funds the HYPE pool and 250 HYPE is swapped for KNTQ to fund the KNTQ pool. For fees received in KNTQ, half is reserved for the treasury and half funds the KNTQ pool.</p><figure aria-label="Fees received in HYPE: 50% treasury, 25% HYPE pool and 25% swapped for the KNTQ pool.">${diagram(false)}${diagram(true)}</figure></section>`;
}
function mountDropdown(select, title, filter = false) {
  select.dataset.dropdown = "mounted";
  const trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.className = 'earnFilterPill';
  const panel = document.createElement('div');
  panel.id = select.id + 'Panel';
  panel.className = 'earnFilterPanel';
  panel.popover = 'auto';
  panel.setAttribute('aria-label', title);
  trigger.popoverTargetElement = panel;
  select.hidden = true;
  select.after(trigger, panel);
  const svg = path => '<svg aria-hidden="true" width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">'+path+'</svg>';
  const filterIcon = svg('<path d="M2 5h16M4 10h11M6 15h5"/>');
  const paintTrigger = () => { trigger.innerHTML = filterIcon; trigger.append(filter && !select.selectedIndex ? title : select.selectedOptions[0]?.text || title); trigger.setAttribute('aria-label',title + ', ' + select.value); };
  select.addEventListener('change', paintTrigger);
  paintTrigger();
  panel.innerHTML = '<div class="earnSearch">'+svg('<circle cx="8" cy="8" r="5"/><path d="m12 12 5 5"/>')+'<input type="search" aria-label="Search '+title+'" placeholder="Search '+title.toLowerCase()+'">'+(filter ? '<button class="clearDropdown" type="button">Clear</button>' : '')+'</div><div class="earnChoices"></div>';
  const ticketMenu = select.matches('.orderMeta > select');
  if (ticketMenu) {
    panel.classList.add('ticketChoiceMenu');
    panel.querySelector('.earnSearch').remove();
  }
  const search = panel.querySelector('input[type=search]');
  const list = panel.querySelector('.earnChoices');
  function choose(index) {
    select.selectedIndex = index;
    select.dispatchEvent(new Event('change', {bubbles:true}));
    paintTrigger();
    if(panel.matches(':popover-open')) panel.hidePopover();
    trigger.focus();
  }
  if (filter) panel.querySelector('.clearDropdown').onclick = () => choose(0);
  function draw() {
    list.replaceChildren();
    for (const option of [...select.options].slice(filter ? 1 : 0)) {
      if (search && !option.text.toLowerCase().includes(search.value.toLowerCase())) continue;
      const row = document.createElement('label');
      row.innerHTML = '<input type="radio" name="'+panel.id+'">'+(['HYPE','KNTQ'].includes(option.value)?logo(option.value):[...coins,'USDC','USDT'].includes(option.value) ? '<img alt="" src="icons/'+encodeURIComponent(option.value)+'.png">' : '');
      row.append(option.text);
      const radio = row.querySelector('input');
      radio.checked = option.selected;
      radio.onclick = () => choose(option.index);
      list.append(row);
    }
    if (!list.children.length) list.textContent = 'No results';
  }
  if (search) search.oninput = draw;
  panel.addEventListener('beforetoggle', e => {
    if (e.newState !== 'open') return;
    const rect = trigger.getBoundingClientRect();
    panel.style.left = Math.max(8,Math.min(rect.left,innerWidth-188))+'px';
    panel.style.top = Math.min(rect.bottom+6, Math.max(8,innerHeight-270))+'px';
    if (search) search.value = '';
    draw();
  });
  panel.addEventListener('toggle', () => {
    if (!panel.matches(':popover-open')) return;
    if (ticketMenu) {
      const rect = trigger.getBoundingClientRect();
      panel.style.left = Math.max(4, rect.right - panel.offsetWidth) + 'px';
      panel.style.top = (rect.bottom + panel.offsetHeight + 4 <= innerHeight
        ? rect.bottom + 4 : rect.top - panel.offsetHeight - 4) + 'px';
    }
    (search || list.querySelector('input:checked') || list.querySelector('input'))?.focus();
  });
}
function elysiumTxnLink(hash) {
  const recorded = typeof hash === 'string' && /^0x[0-9a-f]{64}$/i.test(hash);
  const base = 'https://elysium.kinetiq.xyz/explorer';
  const label = recorded ? 'View transaction on Elysium' : 'Open Elysium Explorer (local record has no transaction hash)';
  return '<a class="adExplorer" href="'+(recorded ? 'https://elysium.kinetiq.xyz/transaction/'+hash : base)+'" target="_blank" rel="noopener noreferrer" aria-label="'+label+'" title="'+label+'"><img src="icons/elysium.svg" alt="" width="13" height="13"></a>';
}

function mountPageDropdowns(root) {
  for (const select of root.querySelectorAll('select:not([data-dropdown])')) {
    const label = select.getAttribute('aria-label') || select.labels?.[0]?.firstChild?.textContent.trim() || 'Options';
    mountDropdown(select, label);
  }
}
new MutationObserver(records => {
  for (const record of records) for (const node of record.addedNodes) {
    if (node.nodeType !== 1 || !node.isConnected) continue;
    if (node.matches('select:not([data-dropdown])')) mountPageDropdowns(node.parentElement);
    else mountPageDropdowns(node);
  }
}).observe(document.body, {childList:true, subtree:true});
mountPageDropdowns(document);
function landingHeadline(){
 const icon = symbol => '<img alt="" src="/icons/'+symbol+(['HYPE','KNTQ'].includes(symbol)?'.svg':'.png')+'">'
 function pill(label,images,extra){
   return '<span class="heroPill '+extra+'"><span>'+label+'</span><span aria-hidden="true">'+images+'</span></span>'
 }
 const coins=['MONTRA','LiquidV','UNSEEN','BLOB','YTR']
 requestAnimationFrame(refreshHeroCoins)
 return '<h1>Use your '+pill('memecoins',coins.map(icon).join(''),'coinPill')+'<br>as collateral</h1>'+
   '<p>Borrow <b>'+icon('HYPE')+' HYPE</b> or <b>'+icon('KNTQ')+' KNTQ</b> against your memecoins without selling them. Deposit '+pill('assets',icon('HYPE')+icon('KNTQ'),'assetPill')+' to earn interest.</p>'
}
async function refreshHeroCoins(){
 const strip=document.querySelector('.coinPill span:last-child')
 if(!strip)return
 try{
  const response=await fetch('https://montralaunch.com/api/tokens?sort=mcap&limit=5',{signal:AbortSignal.timeout(8000)})
  if(!response.ok)return
  const {tokens}=await response.json()
  if(tokens.length!==5)return
  const images=await Promise.all(tokens.map(async token=>{
   const image=new Image()
   image.alt=''
   image.title=token.symbol
   image.referrerPolicy='no-referrer'
   const url=new URL(token.imageUrl)
   if(url.protocol!=='https:')throw Error('Invalid token image')
   image.src=url.href
   await image.decode()
   return image
  }))
  strip.replaceChildren(...images)
 }catch{
  // Keep the bundled ranking when a token image or the indexer is unavailable.
 }
}

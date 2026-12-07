const shareColor=p=>p>=50?'#71cda5':p>=20?'#aaa0fa':'#e88386';
const reserveHelp={
 'Total deposits':'Value supplied by all depositors in this reserve.',
 'Available liquidity':'Funds currently available for withdrawals and new loans.',
 'Capacity filled':'Share of the configured deposit limit currently in use.',
 'Total borrows':'Outstanding debt in this reserve.',
 'Borrow capacity':'Maximum outstanding debt permitted for this asset.',
 'Collateral exposure':'Value of pledged assets backing outstanding loans.',
 'Supported collateral':'Assets this market accepts as security for a loan.',
 'Earn APR':'Annual interest at the current supply rate, before compounding.',
 'Oracle price':'Reference price used to value collateral and debt.',
 'Utilization':'Outstanding debt as a percentage of deposits.'
};
function allocation(asset){
 const assets=backing(asset),r=reserveTotals(asset),weights=assets.length===5?[38,24,18,12,8]:[52,31,17];
 const amounts=assets.map((s,i)=>({s,value:(r.debt-r.own)/.3*weights[i]/100}));
 for(const p of r.positions){const row=amounts.find(a=>a.s===p.s);if(row)row.value+=(p.cost??p.n)*price(p.s)}
 const sum=amounts.reduce((n,a)=>n+a.value,0);
 return amounts.map(a=>({...a,share:sum?a.value/sum*100:0}));
}
function detailTable(head,body){return '<div class="reserveTable"><table><thead><tr>'+head.map(h=>'<th>'+h+'</th>').join('')+'</tr></thead><tbody>'+body+'</tbody></table></div>'}
function reserveSections(asset,borrow){
 const market=appRoute.hash.split('/')[1];
 const root=app.querySelector('.earnDetail'),r=reserveTotals(asset),unit=price(asset);
 const find=t=>[...root.querySelectorAll('h2')].find(h=>h.textContent.toLowerCase()===t);
 function replaceSection(title,html,before){
  const h=find(title);
  if(!h){(find(before)||root.lastElementChild).insertAdjacentHTML('beforebegin',html);return}
  let next=h.nextElementSibling;
  while(next&&next.tagName!=='H2'){const old=next;next=old.nextElementSibling;old.remove()}
  h.insertAdjacentHTML('beforebegin',html);h.remove();
 }
 if(borrow){
 const capCell=root.querySelector('.earnMetrics>div:last-child');capCell.remove();
 const title=root.querySelector('.earnIdentity h1');if(tokenName(asset)!==asset)title.insertAdjacentHTML('beforeend',' <span>'+asset+'</span>');
 const borrowButton=root.querySelector('#openLoan');
 const actions=document.createElement('div');actions.className='reserveActions';borrowButton.before(actions);
 const depositMarket=coins.includes(asset)?asset:(coins.includes(market)?market:coins[0]);
 actions.innerHTML='<a href="#Earn/'+depositMarket+'/'+asset+'">↓ &nbsp;Deposit</a>';actions.append(borrowButton);
 const metric=(name,value,note)=>'<div><small>'+name+'</small><strong>'+value+'</strong><small>'+note+'</small></div>';
 root.querySelector('.earnMetrics').insertAdjacentHTML('beforeend',metric('Utilization',fmt(r.debt/r.supply*100)+'%','Borrowed / supplied')+metric('Liquidity fee','0.00%','Reserve fee'));
 replaceSection('interest rates','<h2>Interest Rates</h2><p>Current supply and borrow interest rates for '+asset+' in this reserve.</p><div class="ratePanel historyPanel"><div><small>Supply APR</small><strong>4.20%</strong></div><div><small>Borrow APR</small><strong>6.00%</strong></div><svg viewBox="0 0 600 112" preserveAspectRatio="none" aria-label="Seven day supply and borrow interest rates"><path d="M0 20H600 M0 56H600 M0 92H600" stroke="#343434" stroke-dasharray="3 5"/>'+[4.2,6].map((rate,i)=>'<path transform="translate(0 '+(i?10:64)+')" d="'+Bklit.path(Array(7).fill(rate),600,28)+'" fill="none" stroke="'+(i?'#a89ff7':'#aaa')+'" stroke-width="2"/>').join('')+'</svg><small>7 days ago</small><small>Today</small></div>');
 reserveAnalytics(root,asset,r);
 const amount=n=>fmt(n/unit)+' '+asset;
 const usage=(label,value,limit)=>{
 const pct=limit?100*value/limit:null;
 return '<div><small>'+label+'</small><div class="usageAmount"><span class="usageRing" style="--percent:'+(pct??0)+'%;--tone:'+shareColor(pct??0)+'"><b>'+(pct===null?'∞':Math.round(pct)+'%')+'</b></span><div><strong>$'+fmt(value)+'</strong> of '+(limit?'$'+fmt(limit):'unlimited')+'<small>'+amount(value)+(limit?' of '+amount(limit):' supplied')+'</small></div></div></div>';
 };
 const supplyCap=allPools().filter(p=>p.asset===asset).reduce((sum,p)=>sum+poolDepositCap(p)*unit,0);
 const params=[['Network','Elysium'],['Borrow capacity',amount(r.cap)],['Initial collateral factor','30%'],['Market',coins.includes(asset)?'Memes':'Stables'],['Remaining borrowable',amount(r.remaining)],['Liquidation threshold','60%'],['Deposit capacity',amount(supplyCap)],['Supported collateral',icons(backing(asset))],['Health factor at max LTV','2.00']];
 replaceSection('protocol parameters','<h2>Protocol Parameters</h2><p>Market capacity, collateral requirements and liquidation settings.</p><div class="usageSummary">'+usage('Total deposits',r.supply,supplyCap)+usage('Total borrows',r.debt,r.cap)+'</div><div class="parameterGrid">'+params.map(([k,v])=>'<div><small>'+k+'</small><b>'+v+'</b></div>').join('')+'</div>');

 }
 const allocations=allocation(asset),totalValue=allocations.reduce((n,a)=>n+a.value,0);
 const segmentBar=allocations.map((a,i)=>'<i style="width:'+a.share+'%;background:'+shareColor(a.share)+'"></i>').join('');
 replaceSection('collateral exposure','<h2>Collateral Exposure</h2><p>Collateral backing '+asset+' loans in the '+(coins.includes(asset)?'Memes':'Stables')+' market.</p><div class="historyPanel"><small>Total exposure</small><strong>$'+fmt(totalValue)+'</strong><div class="shareTrack">'+segmentBar+'</div><div class="allocationLegend">'+allocations.map(a=>'<span style="--tone:'+shareColor(a.share)+'">'+a.s+' '+fmt(a.share)+'%</span>').join('')+'</div><small>Low &lt;20% · Medium 20–49.99% · High ≥50%</small></div>'+detailTable(['Asset','Exposure','Collateral factor','Share of exposure'],allocations.map(a=>'<tr><td><div class="coinCell">'+logo(a.s)+a.s+'</div></td><td>'+fmt(a.value/price(a.s))+' '+a.s+' <small>$'+fmt(a.value)+'</small></td><td>30.00%</td><td>'+fmt(a.share)+'%</td></tr>').join('')),'oracle configuration');
 replaceSection('oracle configuration','<h2>Oracle Configuration</h2><p>Details of the price feed powering this reserve.</p><div class="oracleLayout"><div><small>Oracle price</small><h3>1 '+asset+' = $'+fmt(unit)+'</h3><small>Market price</small><h3>$'+fmt(unit)+'</h3></div><div class="oracleGrid">'+[['Oracle contract','0x0000…0011'],['Source since','November 1, 2026'],['Heartbeat / deviation','24h / 0.10%'],['Source ID','Feed '+(1+[...coins,...stableAssets].indexOf(asset))],['Provider','Local price feed'],['Administration','MEME STREET']].map(([k,v])=>'<div><small>'+k+'</small><b>'+v+'</b></div>').join('')+'</div></div>');

 const deposited=borrow?r.supply:deposits({s:market,asset});
 const yourDeposits=state.positions.filter(p=>p.type==='Pool supply'&&p.asset===asset&&(borrow||p.s===market)).reduce((n,p)=>n+p.cost*unit,0);
 function holders(isDebt){
 const total=isDebt?r.debt:deposited,own=isDebt?r.own:yourDeposits;
 const entries=[.46,.22,.14,.09,.05,.04].map((w,i)=>['0x0000…'+(1001+i),w*(total-own),[8,14,26,40,50,72][i]+' hours ago']);
 if(own)entries.push(['Your wallet',own,'Current position']);
 return detailTable(['Holder','Share','Amount','Latest activity','Txn link'],entries.sort((a,b)=>b[1]-a[1]).map(([label,v,time])=>'<tr><td>'+label+'</td><td><progress style="accent-color:'+shareColor(v/total*100)+'" value="'+v+'" max="'+total+'"></progress> '+fmt(v/total*100)+'%</td><td>'+fmt(v/unit)+' '+asset+' <small>$'+fmt(v)+'</small></td><td>'+time+'</td><td>'+elysiumTxnLink()+'</td></tr>').join(''));
 }
 const holdersHtml='<h2>'+(borrow?'Top Addresses':'Top Depositors')+'</h2><p>Distribution of the largest positions in this reserve.</p>'+(borrow?'<div class="switch" id="holderTabs"><button aria-pressed="true">Deposits</button><button aria-pressed="false">Borrows</button></div>':'')+'<div id="holderList">'+holders(false)+'</div>';
 if(borrow){
 find('your positions').insertAdjacentHTML('beforebegin',holdersHtml);
 const holderHeading=find('top addresses');const holderRow=document.createElement('div');holderRow.className='sectionControls';holderHeading.before(holderRow);const holderIntro=document.createElement('div');holderRow.append(holderIntro);holderIntro.append(holderHeading,holderHeading.nextElementSibling);holderRow.append(root.querySelector('#holderTabs'));
 const buttons=root.querySelectorAll('#holderTabs button');buttons.forEach((b,i)=>b.onclick=()=>{buttons.forEach(o=>o.setAttribute('aria-pressed',String(o===b)));document.getElementById('holderList').innerHTML=holders(!!i)});
 }else replaceSection('top depositors',holdersHtml);
 const id=root.querySelector('.earnIdentity');id.querySelector('img').insertAdjacentHTML('afterend','<img class="networkBadge" hidden alt="">');
}
function decorateReserve(){
 const [route,market,asset]=appRoute.hash.slice(1).split('/');
 if(asset&&app.querySelector('.earnDetail'))reserveSections(asset,route==='Borrow');
 const targets=app.querySelectorAll('small,dt');
 for(const label of targets){const key=Object.keys(reserveHelp).find(k=>k.toLowerCase()===label.textContent.trim().toLowerCase());if(!key)continue;
 const tip=document.createElement('span');tip.className='hint';tip.tabIndex=0;tip.setAttribute('role','button');tip.setAttribute('aria-label',key+' information');tip.dataset.tip=reserveHelp[key];tip.textContent='ⓘ';label.append(' ',tip)}
 for(const group of app.querySelectorAll('.poolCard dd:has(.badgeCoin)')){
 const card=group.closest('a'),asset=linkRoute(card).split('/').pop();
 group.tabIndex=0;group.className='exposureHelp';group.dataset.exposure=asset;group.dataset.tip='Collateral exposure\n'+allocation(asset).map(x=>x.s+'   '+fmt(x.share)+'%   $'+fmt(x.value)).join('\n');
 }
}
const helperBubble=document.createElement('div');helperBubble.className='helperBubble';helperBubble.setAttribute('role','tooltip');helperBubble.hidden=true;document.body.append(helperBubble);
function showHelper(el){helperBubble.textContent=el.dataset.tip;if(el.dataset.exposure){helperBubble.innerHTML='<b>Collateral exposure</b>'+allocation(el.dataset.exposure).map(a=>'<div class="tipRow">'+logo(a.s)+'<span>'+a.s+'</span><small>'+fmt(a.share)+'%</small><b>$'+fmt(a.value)+'</b></div>').join('')}helperBubble.hidden=false;const r=el.getBoundingClientRect();helperBubble.style.left=Math.max(8,Math.min(innerWidth-helperBubble.offsetWidth-8,r.left))+'px';helperBubble.style.top=Math.max(8,r.top-helperBubble.offsetHeight-7)+'px'}
for(const event of ['pointerover','focusin'])document.addEventListener(event,e=>{const el=e.target.closest('[data-tip]');if(el)showHelper(el);else helperBubble.hidden=true});
for(const event of ['scroll','pointerout','focusout'])document.addEventListener(event,()=>helperBubble.hidden=true,true);
app.addEventListener('click',e=>{const el=e.target.closest('[data-tip]');if(el){e.preventDefault();e.stopPropagation();showHelper(el)}},true);

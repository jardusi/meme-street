function optionLedger(){return state.optionLedger??={lots:[],orders:[],fills:[]}}
function mergeFills(db){
 const positions=new Map();
 for(const lot of db.lots){
  const key=JSON.stringify([lot.symbol,lot.side,lot.currency,lot.reserve]);
  const first=positions.get(key);
  if(!first){positions.set(key,lot);continue}
  const size=first.size+lot.size;
  first.entry=(first.entry*first.size+lot.entry*lot.size)/size;
  first.unitReserve=(first.unitReserve*first.size+lot.unitReserve*lot.size)/size;
  first.size=size;first.locked+=lot.locked;
  for(const order of db.orders)if(order.closeId===lot.id)order.closeId=first.id;
 }
 db.lots=[...positions.values()];
}
function optionIndex(asset){return state.optionIndices?.[asset]??price(asset)}
function bookFill(order){
 const ledger=optionLedger(),buy=order.side==='Buy',lot=ledger.lots.find(l=>l.id===order.closeId);
 const days=Math.max(1,Math.round((Date.parse(order.expiry)-Date.parse(new Date().toISOString().slice(0,10)))/86400000));
 const spot=optionIndex(order.s),best=optionPremium(spot,order.strike,order.kind,buy,days);
 const filled=[];
 const levels=marketLevels(spot,order.strike,order.kind,buy,days,order.currency,order.s).filter(({px})=>buy?px<=order.limit:px>=order.limit);
 if(order.tif==='FOK'&&levels.reduce((sum,l)=>sum+l.depth,0)<order.remaining)levels.length=0;
 for(const {px,depth,key} of levels){
  if(!order.remaining)break;
  const n=Math.min(order.remaining,depth);
  if(lot){
   const long=lot.side==='Buy';
   if(long)state.balances[lot.currency]+=px*n;
   else{state.balances[lot.reserve]+=lot.unitReserve*n;state.balances[lot.currency]+=(order.limit-px)*n}
   lot.size-=n;lot.locked-=n;
  }else{
   if(buy)state.balances[order.currency]+=(order.limit-px)*n;
   else state.balances[order.currency]+=px*n;
   ledger.lots.push({...order,id:crypto.randomUUID(),size:n,entry:px,locked:0});
  }
  consumed.set(key,(consumed.get(key)||0)+n);
  recordPrint(order.symbol,order.currency,order.side,px,n);
  order.remaining-=n;
  filled.push({symbol:order.symbol,s:order.s,side:order.side,price:px,size:n,currency:order.currency,time:Date.now()});
 }
 ledger.fills.unshift(...filled);ledger.lots=ledger.lots.filter(l=>l.size>0);mergeFills(ledger);
 if(order.remaining>0){
  if(order.tif==='IOC'||order.tif==='FOK')state.balances[order.reserve]+=order.remaining*order.unitReserve;
  else if(!ledger.orders.includes(order))ledger.orders.push(order);
 }
}
function terminalTable(headers,records,empty){
 return '<div class="scroll"><table><thead><tr>'+headers.map(h=>'<th>'+h+'</th>').join('')+'</tr></thead><tbody>'+(records.length?records.map(row=>'<tr>'+row.map(v=>'<td>'+v+'</td>').join('')+'</tr>').join(''):'<tr><td colspan="'+headers.length+'">'+empty+'</td></tr>')+'</tbody></table></div>';
}
// Isolated margin. Premium proceeds already belong to the free balance.
const maintenanceFraction=.2;
function callRisk(strike,margin,expiry,spot){
 const days=Math.max(1,Math.round((Date.parse(expiry)-Date.parse(new Date().toISOString().slice(0,10)))/86400000));
 const timeValue=.021*Math.sqrt(days);
 const budget=margin*(1-maintenanceFraction);
 const trigger=budget<=strike*timeValue?budget/timeValue:(budget+strike)/(1+timeValue);
 const mark=Math.max(0,spot-strike)+spot*timeValue;
 return {trigger,mark};
}
function liqValue(trigger,currency,asset){
 return '<span class="liqValue" title="'+currency+' per '+asset+'">'+exact(trigger)+'</span>';
}
const marginCall=l=>l.kind==='Call'&&l.side==='Sell'&&l.reserve===l.currency;
function applyLiquidations(db){
 for(const lot of [...db.lots]){
  if(!marginCall(lot))continue;
  const index=optionIndex(lot.s),risk=callRisk(lot.strike,lot.unitReserve,lot.expiry,index);
  if(index<risk.trigger)continue;
  for(const order of db.orders.filter(o=>o.closeId===lot.id))state.balances[order.currency]+=order.limit*order.remaining;
  db.orders=db.orders.filter(o=>o.closeId!==lot.id);
  state.balances[lot.currency]+=Math.max(0,lot.unitReserve-risk.mark)*lot.size;
  db.fills.unshift({symbol:lot.symbol,s:lot.s,side:'Liquidated',price:risk.mark,index,size:lot.size,currency:lot.currency,time:Date.now()});
  db.lots=db.lots.filter(l=>l.id!==lot.id);
 }
}
function ledgerView(name,contract,allPositions=false){
 const db=optionLedger(),lots=allPositions?db.lots:db.lots.filter(l=>l.s===selected),orders=db.orders.filter(o=>o.s===selected);
 if(name==='Trades')return optionActivity(price(selected),ui.currency);
 if(name==='Trade history')return terminalTable(['Time','Symbol','Side','Premium / contract','Contracts'],db.fills.filter(f=>f.s===selected).map(f=>[new Date(f.time).toLocaleTimeString(),f.symbol,f.side,contractPrice(f.price)+' '+f.currency,fmt(contracts(f.size))]),'No fills for this underlying');
 if(name==='Open orders'){
 const legacy=state.positions.map((o,i)=>({o,i})).filter(({o})=>o.type==='Open option order'&&o.s===selected);
 return terminalTable(['Symbol','Side','Limit','Remaining','Action'],[...orders.map(o=>[o.symbol,o.side,contractPrice(o.limit),fmt(contracts(o.remaining)),'<button data-cancel="'+o.id+'">Cancel</button>']),...legacy.map(({o,i})=>{const v=Object.fromEntries(o.lines);return [v.Contract,(v['Side / quantity']||'').split('/')[0],v['Limit per token']+' per token',(v['Side / quantity']||'').split('/')[1]+' tokens','<button data-legacy="'+i+'">Cancel</button>']})],'No open orders');
 }
 return terminalTable(['Symbol','Contracts','Available','Entry price','Mark price','Unrealized P&L','Market value','Liq index','Close position'],lots.map(l=>{
 const days=Math.max(1,Math.round((Date.parse(l.expiry)-Date.parse(new Date().toISOString().slice(0,10)))/86400000)),spot=optionIndex(l.s);
 const bid=optionPremium(spot,l.strike,l.kind,false,days),ask=optionPremium(spot,l.strike,l.kind,true,days),mark=(bid+ask)/2,long=l.side==='Buy',pnl=(mark-l.entry)*l.size*(long?1:-1);
 return [l.symbol,(long?'Long ':'Short ')+fmt(contracts(l.size)),fmt(contracts(l.size-l.locked)),contractPrice(l.entry),contractPrice(mark),'<span class="'+(pnl>=0?'gain':'loss')+'">'+fmt(pnl)+' '+l.currency+' ('+fmt(100*pnl/(l.entry*l.size))+'%)</span>',fmt(l.size*mark)+' '+l.currency,marginCall(l)?liqValue(callRisk(l.strike,l.unitReserve,l.expiry,spot).trigger,l.currency,l.s):'0','<div class="closeControls"><input type="number" step="any" aria-label="Close limit price" value="'+contractPrice(long?bid:ask)+'"><input type="number" step="any" aria-label="Close quantity" value="'+contracts(l.size-l.locked)+'"><button data-close-lot="'+l.id+'">Close</button></div>'];
 }),'No open options positions');
}
function ledgerActions(){
 const db=optionLedger();
 const refresh=()=>{save();render()};

 app.querySelectorAll('[data-cancel],[data-legacy]').forEach(b=>b.onclick=()=>popup('Cancel open order','<p>Release the unfilled quantity?</p>',()=>{
  if(b.dataset.legacy!==undefined){const [o]=state.positions.splice(Number(b.dataset.legacy),1);state.balances[o.asset]+=o.cost}
  else{const o=db.orders.find(x=>x.id===b.dataset.cancel);if(!o)return;
   if(o.closeId){db.lots.find(l=>l.id===o.closeId).locked-=o.remaining;if(o.side==='Buy')state.balances[o.currency]+=o.limit*o.remaining}
   else state.balances[o.reserve]+=o.remaining*o.unitReserve;
   db.orders=db.orders.filter(x=>x!==o)}
  refresh();
 }));
 app.querySelectorAll('[data-close-lot]').forEach(b=>b.onclick=()=>{
  const lot=db.lots.find(l=>l.id===b.dataset.closeLot),[premiumPerContract,quantity]=[...b.parentElement.querySelectorAll('input')].map(el=>el.valueAsNumber);
  const limit=premiumPerContract/CONTRACT_UNIT,n=quantity*CONTRACT_UNIT;
  if(!(limit>0&&n>0&&n<=lot.size-lot.locked))return popup('Check closing order','<p>Enter a positive limit and an available quantity.</p>');
  if(lot.side==='Sell'&&limit*n>state.balances[lot.currency])return popup('Insufficient premium balance','<p>Reduce the quantity or the buyback limit.</p>');
  popup('Review closing order',rows([['Contract',lot.symbol],['Contracts',fmt(quantity)],['Premium per contract',exact(premiumPerContract)+' '+lot.currency]]),()=>{if(!db.lots.includes(lot)||n>lot.size-lot.locked)return refresh();if(lot.side==='Sell')state.balances[lot.currency]-=limit*n;lot.locked+=n;bookFill({...lot,tif:'GTC',id:crypto.randomUUID(),closeId:lot.id,side:lot.side==='Buy'?'Sell':'Buy',remaining:n,limit});refresh()});
 });
}

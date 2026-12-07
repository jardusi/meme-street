async function showPoolRanking(){
 const route=appRoute.hash, [page,market,asset]=route.slice(1).split('/');
 if(!['Earn','Borrow'].includes(page))return;
 try{
  const response=await fetch('market-ranking.json',{cache:'no-store'});
  if(!response.ok)return;
  const state=await response.json();
  if(appRoute.hash!==route)return;
  const deployed=await (await fetch('elysium-markets.json',{cache:'no-store'})).json();
  const chain=await fetch('ranking-deployments.json',{cache:'no-store'}).then(r=>r.ok?r.json():{}).catch(()=>({}));
  if(appRoute.hash!==route)return;
  const current=Date.now()-state.checked<600000;
  for(const [address,marketState] of Object.entries(state.markets)){
   const pair=Object.entries(directMarkets).find(([,m])=>m.collateral.toLowerCase()===address);
   const key=pair?.[0];
   const elements=key?[...app.querySelectorAll('a.poolCard,tr[data-reserve]')].filter(el=>(linkRoute(el)||el.dataset.reserve)?.slice(1).split('/').slice(1).join('/')===key):[];
   if(!deployed.markets[key])for(const node of elements)node.hidden=!marketState.listed;
   const detail=key===market+'/'+asset?app.querySelector('.earnIdentity'):null;
   for(const target of [...elements.map(n=>n.querySelector('.coinCell b,.asset')),detail].filter(Boolean)){
    let tag=target.querySelector('.rankLabel');
    const text=chain[address]?.status===1?'Wind-down':marketState.windDownAt&&current?'New deposits and loans scheduled to close '+new Date(marketState.windDownAt).toLocaleString():
     !marketState.listed&&!marketState.inside?'Outside top five':current?marketState.tag:'';
    if(!tag&&text){tag=document.createElement('small');tag.className='rankLabel';target.append(tag)}
    if(tag){
     tag.replaceChildren();
     tag.className='rankLabel';
     if(text==='Hot pool'||text==='New pool'){
       tag.classList.add('shiny-cta','rankPill');
       if(text==='Hot pool')tag.classList.add('hotPool');
       const inner=document.createElement('span');inner.textContent=text;tag.append(inner);
       const ticker=target.querySelector(':scope > small:not(.rankLabel)');
       if(target===detail && target.querySelector('h1'))target.querySelector('h1').after(tag);
       else if(ticker)target.insertBefore(tag,ticker);
     }else tag.textContent=text;
    }
   }
  }
  if(market||asset)return;
  for(const el of app.querySelectorAll('a.poolCard,tr[data-reserve]')){
   const key=(linkRoute(el)||el.dataset.reserve)?.slice(1).split('/').slice(1).join('/');
   const addr=directMarkets[key]?.collateral.toLowerCase();
   if(addr&&!deployed.markets[key]&&!state.markets[addr]?.listed)el.hidden=true;
  }
  let list=app.querySelector('.qualifiedMarkets');
  const qualified=Object.entries(state.markets).filter(([address,m])=>m.listed&&!Object.values(deployed.markets).some(v=>v.collateral.toLowerCase()===address));
  if(qualified.length&&!list){list=document.createElement('section');list.className='qualifiedMarkets assetGroup';app.append(list)}
  if(list)list.replaceChildren(...qualified.map(([address,m])=>{const item=document.createElement('p');item.textContent=m.symbol+' / '+m.quote+' · '+(m.tag||'Qualified')+(chain[address]?' · Lending pool deployed':' · Awaiting lending pool');return item}));
 }catch{}
}
window.addEventListener('app-route',showPoolRanking);
setInterval(showPoolRanking,60000);
void showPoolRanking();

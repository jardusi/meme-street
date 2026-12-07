const streetWallet = (() => {
  const names = ['Rabby','Zerion','MetaMask','OKX'];
  const key = 'meme-street:wallet';
  const providers = new Map();
  let chosen, active, account = '', revision = 0;
  const dialog = document.createElement('dialog');
  dialog.className = 'walletChooser';
  document.addEventListener('DOMContentLoaded', () => document.body.append(dialog));
  const button = () => document.getElementById('wallet');
  function show(accounts) {
    account = accounts?.[0] || '';
    if (button()) button().textContent = account ? account.slice(0,6)+'…'+account.slice(-4) : 'Connect wallet';
    window.refreshLivePortfolio?.();
  }
  function select(name,provider) {
    active?.removeListener?.('accountsChanged', show);
    revision++;
    chosen = name;
    active = provider;
    active?.on?.('accountsChanged', show);
  }
  function register(name,provider) {
    if (!name || !provider?.request) return;
    providers.set(name,provider);
    if (!active && localStorage.getItem(key)===name) {
      select(name,provider);
      const seq=revision;
      provider.request({method:'eth_accounts'}).then(a=>{if(seq===revision)show(a)}).catch(()=>{});
    }
    if(dialog.open && !account) draw();
  }
  function detect() {
    for(const p of window.ethereum?.providers || [window.ethereum]) {
      const name=p?.isRabby?'Rabby':p?.isZerion?'Zerion':p?.isOkxWallet||p?.isOKExWallet?'OKX':p?.isMetaMask?'MetaMask':'';
      if(name && !providers.has(name))register(name,p);
    }
    if(window.okxwallet && !providers.has('OKX'))register('OKX',window.okxwallet);
    window.dispatchEvent(new Event('eip6963:requestProvider'));
  }
  window.addEventListener('eip6963:announceProvider',({detail})=>{
    const id=String(detail?.info?.rdns||'').toLowerCase();
    register(({'io.rabby':'Rabby','io.zerion.wallet':'Zerion','io.metamask':'MetaMask','com.okex.wallet':'OKX','com.okx.wallet':'OKX'})[id],detail?.provider);
  });
  function draw() {
    dialog.innerHTML='<div class="walletTitle"><h2 id="walletTitle"></h2><button class="walletClose" type="button" aria-label="Close">×</button></div><div class="walletChoices"></div><p role="status"></p>';
    dialog.querySelector('h2').textContent=account?'Connected wallet':'Connect wallet';
    const list=dialog.querySelector('.walletChoices'), status=dialog.querySelector('[role=status]');
    dialog.setAttribute('aria-labelledby','walletTitle');
    dialog.querySelector('.walletClose').onclick=()=>dialog.close();
    if(account) {
      status.textContent=chosen+' · '+account;
      const disconnect=document.createElement('button');
      disconnect.textContent='Disconnect';list.append(disconnect);
      disconnect.onclick=()=>{localStorage.removeItem(key);select(null,null);show([]);dialog.close();window.dispatchEvent(new Event('app-route'))};
      return;
    }
    for(const name of names) {
      const p=providers.get(name), item=document.createElement('button');
      item.type='button';const icon=document.createElement('img');icon.src='icons/wallet-'+name.toLowerCase()+'.svg';icon.alt='';
      item.append(icon,document.createTextNode(name));
      if(!p){const state=document.createElement('small');state.textContent='Not detected';item.append(state)}
      item.disabled=!p;list.append(item);
      item.onclick=async()=>{
        item.disabled=true;
        try {
          const accounts=await p.request({method:'eth_requestAccounts'});
          if(!accounts?.length)throw Error();
          select(name,p);localStorage.setItem(key,name);show(accounts);dialog.close();
          window.dispatchEvent(new Event('street-wallet-connected'));
        } catch {status.textContent='Connection was not completed. You can try again.';item.disabled=false}
      };
    }
  }
  function open(){detect();draw();if(!dialog.isConnected)document.body.append(dialog);if(!dialog.open)dialog.showModal()}
  document.addEventListener('DOMContentLoaded',()=>{button().onclick=open;detect();show(account?[account]:[])});
  window.addEventListener('ethereum#initialized',detect);
  return {get provider(){return active},open};
})();

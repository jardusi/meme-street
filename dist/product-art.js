function productArt(route) {
  if (route === 'Options') return '<div class="terminalStage" inert aria-hidden="true"><iframe tabindex="-1" class="fullTerminalPreview" src="?surface=options-preview#Options" title="Meme Street options trading terminal" loading="lazy" scrolling="no"></iframe></div>';
  if (route === 'Earn') {
    return `<svg class="lendDiagram" viewBox="0 0 540 255" role="img" aria-label="Supply memecoins or USDC from your wallet to a pool. A borrower draws from the pool and pays interest. Your share accrues to your deposit.">
      <defs>
        <linearGradient id="walletMetal" x2=".8" y2="1"><stop stop-color="#615669"/><stop offset="1" stop-color="#242028"/></linearGradient>
        <marker id="lendForward" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="5" markerHeight="5" orient="auto"><path d="M0 0L8 4 0 8Z" fill="#e3dce8"/></marker>
        <marker id="lendReturn" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="5" markerHeight="5" orient="auto"><path d="M0 0L8 4 0 8Z" fill="#cda4df"/></marker>
        <g id="lendWallet" stroke="#a79aaa" stroke-width="1.5"><path d="M-34 -16l48-12 16 9v35l-54 11-10-8z" fill="#443848"/><path d="M-34 -15l13 8 51-12v38l-51 12-13-10z" fill="url(#walletMetal)"/><path d="M9 -1l22-5v13L9 12z" fill="#66526e"/><circle cx="16" cy="4" r="2" fill="#eee1f4" stroke="none"/></g>
      </defs>
      <g fill="none" stroke="#e3dce8" stroke-width="2.4" marker-end="url(#lendForward)"><path d="M96 103h73"/><path d="M359 103h80"/></g>
      <image href="lend-pool.png" x="165" y="63" width="204" height="102"/>
      <use href="#lendWallet" transform="translate(61 109)"/><use href="#lendWallet" transform="translate(475 109)"/>
      <svg x="17" y="56" width="54" height="42" viewBox="420 161 258 200">
        <defs><clipPath id="lendBlobRim"><path d="M424 248C424 200 481 164 549 164S669 198 671 248L671 270C669 319 614 356 548 356S425 321 424 276Z"/></clipPath></defs>
        <image href="borrow-engraved.png" width="1752" height="897" clip-path="url(#lendBlobRim)"/>
      </svg>
      <svg x="53" y="48" width="57" height="45" viewBox="1161 540 258 196">
        <defs><clipPath id="lendUsdcRim"><path d="M1166 632C1164 583 1221 545 1290 545S1412 583 1412 631L1410 652C1404 699 1353 730 1290 731S1168 697 1166 652Z"/></clipPath></defs>
        <image href="borrow-engraved.png" width="1752" height="897" clip-path="url(#lendUsdcRim)"/>
      </svg>
      <g font-family="system-ui,sans-serif" text-anchor="middle" fill="#f5eff6" font-size="16" font-weight="600"><text x="132" y="88">Supply</text><text x="397" y="88">Borrow</text><text x="61" y="165">Your wallet</text><text x="266" y="181">Lending pool</text><text x="475" y="165">Borrower</text></g>
      <g stroke="#cda4df" stroke-width="2.5" fill="none" marker-end="url(#lendReturn)"><path d="M475 178v15q0 10-10 10H282"/><path d="M255 203H72q-11 0-11-11v-13"/></g>
      <g font-family="system-ui,sans-serif" text-anchor="middle" font-size="15" fill="#e7c5f3"><text x="377" y="229">Pays interest</text><text x="159" y="229">Your share of interest</text></g>
    </svg>`;
  }
  return '<img class="productArt" loading="lazy" src="borrow-engraved.png" alt="MONTRA and BLOB enter a machine with the Meme Street bull etched into its glass. USDC and USDT emerge on the right.">';
}

function optionStrategyCards(){
  const cards=[
    ['Buy a call','A view that prices will rise','Pay a premium for upside above the strike. At expiry, the gain must cover your premium and fees before the trade is profitable.','Long call','Upside'],
    ['Buy a put','Protection for holdings','A put pays when the index settles below the strike. Match the contract quantity to your holdings to offset part of a price drop.','Long put','Protection'],
    ['Sell a covered call','Earn a premium','Reserve 1,000 tokens for each call you sell. You keep the premium, give up gains above the strike, and still carry the risk of a fall.','Short call','Token collateral'],
    ['Sell a call on margin','Liquidation risk','Post USDC or USDT to sell a call and collect its premium. A rising token price increases your liability. If the index reaches your liquidation level, the app closes the short and you can lose posted margin.','Short call','Stablecoin margin']
  ];
  return '<div class="optionStrategies">'+cards.map(([name,purpose,copy,side,tag])=>'<article><small>'+purpose+'</small><h3>'+name+'</h3><p>'+copy+'</p><div class="strategyTags"><span>'+side+'</span><span>'+tag+'</span></div></article>').join('')+'</div>';
}

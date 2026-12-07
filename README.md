<img src="dist/icons/bull-loop.png" width="84" alt="Meme Street bull">

# Meme Street

[Website](https://memestreet.cc) · [@memestreetcc on X](https://x.com/memestreetcc)

**Market factory on Elysium** · [0x545368bf6784e6De223A5DB6a2654cBe4F6CA60D](https://elysium.kinetiq.xyz/address/0x545368bf6784e6De223A5DB6a2654cBe4F6CA60D?tab=contract)

Meme Street is a lending app on Elysium. Suppliers deposit HYPE or KNTQ into individual pools. Borrowers pledge the memecoin accepted by a pool and draw its lending asset. Each pair keeps its own cash, collateral and debt. A HYPE deposit in the LiquidV market funds HYPE loans in that market.

## Start reading

| Question | Source |
| --- | --- |
| How do I supply, borrow, repay and withdraw? | [User guide](dist/guide.html) |
| Which contracts does the app read? | [Public market registry](dist/elysium-markets.json) |
| How are positions, interest and caps enforced? | [IsolatedMarket and MarketFactory](protocol/contracts/MarketFactory.sol) |
| How does a pool get its price? | [SpotOracle](protocol/contracts/SpotOracle.sol) and [feed configuration](protocol/oracle/feeds.mjs) |
| What happens to seized collateral? | [LiquidationSale](protocol/contracts/LiquidationSale.sol) |
| Where do fees go? | [FeeReceiver](protocol/contracts/FeeReceiver.sol) |
| Which assumptions matter to a lender? | [Risk disclosure](dist/disclosure.html) and [privacy notice](dist/privacy.html) |

## Follow one loan

1. A supplier deposits the lending asset into Earn. The deposit cap limits total supply. A withdrawal also depends on cash available in that specific pool.
2. A borrower pledges collateral. With price expressed in units of the borrowed asset, collateral value equals pledged quantity × oracle price. The initial loan-to-value ratio determines the borrowing allowance. Existing debt, available cash and the remaining pool debt cap also constrain a new draw.
3. Interest accrues while the loan is open. Utilization relates borrowed assets to supplied assets. The rate model uses utilization to set the borrow APR. Suppliers earn a share of interest and the protocol takes its configured share.
4. Health factor equals collateral value × liquidation threshold ÷ outstanding debt. For example, collateral worth 10 HYPE, a 50% threshold and 4 HYPE debt give a health factor of 1.25. These figures illustrate the calculation. Read the live pool for its current parameters.
5. If health falls below 1, a liquidator can repay eligible debt in exchange for collateral. A borrower can repay voluntarily and release eligible collateral. Repaying reduces debt. Releasing collateral reduces what backs the remaining debt.

## Listings, prices and fees

The ranking worker follows Montra’s top five. It tracks how long each token stays inside or outside the group, so one ranking observation alone cannot qualify a new listing. The 48-hour policy and wind-down transitions are exercised in the [ranking tests](protocol/oracle/rank-worker.test.mjs). The factory controls which markets can be created. A listing, a funded pool and a fresh oracle report are separate conditions.

Reporters sign observations for a particular feed. The oracle checks the signatures and the report’s validity before a pool can use its price. A price displayed in the interface can outlive a report’s on-chain validity. The [oracle tests](protocol/oracle/verifier.test.mjs) show what the verifier accepts.

The fee receiver accounts for treasury and pool funding separately. Half of an incoming fee is allocated to the treasury. The intended equal division of the pool half gives 25% of the original receipt to HYPE pools and 25% to KNTQ pools. Allocation records a claim on the funds. A later distribution transaction performs any required swap and supplies the pool. See the receiver’s configuration and distribution functions for the applicable route and limits.

## Explore the source locally

Use a current Node.js 22 release and npm. From the repository root:

```sh
cd protocol
npm ci
npm run test:oracle
```

The command compiles the Solidity contracts with the pinned compiler and runs the local Node test suite. It requires no wallet funding. The tests cover price verification, market identity, listing policy and lending logic. A passing suite establishes the behavior exercised by those tests and carries no audit assurance.

To browse the guide and frontend, run `python -m http.server 8080 --directory dist` from the repository root. Open `http://localhost:8080/guide.html` for the guide or `http://localhost:8080/?view=Earn` for the app. The static server serves the interface. Live balances, historical charts and worker-backed data depend on the deployed services.

## Public source scope

This repository contains the frontend, Solidity contracts, local protocol tests and the supporting modules those tests exercise. Deployment credentials, operator configurations, transaction journals, wallet exports and runtime snapshots are excluded. The registry records public addresses. Upgradeable contracts can change implementation, so compare the implementation attached to the proxy in the explorer when reviewing a live market.

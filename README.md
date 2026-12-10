![Use your memecoins as collateral. Borrow HYPE or KNTQ against your memecoins without selling them. Deposit assets to earn interest.](docs/homepage-banner.png)

# Meme Street

<img src="docs/x.svg" width="16" alt="X">: [memestreetcc](https://x.com/memestreetcc)  
🌐: [memestreet.cc](https://memestreet.cc)

Meme Street is a lending app on Elysium. Suppliers deposit HYPE or KNTQ into individual pools. Borrowers pledge the memecoin accepted by a pool and draw its lending asset. Each pair keeps its own cash, collateral and debt. A HYPE deposit in the LiquidV market funds HYPE loans in that market.

## Start reading

| Question | Source |
| --- | --- |
| How do I supply, borrow, repay and withdraw? | [User guide](https://memestreet.cc/doc) |
| Which contracts does the app read? | [Public market registry](dist/elysium-markets.json) |
| How are positions, interest and caps enforced? | [IsolatedMarket and MarketFactory](protocol/contracts/MarketFactory.sol) |
| How does a pool get its price? | [SpotOracle](protocol/contracts/SpotOracle.sol) and [feed configuration](protocol/oracle/feeds.mjs) |
| What happens to seized collateral? | [CollateralSale](protocol/contracts/CollateralSale.sol) |
| Where do fees go? | [FeeReceiver](protocol/contracts/FeeReceiver.sol) |
| Which assumptions matter to a lender? | [Risk disclosure](https://memestreet.cc/disclosure) and [privacy notice](https://memestreet.cc/privacy) |

## Follow one loan

1. A supplier deposits the lending asset into Earn. The deposit cap limits total supply. A withdrawal also depends on cash available in that specific pool.
2. A borrower pledges collateral. With price expressed in units of the borrowed asset, collateral value equals pledged quantity × oracle price. The initial loan-to-value ratio determines the borrowing allowance. Existing debt, available cash and the remaining pool debt cap also constrain a new draw.
3. Interest accrues while the loan is open. Utilization relates borrowed assets to supplied assets. The rate model uses utilization to set the borrow APR. Suppliers earn a share of interest and the protocol takes its configured share.
4. Health factor equals collateral value × liquidation threshold ÷ outstanding debt. For example, collateral worth 10 HYPE, a 50% threshold and 4 HYPE debt give a health factor of 1.25. These figures illustrate the calculation. Read the live pool for its current parameters.
5. The automated worker sells collateral and repays eligible debt in one transaction. Unused seized tokens return to the borrower. Insufficient swap proceeds revert the transaction. Direct liquidation remains available. If health falls below 1, a liquidator can repay eligible debt in exchange for collateral. A borrower can repay voluntarily and release eligible collateral. Repaying reduces debt. Releasing collateral reduces what backs the remaining debt.

## Listings, prices and fees

The ranking worker follows Montra’s top five. It tracks how long each token stays inside or outside the group, so one ranking observation alone cannot qualify a new listing. The 48-hour policy and wind-down transitions are exercised in the [ranking tests](protocol/oracle/rank-worker.test.mjs). The factory controls which markets can be created. A listing, a funded pool and a fresh oracle report are separate conditions.

Reporters sign observations for a particular feed. The oracle checks the signatures and the report’s validity before a pool can use its price. A price displayed in the interface can outlive a report’s on-chain validity. The [oracle tests](protocol/oracle/verifier.test.mjs) show what the verifier accepts.

Use the fee receiver proxy for payments. The [upgrade record](protocol/recovery-deployment.json) identifies the implementation. The owner can recover protocol deposits as liquidity becomes available. Only the owner can send recovered principal to the configured treasury. This requires a nonzero treasury address and preserves pending pool allocations.

The fee receiver accounts for treasury and pool funding separately. Half of an incoming fee is allocated to the treasury. The intended equal division of the pool half gives 25% of the original receipt to HYPE pools and 25% to KNTQ pools. Allocation records a claim on the funds. A later distribution transaction performs any required swap and supplies the pool. See the receiver’s configuration and distribution functions for the applicable route and limits.

## Explore the source locally

Use a current Node.js 22 release and npm. From the repository root:

```sh
cd protocol
npm ci
npm run test:oracle
```

The command compiles the Solidity contracts with the pinned compiler and runs the local Node test suite. It requires no wallet funding. The tests cover price verification, market identity, listing policy and lending logic. A passing suite establishes the behavior exercised by those tests and carries no audit assurance.

Read the [lending guide](https://memestreet.cc/doc) or visit the [website](https://memestreet.cc). Browse [Earn](https://memestreet.cc/Earn), [Borrow](https://memestreet.cc/Borrow) or the [LiquidV/HYPE reserve](https://memestreet.cc/Earn/LiquidV/HYPE).

For local development, run `python serve.py` from the repository root and open the local server on port 49677. When deploying, serve static files from `dist` and rewrite Portfolio, Earn, Borrow, Analytics, Options and Treasury paths and their descendants to `/index.html`. Serve the guide, privacy notice and disclosure from their own directories. Live balances and history depend on the deployed services.

## Contract interfaces package

The [contracts package](packages/contracts) includes JSON ABIs for the factory, isolated pools, oracle, fee receiver and liquidation executor, plus the public Elysium market registry. From a checkout, run `npm pack ./packages/contracts` to create an installable tarball for a wallet integration or dashboard.

## Public source scope

This repository contains the frontend, Solidity contracts, local protocol tests and the supporting modules those tests exercise. Deployment credentials, operator configurations, transaction journals, wallet exports and runtime snapshots are excluded. The registry records public addresses. Upgradeable contracts can change implementation, so compare the implementation attached to the proxy in the explorer when reviewing a live market.

## Elysium contracts

| Contract | Explorer |
| --- | --- |
| Market factory | [0x545368bf6784e6De223A5DB6a2654cBe4F6CA60D](https://elysium.kinetiq.xyz/address/0x545368bf6784e6De223A5DB6a2654cBe4F6CA60D?tab=contract) |
| Fee receiver | [0xE9a332663FcE17E0E862A5bf62DC4918D7e04d03](https://elysium.kinetiq.xyz/address/0xE9a332663FcE17E0E862A5bf62DC4918D7e04d03?tab=contract) |
| Shared price oracle | [0xE5E98fDB7c7F7Ba0F8cF83041AbF9f28088c2519](https://elysium.kinetiq.xyz/address/0xE5E98fDB7c7F7Ba0F8cF83041AbF9f28088c2519?tab=contract) |
| MONTRA/KNTQ lending pool | [0xB2d70158ca57CbBc25cC2f3e8D862Bb8Aa281400](https://elysium.kinetiq.xyz/address/0xB2d70158ca57CbBc25cC2f3e8D862Bb8Aa281400?tab=contract) |
| MONTRA/KNTQ liquidation executor | [0x767307f823A0402e24324E9053e931139a881838](https://elysium.kinetiq.xyz/address/0x767307f823A0402e24324E9053e931139a881838?tab=contract) |
| LiquidV/HYPE lending pool | [0x2B6a5448F5F6DE28e9468b0C9C84BB7EFACCB9BD](https://elysium.kinetiq.xyz/address/0x2B6a5448F5F6DE28e9468b0C9C84BB7EFACCB9BD?tab=contract) |
| LiquidV/HYPE liquidation executor | [0xDc14A87b72f62f8eF19571cdC20a9a87f3b2414F](https://elysium.kinetiq.xyz/address/0xDc14A87b72f62f8eF19571cdC20a9a87f3b2414F?tab=contract) |
| Factory implementation (deployment record) | [0xFD7504809e8FcDB31612De19dc4c2ea871C6a76c](https://elysium.kinetiq.xyz/address/0xFD7504809e8FcDB31612De19dc4c2ea871C6a76c?tab=contract) |
| Pool implementation (deployment record) | [0x235485762C80d8Fe35508Aa87535D2951e453381](https://elysium.kinetiq.xyz/address/0x235485762C80d8Fe35508Aa87535D2951e453381?tab=contract) |
| Oracle implementation (deployment record) | [0xABb630896C7C8232F7E397790F6bf67567f4734c](https://elysium.kinetiq.xyz/address/0xABb630896C7C8232F7E397790F6bf67567f4734c?tab=contract) |
| Fee receiver implementation | [0x3Fcac510a1dc58Cc77C23ebb6bca7A7c6714539A](https://elysium.kinetiq.xyz/address/0x3Fcac510a1dc58Cc77C23ebb6bca7A7c6714539A?tab=contract) |
| MONTRA collateral token | [0x063F7Cc5339f92a5FD7BaF3D22233044FdA1F327](https://elysium.kinetiq.xyz/address/0x063F7Cc5339f92a5FD7BaF3D22233044FdA1F327?tab=contract) |
| LiquidV collateral token | [0xd12609Ddb1CD18280C7C14fB2CB5091CFEa37f2D](https://elysium.kinetiq.xyz/address/0xd12609Ddb1CD18280C7C14fB2CB5091CFEa37f2D?tab=contract) |
| KNTQ lending token | [0xe45a355d9e9cAd2aD85F2d03E3eE3102A036acF0](https://elysium.kinetiq.xyz/address/0xe45a355d9e9cAd2aD85F2d03E3eE3102A036acF0?tab=contract) |

HYPE is the native asset. Implementation links identify recorded builds. The explorer’s proxy tab shows the current implementation after upgrades.

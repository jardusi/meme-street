// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {OwnableUpgradeable} from "@openzeppelin/contracts-upgradeable/access/OwnableUpgradeable.sol";
import {UUPSUpgradeable} from "@openzeppelin/contracts-upgradeable/proxy/utils/UUPSUpgradeable.sol";
import {ERC1967Proxy} from "@openzeppelin/contracts/proxy/ERC1967/ERC1967Proxy.sol";

import {SpotOracle} from "./SpotOracle.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";

import {SafeERC20, IERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuardUpgradeable} from "@openzeppelin/contracts-upgradeable/utils/ReentrancyGuardUpgradeable.sol";

/// @notice Isolated market with capped deposits denominated in debt-token base units.
contract IsolatedMarket is OwnableUpgradeable, UUPSUpgradeable, ReentrancyGuardUpgradeable {
    using SafeERC20 for IERC20;
    enum Status { Active, WindDown, Archived }
    address public collateralToken;
    address public debtToken;
    Status public status;
    // Only the bound lending ledger can book debt. Amounts use token-native units.
    SpotOracle public priceOracle;
    bytes32 public oraclePool;
    address public ledger;
    uint16 public ltvBps;
    uint16 public liquidationBps;
    uint256 public debtCap;
    uint256 public totalDebt;
    mapping(address => uint256) public debt;
    uint256 private collateralUnit;
    uint256 private debtUnit;
    uint256 public depositCap;
    uint256 public totalDeposited;
    mapping(address => uint256) public deposited;
    // Interest uses a cumulative simple-interest index on outstanding principal.
    uint256 private constant SCALE = 1e27;
    uint256 public interestIndex;
    uint256 public lastAccrual;
    uint256 public supplierIndex;
    uint256 public collectedSupplierInterest;
    uint256 public protocolFees;
    mapping(address => uint256) public pledgedBalance;
    mapping(address => uint256) private loanIndex;
    mapping(address => uint256) private accruedScaled;
    mapping(address => uint256) private paidIndex;
    mapping(address => uint256) private rewardsScaled;
    uint16 public baseRateBps;
    uint16 public optimalUtilizationBps;
    uint16 public firstSlopeBps;
    uint16 public secondSlopeBps;
    uint16 public reserveFeeBps;
    uint16 public liquidationBonusBps;
    bool public pricingConfigured;

    event Pledged(address indexed borrower,uint256 amount);
    event Released(address indexed borrower,uint256 amount);
    event Borrowed(address indexed borrower,uint256 amount);
    event Repaid(address indexed borrower,address indexed payer,uint256 principal,uint256 interest);
    event Liquidated(address indexed borrower,address indexed liquidator,uint256 paid,uint256 seized);
    event IncomeClaimed(address indexed recipient,uint256 amount,bool protocol);

    function configurePricing(uint16 base,uint16 optimal,uint16 first,uint16 second,uint16 fee,uint16 bonus) external onlyOwner {
        if(totalDebt != 0 || optimal == 0 || optimal >= 10000 || fee > 10000 || bonus > 2000 ||
            uint256(base)+first+second > 10000) revert InvalidLimits();
        baseRateBps=base;
        optimalUtilizationBps=optimal;
        firstSlopeBps=first;
        secondSlopeBps=second;
        reserveFeeBps=fee;
        liquidationBonusBps=bonus;
        pricingConfigured=true;
    }

    function borrowRateBps() public view returns(uint256) {
        if(!pricingConfigured) return 0;
        uint256 u=totalDeposited==0 ? 0 : Math.min(10000,Math.mulDiv(totalDebt,10000,totalDeposited));
        uint256 optimal=optimalUtilizationBps;
        if(u<=optimal) return baseRateBps+Math.mulDiv(firstSlopeBps,u,optimal);
        return uint256(baseRateBps)+firstSlopeBps+Math.mulDiv(secondSlopeBps,u-optimal,10000-optimal);
    }

    function currentIndex() public view returns(uint256) {
        if(totalDebt==0) return interestIndex;
        return interestIndex+Math.mulDiv((block.timestamp-lastAccrual)*borrowRateBps(),SCALE,365 days * 10000);
    }

    function checkpoint() private {
        uint256 next=currentIndex();
        if(totalDeposited!=0 && totalDebt!=0) {
            uint256 grossPerUnit=Math.mulDiv(next-interestIndex,totalDebt,totalDeposited);
            supplierIndex+=Math.mulDiv(grossPerUnit,10000-reserveFeeBps,10000);
        }
        interestIndex=next;
        lastAccrual=block.timestamp;
    }

    function outstanding(address who) public view returns(uint256) {
        uint256 scaled=accruedScaled[who]+debt[who]*(currentIndex()-loanIndex[who]);
        return debt[who]+Math.ceilDiv(scaled,SCALE);
    }

    function syncLoan(address who) private {
        checkpoint();
        accruedScaled[who]+=debt[who]*(interestIndex-loanIndex[who]);
        loanIndex[who]=interestIndex;
    }

    function syncSupplier(address who) private {
        rewardsScaled[who]+=deposited[who]*(supplierIndex-paidIndex[who]);
        paidIndex[who]=supplierIndex;
    }

    function claimable(address who) public view returns(uint256) {
        return (rewardsScaled[who]+deposited[who]*(supplierIndex-paidIndex[who]))/SCALE;
    }

    function claimInterest() external nonReentrant {
        checkpoint();
        syncSupplier(msg.sender);
        uint256 amount=Math.min(rewardsScaled[msg.sender]/SCALE,collectedSupplierInterest);
        collectedSupplierInterest-=amount;
        rewardsScaled[msg.sender]-=amount*SCALE;
        pay(debtToken,msg.sender,amount);
        emit IncomeClaimed(msg.sender,amount,false);
    }

    function routeProtocolFees(address receiver,uint256 amount) external nonReentrant {
        if(msg.sender!=owner() && (msg.sender!=feeRouter || receiver!=feeRouter || amount>routableFees)) revert InvalidLimits();
        if(receiver.code.length==0 || amount==0 || amount>protocolFees) revert InvalidLimits();
        routableFees-=Math.min(amount,routableFees);
        protocolFees-=amount;
        if(debtToken==NATIVE)pay(debtToken,receiver,amount);
        else {
            IERC20 token=IERC20(debtToken);
            uint256 before_=token.balanceOf(address(this));
            token.forceApprove(receiver,amount);
            (bool ok,)=receiver.call(abi.encodeWithSignature("collectKntq(uint256)",amount));
            token.forceApprove(receiver,0);
            if(!ok || before_-token.balanceOf(address(this))!=amount) revert InvalidLimits();
        }
        emit IncomeClaimed(receiver,amount,true);
    }

    function claimProtocolFees(address recipient) external onlyOwner nonReentrant {
        if(recipient==address(0)) revert InvalidLimits();
        uint256 amount=protocolFees;
        protocolFees=0;
        routableFees=0;
        pay(debtToken,recipient,amount);
        emit IncomeClaimed(recipient,amount,true);
    }

    function availablePrincipal() public view returns(uint256) {
        // Prevent a run that would concentrate the shortfall on the last supplier.
        return deficit==0 ? totalDeposited-totalDebt : 0;
    }

    uint256 public deficit;
    mapping(address => uint256) public writtenOff;
    uint256 public lossReserve;
    uint256 public interestDeficit;
    address public feeRouter;
    uint16 public lendingFeeBps;
    uint256 public routableFees;
    address public listingFactory;
    function setListingFactory(address next) external onlyOwner { listingFactory = next; }
    function setRankingStatus(bool active) external {
        if (msg.sender != listingFactory || status == Status.Archived) revert InvalidTransition();
        status = active ? Status.Active : Status.WindDown;
        emit StatusChanged(status);
    }
    event FeeRoute(address receiver,uint16 bps);
    function setFeeRoute(address receiver,uint16 bps) external onlyOwner {
        require(bps<=10000 && (bps==0 || receiver.code.length>0));
        feeRouter=bps==0?address(0):receiver;
        lendingFeeBps=bps;
        emit FeeRoute(feeRouter,bps);
    }
    event ReserveFunded(address indexed payer,uint256 amount);
    event ReserveUsed(uint256 amount);
    event Shortfall(address indexed borrower,uint256 principal,uint256 unpaidInterest,uint256 feesUsed);
    event Recapitalized(address indexed payer,uint256 amount);

    function coverDeficit(uint256 amount) external payable nonReentrant {
        if(amount==0 || amount>deficit) revert InvalidLimits();
        pullExact(debtToken,amount);
        absorb(amount);
        emit Recapitalized(msg.sender,amount);
    }

    // Irrevocable contribution, separate from supplier principal.
    function fundLossReserve(uint256 amount) external payable nonReentrant {
        if(amount==0 || deficit!=0) revert InvalidLimits();
        pullExact(debtToken,amount);
        lossReserve+=amount;
        emit ReserveFunded(msg.sender,amount);
    }

    function absorb(uint256 amount) private {
        deficit-=amount;
        if(interestDeficit>deficit){
            collectedSupplierInterest+=interestDeficit-deficit;
            interestDeficit=deficit;
        }
    }

    function recordLoss(address who) private {
        uint256 loss=debt[who];
        uint256 unpaid=Math.ceilDiv(accruedScaled[who],SCALE);
        uint256 supplierDue=unpaid-Math.mulDiv(unpaid,reserveFeeBps,10000);
        interestDeficit+=supplierDue;
        deficit+=loss+supplierDue;
        uint256 covered=Math.min(protocolFees,deficit);
        protocolFees-=covered;
        routableFees=Math.min(routableFees,protocolFees);
        absorb(covered);
        uint256 drawn=Math.min(lossReserve,deficit);
        lossReserve-=drawn;
        absorb(drawn);
        if(drawn!=0)emit ReserveUsed(drawn);
        totalDebt-=loss;
        writtenOff[who]+=loss;
        delete debt[who];
        delete accruedScaled[who];
        emit Shortfall(who,loss,unpaid,covered);
    }

    address public constant NATIVE = 0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE;
    function pay(address token,address to,uint256 amount) private {
        if(token!=NATIVE) IERC20(token).safeTransfer(to,amount);
        else {
            (bool ok,)=payable(to).call{value:amount}("");
            if(!ok) revert InvalidLimits();
        }
    }
    function pullExact(address asset,uint256 amount) private {
        if(asset==NATIVE){
            if(msg.value!=amount) revert InvalidLimits();
            return;
        }
        if(msg.value!=0) revert InvalidLimits();
        IERC20 token=IERC20(asset);
        uint256 beforeBalance=token.balanceOf(address(this));
        token.safeTransferFrom(msg.sender,address(this),amount);
        if(token.balanceOf(address(this))-beforeBalance!=amount) revert InvalidLimits();
    }

    function pledge(uint256 amount) external payable nonReentrant {
        if(amount==0 || ledger!=address(this)) revert InvalidLimits();
        pullExact(collateralToken,amount);
        pledgedBalance[msg.sender]+=amount;
        emit Pledged(msg.sender,amount);
    }

    function collateralValue(uint256 amount) private view returns(uint256) {
        uint256 price=priceOracle.borrowingPrice(oraclePool,collateralToken,debtToken,collateralUnit,debtUnit);
        return Math.mulDiv(Math.mulDiv(amount,price,collateralUnit),debtUnit,1e18);
    }

    function release(uint256 amount) external nonReentrant {
        if(amount==0 || amount>pledgedBalance[msg.sender]) revert InvalidLimits();
        uint256 left=pledgedBalance[msg.sender]-amount;
        uint256 owed=outstanding(msg.sender);
        if(owed!=0 && Math.mulDiv(collateralValue(left),ltvBps,10000)<owed) revert LimitExceeded();
        pledgedBalance[msg.sender]=left;
        pay(collateralToken,msg.sender,amount);
        emit Released(msg.sender,amount);
    }

    function borrow(uint256 amount) external nonReentrant {
        if(ledger!=address(this) || !pricingConfigured || amount==0 ||
           amount>borrowLimit(msg.sender,pledgedBalance[msg.sender],availablePrincipal())) revert LimitExceeded();
        syncLoan(msg.sender);
        debt[msg.sender]+=amount;
        totalDebt+=amount;
        pay(debtToken,msg.sender,amount);
        emit Borrowed(msg.sender,amount);
    }

    function settle(address who,uint256 amount) private {
        syncLoan(who);
        uint256 interest=Math.min(amount,Math.ceilDiv(accruedScaled[who],SCALE));
        uint256 principal=amount-interest;
        accruedScaled[who]-=Math.min(accruedScaled[who],interest*SCALE);
        debt[who]-=principal;
        totalDebt-=principal;
        uint256 fee=Math.mulDiv(interest,reserveFeeBps,10000);
        protocolFees+=fee;
        uint256 recovery=Math.min(deficit,protocolFees);
        absorb(recovery);
        protocolFees-=recovery;
        routableFees+=Math.mulDiv(fee-Math.min(fee,recovery),lendingFeeBps,10000);
        collectedSupplierInterest+=interest-fee;
        if(debtToken==NATIVE){
            if(msg.value<amount)revert InvalidLimits();
            if(msg.value>amount)pay(NATIVE,msg.sender,msg.value-amount);
        }else pullExact(debtToken,amount);
        emit Repaid(who,msg.sender,principal,interest);
    }

    function repay(address who,uint256 maximum) external payable nonReentrant {
        uint256 amount=Math.min(maximum,outstanding(who));
        if(amount==0) revert InvalidLimits();
        settle(who,amount);
    }

    function liquidate(address who,uint256 maximum,uint256 minCollateral) external payable nonReentrant {
        uint256 pledged=pledgedBalance[who];
        uint256 value=Math.mulDiv(Math.mulDiv(pledged,priceOracle.liquidationPrice(oraclePool,collateralToken,debtToken),collateralUnit),debtUnit,1e18);
        uint256 owed=outstanding(who);
        if(Math.mulDiv(value,liquidationBps,10000)>=owed) revert InvalidLimits();
        uint256 cover=Math.mulDiv(value,10000,10000+liquidationBonusBps);
        uint256 amount=Math.min(maximum,Math.min(owed,cover));
        if(amount==0) revert InvalidLimits();
        uint256 purchaseValue=Math.mulDiv(amount,10000+uint256(liquidationBonusBps),10000);
        uint256 seized=amount==cover && cover<owed ? pledged : Math.mulDiv(pledged,purchaseValue,value);
        if(seized==0 || seized<minCollateral) revert LimitExceeded();
        settle(who,amount);
        pledgedBalance[who]-=seized;
        if(seized==pledged && amount<owed) recordLoss(who);
        pay(collateralToken,msg.sender,seized);
        emit Liquidated(who,msg.sender,amount,seized);
    }
    event DebtCapChanged(uint256 cap);
    function setDebtCap(uint256 cap) external onlyOwner {
        debtCap = cap;
        emit DebtCapChanged(cap);
    }

    event DepositCapChanged(uint256 cap);
    event Deposited(address indexed supplier, uint256 amount);
    event Withdrawn(address indexed supplier, uint256 amount);

    function setDepositCap(uint256 cap) external onlyOwner {
        depositCap = cap;
        emit DepositCapChanged(cap);
    }

    function remainingDepositCapacity() public view returns (uint256) {
        if(deficit!=0)return 0;
        return status == Status.Active && depositCap > totalDeposited ? depositCap - totalDeposited : 0;
    }

    function deposit(uint256 amount) external payable nonReentrant {
        if (amount == 0 || amount > remainingDepositCapacity()) revert LimitExceeded();
        pullExact(debtToken,amount);
        checkpoint();
        syncSupplier(msg.sender);
        totalDeposited += amount;
        deposited[msg.sender] += amount;
        emit Deposited(msg.sender,amount);
    }

    function withdraw(uint256 amount) external nonReentrant {
        if (amount == 0 || amount > deposited[msg.sender]) revert InvalidLimits();
        if(amount>availablePrincipal()) revert LimitExceeded();
        checkpoint();
        syncSupplier(msg.sender);
        deposited[msg.sender] -= amount;
        totalDeposited -= amount;
        pay(debtToken,msg.sender,amount);
        emit Withdrawn(msg.sender,amount);
    }
    error InvalidLimits();
    error LimitExceeded();
    event RiskConfigured(address ledger, address oracle, bytes32 pool, uint16 ltv, uint16 threshold, uint256 cap);

    function configureLimits(address lendingLedger, SpotOracle oracle, bytes32 pool, uint16 ltv, uint16 threshold, uint256 cap) external onlyOwner {
        if (totalDebt != 0 || lendingLedger != address(this) || address(oracle).code.length == 0 ||
            pool == 0 || ltv == 0 || ltv >= threshold || threshold > 10000) revert InvalidLimits();
        uint8 c = collateralToken==NATIVE?18:IERC20Metadata(collateralToken).decimals();
        uint8 d = debtToken==NATIVE?18:IERC20Metadata(debtToken).decimals();
        if (c > 36 || d > 36) revert InvalidLimits();
        collateralUnit = 10 ** uint256(c);
        debtUnit = 10 ** uint256(d);
        ledger = lendingLedger;
        priceOracle = oracle;
        oraclePool = pool;
        ltvBps = ltv;
        liquidationBps = threshold;
        debtCap = cap;
        emit RiskConfigured(lendingLedger,address(oracle),pool,ltv,threshold,cap);
    }

    function borrowLimit(address borrower, uint256 pledged, uint256 availableCash) public view returns (uint256) {
        if (deficit!=0 || status != Status.Active || ledger == address(0) || availableCash == 0 || debtCap <= totalDebt) return 0;
        uint256 price = priceOracle.borrowingPrice(oraclePool,collateralToken,debtToken,collateralUnit,debtUnit);
        uint256 valueWad = Math.mulDiv(pledged,price,collateralUnit);
        uint256 allowed = Math.mulDiv(Math.mulDiv(valueWad,ltvBps,10000),debtUnit,1e18);
        uint256 owed = outstanding(borrower); uint256 remaining = allowed > owed ? allowed - owed : 0;
        return Math.min(remaining,Math.min(availableCash,debtCap-totalDebt));
    }

    /// Health factor scaled by 1e18. A value below 1e18 marks an undercollateralized loan.
    function healthFactor(address borrower,uint256 pledged) external view returns (uint256) {
        if (debt[borrower] == 0) return type(uint256).max;
        uint256 price = priceOracle.liquidationPrice(oraclePool,collateralToken,debtToken);
        uint256 valueWad = Math.mulDiv(pledged,price,collateralUnit);
        uint256 thresholdWad = Math.mulDiv(valueWad,liquidationBps,10000);
        return Math.mulDiv(thresholdWad,debtUnit,outstanding(borrower));
    }

    error InvalidPair();
    error InvalidTransition();
    event StatusChanged(Status indexed status);

    constructor() { _disableInitializers(); }

    function initialize(address admin, address collateral, address borrowedToken) external initializer {
        if (collateral == borrowedToken || (collateral!=NATIVE && collateral.code.length == 0) || (borrowedToken!=NATIVE && borrowedToken.code.length == 0)) revert InvalidPair();
        __Ownable_init(admin);
        __ReentrancyGuard_init();
        collateralToken = collateral;
        debtToken = borrowedToken;
    }

    function setStatus(Status next) external onlyOwner {
        if (uint256(next) != uint256(status) + 1) revert InvalidTransition();
        status = next;
        emit StatusChanged(next);
    }

    function _authorizeUpgrade(address) internal override onlyOwner {}
}

contract MarketFactory is OwnableUpgradeable, UUPSUpgradeable {
    address public marketImplementation;
    mapping(address collateral => mapping(address debt => address market)) public markets;
    address public listingWorker;
    mapping(address => mapping(address => bool)) public listingApproved;
    mapping(address => bool) public rankingWindDown;
    SpotOracle public listingOracle;
    address public listingKntq;
    mapping(address=>mapping(address=>bytes32)) public listingFeed;
    struct LaunchCaps { uint256 deposit; uint256 debt; }
    mapping(address=>LaunchCaps) public launchCaps;
    event LaunchCapsSet(address indexed asset,uint256 depositCap,uint256 debtCap);
    function setLaunchCaps(address asset,uint256 deposits,uint256 borrows) external onlyOwner {
        if(asset!=listingKntq && asset!=0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE) revert ListingUnauthorized();
        _setLaunchCaps(asset,deposits,borrows);
    }
    function _setLaunchCaps(address asset,uint256 deposits,uint256 borrows) private {
        launchCaps[asset]=LaunchCaps(deposits,borrows);
        emit LaunchCapsSet(asset,deposits,borrows);
    }
    function configureLaunchDefaults(SpotOracle oracle,address kntq,address[] calldata collaterals,address[] calldata assets,bytes32[] calldata feeds) external onlyOwner {
        if(address(oracle).code.length==0 || kntq.code.length==0 || IERC20Metadata(kntq).decimals()!=18 ||
            collaterals.length!=assets.length || assets.length!=feeds.length) revert ListingUnauthorized();
        if(address(listingOracle)==address(0)){
            _setLaunchCaps(kntq,100000 ether,500 ether);
            _setLaunchCaps(0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE,10000 ether,20 ether);
        } else if(kntq!=listingKntq) revert ListingUnauthorized();
        listingOracle=oracle;
        listingKntq=kntq;
        for(uint256 i=0;i<assets.length;i++){
            if(!listingApproved[collaterals[i]][assets[i]] || feeds[i]==bytes32(0) ||
               (assets[i]!=kntq && assets[i]!=0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE)) revert ListingUnauthorized();
            listingFeed[collaterals[i]][assets[i]]=feeds[i];
        }
    }
    error ListingUnauthorized();
    error DuplicateMarket();
    event ListingWorkerSet(address worker, address implementation);
    event ListingApproved(address collateral,address asset,bool approved);
    function setListingWorker(address worker,address implementation) external onlyOwner {
        if (implementation.code.length == 0) revert ListingUnauthorized();
        listingWorker = worker;
        marketImplementation = implementation;
        emit ListingWorkerSet(worker,implementation);
    }
    function approveListing(address collateral,address asset,bool approved) external onlyOwner {
        listingApproved[collateral][asset]=approved;
        emit ListingApproved(collateral,asset,approved);
    }
    function applyRanking(address collateral,address asset,bool listed) external returns (address market) {
        if (msg.sender!=listingWorker || !listingApproved[collateral][asset]) revert ListingUnauthorized();
        market=markets[collateral][asset];
        if (market==address(0)) {
            if (!listed) revert ListingUnauthorized();
            // Initialize under the factory only long enough to bind its limited status role.
            market=_create(collateral,asset,address(this));
            IsolatedMarket pool=IsolatedMarket(payable(market));
            LaunchCaps memory caps=launchCaps[asset];
            pool.configureLimits(market,listingOracle,listingFeed[collateral][asset],2500,5000,caps.debt);
            pool.configurePricing(250,8000,800,3200,1000,500);
            pool.setDepositCap(caps.deposit);
            pool.setListingFactory(address(this));
            IsolatedMarket(payable(market)).transferOwnership(owner());
        } else {
            IsolatedMarket pool=IsolatedMarket(payable(market));
            if(listed) {
                if(!rankingWindDown[market] || pool.status()!=IsolatedMarket.Status.WindDown) revert ListingUnauthorized();
            } else if(pool.status()!=IsolatedMarket.Status.Active) revert ListingUnauthorized();
            rankingWindDown[market]=!listed;
            pool.setRankingStatus(listed);
        }
    }
    event MarketCreated(address indexed collateral, address indexed debt, address market);

    constructor() { _disableInitializers(); }

    function initialize(address admin) external initializer {
        __Ownable_init(admin);
        marketImplementation = address(new IsolatedMarket());
    }

    function createMarket(address collateral, address debt) external onlyOwner returns (address market) {
        return _create(collateral,debt,owner());
    }
    function _create(address collateral,address debt,address admin) private returns(address market){
        if (markets[collateral][debt] != address(0)) revert DuplicateMarket();
        market = address(new ERC1967Proxy(marketImplementation,
            abi.encodeCall(IsolatedMarket.initialize, (admin, collateral, debt))));
        markets[collateral][debt] = market;
        emit MarketCreated(collateral, debt, market);
    }

    function _authorizeUpgrade(address) internal override onlyOwner {}
}

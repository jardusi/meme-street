 // SPDX-License-Identifier: MIT
pragma solidity 0.8.30;
import {Ownable2StepUpgradeable} from "@openzeppelin/contracts-upgradeable/access/Ownable2StepUpgradeable.sol";
import {UUPSUpgradeable} from "@openzeppelin/contracts-upgradeable/proxy/utils/UUPSUpgradeable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {SafeERC20,IERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {IV4Sale} from "./LiquidationSale.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";

interface IReserve {
    function routeProtocolFees(address receiver,uint256 amount) external;
    function collateralToken() external view returns(address);
    function debtToken() external view returns(address);
    function deposited(address) external view returns(uint256);
    function deposit(uint256) external payable;
    function withdraw(uint256) external;
    function claimInterest() external;
}
interface IRegistry {
    function markets(address,address) external view returns(address);
}

/// Receives fees allocated to lending. Conversion uses a single pinned V4 pool.
contract FeeReceiver is Ownable2StepUpgradeable,UUPSUpgradeable,ReentrancyGuard {
    using SafeERC20 for IERC20;
    address public constant HYPE=0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE;
    address public kntq;
    IRegistry public factory;
    enum Source { None, Token, Platform }
    mapping(address=>Source) public sources;
    mapping(Source=>mapping(address=>uint256)) public available;
    mapping(address=>uint256) public limit;
    mapping(address=>mapping(Source=>uint256)) public principal;
    address private returningPool;
    address public keeper;
    address public hypePool;
    address public kntqPool;
    uint16 public swapBps;
    uint256 public rateFloor;
    uint128 public maxBatch;
    uint256 private swapping;
    mapping(Source=>mapping(address=>uint256)) public pending;
    address public constant MANAGER=address(bytes20(hex"e2e105d3f7209a9da11f83ccf3e7398a753823f1"));
    bytes32 public constant PAIR=0xf9b8a9101438145d62c9f03156b203c6c573931167e2d36f9061a32575706c8a;
    event Automation(address keeper,address hypePool,address kntqPool,uint16 swapBps,uint256 rateFloor,uint128 maxBatch);
    event Converted(Source indexed source,uint256 hype,uint256 kntqOut);

    function key() private view returns(IV4Sale.Key memory){
        return IV4Sale.Key(address(0),kntq,3000,60,address(0));
    }
    function configureAutomation(address worker,address h,address k,uint16 bps,uint256 floor,uint128 batch) external onlyOwner {
        if(worker!=address(0)){
            require(assetOf(h)==HYPE && assetOf(k)==kntq && bps==5000);
            require(floor>0 && batch>0 && batch<=uint128(type(int128).max));
            require(MANAGER.code.length>0 && keccak256(abi.encode(key()))==PAIR);
        }
        keeper=worker;hypePool=h;kntqPool=k;swapBps=bps;rateFloor=floor;maxBatch=batch;
        emit Automation(worker,h,k,bps,floor,batch);
    }
    function pullFees(address pool,uint256 amount) external {
        require(msg.sender==keeper && (pool==hypePool||pool==kntqPool) && sources[pool]==Source.Platform);
        IReserve(pool).routeProtocolFees(address(this),amount);
    }
    function distribute(Source source,address asset,uint256 amount,uint256 minimum,uint256 deadline) external nonReentrant {
        require(msg.sender==keeper && block.timestamp<=deadline && amount>0);
        pending[source][asset]-=amount;
        bool forward=asset==HYPE;
        require(forward || asset==kntq);
        uint256 floor=forward?rateFloor:reverseRateFloor;
        require(amount<=(forward?maxBatch:maxKntqBatch) && floor>0);
        uint256 input=amount/2;
        require(input>0 && minimum>0);
        address output=forward?kntq:HYPE;
        available[source][asset]-=input;
        uint256 before_=balance(output);
        swapping=input;
        IV4Sale(MANAGER).unlock(abi.encode(forward));
        uint256 out=balance(output)-before_;
        require(swapping==0 && out>=minimum && out>=Math.mulDiv(input,floor,1e18,Math.Rounding.Ceil),"swap below floor");
        available[source][output]+=out;
        if(forward)emit Converted(source,input,out);
        else emit KntqConverted(source,input,out);
        depositTo(kntqPool,source,forward?out:amount-input);
        depositTo(hypePool,source,forward?amount-input:out);
    }
    function unlockCallback(bytes calldata data) external returns(bytes memory){
        uint256 n=swapping;
        require(msg.sender==MANAGER && n>0);
        swapping=0;
        bool forward=abi.decode(data,(bool));
        IV4Sale dex=IV4Sale(MANAGER);
        int256 delta=dex.swap(key(),IV4Sale.Params(forward,-int256(n),forward?4295128740:1461446703485210103287273052203988822378723970341),"");
        int128 spent=forward?int128(delta>>128):int128(delta);
        int128 received=forward?int128(delta):int128(delta>>128);
        require(spent==-int256(n) && received>0);
        dex.sync(forward?address(0):kntq);
        if(!forward)IERC20(kntq).safeTransfer(MANAGER,n);
        require(dex.settle{value:forward?n:0}()==n);
        receivingSwapHype=!forward;
        dex.take(forward?kntq:address(0),address(this),uint128(received));
        receivingSwapHype=false;
        return "";
    }
    event SourceChanged(address indexed payer,Source source);
    event LimitChanged(address indexed pool,uint256 cap);
    event Collected(address indexed payer,Source indexed source,address indexed asset,uint256 amount);
    event PoolTopup(address indexed pool,Source indexed source,address indexed asset,uint256 amount);
    event Returned(address indexed pool,Source indexed source,address indexed asset,uint256 amount,bool interest);
    // Appended for proxy storage compatibility. Pre-upgrade pool balances retain their allocation.
    address public treasury;
    mapping(address=>uint256) public treasuryOwed;
    mapping(Source=>mapping(address=>bool)) private oddReceipt;
    uint256 public reverseRateFloor;
    uint128 public maxKntqBatch;
    bool private receivingSwapHype;
    event KntqConverted(Source indexed source,uint256 kntqIn,uint256 hypeOut);
    function configureKntqSwap(uint256 floor,uint128 batch) external onlyOwner {
        require(floor>0 && batch>1);
        reverseRateFloor=floor;
        maxKntqBatch=batch;
    }
    event FeeAllocated(Source indexed source,address indexed asset,uint256 treasuryShare,uint256 poolShare);
    event TreasuryChanged(address indexed destination);
    event TreasuryPaid(address indexed destination,address indexed asset,uint256 amount);

    function setTreasury(address destination) external onlyOwner {
        require(destination!=address(this));
        treasury=destination;
        emit TreasuryChanged(destination);
    }
    function payTreasury(address asset) external nonReentrant {
        address destination=treasury;
        uint256 amount=treasuryOwed[asset];
        require(destination!=address(0) && amount>0 && (asset==HYPE || asset==kntq));
        treasuryOwed[asset]=0;
        if(asset==HYPE){
            (bool ok,)=payable(destination).call{value:amount}("");
            require(ok);
        }else IERC20(asset).safeTransfer(destination,amount);
        emit TreasuryPaid(destination,asset,amount);
    }
    event RecoveredPaid(Source indexed source,address indexed asset,address indexed destination,uint256 amount);

    // recover() increases available alone. Fresh pool allocations increase both
    // counters, so reserving pending protects every undistributed fee.
    function withdrawRecovered(Source source,address asset,uint256 amount) external onlyOwner nonReentrant {
        address destination=treasury;
        require(destination!=address(0) && amount>0 && (asset==HYPE || asset==kntq));
        uint256 funds=available[source][asset];
        require(amount<=funds && funds-amount>=pending[source][asset],"exceeds recovered funds");
        available[source][asset]=funds-amount;
        if(asset==HYPE){
            (bool ok,)=payable(destination).call{value:amount}("");
            require(ok);
        }else IERC20(asset).safeTransfer(destination,amount);
        emit RecoveredPaid(source,asset,destination,amount);
    }
    function allocate(Source source,address asset,uint256 amount) private {
        uint256 treasuryShare=amount/2;
        if(amount%2!=0){
            if(oddReceipt[source][asset])treasuryShare++;
            oddReceipt[source][asset]=!oddReceipt[source][asset];
        }
        uint256 poolShare=amount-treasuryShare;
        treasuryOwed[asset]+=treasuryShare;
        available[source][asset]+=poolShare;
        pending[source][asset]+=poolShare;
        emit FeeAllocated(source,asset,treasuryShare,poolShare);
    }
    constructor(){_disableInitializers();}
    function initialize(address admin,address registry,address token) external initializer {
        require(registry.code.length>0 && token.code.length>0 && token!=HYPE);
        __Ownable_init(admin);__Ownable2Step_init();
        factory=IRegistry(registry);kntq=token;
    }
    function _authorizeUpgrade(address) internal override onlyOwner {}
    function setSource(address payer,Source source) external onlyOwner {
        require(payer!=address(0));sources[payer]=source;emit SourceChanged(payer,source);
    }
    function assetOf(address pool) private view returns(address asset){
        asset=IReserve(pool).debtToken();
        require((asset==HYPE||asset==kntq)&&factory.markets(IReserve(pool).collateralToken(),asset)==pool);
    }
    function setLimit(address pool,uint256 cap) external onlyOwner {
        assetOf(pool);limit[pool]=cap;emit LimitChanged(pool,cap);
    }
    function credit(address asset,uint256 amount) private {
        Source source=sources[msg.sender];
        if(source==Source.None && asset==HYPE)source=Source.Token;
        require(source!=Source.None && amount>0);
        allocate(source,asset,amount);
        emit Collected(msg.sender,source,asset,amount);
    }
    receive() external payable {
        if(msg.sender==MANAGER && receivingSwapHype)return;
        if(msg.sender!=returningPool)credit(HYPE,msg.value);
    }
    function collectKntq(uint256 amount) external nonReentrant {
        IERC20 token=IERC20(kntq);
        uint256 before_=token.balanceOf(address(this));
        token.safeTransferFrom(msg.sender,address(this),amount);
        require(token.balanceOf(address(this))-before_==amount);
        credit(kntq,amount);
    }
    function topUp(address pool,Source source,uint256 amount) external onlyOwner nonReentrant {
        address asset=assetOf(pool);
        pending[source][asset]-=Math.min(amount,pending[source][asset]);
        depositTo(pool,source,amount);
    }
    function depositTo(address pool,Source source,uint256 amount) private {
        address asset=assetOf(pool);
        uint256 expected=IReserve(pool).deposited(address(this))+amount;
        require(amount>0 && expected<=limit[pool]);
        available[source][asset]-=amount;
        principal[pool][source]+=amount;
        if(asset==kntq)IERC20(asset).forceApprove(pool,amount);
        IReserve(pool).deposit{value:asset==HYPE?amount:0}(amount);
        if(asset==kntq)IERC20(asset).forceApprove(pool,0);
        require(IReserve(pool).deposited(address(this))==expected);
        emit PoolTopup(pool,source,asset,amount);
    }
    function balance(address asset) private view returns(uint256){
        return asset==HYPE?address(this).balance:IERC20(asset).balanceOf(address(this));
    }
    function recover(address pool,Source source,uint256 amount) external onlyOwner nonReentrant {
        address asset=assetOf(pool);
        require(amount>0);
        principal[pool][source]-=amount;
        uint256 before_=balance(asset);
        returningPool=pool;IReserve(pool).withdraw(amount);returningPool=address(0);
        require(balance(asset)-before_==amount);
        available[source][asset]+=amount;
        emit Returned(pool,source,asset,amount,false);
    }
    function harvest(address pool) external onlyOwner nonReentrant {
        address asset=assetOf(pool);
        uint256 before_=balance(asset);
        returningPool=pool;IReserve(pool).claimInterest();returningPool=address(0);
        uint256 amount=balance(asset)-before_;
        allocate(Source.Platform,asset,amount);
        emit Returned(pool,Source.Platform,asset,amount,true);
    }
}

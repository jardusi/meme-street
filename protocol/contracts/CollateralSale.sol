// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;
import {IV4Sale} from "./LiquidationSale.sol";
import {IsolatedMarket} from "./MarketFactory.sol";
import {IERC20,SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

// The manager enforces zero net currency deltas before unlock returns.
// No operator capital, borrower approval, or permanent token allowance is needed.
contract CollateralSale {
    using SafeERC20 for IERC20;
    IsolatedMarket public immutable market;
    IV4Sale public immutable manager;
    address public immutable operator;
    IERC20 public immutable collateral;
    address public immutable output;
    IV4Sale.Key private key;
    uint8 private phase;
    event Sold(address indexed borrower,uint256 repaid,uint256 sold,uint256 returned);
    constructor(IsolatedMarket m,IV4Sale dex,address worker,IV4Sale.Key memory k){
        address c=m.collateralToken();
        address d=m.debtToken()==m.NATIVE()?address(0):m.debtToken();
        require(worker!=address(0)&&address(dex).code.length>0&&c.code.length>0);
        require(k.currency0==(c<d?c:d)&&k.currency1==(c<d?d:c));
        require(keccak256(abi.encode(k))==m.oraclePool());
        market=m;manager=dex;operator=worker;collateral=IERC20(c);output=d;key=k;
    }
    receive() external payable {require(msg.sender==address(manager)||msg.sender==address(market));}
    function cash() private view returns(uint256){
        return output==address(0)?address(this).balance:IERC20(output).balanceOf(address(this));
    }
    function execute(address borrower,uint256 maximum,uint256 deadline) external {
        require(msg.sender==operator&&phase==0&&block.timestamp<=deadline&&maximum>0);
        phase=1;
        manager.unlock(abi.encode(borrower,maximum));
        require(phase==3);
        phase=0;
    }
    function unlockCallback(bytes calldata data) external returns(bytes memory){
        require(msg.sender==address(manager)&&phase==1);
        phase=2;
        (address who,uint256 maximum)=abi.decode(data,(address,uint256));
        uint256 amount=market.outstanding(who);
        if(amount>maximum)amount=maximum;
        require(amount>0&&amount<=uint256(uint128(type(int128).max)));
        uint256 held=collateral.balanceOf(address(this));
        uint256 initial=cash();
        // Validate liquidation against the original market price before swapping.
        manager.take(output,address(this),amount);
        require(cash()==initial+amount);
        if(output==address(0))market.liquidate{value:amount}(who,amount,1);
        else {
            IERC20(output).forceApprove(address(market),amount);
            market.liquidate(who,amount,1);
            IERC20(output).forceApprove(address(market),0);
        }
        uint256 unused=cash()-initial;
        if(unused>0){
            manager.sync(output);
            if(output!=address(0))IERC20(output).safeTransfer(address(manager),unused);
            require(manager.settle{value:output==address(0)?unused:0}()==unused);
        }
        uint256 paid=amount-unused;
        uint256 seized=collateral.balanceOf(address(this))-held;
        uint256 sold=sell(paid,seized);
        if(seized>sold)collateral.safeTransfer(who,seized-sold);
        require(collateral.balanceOf(address(this))==held&&cash()==initial);
        emit Sold(who,paid,sold,seized-sold);
        phase=3;
        return "";
    }
    function sell(uint256 paid,uint256 seized) private returns(uint256 sold){
        bool forward=key.currency0==address(collateral);
        uint160 limit=forward?4295128740:1461446703485210103287273052203988822378723970341;
        int256 delta=manager.swap(key,IV4Sale.Params(forward,int256(paid),limit),"");
        int128 a=int128(delta>>128);
        int128 b=int128(delta);
        require(int256(forward?b:a)==int256(paid));
        sold=uint256(-int256(forward?a:b));
        require(sold>0&&sold<=seized,"sale exceeds collateral allowance");
        manager.sync(address(collateral));
        collateral.safeTransfer(address(manager),sold);
        require(manager.settle()==sold);
    }
}

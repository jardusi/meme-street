// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;
import {IsolatedMarket} from "./MarketFactory.sol";
import {IERC20, SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

interface IV4Sale {
    struct Key { address currency0; address currency1; uint24 fee; int24 tickSpacing; address hooks; }
    struct Params { bool zeroForOne; int256 amountSpecified; uint160 sqrtPriceLimitX96; }
    function unlock(bytes calldata) external returns(bytes memory);
    function swap(Key calldata,Params calldata,bytes calldata) external returns(int256);
    function sync(address) external;
    function settle() external payable returns(uint256);
    function take(address,address,uint256) external;
}

// Immutable single-market executor. Only the operator can spend its allowance.
contract LiquidationSale {
    using SafeERC20 for IERC20;
    IsolatedMarket public immutable market;
    IV4Sale public immutable manager;
    address public immutable operator;
    IERC20 public immutable collateral;
    address public immutable output;
    IV4Sale.Key private key;
    uint256 private selling;
    bool private busy;
    bool public retired;
    event Retired();

    function retire() external {
        require(msg.sender==operator && !busy && !retired);
        retired=true;
        emit Retired();
    }
    event Sold(address indexed borrower,uint256 collateralSold,uint256 proceeds,uint256 surplus);

    constructor(IsolatedMarket m, IV4Sale dex, address trader, IV4Sale.Key memory k){
        market=m; manager=dex; operator=trader;
        address c=m.collateralToken();
        address d=m.debtToken()==m.NATIVE()?address(0):m.debtToken();
        require(c.code.length>0 && address(dex).code.length>0 && trader!=address(0));
        require(k.currency0==(c<d?c:d) && k.currency1==(c<d?d:c));
        require(keccak256(abi.encode(k))==m.oraclePool());
        collateral=IERC20(c); output=d; key=k;
    }
    receive() external payable {}
    function cash() private view returns(uint256){
        return output==address(0)?address(this).balance:IERC20(output).balanceOf(address(this));
    }
    function execute(address who,uint256 maximum,uint256 floor,uint256 profit,uint256 deadline) external payable {
        require(!retired,"executor retired");
        require(msg.sender==operator && !busy && block.timestamp<=deadline && profit>0);
        busy=true;
        require(msg.value==(output==address(0)?maximum:0));
        uint256 initial=cash()-msg.value;
        uint256 held=collateral.balanceOf(address(this));
        if(output!=address(0)){
            IERC20(output).safeTransferFrom(operator,address(this),maximum);
            IERC20(output).forceApprove(address(market),maximum);
        }
        market.liquidate{value:msg.value}(who,maximum,floor);
        if(output!=address(0))IERC20(output).forceApprove(address(market),0);
        uint256 size=collateral.balanceOf(address(this))-held;
        require(size>0 && size<=uint256(uint128(type(int128).max)));
        uint256 beforeSale=cash();
        selling=size;
        manager.unlock("");
        require(selling==0 && collateral.balanceOf(address(this))==held);
        uint256 returned=cash()-initial;
        require(returned>=maximum+profit,"sale below minimum");
        emit Sold(who,size,cash()-beforeSale,returned-maximum);
        if(output==address(0)){
            (bool ok,)=operator.call{value:returned}(""); require(ok);
        }else IERC20(output).safeTransfer(operator,returned);
        busy=false;
    }
    function unlockCallback(bytes calldata) external returns(bytes memory){
        uint256 size=selling;
        require(msg.sender==address(manager)&&size!=0);
        selling=0;
        bool forward=key.currency0==address(collateral);
        uint160 limit=forward?4295128740:1461446703485210103287273052203988822378723970341;
        int256 delta=manager.swap(key,IV4Sale.Params(forward,-int256(size),limit),"");
        int128 a=int128(delta>>128);
        int128 b=int128(delta);
        int128 out=forward?b:a;
        require((forward?a:b)==-int256(size)&&out>0);
        manager.sync(address(collateral));
        collateral.safeTransfer(address(manager),size);
        require(manager.settle()==size);
        manager.take(output,address(this),uint128(out));
        return "";
    }
}


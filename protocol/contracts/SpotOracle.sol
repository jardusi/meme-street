// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {EIP712Upgradeable} from "@openzeppelin/contracts-upgradeable/utils/cryptography/EIP712Upgradeable.sol";
import {OwnableUpgradeable} from "@openzeppelin/contracts-upgradeable/access/OwnableUpgradeable.sol";
import {UUPSUpgradeable} from "@openzeppelin/contracts-upgradeable/proxy/utils/UUPSUpgradeable.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";

import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";

interface IState { function extsload(bytes32 slot) external view returns(bytes32); }

/// @notice Signed spot observations, denominated in whole quote tokens per base token, scaled by 1e18.
contract SpotOracle is EIP712Upgradeable, OwnableUpgradeable, UUPSUpgradeable {
    struct Report {
        bytes32 poolId;
        address base;
        address quote;
        uint256 price;
        uint64 observedAt;
        bytes32 sourceBlockHash;
    }
    bytes32 private constant TYPEHASH = keccak256("Report(bytes32 poolId,address base,address quote,uint256 price,uint64 observedAt,bytes32 sourceBlockHash)");
    mapping(address => bool) public reporter;
    uint256 public quorum;
    uint64 public maxAge;
    mapping(bytes32 => Report) private reports;
    struct Point { uint64 time; uint192 price; }
    mapping(bytes32 => Point[]) private history;
    // Appended storage. Legacy feeds retain their original freshness checks.
    struct Policy { uint16 deviationBps; uint64 heartbeat; uint64 staleAfter; }
    mapping(bytes32 => Policy) private policies;
    event PolicySet(bytes32 indexed key,uint16 deviationBps,uint64 heartbeat,uint64 staleAfter);
    error NotDue();
    error UnsafePrice();
    address public guardian;
    struct Breaker { uint64 cutoff; bool halted; }
    mapping(bytes32 => Breaker) private breakers;
    struct Route { IState manager; bytes32 slot; uint128 floor; uint160 anchor; }
    mapping(bytes32 => Route) private routes;
    mapping(address=>bool) public transmitter;
    mapping(bytes32 => bool) private recoverOnGuardedReport;
    event TransmitterSet(address indexed account,bool allowed);
    function setTransmitter(address account,bool allowed) external onlyOwner {
        if(account==address(0)) revert InvalidConfiguration();
        transmitter[account]=allowed;
        emit TransmitterSet(account,allowed);
    }
    event RouteSet(bytes32 indexed key,address manager,bytes32 dexPool,uint128 floor);
    function setRoute(bytes32 feed,address base,address quote,address manager,bytes32 dexPool,uint128 floor) external onlyOwner {
        bytes32 key=keccak256(abi.encode(feed,base,quote));
        if(reports[key].observedAt!=0 || policies[key].heartbeat==0 || manager.code.length==0 || dexPool==0 || floor==0 || address(routes[key].manager)!=address(0)) revert InvalidConfiguration();
        routes[key]=Route(IState(manager),keccak256(abi.encode(dexPool,uint256(6))),floor,0);
        emit RouteSet(key,manager,dexPool,floor);
    }
    function route(bytes32 feed,address base,address quote) external view returns(Route memory){
        return routes[keccak256(abi.encode(feed,base,quote))];
    }
    function checkRoute(bytes32 feed,address base,address quote) public view {
        Route memory r=routes[keccak256(abi.encode(feed,base,quote))];
        if(address(r.manager)==address(0))return;
        uint256 spot=uint160(uint256(r.manager.extsload(r.slot)));
        uint256 depth=uint128(uint256(r.manager.extsload(bytes32(uint256(r.slot)+3))));
        if(r.anchor==0 || depth<r.floor || spot==0) revert UnsafePrice();
    }

    // Direct V4 routes only. Native currency sorts as address zero.
    // Spot may reduce borrowing power but cannot increase it above the signed price.
    function borrowingPrice(bytes32 feed,address base,address quote,uint256 baseUnit,uint256 quoteUnit) external view returns(uint256){
        uint256 verified=latest(feed,base,quote).price;
        Route storage r=routes[keccak256(abi.encode(feed,base,quote))];
        if(address(r.manager)==address(0))return verified;
        uint256 sqrt=uint160(uint256(r.manager.extsload(r.slot)));
        address native=0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE;
        bool first=base==native || (quote!=native && base<quote);
        uint256 ratio=Math.mulDiv(sqrt,sqrt,1<<64,first?Math.Rounding.Floor:Math.Rounding.Ceil);
        uint256 scaled=first?Math.mulDiv(baseUnit*1e18,ratio,1<<128):Math.mulDiv(baseUnit*1e18,1<<128,ratio);
        return Math.min(verified,scaled/quoteUnit);
    }
    event GuardianSet(address guardian);
    event SafetyChanged(bytes32 indexed pair, bool halted, uint64 cutoff);

    function setGuardian(address next) external onlyOwner {
        guardian=next;
        emit GuardianSet(next);
    }
    function pairKey(address a,address b) private pure returns(bytes32){
        return a<b?keccak256(abi.encode(a,b)):keccak256(abi.encode(b,a));
    }
    function safety(address a,address b) external view returns(Breaker memory){
        return breakers[pairKey(a,b)];
    }
    function halt(address a,address b) external {
        if(msg.sender!=owner() && msg.sender!=guardian) revert UnauthorizedSignature();
        bytes32 pair=pairKey(a,b);
        // An owner halt stays latched across subsequent guardian calls.
        if (msg.sender == owner()) recoverOnGuardedReport[pair] = false;
        else if (!breakers[pair].halted) recoverOnGuardedReport[pair] = true;
        breakers[pair]=Breaker(uint64(block.timestamp),true);
        emit SafetyChanged(pair,true,uint64(block.timestamp));
    }
    function resume(bytes32 poolId,address base,address quote) external onlyOwner {
        bytes32 pair=pairKey(base,quote);
        Breaker storage b=breakers[pair];
        uint64 t=reports[keccak256(abi.encode(poolId,base,quote))].observedAt;
        if(!b.halted || t<=b.cutoff) revert UnsafePrice();
        _fresh(t);
        checkRoute(poolId,base,quote);
        recoverOnGuardedReport[pair]=false;
        b.halted=false;
        emit SafetyChanged(pair,false,b.cutoff);
    }
    event ReporterReplaced(address indexed previous,address indexed next);

    function replaceReporter(address previous,address next) external onlyOwner {
        if(!reporter[previous] || next==address(0) || reporter[next]) revert InvalidConfiguration();
        reporter[previous]=false;
        reporter[next]=true;
        emit ReporterReplaced(previous,next);
    }


    function setPolicy(bytes32 poolId,address base,address quote,uint16 bps,uint64 beat,uint64 age) external onlyOwner {
        bytes32 key=keccak256(abi.encode(poolId,base,quote));
        // New methodology requires a new ID. Never revive expired observations.
        if(poolId==0 || base==quote || base==address(0) || quote==address(0) ||
           bps==0 || bps>10000 || beat<maxAge || age<=beat || reports[key].observedAt!=0)
            revert InvalidConfiguration();
        policies[key]=Policy(bps,beat,age);
        emit PolicySet(key,bps,beat,age);
    }

    function feedState(bytes32 poolId,address base,address quote) external view returns(Policy memory policy,uint256 price,uint64 observedAt) {
        bytes32 key=keccak256(abi.encode(poolId,base,quote));
        return (policies[key],reports[key].price,reports[key].observedAt);
    }

    uint64 public constant EXPIRY_WINDOW = 300;
    uint64 public constant MAX_HOLD = 60;
    error MissingCoverage();
    error InvalidConfiguration();
    error InvalidReport();
    error Expired();
    error UnauthorizedSignature();
    event Published(bytes32 indexed poolId, address indexed base, address indexed quote, uint256 price, uint64 observedAt, bytes32 sourceBlockHash);

    constructor() { _disableInitializers(); }

    function initialize(address admin, address[] calldata signers, uint256 required, uint64 age) external initializer {
        if (required == 0 || required > signers.length || age == 0) revert InvalidConfiguration();
        __Ownable_init(admin);
        __EIP712_init("Meme Street Spot Oracle", "1");
        for (uint256 i; i < signers.length; ++i) {
            address signer = signers[i];
            if (signer == address(0) || reporter[signer]) revert InvalidConfiguration();
            reporter[signer] = true;
        }
        quorum = required;
        maxAge = age;
    }

    function publish(Report calldata r, bytes[] calldata signatures) external {
        _publish(r,signatures,0);
    }
    function publishGuarded(Report calldata r, bytes[] calldata signatures,uint160 anchor) external {
        if(anchor==0)revert InvalidReport();
        _publish(r,signatures,anchor);
    }
    function _publish(Report calldata r, bytes[] calldata signatures,uint160 anchor) private {
        if(!transmitter[msg.sender]) revert UnauthorizedSignature();
        if (r.base == r.quote || r.poolId == 0 || r.sourceBlockHash == 0 || r.price == 0 || r.price > type(uint192).max) revert InvalidReport();
        _fresh(r.observedAt);
        bytes32 key = keccak256(abi.encode(r.poolId,r.base,r.quote));
        if (reports[key].observedAt >= r.observedAt) revert InvalidReport();
        {
            Policy memory rule=policies[key];
            uint256 old=reports[key].price;
            uint64 cutoff=breakers[pairKey(r.base,r.quote)].cutoff;
            if(r.observedAt<=cutoff) revert UnsafePrice();
            if(rule.heartbeat!=0 && reports[key].observedAt>cutoff && old!=0 && r.observedAt-reports[key].observedAt<rule.heartbeat){
                uint256 delta=r.price>old?r.price-old:old-r.price;
                if(delta*10000<old*rule.deviationBps) revert NotDue();
            }
        }
        {
            bytes32 h=keccak256(abi.encode(TYPEHASH,r));
            if((address(routes[key].manager)!=address(0))!=(anchor!=0))revert InvalidReport();
            if(anchor!=0){
                h=keccak256(abi.encode(keccak256("Guarded(bytes32 reportHash,uint160 anchor)"),h,anchor));
                routes[key].anchor=anchor;
                checkRoute(r.poolId,r.base,r.quote);
            }
            bytes32 digest = _hashTypedDataV4(h);
            if (signatures.length != quorum) revert UnauthorizedSignature();
            address previous;
            for (uint256 i; i < signatures.length; ++i) {
                address signer = ECDSA.recover(digest,signatures[i]);
                if (!reporter[signer] || signer <= previous) revert UnauthorizedSignature();
                previous = signer;
            }
        }
        reports[key] = r;
        history[key].push(Point(r.observedAt,uint192(r.price)));
        bytes32 pair = pairKey(r.base,r.quote);
        if (anchor != 0 && recoverOnGuardedReport[pair] && breakers[pair].halted) {
            recoverOnGuardedReport[pair] = false;
            breakers[pair].halted = false;
            emit SafetyChanged(pair,false,breakers[pair].cutoff);
        }
        emit Published(r.poolId,r.base,r.quote,r.price,r.observedAt,r.sourceBlockHash);
    }

    function liquidationPrice(bytes32 poolId,address base,address quote) external view returns(uint256) {
        Breaker memory b=breakers[pairKey(base,quote)];
        if(!b.halted)return latest(poolId,base,quote).price;
        bytes32 key=keccak256(abi.encode(poolId,base,quote));
        Report memory r=reports[key];
        if(address(routes[key].manager)==address(0)||r.observedAt<=b.cutoff)revert UnsafePrice();
        _fresh(r.observedAt);
        checkRoute(poolId,base,quote);
        return r.price;
    }

    function latest(bytes32 poolId,address base,address quote) public view returns (Report memory r) {
        bytes32 key=keccak256(abi.encode(poolId,base,quote));
        r=reports[key];
        Breaker memory b=breakers[pairKey(base,quote)];
        if(b.halted || (b.cutoff!=0 && r.observedAt<=b.cutoff)) revert UnsafePrice();
        checkRoute(poolId,base,quote);
        uint64 age=policies[key].staleAfter;
        if(age==0) _fresh(r.observedAt);
        else if(r.observedAt==0 || r.observedAt>block.timestamp || block.timestamp-r.observedAt>age) revert Expired();
    }

    /// Time-weighted mean over [expiry-300, expiry). A sample may be held for at most 60s.
    /// A later checkpoint seals history. Missing intervals leave settlement unavailable.
    function expiryPrice(bytes32 poolId, address base, address quote, uint64 expiry) external view returns (uint256) {
        if (expiry < EXPIRY_WINDOW || block.timestamp < expiry) revert MissingCoverage();
        Point[] storage points = history[keccak256(abi.encode(poolId,base,quote))];
        uint256 hi = points.length;
        if (hi == 0 || points[hi-1].time < expiry) revert MissingCoverage();
        uint64 cursor = expiry - EXPIRY_WINDOW;
        uint256 lo;
        while (lo < hi) {
            uint256 mid = (lo + hi) / 2;
            if (points[mid].time <= cursor) lo = mid + 1;
            else hi = mid;
        }
        if (lo == 0) revert MissingCoverage();
        uint256 weighted;
        while (cursor < expiry) {
            Point storage p = points[lo-1];
            uint64 end = points[lo].time < expiry ? points[lo].time : expiry;
            if (end - p.time > MAX_HOLD) revert MissingCoverage();
            weighted += uint256(p.price) * (end - cursor);
            cursor = end;
            ++lo;
        }
        return weighted / EXPIRY_WINDOW;
    }

    function _fresh(uint64 timestamp) private view {
        if (timestamp == 0 || timestamp > block.timestamp || block.timestamp - timestamp > maxAge) revert Expired();
    }

    function _authorizeUpgrade(address) internal override onlyOwner {}
}

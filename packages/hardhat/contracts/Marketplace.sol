// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";

import {IModelNFT} from "./interfaces/IModelNFT.sol";
import {IComputeRegistry} from "./interfaces/IComputeRegistry.sol";
import {IReputation} from "./interfaces/IReputation.sol";
import {IBadgeSBT} from "./interfaces/IBadgeSBT.sol";
import {IUserWallet} from "./interfaces/IUserWallet.sol";

/// @title Marketplace — Synapse hub: list, subscribe, per-call inference, settle, reclaim.
/// @notice All fund movement uses pull-payment (`pendingWithdrawals` + `withdraw()`). Pause
/// gates new spending only; unwinds (`settleInference`, `reclaimExpiredSession`, `withdraw`)
/// are always open so funds cannot strand.
contract Marketplace is Ownable, Pausable, ReentrancyGuardTransient {
    uint256 public constant MAX_COLLABORATORS = 10;
    uint256 public constant SESSION_TIMEOUT   = 1 hours;
    uint256 public constant BPS_DENOM         = 10_000;
    uint16  public constant MAX_FEE_SUM_BPS   = 3_000;
    uint32  public constant MAX_SUB_DAYS      = 3650; // 10y fat-finger cap (F14)
    /// @dev Per-call ceiling on fee INCREASES. Lowering fees is unconstrained.
    /// With this cap, 2.5% → 5% requires 3 separate txs across 3 blocks — a soft timelock
    /// giving active subscribers a visible warning trail (see `FeesChanged`). Docs §4.6.
    uint16  public constant MAX_FEE_DELTA_BPS = 100;

    /// @dev 2 slots: (ppIn|ppOut|listed) | (subDay)
    struct Pricing {
        uint96 pricePerInputToken;
        uint96 pricePerOutputToken;
        bool   listed;
        uint96 subscriptionPricePerDay;
    }

    /// @dev 5 slots:
    ///   slot 0: uint256 tokenId
    ///   slot 1: address user (20B) | uint32 maxTokens (4B) | uint32 inputTokens (4B) | uint32 outputTokens (4B) = 32B
    ///   slot 2: address node (20B) | uint32 createdAt (4B) | bool settled (1B) | 7B slack
    ///   slot 3: uint128 escrow (16B) | uint96 ppInSnap (12B) | 4B slack
    ///   slot 4: uint96 ppOutSnap (12B) | 20B slack
    /// @dev `ppInSnap` / `ppOutSnap` SNAPSHOT the per-token prices at purchase time so an
    /// NFT owner cannot grief a user by raising prices mid-session (F12 / docs §4.6
    /// "Pricing snapshot rule"). For subscriber sessions these are 0 (no per-call charge).
    struct Session {
        uint256 tokenId;
        address user;
        uint32  maxTokens;
        uint32  inputTokens;
        uint32  outputTokens;
        address node;
        uint32  createdAt;
        bool    settled;
        uint128 escrow;
        uint96  ppInSnap;
        uint96  ppOutSnap;
    }

    // events (frozen per docs/00_OVERVIEW.md §5.2)
    event ModelListed(uint256 indexed tokenId, uint96 ppIn, uint96 ppOut, uint96 subDay);
    event CollaboratorsSet(uint256 indexed tokenId, address[] payees, uint16[] bps);
    event Subscribed(address indexed user, uint256 indexed tokenId, uint32 expiry, uint256 paid);
    event InferenceRequested(bytes32 indexed sessionId, uint256 indexed tokenId, address indexed user, address node, uint32 maxTokens, uint128 escrow);
    event InferenceSettled(bytes32 indexed sessionId, uint32 inputTokens, uint32 outputTokens, uint256 charged, uint256 refunded, bytes32 resultHash);
    event Distributed(uint256 indexed tokenId, address indexed payee, uint256 amount, uint8 kind);
    event Withdrawable(address indexed payee, uint256 amount);
    /// @notice Emitted whenever the owner modifies protocol/node fees. Frontends MUST
    /// subscribe and surface the diff to active subscribers before their next renewal.
    event FeesChanged(
        uint16 prevProtocolBps,
        uint16 prevNodeBps,
        uint16 newProtocolBps,
        uint16 newNodeBps,
        address indexed admin
    );

    error MP_ZeroAddress();
    error MP_NotTokenOwner();
    error MP_NotListed(uint256 tokenId);
    error MP_ZeroPriceNotAllowed();
    error MP_LengthMismatch(uint256 addrs, uint256 bps);
    error MP_TooManyCollaborators(uint256 given, uint256 max);
    error MP_BpsMismatch(uint256 sum, uint256 want);
    error MP_SubNotOffered(uint256 tokenId);
    error MP_DurationZero();
    error MP_DurationTooLong(uint32 given, uint32 max);
    error MP_Underpaid(uint256 sent, uint256 need);
    error MP_SubscriberMustPayZero(uint256 sent);
    error MP_MaxTokensZero();
    error MP_CeilingOverflow();
    error MP_SessionNotFound(bytes32 id);
    error MP_SessionAlreadySettled(bytes32 id);
    error MP_SessionNotExpired(uint32 createdAt, uint32 nowTs);
    error MP_NotSessionNode(address caller, address expected);
    error MP_FeeTooHigh(uint16 protocol, uint16 node, uint16 maxSum);
    error MP_FeeJumpTooLarge(uint16 prev, uint16 attempted, uint16 maxDelta);
    error MP_NothingToWithdraw();
    error MP_WithdrawFailed();
    error MP_NotUserWallet(address caller);

    IModelNFT        public immutable modelNFT;
    IComputeRegistry public immutable registry;
    IReputation      public immutable reputation;
    IBadgeSBT        public immutable badges;
    IUserWallet      public immutable wallet;

    address payable public treasury;
    uint16 public protocolFeeBps;
    uint16 public nodeFeeBps;
    uint256 private _nonce;

    mapping(uint256 => Pricing) public pricing;
    mapping(uint256 => address[]) private _collaborators;
    mapping(uint256 => uint16[])  private _splitBps;
    mapping(uint256 => mapping(address => uint32)) public subscriptionExpiry;
    mapping(bytes32 => Session) public sessions;
    mapping(address => uint256) public pendingWithdrawals;

    modifier onlyUserWallet() {
        if (msg.sender != address(wallet)) revert MP_NotUserWallet(msg.sender);
        _;
    }

    constructor(
        IModelNFT _modelNFT,
        IComputeRegistry _registry,
        IReputation _reputation,
        IBadgeSBT _badges,
        IUserWallet _wallet,
        address payable _treasury
    ) Ownable(msg.sender) {
        if (address(_modelNFT) == address(0) || address(_registry) == address(0)
            || address(_reputation) == address(0) || address(_badges) == address(0)
            || address(_wallet) == address(0) || _treasury == address(0)) revert MP_ZeroAddress();
        modelNFT = _modelNFT; registry = _registry; reputation = _reputation;
        badges = _badges; wallet = _wallet; treasury = _treasury;
        protocolFeeBps = 250; nodeFeeBps = 1500;
    }

    // --- Listing ---

    /// @notice List a model. Zero-price tuple is reserved as unlist signal → reverts.
    function list(uint256 tokenId, uint96 ppIn, uint96 ppOut, uint96 subDay)
        external whenNotPaused
    {
        if (modelNFT.ownerOf(tokenId) != msg.sender) revert MP_NotTokenOwner();
        if (ppIn == 0 && ppOut == 0 && subDay == 0) revert MP_ZeroPriceNotAllowed();
        Pricing storage p = pricing[tokenId];
        p.pricePerInputToken = ppIn;
        p.pricePerOutputToken = ppOut;
        p.subscriptionPricePerDay = subDay;
        p.listed = true;
        emit ModelListed(tokenId, ppIn, ppOut, subDay);
    }

    function unlist(uint256 tokenId) external {
        if (modelNFT.ownerOf(tokenId) != msg.sender) revert MP_NotTokenOwner();
        Pricing storage p = pricing[tokenId];
        if (!p.listed) revert MP_NotListed(tokenId);
        p.listed = false;
        emit ModelListed(tokenId, 0, 0, 0);
    }

    function setCollaborators(uint256 tokenId, address[] calldata payees, uint16[] calldata bps)
        external whenNotPaused
    {
        if (modelNFT.ownerOf(tokenId) != msg.sender) revert MP_NotTokenOwner();
        uint256 len = payees.length;
        if (len != bps.length) revert MP_LengthMismatch(len, bps.length);
        if (len > MAX_COLLABORATORS) revert MP_TooManyCollaborators(len, MAX_COLLABORATORS);
        uint256 sum;
        for (uint256 i; i < len; ) {
            if (payees[i] == address(0)) revert MP_ZeroAddress();
            sum += bps[i];
            unchecked { ++i; }
        }
        if (sum != BPS_DENOM) revert MP_BpsMismatch(sum, BPS_DENOM);
        _collaborators[tokenId] = payees;
        _splitBps[tokenId] = bps;
        emit CollaboratorsSet(tokenId, payees, bps);
    }

    function collaboratorsOf(uint256 tokenId) external view returns (address[] memory, uint16[] memory) {
        return (_collaborators[tokenId], _splitBps[tokenId]);
    }

    // --- Subscriptions ---

    /// @notice Subscribe for `daysCount` days. Extends any existing sub (monotonic).
    /// @dev Pre-pays one node via `_distribute` — that node is selected at subscribe time.
    /// Future inferences within the sub window are 0-cost (see `purchaseInference`).
    function subscribe(uint256 tokenId, uint32 daysCount)
        external payable whenNotPaused nonReentrant
    {
        _subscribe(msg.sender, tokenId, daysCount, msg.value);
    }

    /// @notice UserWallet-sponsored subscription. Identical business logic to `subscribe`
    /// but uses `user` from calldata instead of `msg.sender`. Gated to UserWallet so only
    /// that contract can attribute a subscription to an arbitrary address.
    /// @dev `msg.value` here arrives from `UserWallet.pay{value: cost}(...)`. UserWallet has
    /// already debited `user`'s balance and enforced daily/monthly limits, so no further
    /// window bookkeeping is needed here.
    function subscribeFor(address user, uint256 tokenId, uint32 daysCount)
        external payable whenNotPaused nonReentrant onlyUserWallet
    {
        _subscribe(user, tokenId, daysCount, msg.value);
    }

    function _subscribe(address user, uint256 tokenId, uint32 daysCount, uint256 msgValue) internal {
        Pricing memory p = pricing[tokenId];
        if (!p.listed) revert MP_NotListed(tokenId);
        if (p.subscriptionPricePerDay == 0) revert MP_SubNotOffered(tokenId);
        if (daysCount == 0) revert MP_DurationZero();
        if (daysCount > MAX_SUB_DAYS) revert MP_DurationTooLong(daysCount, MAX_SUB_DAYS);
        uint256 cost = uint256(daysCount) * uint256(p.subscriptionPricePerDay);
        if (msgValue < cost) revert MP_Underpaid(msgValue, cost);

        uint256 base = uint256(subscriptionExpiry[tokenId][user]);
        if (base < block.timestamp) base = block.timestamp;
        uint256 newExpiry = base + uint256(daysCount) * 1 days;
        if (newExpiry > type(uint32).max) newExpiry = type(uint32).max;
        uint32 expiry = uint32(newExpiry);
        subscriptionExpiry[tokenId][user] = expiry;

        if (msgValue > cost) {
            uint256 excess = msgValue - cost;
            wallet.credit{value: excess}(user, excess);
        }

        bytes32 pipelineTag = modelNFT.model(tokenId).pipelineTag;
        address node = registry.selectNode(pipelineTag);
        _distribute(tokenId, cost, node);

        emit Subscribed(user, tokenId, expiry, cost);
    }

    function hasActiveSubscription(uint256 tokenId, address user) public view returns (bool) {
        return subscriptionExpiry[tokenId][user] >= block.timestamp;
    }

    // --- Per-call inference ---

    function quote(uint256 tokenId, uint32 maxTokens) external view returns (uint256) {
        Pricing memory p = pricing[tokenId];
        if (!p.listed) revert MP_NotListed(tokenId);
        if (maxTokens == 0) revert MP_MaxTokensZero();
        uint256 c = uint256(maxTokens) * (uint256(p.pricePerInputToken) + uint256(p.pricePerOutputToken));
        if (c > type(uint128).max) revert MP_CeilingOverflow();
        return c;
    }

    /// @notice Escrow up to the ceiling cost; open a session; return sessionId.
    function purchaseInference(uint256 tokenId, uint32 maxTokens)
        external payable whenNotPaused nonReentrant returns (bytes32 sessionId)
    {
        // Legacy path: user paid msg.value from EOA — run full window bookkeeping
        // via `wallet.spendAndCheck`.
        return _purchaseInference(msg.sender, tokenId, maxTokens, msg.value, /*checkWindow=*/ true);
    }

    /// @notice UserWallet-sponsored per-call inference. Identical business logic to
    /// `purchaseInference` but uses `user` from calldata. Skips `wallet.spendAndCheck`
    /// because UserWallet.pay has already enforced daily/monthly limits and debited
    /// the user's balance before forwarding here.
    function purchaseInferenceFor(address user, uint256 tokenId, uint32 maxTokens)
        external payable whenNotPaused nonReentrant onlyUserWallet returns (bytes32 sessionId)
    {
        return _purchaseInference(user, tokenId, maxTokens, msg.value, /*checkWindow=*/ false);
    }

    function _purchaseInference(
        address user,
        uint256 tokenId,
        uint32  maxTokens,
        uint256 msgValue,
        bool    checkWindow
    ) internal returns (bytes32 sessionId) {
        Pricing memory p = pricing[tokenId];
        if (!p.listed) revert MP_NotListed(tokenId);
        if (maxTokens == 0) revert MP_MaxTokensZero();

        uint256 ceilingCost;
        bool subscriber = hasActiveSubscription(tokenId, user);
        if (subscriber) {
            if (msgValue != 0) revert MP_SubscriberMustPayZero(msgValue);
        } else {
            ceilingCost = uint256(maxTokens) * (uint256(p.pricePerInputToken) + uint256(p.pricePerOutputToken));
            if (ceilingCost > type(uint128).max) revert MP_CeilingOverflow();
            if (msgValue < ceilingCost) revert MP_Underpaid(msgValue, ceilingCost);
            if (checkWindow) wallet.spendAndCheck(user, ceilingCost);
            if (msgValue > ceilingCost) {
                uint256 excess = msgValue - ceilingCost;
                wallet.credit{value: excess}(user, excess);
            }
        }

        bytes32 pipelineTag = modelNFT.model(tokenId).pipelineTag;
        address node = registry.selectNode(pipelineTag);

        unchecked { _nonce += 1; }
        sessionId = keccak256(abi.encodePacked(_nonce, user, block.timestamp, tokenId));
        // Snapshot prices at purchase-time so a mid-session `list` re-price cannot grief
        // the user (F12 / docs §4.6 "Pricing snapshot rule"). Subscriber sessions set 0/0;
        // `settleInference` computes `actualCost = 0` naturally for subscribers.
        uint96 inSnap  = subscriber ? uint96(0) : p.pricePerInputToken;
        uint96 outSnap = subscriber ? uint96(0) : p.pricePerOutputToken;
        sessions[sessionId] = Session({
            tokenId:      tokenId,
            user:         user,
            maxTokens:    maxTokens,
            inputTokens:  0,
            outputTokens: 0,
            node:         node,
            createdAt:    uint32(block.timestamp),
            settled:      false,
            escrow:       uint128(ceilingCost),
            ppInSnap:     inSnap,
            ppOutSnap:    outSnap
        });

        // Pin the node to this session: it cannot deregister and walk away with stake
        // until this session is either settled or reclaimed (anti-dip, docs §4.2).
        registry.bumpOpenSessions(node, true);

        emit InferenceRequested(sessionId, tokenId, user, node, maxTokens, uint128(ceilingCost));
    }

    /// @notice Node reports actual token usage; settles escrow, distributes, refunds excess.
    /// @dev ESCROW_CAP invariant: `charged <= escrow` always — integer-cap before distribute.
    function settleInference(
        bytes32 sessionId,
        uint32 inputTokens,
        uint32 outputTokens,
        uint32 latencyMs,
        bytes32 resultHash
    ) external nonReentrant {
        Session storage s = sessions[sessionId];
        if (s.createdAt == 0) revert MP_SessionNotFound(sessionId);
        if (s.settled) revert MP_SessionAlreadySettled(sessionId);
        if (msg.sender != s.node) revert MP_NotSessionNode(msg.sender, s.node);

        s.settled = true;
        s.inputTokens = inputTokens;
        s.outputTokens = outputTokens;

        // Use SNAPSHOTTED prices (s.ppInSnap / s.ppOutSnap) — NOT live pricing[tokenId].
        // Locks the user's economic deal at request time; owner re-pricing is no-op for
        // in-flight sessions (F12 / docs §4.6 "Pricing snapshot rule"). Subscriber snaps
        // are 0/0 so actualCost naturally resolves to 0 — node was pre-paid in `subscribe`.
        uint256 actualCost = uint256(inputTokens) * uint256(s.ppInSnap)
                           + uint256(outputTokens) * uint256(s.ppOutSnap);
        uint256 esc = uint256(s.escrow);
        if (actualCost > esc) actualCost = esc; // ESCROW_CAP
        uint256 refund = esc - actualCost;

        if (refund > 0) wallet.credit{value: refund}(s.user, refund);
        if (actualCost > 0) _distribute(s.tokenId, actualCost, s.node);

        reputation.onInferenceServed(s.tokenId, s.user);
        registry.recordCall(s.node, true, latencyMs);
        // Release node's open-session counter; it can now deregister if this was its last one.
        registry.bumpOpenSessions(s.node, false);

        // Badge hooks — wrapped in try/catch so a broken SBT cannot brick settlement.
        // ModelNFT is non-burnable, so `ownerOf` is safe to call here.
        try badges.checkAndAward(s.user, s.tokenId) {} catch {}
        try badges.checkAndAward(modelNFT.ownerOf(s.tokenId), s.tokenId) {} catch {}

        emit InferenceSettled(sessionId, inputTokens, outputTokens, actualCost, refund, resultHash);
    }

    /// @notice Anyone can reclaim a stuck session after SESSION_TIMEOUT. Credits ALL escrow
    /// back to the original user and slashes the node's successRate via `recordCall(_, false, 0)`.
    function reclaimExpiredSession(bytes32 sessionId) external nonReentrant {
        Session storage s = sessions[sessionId];
        if (s.createdAt == 0) revert MP_SessionNotFound(sessionId);
        if (s.settled) revert MP_SessionAlreadySettled(sessionId);
        uint32 nowTs = uint32(block.timestamp);
        if (nowTs < s.createdAt + SESSION_TIMEOUT) revert MP_SessionNotExpired(s.createdAt, nowTs);

        s.settled = true;
        uint128 esc = s.escrow;
        if (esc > 0) wallet.credit{value: esc}(s.user, esc);
        registry.recordCall(s.node, false, 0);
        // Release node's open-session counter even though we slash its successRate —
        // the session is resolved on-chain, so deregister can proceed.
        registry.bumpOpenSessions(s.node, false);

        emit InferenceSettled(sessionId, 0, 0, 0, esc, bytes32(0));
    }

    // --- Distribution (pull-payment) ---

    /// @notice Split `amount` among protocol, node, collaborators (or NFT owner if unset).
    /// Integer-division dust is routed to the NFT owner → invariant `DISTRIBUTE_EXACT`.
    function _distribute(uint256 tokenId, uint256 amount, address node) internal {
        uint256 protocolCut = (amount * protocolFeeBps) / BPS_DENOM;
        uint256 nodeCut     = (amount * nodeFeeBps) / BPS_DENOM;
        uint256 revenueShare = amount - protocolCut - nodeCut;

        if (protocolCut > 0) _credit(tokenId, treasury, protocolCut, 0);
        if (nodeCut > 0)     _credit(tokenId, node,     nodeCut,     1);

        if (revenueShare == 0) return;

        address[] memory payees = _collaborators[tokenId];
        if (payees.length == 0) {
            _credit(tokenId, modelNFT.ownerOf(tokenId), revenueShare, 2);
            return;
        }

        uint16[] memory bps = _splitBps[tokenId];
        uint256 distributed;
        for (uint256 i; i < payees.length; ) {
            uint256 share = (revenueShare * bps[i]) / BPS_DENOM;
            if (share > 0) {
                _credit(tokenId, payees[i], share, 2);
                distributed += share;
            }
            unchecked { ++i; }
        }
        uint256 dust = revenueShare - distributed;
        if (dust > 0) _credit(tokenId, modelNFT.ownerOf(tokenId), dust, 2);
    }

    function _credit(uint256 tokenId, address payee, uint256 amount, uint8 kind) internal {
        uint256 newBal = pendingWithdrawals[payee] + amount;
        pendingWithdrawals[payee] = newBal;
        emit Distributed(tokenId, payee, amount, kind);
        emit Withdrawable(payee, newBal);
    }

    function withdraw() external nonReentrant {
        uint256 amt = pendingWithdrawals[msg.sender];
        if (amt == 0) revert MP_NothingToWithdraw();
        pendingWithdrawals[msg.sender] = 0;
        (bool ok, ) = payable(msg.sender).call{value: amt}("");
        if (!ok) revert MP_WithdrawFailed();
    }

    // --- Views / Lit ACL ---

    function hasAccess(uint256 tokenId, address user) external view returns (bool) {
        return modelNFT.ownerOf(tokenId) == user || hasActiveSubscription(tokenId, user);
    }

    // --- Owner knobs ---

    /// @notice Owner-only fee update with anti-rug rate-limiting.
    /// @dev Caps:
    ///  - Absolute: `_protocol + _node <= MAX_FEE_SUM_BPS` (30%) — hard ceiling.
    ///  - Per-call delta: each component can rise by at most `MAX_FEE_DELTA_BPS` (+1pp)
    ///    per call. Lowering fees is unconstrained (only increases are rate-limited).
    /// To raise protocol fee 2.5% → 5%, owner must call 3 times across 3 blocks — a soft
    /// timelock giving subscribers warning via the `FeesChanged` event.
    function setFees(uint16 _protocolFeeBps, uint16 _nodeFeeBps) external onlyOwner {
        if (uint256(_protocolFeeBps) + uint256(_nodeFeeBps) > MAX_FEE_SUM_BPS) {
            revert MP_FeeTooHigh(_protocolFeeBps, _nodeFeeBps, MAX_FEE_SUM_BPS);
        }
        uint16 prevP = protocolFeeBps;
        uint16 prevN = nodeFeeBps;
        // Delta-cap ONLY on increase; lowering is fine at any magnitude.
        if (_protocolFeeBps > prevP && _protocolFeeBps - prevP > MAX_FEE_DELTA_BPS) {
            revert MP_FeeJumpTooLarge(prevP, _protocolFeeBps, MAX_FEE_DELTA_BPS);
        }
        if (_nodeFeeBps > prevN && _nodeFeeBps - prevN > MAX_FEE_DELTA_BPS) {
            revert MP_FeeJumpTooLarge(prevN, _nodeFeeBps, MAX_FEE_DELTA_BPS);
        }
        protocolFeeBps = _protocolFeeBps;
        nodeFeeBps = _nodeFeeBps;
        emit FeesChanged(prevP, prevN, _protocolFeeBps, _nodeFeeBps, msg.sender);
    }

    function setTreasury(address payable t) external onlyOwner {
        if (t == address(0)) revert MP_ZeroAddress();
        treasury = t;
    }

    function pause() external onlyOwner { _pause(); }
    function unpause() external onlyOwner { _unpause(); }
}

// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";

/// @title ComputeRegistry
/// @notice Node staking registry. Nodes register with ETH stake + supported pipeline tags.
/// Marketplace calls `selectNode(tag)` to pick a node for a user's inference; `recordCall`
/// updates success/latency EWMA after settlement.
contract ComputeRegistry is Ownable, ReentrancyGuardTransient {
    /// @dev 2 fixed slots + 2 dynamic pointer slots:
    ///   slot 0: string endpoint            (dyn ptr)
    ///   slot 1: bytes32[] supportedTasks   (dyn ptr)
    ///   slot 2: uint128 stake | uint64 totalCalls | uint64 successfulCalls   (1 slot packed, 32B)
    ///   slot 3: uint32 medianLatencyMs | uint32 openSessions | bool active   (1 slot, 23B slack)
    /// @dev `openSessions` is the per-node counter of in-flight sessions — bumped by
    /// Marketplace on `purchaseInference` and cleared on `settleInference`/reclaim. Used
    /// by `deregister` to block stake-withdrawal while work is outstanding (anti-dip).
    struct Node {
        string    endpoint;
        bytes32[] supportedTasks;
        uint128   stake;
        uint64    totalCalls;
        uint64    successfulCalls;
        uint32    medianLatencyMs;
        uint32    openSessions;
        bool      active;
    }

    // --- events (signatures frozen per docs/00_OVERVIEW.md §5.2) ---
    event NodeRegistered(address indexed node, string endpoint, bytes32[] tasks, uint128 stake);
    event NodeDeregistered(address indexed node);
    event CallRecorded(address indexed node, bool success, uint32 latencyMs);

    // --- errors ---
    error CR_ZeroAddress();
    error CR_OnlyMarketplace();
    error CR_BelowMinStake(uint256 sent, uint256 min);
    error CR_AlreadyRegistered();
    error CR_NotRegistered();
    error CR_EmptyEndpoint();
    error CR_NoTasks();
    error CR_TooManyTasks(uint256 given, uint256 max);
    error CR_NoNodeAvailable(bytes32 pipelineTag);
    error CR_StakeRefundFailed();
    error CR_HasOpenSessions(address node, uint32 openCount);
    error CR_OpenSessionUnderflow(address node);
    error CR_NotUserWallet(address caller);

    // --- constants ---
    uint256 public constant MIN_STAKE = 0.001 ether;
    uint256 public constant MAX_TASKS_PER_NODE = 16;
    uint256 public constant MAX_CANDIDATES_SCANNED = 50;
    /// @dev Seed EWMA for a newly-registered node at a realistic baseline so score
    /// doesn't blow up from `medianLatencyMs = 0` (A1b: prevents fresh-node dominance).
    uint32  public constant DEFAULT_MEDIAN_LATENCY_MS = 2000;

    // --- storage ---
    address public marketplace;
    /// @dev Canonical UserWallet. If non-zero, gates `registerNodeFor`. Wired post-deploy.
    address public userWallet;
    address[] public nodeList;
    mapping(address => Node) private _nodes;
    mapping(bytes32 => address[]) public nodesByTask;

    modifier onlyMarketplace() {
        if (msg.sender != marketplace) revert CR_OnlyMarketplace();
        _;
    }

    modifier onlyUserWallet() {
        if (msg.sender != userWallet) revert CR_NotUserWallet(msg.sender);
        _;
    }

    constructor() Ownable(msg.sender) {}

    /// @notice Stake ETH and register supported pipeline tags.
    /// @dev One-shot registration — re-registration after `deregister` is disallowed
    /// to keep `nodeList` / `nodesByTask` duplicate-free; use a fresh address.
    /// @param endpoint HTTPS URL the Lit sidecar / orchestrator reaches the node at
    /// @param tasks    bytes32 pipeline tags this node serves (<= 16)
    function registerNode(string calldata endpoint, bytes32[] calldata tasks) external payable {
        _registerNode(msg.sender, endpoint, tasks, msg.value);
    }

    /// @notice UserWallet-sponsored node registration. Stake is attributed to `operator` —
    /// only the operator's own signature (via `UserWallet.pay`) can trigger this path, so
    /// the allow-list is naturally per-user.
    /// @dev `msg.value` arrives from `UserWallet.pay{value: stake}(...)`. UserWallet has
    /// already debited `operator`'s balance and enforced daily/monthly limits. Stake
    /// refunds (on `deregister`) go back to `operator` directly, NOT to the wallet.
    function registerNodeFor(
        address operator,
        string calldata endpoint,
        bytes32[] calldata tasks
    ) external payable onlyUserWallet {
        _registerNode(operator, endpoint, tasks, msg.value);
    }

    function _registerNode(
        address operator,
        string calldata endpoint,
        bytes32[] calldata tasks,
        uint256 msgValue
    ) internal {
        if (msgValue < MIN_STAKE) revert CR_BelowMinStake(msgValue, MIN_STAKE);
        Node storage n = _nodes[operator];
        // Sentinel: an already-used address has endpoint length > 0 (even after dereg).
        if (bytes(n.endpoint).length != 0) revert CR_AlreadyRegistered();
        if (bytes(endpoint).length == 0) revert CR_EmptyEndpoint();

        uint256 tlen = tasks.length;
        if (tlen == 0) revert CR_NoTasks();
        if (tlen > MAX_TASKS_PER_NODE) revert CR_TooManyTasks(tlen, MAX_TASKS_PER_NODE);

        n.endpoint = endpoint;
        n.supportedTasks = tasks;
        n.stake = uint128(msgValue);
        n.active = true;
        n.medianLatencyMs = DEFAULT_MEDIAN_LATENCY_MS; // A1b seed

        nodeList.push(operator);
        for (uint256 i; i < tlen; ) {
            nodesByTask[tasks[i]].push(operator);
            unchecked { ++i; } // bounded by MAX_TASKS_PER_NODE
        }

        emit NodeRegistered(operator, endpoint, tasks, uint128(msgValue));
    }

    /// @notice Deregister and refund stake. CEI + nonReentrant.
    /// @dev Reverts `CR_HasOpenSessions` if the node still has in-flight sessions.
    /// This is the **anti-dip guarantee**: a node cannot collect subscribe pre-pay or
    /// escrow on a fresh `purchaseInference`, then walk away without serving. To recover
    /// stake, the operator must either serve every session or wait out the 1h timeout so
    /// anyone can `reclaimExpiredSession` (which also decrements `openSessions`).
    function deregister() external nonReentrant {
        Node storage n = _nodes[msg.sender];
        if (!n.active) revert CR_NotRegistered();
        uint32 oc = n.openSessions;
        if (oc != 0) revert CR_HasOpenSessions(msg.sender, oc);
        uint128 stake = n.stake;

        // effects
        n.active = false;
        n.stake = 0;
        emit NodeDeregistered(msg.sender);

        // interaction
        (bool ok, ) = payable(msg.sender).call{value: stake}("");
        if (!ok) revert CR_StakeRefundFailed();
    }

    /// @notice Weighted-best node selection for a pipeline tag.
    /// @dev score = (succ+1) * stake / ((total+1) * (latency+100)); tie-break on blockhash.
    /// Scans up to MAX_CANDIDATES_SCANNED entries. When the candidate set exceeds the cap,
    /// the scan starts from a pseudo-random offset derived from `blockhash(prev-block) ^ tag`
    /// so registration-spam at the head of the array can't permanently starve legit nodes
    /// further down (A1a). The random offset is NOT security-critical entropy — it just
    /// spreads sampling over time.
    function selectNode(bytes32 pipelineTag) external view returns (address best) {
        address[] memory cands = nodesByTask[pipelineTag];
        uint256 total = cands.length;
        if (total == 0) revert CR_NoNodeAvailable(pipelineTag);

        uint256 scanLen = total > MAX_CANDIDATES_SCANNED ? MAX_CANDIDATES_SCANNED : total;
        bytes32 seed = blockhash(block.number - 1);
        uint256 start = total > MAX_CANDIDATES_SCANNED
            ? uint256(keccak256(abi.encodePacked(seed, pipelineTag))) % total
            : 0;

        uint256 bestScore;
        for (uint256 k; k < scanLen; ) {
            address a = cands[(start + k) % total];
            Node storage n = _nodes[a];
            if (n.active) {
                // Multiply-before-divide (Slither divide-before-multiply fix):
                // numerator headroom check — succ+1 <= uint64.max+1, stake <= uint128.max,
                // 1e12 literal → product <= ~2^192. Safe within uint256.
                uint256 scoreNum = (uint256(n.successfulCalls) + 1) * uint256(n.stake) * 1e12;
                uint256 scoreDen = (uint256(n.totalCalls) + 1) * (uint256(n.medianLatencyMs) + 100);
                uint256 tie = uint256(keccak256(abi.encodePacked(seed, a))) % 1e12;
                uint256 score = scoreNum / scoreDen + tie;
                if (score > bestScore) {
                    bestScore = score;
                    best = a;
                }
            }
            unchecked { ++k; } // bounded by scanLen <= MAX_CANDIDATES_SCANNED
        }
        if (best == address(0)) revert CR_NoNodeAvailable(pipelineTag);
    }

    /// @notice Marketplace records call result; updates counters + EWMA latency.
    /// @dev Never reverts on unknown node — in-flight sessions may outlive a deregistration.
    ///      Safe because `onlyMarketplace` + node address comes from prior `selectNode`.
    ///      EWMA is NOT updated on a `(false, 0)` sample (the timeout/reclaim signal) so
    ///      that `selectNode` scoring isn't artificially penalised by a no-response event
    ///      beyond the already-recorded successRate drop.
    function recordCall(address node_, bool success, uint32 latencyMs) external onlyMarketplace {
        Node storage n = _nodes[node_];
        unchecked {
            // uint64 accumulators; unreachable in practice.
            n.totalCalls += 1;
            if (success) n.successfulCalls += 1;
        }
        // Only fold meaningful latency samples into the EWMA.
        if (success || latencyMs > 0) {
            // EWMA: 0.9*prev + 0.1*sample. On first real sample (prev==0) we seed with it.
            uint32 prev = n.medianLatencyMs;
            n.medianLatencyMs = prev == 0
                ? latencyMs
                : uint32((uint256(prev) * 9 + uint256(latencyMs)) / 10);
        }
        emit CallRecorded(node_, success, latencyMs);
    }

    /// @notice Marketplace bumps (inc=true) or releases (inc=false) one open session on `node_`.
    /// @dev Paired with `purchaseInference` (inc=true) and `settleInference`/`reclaim` (inc=false).
    ///      Decrementing below zero is a defensive bug-signal → revert, never silently wrap.
    function bumpOpenSessions(address node_, bool inc) external onlyMarketplace {
        Node storage n = _nodes[node_];
        if (inc) {
            unchecked { n.openSessions += 1; } // uint32 bounded by session issuance, unreachable
        } else {
            uint32 cur = n.openSessions;
            if (cur == 0) revert CR_OpenSessionUnderflow(node_);
            unchecked { n.openSessions = cur - 1; }
        }
    }

    function isActiveNode(address a) external view returns (bool) { return _nodes[a].active; }
    function node(address a) external view returns (Node memory) { return _nodes[a]; }
    function nodeListLength() external view returns (uint256) { return nodeList.length; }

    function setMarketplace(address mp) external onlyOwner {
        if (mp == address(0)) revert CR_ZeroAddress();
        marketplace = mp;
    }

    /// @notice Wire UserWallet so operators can stake via the sponsored `registerNodeFor` path.
    /// @dev address(0) disables `registerNodeFor`. Idempotent-safe (see deploy/04_Wiring.ts).
    function setUserWallet(address w) external onlyOwner {
        userWallet = w;
    }
}

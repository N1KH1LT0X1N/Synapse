// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

/// @title IComputeRegistry — surface used by Marketplace.
/// @dev `bumpOpenSessions` pairs every `purchaseInference` (inc=true) with a matching
/// `settleInference` OR `reclaimExpiredSession` (inc=false). It prevents a node from
/// deregistering mid-session and walking away with stake while leaving an escrow stranded.
interface IComputeRegistry {
    function selectNode(bytes32 pipelineTag) external view returns (address);
    function recordCall(address node, bool success, uint32 latencyMs) external;
    function bumpOpenSessions(address node, bool inc) external;
    function isActiveNode(address a) external view returns (bool);
}

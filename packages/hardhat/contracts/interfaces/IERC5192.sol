// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

/// @title IERC5192 — Minimal Soulbound (EIP-5192)
/// @notice Interface id = bytes4(keccak256("locked(uint256)")) = 0xb45a3c0e.
/// @dev Events are informational per EIP text; `_tokenId` is NOT indexed (EIP-strict).
interface IERC5192 {
    event Locked(uint256 tokenId);
    event Unlocked(uint256 tokenId);

    /// @notice Returns the locking status of a soulbound token.
    function locked(uint256 tokenId) external view returns (bool);
}

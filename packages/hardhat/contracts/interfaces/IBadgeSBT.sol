// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

/// @title IBadgeSBT — surface used by Marketplace and ModelNFT.
/// @dev Marketplace wraps calls in try/catch so a broken BadgeSBT cannot brick settlement.
interface IBadgeSBT {
    function checkAndAward(address user, uint256 tokenId) external;
}

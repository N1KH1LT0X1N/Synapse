// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

/// @title IReputation — surface used by Marketplace and BadgeSBT.
interface IReputation {
    function onInferenceServed(uint256 tokenId, address user) external;
    function hasUsed(uint256 tokenId, address user) external view returns (bool);
    function usageCount(uint256 tokenId) external view returns (uint64);
    function totalRatings(uint256 tokenId) external view returns (uint32);
    function averageRating(uint256 tokenId) external view returns (uint256);
}

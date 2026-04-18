// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";

/// @title Reputation
/// @notice Tracks per-model rating (raw 1..5) and per-user usage counts.
/// Only users who actually consumed an inference (via Marketplace.settleInference) may rate.
/// @dev RatingStats is packed into a single storage slot — saves two SLOADs on the
/// BadgeSBT award-check hot path vs three separate mappings.
contract Reputation is Ownable {
    /// @dev 1 slot packed: uint32 (4B) + uint64 (8B) + uint64 (8B) = 20B used, 12B slack.
    struct RatingStats {
        uint32 totalRatings;
        uint64 sumRatings;   // raw score sum; avg = sum*100 / count
        uint64 usageCount;
    }

    // --- events (signature frozen per docs/00_OVERVIEW.md §5.2) ---
    event ModelRated(uint256 indexed tokenId, address indexed user, uint8 score);

    // --- errors ---
    error Rep_ZeroAddress();
    error Rep_OnlyMarketplace();
    error Rep_NotUsed();
    error Rep_AlreadyRated();
    error Rep_ScoreOutOfRange(uint8 got);

    // --- storage ---
    address public marketplace;
    mapping(uint256 => RatingStats) private _stats;
    mapping(uint256 => mapping(address => bool)) public hasUsed;
    mapping(uint256 => mapping(address => bool)) public hasRated;

    modifier onlyMarketplace() {
        if (msg.sender != marketplace) revert Rep_OnlyMarketplace();
        _;
    }

    constructor() Ownable(msg.sender) {}

    /// @notice Called by Marketplace after every successful settleInference.
    /// @param tokenId model id
    /// @param user    inference caller (the user, not the node)
    function onInferenceServed(uint256 tokenId, address user) external onlyMarketplace {
        if (!hasUsed[tokenId][user]) hasUsed[tokenId][user] = true;
        unchecked {
            // uint64 max = 1.8e19; unreachable under realistic usage.
            _stats[tokenId].usageCount += 1;
        }
    }

    /// @notice Rate a model you've used. Raw score 1..5. One rating per (tokenId, user).
    /// @param tokenId model id
    /// @param score   1..5
    function rateModel(uint256 tokenId, uint8 score) external {
        if (!hasUsed[tokenId][msg.sender]) revert Rep_NotUsed();
        if (hasRated[tokenId][msg.sender]) revert Rep_AlreadyRated();
        if (score < 1 || score > 5) revert Rep_ScoreOutOfRange(score);

        // checks-effects-interactions: all effects before event.
        hasRated[tokenId][msg.sender] = true;
        RatingStats storage s = _stats[tokenId];
        unchecked {
            // score <= 5, totalRatings bounded by user count; safe.
            s.totalRatings += 1;
            s.sumRatings   += uint64(score);
        }
        emit ModelRated(tokenId, msg.sender, score);
    }

    /// @notice Average rating ×100 (e.g. 450 means 4.50★). Returns 0 if unrated.
    /// @dev Ponder handler replicates this formula exactly (see SCHEMAS.md §2.3).
    function averageRating(uint256 tokenId) external view returns (uint256) {
        RatingStats memory s = _stats[tokenId];
        if (s.totalRatings == 0) return 0;
        return (uint256(s.sumRatings) * 100) / uint256(s.totalRatings);
    }

    function totalRatings(uint256 tokenId) external view returns (uint32) { return _stats[tokenId].totalRatings; }
    function sumRatings(uint256 tokenId)   external view returns (uint64) { return _stats[tokenId].sumRatings; }
    function usageCount(uint256 tokenId)   external view returns (uint64) { return _stats[tokenId].usageCount; }

    /// @notice Owner wires Marketplace address once after its deployment.
    function setMarketplace(address mp) external onlyOwner {
        if (mp == address(0)) revert Rep_ZeroAddress();
        marketplace = mp;
    }
}

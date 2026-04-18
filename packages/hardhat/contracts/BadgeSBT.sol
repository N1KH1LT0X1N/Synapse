// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import {ERC721URIStorage} from "@openzeppelin/contracts/token/ERC721/extensions/ERC721URIStorage.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";

import {IModelNFT} from "./interfaces/IModelNFT.sol";
import {IReputation} from "./interfaces/IReputation.sol";
import {IERC5192} from "./interfaces/IERC5192.sol";

/// @title BadgeSBT — ERC-5192 soulbound achievement badges for Synapse.
/// @notice Badges are career achievements, not ownership attributes:
///   - FIRST_MODEL / TEN_MODELS check `model(id).creator` (mint-author), NOT `ownerOf` —
///     so if Alice mints and sells to Bob, Alice keeps the badge and Bob doesn't inherit.
///   - HUNDRED_INFERENCES_SERVED / TOP_RATED are owner-centric (active NFT owner earns).
///   - EARLY_ADOPTER is owner-granted for demo seed wallets.
/// All badges are permanently locked (EIP-5192). `_update` reverts on any transfer
/// where both `from != 0` and `to != 0`.
contract BadgeSBT is ERC721, ERC721URIStorage, Ownable, IERC5192 {
    // Kind enum — matches 00_OVERVIEW.md §5.2 and SCHEMAS.md §2.5.
    uint8 public constant FIRST_MODEL               = 0;
    uint8 public constant TEN_MODELS                = 1;
    uint8 public constant HUNDRED_INFERENCES_SERVED = 2;
    uint8 public constant TOP_RATED                 = 3;
    uint8 public constant EARLY_ADOPTER             = 4;

    uint64 public constant TOP_RATED_MIN_RATINGS = 10;
    uint256 public constant TOP_RATED_MIN_AVG_X100 = 450;   // 4.50★
    uint64 public constant HUNDRED_INFERENCES_THRESHOLD = 100;
    uint32 public constant TEN_MODELS_THRESHOLD = 10;

    // --- event (signature frozen per docs/00_OVERVIEW.md §5.2) ---
    event BadgeAwarded(address indexed user, uint8 kind, uint256 tokenId);
    // `Locked(uint256 tokenId)` from IERC5192 — NOT indexed per EIP-5192 literal text.

    // --- errors ---
    error SBT_ZeroAddress();
    error SBT_Unauthorized(address caller);
    error SBT_NonTransferable();

    // --- immutables ---
    IModelNFT   public immutable modelNFT;
    IReputation public immutable reputation;

    // --- storage ---
    address public marketplace;
    mapping(address => mapping(uint8 => bool)) public has;   // idempotency guard
    mapping(uint256 => uint8) public kindOf;
    mapping(address => uint32) public creatorModelCount;     // driven by ModelNFT-initiated awards
    uint256 private _next = 1;

    constructor(IModelNFT _modelNFT, IReputation _reputation)
        ERC721("Synapse Badge", "SYNB")
        Ownable(msg.sender)
    {
        if (address(_modelNFT) == address(0) || address(_reputation) == address(0)) {
            revert SBT_ZeroAddress();
        }
        modelNFT   = _modelNFT;
        reputation = _reputation;
    }

    /// @notice Wire Marketplace once after deployment.
    function setMarketplace(address mp) external onlyOwner {
        if (mp == address(0)) revert SBT_ZeroAddress();
        marketplace = mp;
    }

    /// @notice Dispatch eligibility check + award for (user, tokenId).
    /// @dev Idempotent per (user, kind) via `has[user][kind]`. Callable only by
    /// Marketplace (on inference settle), ModelNFT (on mint), or the contract owner
    /// (seed/repair). Silently no-ops if preconditions unmet or badge already held.
    /// Marketplace wraps in try/catch so a revert here cannot brick settlement.
    function checkAndAward(address user, uint256 tokenId) external {
        if (msg.sender != marketplace && msg.sender != address(modelNFT) && msg.sender != owner()) {
            revert SBT_Unauthorized(msg.sender);
        }
        if (user == address(0)) return;

        // Mint-time path: ModelNFT calls us. Increment creator model count for the
        // model's creator (not necessarily current owner), then check creator-badges.
        if (msg.sender == address(modelNFT)) {
            IModelNFT.ModelMetadata memory m = modelNFT.model(tokenId);
            if (m.creator == user) {
                unchecked {
                    // Bounded by realistic minting; uint32 = 4.2e9 unreachable.
                    creatorModelCount[user] += 1;
                }
                uint32 cnt = creatorModelCount[user];
                if (!has[user][FIRST_MODEL] && cnt >= 1) _award(user, FIRST_MODEL);
                if (!has[user][TEN_MODELS]  && cnt >= TEN_MODELS_THRESHOLD) _award(user, TEN_MODELS);
            }
            return;
        }

        // Settle-time path: Marketplace or owner calls us. Award to the NFT owner only.
        address nftOwner = modelNFT.ownerOf(tokenId);
        if (user != nftOwner) return;

        if (!has[user][HUNDRED_INFERENCES_SERVED]
            && reputation.usageCount(tokenId) >= HUNDRED_INFERENCES_THRESHOLD
        ) {
            _award(user, HUNDRED_INFERENCES_SERVED);
        }
        if (!has[user][TOP_RATED]
            && reputation.totalRatings(tokenId) >= TOP_RATED_MIN_RATINGS
            && reputation.averageRating(tokenId) >= TOP_RATED_MIN_AVG_X100
        ) {
            _award(user, TOP_RATED);
        }
    }

    /// @notice Owner-only early-adopter grant (seed-time use).
    function awardEarlyAdopter(address user) external onlyOwner {
        if (user == address(0)) revert SBT_ZeroAddress();
        if (!has[user][EARLY_ADOPTER]) _award(user, EARLY_ADOPTER);
    }

    /// @notice Owner-only burn; compensates mistakes during demo. Does not clear `has`
    /// by design — a burned badge cannot be re-awarded (idempotency preserved).
    function burnBadge(uint256 tokenId) external onlyOwner {
        _burn(tokenId);
    }

    /// @inheritdoc IERC5192
    function locked(uint256 /*tokenId*/) external pure returns (bool) { return true; }

    // --- internal ---

    function _award(address user, uint8 kind) internal {
        has[user][kind] = true;
        uint256 id;
        unchecked { id = _next++; } // monotonic, bounded by badge-issuance count
        kindOf[id] = kind;
        // Use `_mint` not `_safeMint`: badges are soulbound (no onward transfer possible),
        // so the onERC721Received hook adds no safety — it only breaks delivery to
        // contract-owned recipients (multisigs, SAFE, etc.) that hold model NFTs.
        _mint(user, id);
        emit Locked(id);
        emit BadgeAwarded(user, kind, id);
    }

    // --- ERC721 / 5192 overrides ---

    /// @dev Soulbound enforcement: reject any non-mint, non-burn transfer.
    function _update(address to, uint256 tokenId, address auth)
        internal override returns (address)
    {
        address from = _ownerOf(tokenId);
        if (from != address(0) && to != address(0)) revert SBT_NonTransferable();
        return super._update(to, tokenId, auth);
    }

    function tokenURI(uint256 tokenId)
        public view override(ERC721, ERC721URIStorage) returns (string memory)
    {
        return super.tokenURI(tokenId);
    }

    function supportsInterface(bytes4 id)
        public view override(ERC721, ERC721URIStorage) returns (bool)
    {
        // type(IERC5192).interfaceId == 0xb45a3c0e (selector of locked(uint256)).
        return id == type(IERC5192).interfaceId || super.supportsInterface(id);
    }
}

// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import {ERC721Enumerable} from "@openzeppelin/contracts/token/ERC721/extensions/ERC721Enumerable.sol";
import {ERC721URIStorage} from "@openzeppelin/contracts/token/ERC721/extensions/ERC721URIStorage.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";

import {IBadgeSBT} from "./interfaces/IBadgeSBT.sol";
import {IModelNFT} from "./interfaces/IModelNFT.sol";

/// @title ModelNFT — ERC-721 representing a model listing on Synapse.
/// @notice Minted by the creator for a flat ETH fee (credited to treasury via pull-payment).
/// Subsequent versions are appended by the current NFT owner; the `metadataCID` pointer on
/// the token always tracks the latest version so `tokenURI` returns the latest metadata.
/// @dev This contract is intentionally **non-burnable**. Marketplace relies on `ownerOf`
/// never reverting post-mint for already-minted tokens (see notes in Marketplace.settleInference).
contract ModelNFT is ERC721, ERC721Enumerable, ERC721URIStorage, Ownable, ReentrancyGuardTransient {
    uint256 public constant MAX_TAGS = 10;

    struct Version {
        string modelCID;
        string metadataCID;
        string changelog;
        uint32 timestamp;
    }

    // --- events (signatures frozen per docs/00_OVERVIEW.md §5.2) ---
    event ModelMinted(uint256 indexed tokenId, address indexed creator, string modelCID, string metadataCID, bytes32 indexed pipelineTag, bytes32 framework, bytes32 license);
    event VersionAdded(uint256 indexed tokenId, uint256 versionIndex, string modelCID, string metadataCID, string changelog);
    event ModelTagged(uint256 indexed tokenId, bytes32 indexed tag);

    // --- errors ---
    error ModelNFT_ZeroAddress();
    error ModelNFT_EmptyCID();
    error ModelNFT_InsufficientMintFee(uint256 sent, uint256 need);
    error ModelNFT_TooManyTags(uint256 given, uint256 max);
    error ModelNFT_NotTokenOwner();
    error ModelNFT_NothingToWithdraw();
    error ModelNFT_WithdrawFailed();
    error ModelNFT_NotUserWallet(address caller);

    // --- storage ---
    /// @dev packed: address(20B) | uint96(12B) = 32B single slot
    address payable public treasury;
    uint96 public mintFee;

    IBadgeSBT public badges;
    /// @dev Address of the canonical UserWallet. If non-zero, gates `mintModelFor`.
    /// Wired post-deployment via `setUserWallet` (see deploy/04_Wiring.ts). Remains
    /// optional — the standard `mintModel(...)` path from EOAs is unaffected.
    address public userWallet;
    uint256 private _nextTokenId = 1;

    mapping(uint256 => IModelNFT.ModelMetadata) private _models;
    mapping(uint256 => Version[]) private _versions;
    mapping(uint256 => bytes32[]) private _tags;
    mapping(address => uint256) public pendingWithdrawals;

    modifier onlyUserWallet() {
        if (msg.sender != userWallet) revert ModelNFT_NotUserWallet(msg.sender);
        _;
    }

    constructor(address payable _treasury)
        ERC721("Synapse Model", "SMODEL")
        Ownable(msg.sender)
    {
        if (_treasury == address(0)) revert ModelNFT_ZeroAddress();
        treasury = _treasury;
        mintFee = 0.001 ether;
    }

    /// @notice Mint a model NFT.
    /// @param modelCID    IPFS CID of the encrypted model weights bundle.
    /// @param metadataCID IPFS CID of the metadata JSON (name, description, thumbnail).
    /// @param framework   bytes32 short string ("pytorch", "tensorflow", etc.).
    /// @param pipelineTag bytes32 HF-style pipeline tag (see SCHEMAS.md §4).
    /// @param license     bytes32 SPDX-like license id.
    /// @param tags_       search tags (bounded by `MAX_TAGS`).
    /// @dev Overpayment (`msg.value > mintFee`) is credited back to caller via `pendingWithdrawals`.
    function mintModel(
        string calldata modelCID,
        string calldata metadataCID,
        bytes32 framework,
        bytes32 pipelineTag,
        bytes32 license,
        bytes32[] calldata tags_
    ) external payable nonReentrant returns (uint256 tokenId) {
        return _mintModel(msg.sender, modelCID, metadataCID, framework, pipelineTag, license, tags_, msg.value);
    }

    /// @notice UserWallet-sponsored mint. Minted to `creator`, fee + overpayment routed
    /// to `creator`'s `pendingWithdrawals` as with the standard path.
    /// @dev Gated to UserWallet via `onlyUserWallet`. `msg.value` arrives from
    /// `UserWallet.pay{value:...}(...)` which has already debited `creator`'s balance
    /// and enforced daily/monthly limits.
    function mintModelFor(
        address creator,
        string calldata modelCID,
        string calldata metadataCID,
        bytes32 framework,
        bytes32 pipelineTag,
        bytes32 license,
        bytes32[] calldata tags_
    ) external payable nonReentrant onlyUserWallet returns (uint256 tokenId) {
        return _mintModel(creator, modelCID, metadataCID, framework, pipelineTag, license, tags_, msg.value);
    }

    function _mintModel(
        address creator,
        string calldata modelCID,
        string calldata metadataCID,
        bytes32 framework,
        bytes32 pipelineTag,
        bytes32 license,
        bytes32[] calldata tags_,
        uint256 msgValue
    ) internal returns (uint256 tokenId) {
        if (bytes(modelCID).length == 0 || bytes(metadataCID).length == 0) revert ModelNFT_EmptyCID();
        uint256 fee = mintFee;
        if (msgValue < fee) revert ModelNFT_InsufficientMintFee(msgValue, fee);
        uint256 tlen = tags_.length;
        if (tlen > MAX_TAGS) revert ModelNFT_TooManyTags(tlen, MAX_TAGS);

        tokenId = _nextTokenId;
        unchecked { _nextTokenId = tokenId + 1; }

        _models[tokenId] = IModelNFT.ModelMetadata({
            modelCID:    modelCID,
            metadataCID: metadataCID,
            creator:     creator,
            createdAt:   uint32(block.timestamp),
            framework:   framework,
            pipelineTag: pipelineTag,
            license:     license
        });

        // Pull-payment: credit mint fee to treasury; refund any overpayment to creator.
        pendingWithdrawals[treasury] += fee;
        if (msgValue > fee) {
            unchecked { pendingWithdrawals[creator] += msgValue - fee; }
        }

        // _safeMint rejects unsafe contract recipients — correct for tradeable NFTs.
        _safeMint(creator, tokenId);
        _setTokenURI(tokenId, string.concat("ipfs://", metadataCID));

        emit ModelMinted(tokenId, creator, modelCID, metadataCID, pipelineTag, framework, license);

        if (tlen > 0) {
            _tags[tokenId] = tags_;
            for (uint256 i; i < tlen; ) {
                emit ModelTagged(tokenId, tags_[i]);
                unchecked { ++i; } // bounded by tlen <= MAX_TAGS
            }
        }

        // Fire creator-centric badge hook. try/catch so a broken BadgeSBT can't brick minting.
        if (address(badges) != address(0)) {
            try badges.checkAndAward(creator, tokenId) {} catch {}
        }
    }

    /// @notice Append a new version to an existing model. Only current NFT owner may call.
    /// @dev Also overwrites the top-level `modelCID` / `metadataCID` pointers so `tokenURI`
    /// and `Marketplace.hasAccess` always refer to the latest version (see SCHEMAS.md §2.1).
    function addVersion(
        uint256 tokenId,
        string calldata modelCID,
        string calldata metadataCID,
        string calldata changelog
    ) external {
        if (_ownerOf(tokenId) != msg.sender) revert ModelNFT_NotTokenOwner();
        if (bytes(modelCID).length == 0 || bytes(metadataCID).length == 0) revert ModelNFT_EmptyCID();

        _versions[tokenId].push(Version({
            modelCID:    modelCID,
            metadataCID: metadataCID,
            changelog:   changelog,
            timestamp:   uint32(block.timestamp)
        }));

        IModelNFT.ModelMetadata storage m = _models[tokenId];
        m.modelCID    = modelCID;
        m.metadataCID = metadataCID;
        _setTokenURI(tokenId, string.concat("ipfs://", metadataCID));

        uint256 versionIndex = _versions[tokenId].length; // 1-indexed
        emit VersionAdded(tokenId, versionIndex, modelCID, metadataCID, changelog);
    }

    /// @notice Pull accrued mint-fee credits (treasury) or overpayment refunds (anyone).
    function withdraw() external nonReentrant {
        uint256 amt = pendingWithdrawals[msg.sender];
        if (amt == 0) revert ModelNFT_NothingToWithdraw();
        pendingWithdrawals[msg.sender] = 0;
        (bool ok, ) = payable(msg.sender).call{value: amt}("");
        if (!ok) revert ModelNFT_WithdrawFailed();
    }

    // --- owner setters ---

    /// @notice Wire BadgeSBT after its deployment (circular-deploy hack, see Phase 1 §1.1).
    function setBadgeSBT(IBadgeSBT b) external onlyOwner {
        if (address(b) == address(0)) revert ModelNFT_ZeroAddress();
        badges = b;
    }

    function setTreasury(address payable t) external onlyOwner {
        if (t == address(0)) revert ModelNFT_ZeroAddress();
        treasury = t;
    }

    function setMintFee(uint96 f) external onlyOwner { mintFee = f; }

    /// @notice Wire UserWallet so users can mint via the sponsored `mintModelFor` path.
    /// @dev Passing address(0) disables `mintModelFor`. Idempotent-safe (see deploy/04_Wiring.ts).
    function setUserWallet(address w) external onlyOwner {
        userWallet = w;
    }

    // --- views ---

    function model(uint256 tokenId) external view returns (IModelNFT.ModelMetadata memory) {
        return _models[tokenId];
    }

    function versions(uint256 tokenId) external view returns (Version[] memory) {
        return _versions[tokenId];
    }

    /// @notice Paged `versions` reader (for models with very long history).
    function versionsPaged(uint256 tokenId, uint256 offset, uint256 limit)
        external view returns (Version[] memory out)
    {
        Version[] storage all_ = _versions[tokenId];
        uint256 len = all_.length;
        if (offset >= len) return out;
        uint256 end = offset + limit;
        if (end > len) end = len;
        out = new Version[](end - offset);
        for (uint256 i = offset; i < end; ) {
            out[i - offset] = all_[i];
            unchecked { ++i; }
        }
    }

    function latestMetadataCID(uint256 tokenId) external view returns (string memory) {
        return _models[tokenId].metadataCID;
    }

    function tags(uint256 tokenId) external view returns (bytes32[] memory) {
        return _tags[tokenId];
    }

    // --- OZ v5 multi-inheritance overrides ---

    function _update(address to, uint256 tokenId, address auth)
        internal override(ERC721, ERC721Enumerable) returns (address)
    {
        return super._update(to, tokenId, auth);
    }

    function _increaseBalance(address account, uint128 value)
        internal override(ERC721, ERC721Enumerable)
    {
        super._increaseBalance(account, value);
    }

    function tokenURI(uint256 tokenId)
        public view override(ERC721, ERC721URIStorage) returns (string memory)
    {
        return super.tokenURI(tokenId);
    }

    function supportsInterface(bytes4 id)
        public view override(ERC721, ERC721Enumerable, ERC721URIStorage) returns (bool)
    {
        return super.supportsInterface(id);
    }
}

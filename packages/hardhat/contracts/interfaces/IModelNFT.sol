// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

/// @title IModelNFT — surface used by peripheral contracts (BadgeSBT, Marketplace).
interface IModelNFT {
    struct ModelMetadata {
        string  modelCID;
        string  metadataCID;
        address creator;
        uint32  createdAt;
        bytes32 framework;
        bytes32 pipelineTag;
        bytes32 license;
    }

    function ownerOf(uint256 tokenId) external view returns (address);
    function totalSupply() external view returns (uint256);
    function model(uint256 tokenId) external view returns (ModelMetadata memory);
}

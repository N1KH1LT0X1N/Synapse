// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

/// @title IUserWallet — surface used by Marketplace.
/// @dev `debit` is intentionally absent — removed in SCHEMA_VERSION 0.2.0.
interface IUserWallet {
    function credit(address user, uint256 amount) external payable;
    function spendAndCheck(address user, uint256 amount) external;
}

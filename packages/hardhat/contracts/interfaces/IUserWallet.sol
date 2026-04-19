// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

/// @title IUserWallet — surface used by Marketplace and sponsored targets.
/// @dev `debit` is intentionally absent — all outflows are user-initiated via `pay`.
interface IUserWallet {
    // Marketplace-only callbacks (legacy msg.value escrow path).
    function credit(address user, uint256 amount) external payable;
    function spendAndCheck(address user, uint256 amount) external;

    // User-initiated sponsored-call relay. Pulls `amount` from caller's balance,
    // enforces daily/monthly limits, and forwards a `value: amount` call to `target`.
    function pay(address target, uint256 amount, bytes calldata data)
        external
        returns (bytes memory);

    // Views.
    function balance(address user) external view returns (uint256);
    function remainingDaily(address user) external view returns (uint256);
    function remainingMonthly(address user) external view returns (uint256);
    function sponsoredTargets(address target) external view returns (bool);
}

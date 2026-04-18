// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";

/// @title UserWallet
/// @notice Credit-only overpayment wallet + daily/monthly spend limits.
/// @dev `debit` was removed in SCHEMA_VERSION 0.2.0 — Marketplace never pulls ETH from here;
/// spending is tracked via `spendAndCheck` against off-chain-escrowed ETH in the Marketplace.
contract UserWallet is Ownable, ReentrancyGuardTransient {
    /// @dev 1 slot: uint128 + uint128 = 32B.
    struct Limits {
        uint128 dailyLimit;
        uint128 monthlyLimit;
    }

    /// @dev 2 slots: (uint128 + uint128) | (uint32 + uint32 + 24B slack).
    struct Usage {
        uint128 spentToday;
        uint128 spentThisMonth;
        uint32  lastDay;
        uint32  lastMonth;
    }

    // --- errors ---
    error UW_ZeroAddress();
    error UW_OnlyMarketplace();
    error UW_ZeroAmount();
    error UW_AmountTooLarge(uint256 amount);
    error UW_InsufficientBalance(uint256 have, uint256 want);
    error UW_WithdrawFailed();
    error UW_ValueMismatch(uint256 msgValue, uint256 amount);
    error UW_DailyLimitExceeded(uint128 wouldSpend, uint128 limit);
    error UW_MonthlyLimitExceeded(uint128 wouldSpend, uint128 limit);

    // --- storage ---
    address public marketplace;
    mapping(address => uint256) public balance;
    mapping(address => Limits)  public limits;
    mapping(address => Usage)   public usage;

    uint32 private constant DAY_SEC   = 1 days;
    uint32 private constant MONTH_SEC = 30 days;

    modifier onlyMarketplace() {
        if (msg.sender != marketplace) revert UW_OnlyMarketplace();
        _;
    }

    constructor() Ownable(msg.sender) {}

    /// @notice User tops up their credit balance.
    function deposit() external payable {
        if (msg.value == 0) revert UW_ZeroAmount();
        balance[msg.sender] += msg.value;
    }

    /// @notice User withdraws their credit. CEI; nonReentrant.
    function withdraw(uint256 amount) external nonReentrant {
        if (amount == 0) revert UW_ZeroAmount();
        uint256 bal = balance[msg.sender];
        if (amount > bal) revert UW_InsufficientBalance(bal, amount);
        unchecked { balance[msg.sender] = bal - amount; }
        (bool ok, ) = payable(msg.sender).call{value: amount}("");
        if (!ok) revert UW_WithdrawFailed();
    }

    /// @notice User sets their own spending limits. 0 == unlimited.
    /// @dev Does NOT reset existing window usage; otherwise limits could be cheese-reset.
    function setLimits(uint128 daily, uint128 monthly) external {
        limits[msg.sender] = Limits({ dailyLimit: daily, monthlyLimit: monthly });
    }

    /// @notice Marketplace credits overpayment refunds here (pull-payment from Marketplace's pov).
    /// @dev msg.value MUST equal `amount` — Marketplace forwards ETH 1:1.
    function credit(address user, uint256 amount) external payable onlyMarketplace {
        if (msg.value != amount) revert UW_ValueMismatch(msg.value, amount);
        balance[user] += amount;
    }

    /// @notice Marketplace records a spend against the user's daily/monthly windows.
    /// Reverts if it would exceed limits. Does NOT move ETH — the spend is already escrowed in Marketplace.
    function spendAndCheck(address user, uint256 amount) external onlyMarketplace {
        if (amount > type(uint128).max) revert UW_AmountTooLarge(amount);
        uint128 a = uint128(amount);

        Limits memory lim = limits[user];
        Usage memory u = usage[user];

        uint32 nowDay   = uint32(block.timestamp / DAY_SEC);
        uint32 nowMonth = uint32(block.timestamp / MONTH_SEC);
        if (u.lastDay != nowDay)     { u.spentToday = 0;     u.lastDay = nowDay; }
        if (u.lastMonth != nowMonth) { u.spentThisMonth = 0; u.lastMonth = nowMonth; }

        // daily window — only track when a limit is set (limit==0 means unlimited,
        // and remainingDaily() already returns uint256.max in that case).
        if (lim.dailyLimit > 0) {
            uint256 newToday = uint256(u.spentToday) + a;
            if (newToday > lim.dailyLimit) {
                // newToday <= uint128.max + uint128.max = uint129 worth; safe to downcast after cap.
                revert UW_DailyLimitExceeded(
                    newToday > type(uint128).max ? type(uint128).max : uint128(newToday),
                    lim.dailyLimit
                );
            }
            u.spentToday = uint128(newToday); // bounded by dailyLimit <= uint128.max
        }

        // monthly window — same policy.
        if (lim.monthlyLimit > 0) {
            uint256 newMonth = uint256(u.spentThisMonth) + a;
            if (newMonth > lim.monthlyLimit) {
                revert UW_MonthlyLimitExceeded(
                    newMonth > type(uint128).max ? type(uint128).max : uint128(newMonth),
                    lim.monthlyLimit
                );
            }
            u.spentThisMonth = uint128(newMonth);
        }

        usage[user] = u;
    }

    /// @notice Remaining spend today. `type(uint256).max` means "no limit set".
    function remainingDaily(address user) external view returns (uint256) {
        Limits memory lim = limits[user];
        if (lim.dailyLimit == 0) return type(uint256).max;
        Usage memory u = usage[user];
        uint32 nowDay = uint32(block.timestamp / DAY_SEC);
        uint128 spent = u.lastDay == nowDay ? u.spentToday : 0;
        return spent >= lim.dailyLimit ? 0 : uint256(lim.dailyLimit) - uint256(spent);
    }

    /// @notice Remaining spend this month. `type(uint256).max` means "no limit set".
    function remainingMonthly(address user) external view returns (uint256) {
        Limits memory lim = limits[user];
        if (lim.monthlyLimit == 0) return type(uint256).max;
        Usage memory u = usage[user];
        uint32 nowMonth = uint32(block.timestamp / MONTH_SEC);
        uint128 spent = u.lastMonth == nowMonth ? u.spentThisMonth : 0;
        return spent >= lim.monthlyLimit ? 0 : uint256(lim.monthlyLimit) - uint256(spent);
    }

    /// @notice Wire Marketplace once after deployment.
    function setMarketplace(address mp) external onlyOwner {
        if (mp == address(0)) revert UW_ZeroAddress();
        marketplace = mp;
    }
}

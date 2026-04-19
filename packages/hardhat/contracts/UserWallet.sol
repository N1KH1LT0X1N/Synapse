// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";

/// @title UserWallet
/// @notice Credit account + daily/monthly spend caps + user-initiated sponsored calls.
/// @dev SCHEMA_VERSION 0.3.0.
///
/// Three classes of actors interact with this contract:
///   1. Users — `deposit`, `withdraw`, `setLimits`, `pay`.
///   2. Marketplace — `credit` (refunds), `spendAndCheck` (escrow-path limit bookkeeping).
///   3. Sponsored targets — any contract the owner has allow-listed via
///      `setSponsoredTarget`. Users `pay(target, amount, data)` to fund a call against
///      that target. UserWallet enforces daily/monthly limits once at the pay() boundary
///      and forwards ETH 1:1. Target contracts are expected to trust the `user` argument
///      they receive from UserWallet because `msg.sender == address(this)`.
///
/// `debit()` remains absent by design — no contract can pull ETH from here unilaterally;
/// all outflows require the user to sign the originating transaction.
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
    error UW_TargetNotAuthorised(address target);
    error UW_CallFailed(bytes returnData);

    // --- events ---
    event Deposited(address indexed user, uint256 amount, uint256 newBalance);
    event Withdrew(address indexed user, uint256 amount, uint256 newBalance);
    event Credited(address indexed user, uint256 amount, uint256 newBalance);
    event LimitsSet(address indexed user, uint128 dailyLimit, uint128 monthlyLimit);
    event WalletSpend(
        address indexed user,
        address indexed target,
        uint256 amount,
        bytes4 selector,
        uint256 newBalance
    );
    event SponsoredTargetSet(address indexed target, bool allowed);
    event MarketplaceSet(address indexed marketplace);

    // --- storage ---
    /// @dev The canonical Marketplace — gates `credit` + `spendAndCheck` (legacy flow).
    /// Also automatically mirrored into `sponsoredTargets` by `setMarketplace`.
    address public marketplace;

    /// @dev Allow-list of contracts that `pay()` may invoke on behalf of a user.
    /// Managed by `onlyOwner` — see SECURITY NOTES in CHANGES.md v0.3.0 for the
    /// production-grade hardening path (24h timelock via OZ TimelockController).
    mapping(address => bool) public sponsoredTargets;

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

    // ---------------------------------------------------------------------
    // User-facing: fund, drain, pay
    // ---------------------------------------------------------------------

    /// @notice User tops up their credit balance.
    function deposit() external payable {
        if (msg.value == 0) revert UW_ZeroAmount();
        uint256 bal = balance[msg.sender] + msg.value;
        balance[msg.sender] = bal;
        emit Deposited(msg.sender, msg.value, bal);
    }

    /// @notice User withdraws their credit. CEI; nonReentrant.
    function withdraw(uint256 amount) external nonReentrant {
        if (amount == 0) revert UW_ZeroAmount();
        uint256 bal = balance[msg.sender];
        if (amount > bal) revert UW_InsufficientBalance(bal, amount);
        unchecked { bal = bal - amount; }
        balance[msg.sender] = bal;
        emit Withdrew(msg.sender, amount, bal);
        (bool ok, ) = payable(msg.sender).call{value: amount}("");
        if (!ok) revert UW_WithdrawFailed();
    }

    /// @notice User sets their own spending limits. 0 == unlimited.
    /// @dev Does NOT reset existing window usage; otherwise limits could be cheese-reset.
    function setLimits(uint128 daily, uint128 monthly) external {
        limits[msg.sender] = Limits({ dailyLimit: daily, monthlyLimit: monthly });
        emit LimitsSet(msg.sender, daily, monthly);
    }

    /// @notice User pulls `amount` from their balance, forwards it to `target` with `data`,
    /// and records the spend against daily/monthly limits.
    ///
    /// @dev The call is invoked with `value: amount` and `msg.sender: address(this)`. Target
    /// contracts MUST validate that the caller is this UserWallet before trusting any
    /// `address user` argument encoded in `data` (the standard pattern: `onlyUserWallet`
    /// modifier + `*For(address user, ...)` function).
    ///
    /// Daily/monthly limits are enforced HERE (at the source of funds), not on the target.
    /// Legacy msg.value-based flows still use `spendAndCheck` on the Marketplace side —
    /// the two paths are independent and both contribute to the same per-user usage windows.
    ///
    /// @param target  Allow-listed sponsored contract.
    /// @param amount  Wei to pull from caller's balance and forward to target.
    /// @param data    Calldata for the target (selector + args). The target is responsible
    ///                for validating any `user` argument encoded here.
    /// @return ret    Raw return bytes from the target call.
    function pay(address target, uint256 amount, bytes calldata data)
        external
        nonReentrant
        returns (bytes memory ret)
    {
        if (!sponsoredTargets[target]) revert UW_TargetNotAuthorised(target);
        if (amount == 0) revert UW_ZeroAmount();

        uint256 bal = balance[msg.sender];
        if (amount > bal) revert UW_InsufficientBalance(bal, amount);

        // Enforce limits BEFORE debiting — cheaper on revert (no storage write to balance).
        _recordSpend(msg.sender, amount);

        unchecked { bal = bal - amount; }
        balance[msg.sender] = bal;

        bytes4 sel = data.length >= 4 ? bytes4(data[:4]) : bytes4(0);
        emit WalletSpend(msg.sender, target, amount, sel, bal);

        bool ok;
        (ok, ret) = target.call{value: amount}(data);
        if (!ok) revert UW_CallFailed(ret);
    }

    // ---------------------------------------------------------------------
    // Marketplace-only (legacy msg.value escrow path)
    // ---------------------------------------------------------------------

    /// @notice Marketplace credits overpayment refunds here (pull-payment from Marketplace's pov).
    /// @dev msg.value MUST equal `amount` — Marketplace forwards ETH 1:1.
    function credit(address user, uint256 amount) external payable onlyMarketplace {
        if (msg.value != amount) revert UW_ValueMismatch(msg.value, amount);
        uint256 bal = balance[user] + amount;
        balance[user] = bal;
        emit Credited(user, amount, bal);
    }

    /// @notice Marketplace records a spend against the user's daily/monthly windows for the
    /// LEGACY msg.value escrow path (user paid ETH directly from EOA, Marketplace just
    /// bookkeeps the window). For the sponsored-call path this is a no-op because `pay()`
    /// already ran the same accounting.
    function spendAndCheck(address user, uint256 amount) external onlyMarketplace {
        _recordSpend(user, amount);
    }

    // ---------------------------------------------------------------------
    // Owner wiring
    // ---------------------------------------------------------------------

    /// @notice Wire the canonical Marketplace. Automatically allow-lists it for `pay()`.
    /// @dev Re-callable so the admin can repoint after a Marketplace upgrade; the old
    /// address retains its `sponsoredTargets` flag unless explicitly cleared.
    function setMarketplace(address mp) external onlyOwner {
        if (mp == address(0)) revert UW_ZeroAddress();
        marketplace = mp;
        if (!sponsoredTargets[mp]) {
            sponsoredTargets[mp] = true;
            emit SponsoredTargetSet(mp, true);
        }
        emit MarketplaceSet(mp);
    }

    /// @notice Add / remove a contract from the `pay()` allow-list.
    /// @dev **SECURITY:** grants the target the ability to receive user-funded ETH when the
    /// user signs a `pay()` tx for it. Target contracts MUST implement `msg.sender`
    /// validation before trusting any `address user` argument in their sponsored entry
    /// point. See production-grade hardening note in the contract-level comment.
    function setSponsoredTarget(address target, bool allowed) external onlyOwner {
        if (target == address(0)) revert UW_ZeroAddress();
        sponsoredTargets[target] = allowed;
        emit SponsoredTargetSet(target, allowed);
    }

    // ---------------------------------------------------------------------
    // Views
    // ---------------------------------------------------------------------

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

    // ---------------------------------------------------------------------
    // Internals
    // ---------------------------------------------------------------------

    /// @dev Shared limit-window accounting. Called from both `spendAndCheck` (legacy
    /// msg.value path) and `pay` (sponsored-call path). Both paths converge on the same
    /// `usage[user]` windows so daily/monthly caps apply regardless of which path is used.
    function _recordSpend(address user, uint256 amount) internal {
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
}

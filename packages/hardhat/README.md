# Synapse — Smart Contracts (Person A)

> **Status (pre-commit snapshot):** 75 unit + property tests passing · Slither clean (documented false-positives only) · 6-contract deploy verified end-to-end · all contracts ≤ 12.5 KiB / EIP-170.

This package owns every line of Solidity in `packages/hardhat/`. It implements the six contracts that back the Synapse AI marketplace. All design decisions are anchored to the canonical docs in `../../docs/` — this README is the **operational** companion (what we built, how to run it, how to understand it).

---

## 1. Quick-start (for a reviewer)

```bash
# from packages/hardhat/
npm install                       # one-time
npx hardhat compile               # 37 Solidity files, evm target = cancun
npx hardhat test                  # 75 tests, ~3 s
REPORT_GAS=true npx hardhat test  # with gas report
npx hardhat coverage              # solidity-coverage
npx hardhat size-contracts        # EIP-170 headroom check
npx hardhat deploy --network hardhat  # sanity-deploy all 6 contracts + wire
npx hardhat deploy --network sepolia   # live deploy (needs DEPLOYER_PRIVATE_KEY env)
```

Slither runs via the MCP or shell:

```bash
# local CLI (requires `pip install slither-analyzer`)
slither . --config-file slither.config.json
```

---

## 2. What's in this package

```
packages/hardhat/
├── contracts/
│   ├── ModelNFT.sol           Layer-1 attribution + ERC-721 catalog
│   ├── Marketplace.sol        Sessions, subscriptions, revenue splits (the hub)
│   ├── ComputeRegistry.sol    Node staking + weighted selection + anti-dip
│   ├── UserWallet.sol         Overpayment credit + daily/monthly spend caps
│   ├── Reputation.sol         Per-model ratings + usage counts
│   ├── BadgeSBT.sol           EIP-5192 soulbound achievement badges
│   └── interfaces/            One interface per peripheral (lean surface)
├── test/
│   ├── fixtures.ts            Shared `deployAll` + `mintListAndRegisterNode`
│   ├── Marketplace.test.ts    Most of the invariants (22 tests)
│   ├── Distribute.fuzz.test.ts  fast-check property tests (3 invariants)
│   ├── Sponsored.test.ts        End-to-end pay() → *For flows (8 tests)
│   └── <5 more files>
├── deploy/                    hardhat-deploy scripts (00 → 04)
├── scripts/                   seed.ts, verify.ts
├── hardhat.config.ts          Solidity 0.8.26 / cancun / viaIR / OZ v5.1+
└── slither.config.json        Static analysis config
```

The rest of the monorepo (backend, ponder, frontend) depends on this package producing:

1. Stable ABIs (consumed by Person C's Ponder indexer + Person D's wagmi hooks).
2. Frozen event signatures (documented in `../../docs/00_OVERVIEW.md §5.2`).
3. Verified deploy addresses (committed to `deployments/<network>/*.json`).

---

## 3. The six contracts — plain-English tour

### 3.1 `ModelNFT.sol` — _the catalog_

Each AI model is represented by **one ERC-721 token**. Minted by the creator for a small ETH fee that flows into the treasury via pull-payment.

- **Base**: OpenZeppelin v5 `ERC721` + `ERC721Enumerable` (for `totalSupply()` / enumeration) + `ERC721URIStorage` (so each token can have its own IPFS URI).
- **Attribution** (`creator` field) is **immutable** — set at mint, never updated. Ownership (`ownerOf`) can change freely via standard `transferFrom`. Badges therefore follow the creator (see §3.6), not whoever currently holds the NFT.
- **Versions**: `addVersion()` appends to a linked-list-like array and **overwrites** the top-level `modelCID` / `metadataCID` pointers so `tokenURI` always returns the latest. Old versions remain queryable via `versions(tokenId)` / `versionsPaged`.
- **Refund discipline**: overpaying the `mintFee` credits the difference to `pendingWithdrawals[msg.sender]` — the user calls `withdraw()` to pull it. No `call{value}(...)` inside the mint path means malicious `fallback`s can't DoS minting.
- **Badge hook**: after a successful mint, `try badges.checkAndAward(creator, tokenId) {} catch {}`. The try-catch prevents a broken SBT contract from blocking the mint.

**Why `_safeMint` and not `_mint`?** Because the model NFT is a _tradable asset_ — we need to reject transfers to contracts that don't implement `onERC721Received`. Contrast with BadgeSBT where we deliberately use `_mint` since the badge can never be transferred.

**Key reads**: [OpenZeppelin ERC721 docs](https://docs.openzeppelin.com/contracts/5.x/erc721) · [EIP-721](https://eips.ethereum.org/EIPS/eip-721)

### 3.2 `Marketplace.sol` — _the hub_

Owns **listings, subscriptions, two-phase sessions, revenue splits, and pull-payment withdrawals**. This is the largest contract (~12 KiB) and the one that coordinates every other contract.

#### State model

- **`Pricing`**: per-token tuple of `(ppIn, ppOut, subPerDay, listed)`.
- **`Session`**: per-request struct carrying the user, node, escrow, **snapshotted prices** (`ppInSnap` / `ppOutSnap`), and settled flag.
- **Collaborators**: `address[] payees` + `uint16[] splitBps` (Σ must be exactly `10_000`, ≤ 10 entries).
- **`subscriptionExpiry[tokenId][user]`**: `uint32` UNIX seconds; `≥ block.timestamp` = active.
- **`pendingWithdrawals[addr]`**: the pull-payment ledger.

#### Two-phase settlement (the critical flow)

```
purchaseInference(tokenId, maxTokens) payable
  → escrow uint128(maxTokens × (ppIn + ppOut))
  → snapshot ppIn / ppOut into Session
  → registry.selectNode(pipelineTag)
  → registry.bumpOpenSessions(node, inc=true)    ← anti-dip pin
  → emit InferenceRequested(sessionId, ...)

                    ... off-chain: node runs inference ...

settleInference(sessionId, inTok, outTok, latency, resultHash)
  → actualCost = inTok × s.ppInSnap + outTok × s.ppOutSnap  ← SNAPSHOT, not live
  → actualCost = min(actualCost, s.escrow)                   ← ESCROW_CAP
  → refund = s.escrow - actualCost                           ← to user
  → _distribute(actualCost) across treasury / node / payees
  → registry.recordCall(node, true, latency)
  → registry.bumpOpenSessions(node, inc=false)               ← release pin
  → badges.checkAndAward(...) try/catch                       ← opportunistic
  → emit InferenceSettled(sessionId, ...)
```

**Why snapshotted prices?** A malicious NFT owner could otherwise call `list(tokenId, 100×ppIn, ..., ...)` between a user's `purchaseInference` and `settleInference`, forcing the node to charge the old escrow at the _new_ ruinous rate. By freezing `(ppIn, ppOut)` into the `Session` struct at request time, the user's economic deal is locked. Owner re-pricing only affects **future** purchases. This is **F12** in the review doc.

**Why `bumpOpenSessions`?** Without it, a node could accept ETH-denominated subscription pre-pays or freshly-escrowed sessions, then immediately `deregister()` and walk off with the stake. The counter forces every session to either settle or time-out before the node can exit.

**Reclaim path**: after `SESSION_TIMEOUT` (1 hour), _anyone_ can call `reclaimExpiredSession(sessionId)` — escrow refunds to the user, node is slashed in reputation (`recordCall(node, false, 0)`), and the open-session counter decrements. Anyone-callable is safe because the refund target is the session's stored `s.user`, not `msg.sender`.

#### Revenue split (`_distribute`)

```
amount
  ├── protocolCut  = amount × protocolFeeBps / 10_000   → treasury           kind=0
  ├── nodeCut      = amount × nodeFeeBps     / 10_000   → selected node      kind=1
  └── revenueShare = amount - protocolCut - nodeCut
        ├── if no collaborators: all to ownerOf(tokenId)                     kind=2
        └── else: Σ (revenueShare × bps_i / 10_000) to collaborator_i        kind=2
                  any dust (≤ collaborators.length wei) → ownerOf(tokenId)
```

Every increment emits both `Distributed(tokenId, payee, amount, kind)` (for the Ponder indexer's earnings feed) and `Withdrawable(payee, pendingBalance)` (for the frontend's tx drawer). The `kind` enum — `0=protocol / 1=node / 2=creator-or-collab` — is the same numbering shared with off-chain consumers.

**Invariant `DISTRIBUTE_EXACT`**: `protocolCut + nodeCut + Σshares + dust == amount`. Verified in `test/Distribute.fuzz.test.ts` with 25 × 15 × 10 randomized inputs.

#### Anti-rug fee updates

`setFees(newProtocol, newNode)` is owner-only with three guardrails:

1. **Absolute cap**: `newProtocol + newNode ≤ 3000` (30%) — `MP_FeeTooHigh`.
2. **Per-call delta cap**: each component can only rise by `≤ MAX_FEE_DELTA_BPS` (100 bps = +1pp) per call — `MP_FeeJumpTooLarge`. Going 2.5% → 5% requires 3 separate txs across 3 blocks.
3. **`FeesChanged(prevP, prevN, newP, newN, admin)` event** — the frontend subscribes and surfaces a warning banner to active subscribers.

Lowering fees is unconstrained; only **increases** are rate-limited. This is a soft-timelock substitute for a real `TimelockController`, which a production deploy should use.

#### Lit ACL hook

```solidity
function hasAccess(uint256 tokenId, address user) external view returns (bool) {
  return modelNFT.ownerOf(tokenId) == user || hasActiveSubscription(tokenId, user);
}
```

This is what Lit Protocol's `evmContractConditions` calls to decide whether to release the model-decryption shares. Owners always have access; subscribers are in-window access; everyone else is denied. (`hasUsed(tokenId, user)` on Reputation also grants "has at least one paid call" access — handy but currently the frontend reads only the owner/subscriber path.)

**Key reads**: [pull-payment pattern](https://docs.soliditylang.org/en/v0.8.26/common-patterns.html#withdrawal-from-contracts) · [ReentrancyGuardTransient (EIP-1153)](https://docs.openzeppelin.com/contracts/5.x/api/utils#ReentrancyGuardTransient) · [Lit evmContractConditions](https://developer.litprotocol.com/concepts/access-control-concept)

### 3.3 `ComputeRegistry.sol` — _the dispatcher_

Nodes stake ≥ `0.001 ETH`, declare supported `bytes32` pipeline tags, and Marketplace selects one per inference via a weighted-ish formula:

```
score = (successfulCalls + 1) × stake × 1e12
        / ((totalCalls + 1) × (medianLatencyMs + 100))
        + tie_breaker
```

- **Multiplication before division** (Slither finding remediated): we multiply all three numerator terms first, then divide, then add `tie`. This preserves precision for low-volume nodes.
- **Scan cap**: at most 50 candidates are scored per `selectNode` call (gas bound). When the tag has > 50 candidates, the scan start offset is pseudo-random (`keccak256(prev-blockhash, tag) % total`) so registration-spam at index 0 can't permanently starve legit nodes further down the list. The PRNG is **not** security-critical entropy — just sampling; a miner cannot rig their own bid toward themselves for a meaningful profit (the node still gets selected on merit for 49 of 50 scanned entries).
- **EWMA latency**: `recordCall(success, latency)` folds `0.9·prev + 0.1·sample` into `medianLatencyMs`. Reclaim timeouts (`(false, 0)`) are _not_ folded in — the reputation hit is already the success-rate drop.
- **`openSessions` counter**: the anti-dip guarantee. `bumpOpenSessions(node, inc)` is `onlyMarketplace` and pairs every `purchaseInference` with a matching `settleInference` / `reclaimExpiredSession`. `deregister()` reverts `CR_HasOpenSessions` if the counter is non-zero.
- **`DEFAULT_MEDIAN_LATENCY_MS = 2000`** seeds new nodes at a realistic baseline so a fresh registration with zero history doesn't dominate the `score` formula (A1b fix).

### 3.4 `UserWallet.sol` — _credit buffer + spend caps + sponsored-call relay_

SCHEMA 0.3.0 made UserWallet the **primary funding source** for all paid actions:

1. **Deposit / withdraw**: Users pre-fund their on-chain balance via `deposit()` and pull it back with `withdraw(amount)`.
2. **Credit (refunds)**: Marketplace calls `credit(user, amount)` (with `msg.value == amount`) when `settleInference` issues a refund. The refund lands in the user's wallet balance, not their EOA.
3. **Spend caps**: users set `(dailyLimit, monthlyLimit)` in wei (0 = unlimited). Both `spendAndCheck` (legacy Marketplace path) and `pay()` enforce these.
4. **`pay(target, amount, data)`**: The sponsored-call relay. User calls `wallet.pay(marketplace, cost, subscribeFor(user, tokenId, days))` — one MetaMask signature. UserWallet debits balance, enforces limits, calls `target.call{value: amount}(data)`, and emits `WalletSpend`. If the target reverts, UserWallet reverts with `UW_CallFailed`.
5. **`sponsoredTargets` allow-list**: Only owner can `setSponsoredTarget(addr, bool)`. `setMarketplace` auto-adds Marketplace.

The target contracts (`Marketplace`, `ModelNFT`, `ComputeRegistry`) expose `*For(user, ...)` variants guarded by `onlyUserWallet` — these accept the user address from calldata because `msg.sender` is the wallet contract.

### 3.5 `Reputation.sol` — _ratings + usage_

Minimal ledger. Only users who actually consumed an inference for `tokenId` can rate it.

- `onInferenceServed(tokenId, user)` (onlyMarketplace) sets `hasUsed[tokenId][user] = true` and increments `usageCount[tokenId]`.
- `rateModel(tokenId, score)` requires `hasUsed && !hasRated && 1 ≤ score ≤ 5`, then writes the rating.
- `averageRating(tokenId)` returns `(sum × 100) / count` — i.e. two-decimal precision scaled 100..500 (450 = 4.50★). The `×100` scaling is applied here rather than pre-scaled on-chain, and the Ponder handler mirrors the formula identically (see `docs/SCHEMAS.md §2.3`).

Packed into one `RatingStats` struct (3 words) for SLOAD efficiency on BadgeSBT's hot path.

### 3.6 `BadgeSBT.sol` — _soulbound career achievements_

An **EIP-5192 soulbound** ERC-721 — `locked()` always returns `true`, and `_update` reverts any transfer where both `from` and `to` are non-zero (i.e., only mint and burn allowed).

Five kinds:

| #   | Kind                        | Trigger                      | Check                                                                     |
| --- | --------------------------- | ---------------------------- | ------------------------------------------------------------------------- |
| 0   | `FIRST_MODEL`               | creator mints their first    | `creator == user` on mint                                                 |
| 1   | `TEN_MODELS`                | creator's 10th mint          | `creatorModelCount[user] >= 10`                                           |
| 2   | `HUNDRED_INFERENCES_SERVED` | model crosses 100 usages     | `reputation.usageCount(tokenId) >= 100` AND `user == ownerOf(tokenId)`    |
| 3   | `TOP_RATED`                 | model ≥4.5★ with ≥10 ratings | `averageRating ≥ 450 && totalRatings ≥ 10` AND `user == ownerOf(tokenId)` |
| 4   | `EARLY_ADOPTER`             | demo seed                    | owner-only `awardEarlyAdopter(user)`                                      |

**Why creator-centric for #0, #1 and owner-centric for #2, #3?** Because badges are _careers_, not _portfolios_. If Alice mints a model and sells it to Bob, Alice keeps her `FIRST_MODEL` badge (she is still the creator of _something_), but Bob — who now owns the model — earns `TOP_RATED` when it hits 4.5★ under his stewardship.

All awards are idempotent via `has[user][kind]`. Marketplace and ModelNFT call `checkAndAward` wrapped in `try/catch` so a broken SBT can't brick minting or settlement.

**`_mint` instead of `_safeMint`**: badges can never be transferred onward, so the `onERC721Received` callback is pointless and actively harmful — it would reject delivery to a Safe multisig that doesn't implement the hook.

**Key reads**: [EIP-5192 (Minimal Soulbound NFT)](https://eips.ethereum.org/EIPS/eip-5192) · [Soulbound Tokens intro](https://vitalik.ca/general/2022/01/26/soulbound.html)

---

## 4. How the contracts talk to each other

```
              ┌─────────────────────────────────────────────────┐
              │                                                 │
              │          ┌──────── ModelNFT ─────────┐          │
              │          │  creator, ownerOf, model, │          │
              │          │  versions, setBadgeSBT    │          │
              │          └──────┬────────┬───────────┘          │
              │      mintModel  │        │ ownerOf(), model()   │
              │                 ▼        │                      │
              │          ┌──────────┐    │                      │
              │          │ BadgeSBT │◄───┘                      │
              │          │(soulbound)│                          │
              │          └────┬─────┘                           │
              │       checkAndAward│ awardEarlyAdopter          │
              │                 ▲                               │
              │                 │                               │
┌──────────┐  │         ┌───────┴──────── Marketplace ──────┐   │  ┌────────────┐
│  User    │──┼────────►│                                   │◄──┼──│ Node       │
│  (EOA)   │  │ value   │  purchaseInference, subscribe,    │   │  │ (EOA)      │
└──────────┘  │         │  settleInference, reclaim,        │   │  └────────────┘
              │         │  withdraw, list, setCollaborators │   │
              │         └──┬──────────┬──────────┬──────────┘   │
              │     credit │ spendAndCheck       │ recordCall   │
              │            │          │          │ bumpOpenSess │
              │            ▼          ▼          ▼              │
              │      ┌──────────┐ ┌──────┐ ┌────────────────┐   │
              │      │UserWallet│ │Reput.│ │ComputeRegistry │   │
              │      │          │ │      │ │ (stake, select │   │
              │      │ credit   │ │      │ │  nodesByTask)  │   │
              │      │ spend    │ │      │ │                │   │
              │      │ limits   │ │      │ │                │   │
              │      └──────────┘ └──────┘ └────────────────┘   │
              └─────────────────────────────────────────────────┘
```

**Deploy order** (enforced by `deploy/00 → 04`):

```
1. ModelNFT(treasury)
2. ComputeRegistry(), Reputation(), UserWallet()     ← independent
3. BadgeSBT(modelNFT, reputation)                    ← needs modelNFT + rep
4. Marketplace(modelNFT, registry, rep, badges, wallet, treasury)
5. Wire setMarketplace on registry/rep/wallet/badges + setBadgeSBT on modelNFT
6. Wire setUserWallet on modelNFT + registry + setSponsoredTarget on wallet  ← SCHEMA 0.3.0
```

Circular dep is solved by: each peripheral exposes a one-shot `setMarketplace(mp)` setter gated by `Ownable`; Marketplace constructor receives all five peripheral addresses up-front. No upgradeable proxies needed at hackathon scope.

---

## 5. Security posture — what is and isn't guarded

### Enforced in code + tests

| Invariant                                          | Location                                                                                           | How it's proven                                                                                                           |
| -------------------------------------------------- | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| **`ESCROW_CAP`** — `charged ≤ escrow` always       | `Marketplace.settleInference` line with `if (actualCost > esc) actualCost = esc;`                  | Explicit test: node reports 1000×1000 tokens; escrow was only 300; charged clamps to 300, rest refunds.                   |
| **`DISTRIBUTE_EXACT`** — `Σ(credits) == amount`    | `_distribute` dust routing to NFT owner                                                            | `Distribute.fuzz.test.ts` — 25 + 15 + 10 randomized property tests.                                                       |
| **Pull-payment only**                              | `pendingWithdrawals` + `withdraw()` patterns in every contract that holds ETH                      | `ModelNFT.test.ts` "withdraw() is the only ETH outflow path" test checks no outbound `call{value}` exists elsewhere.      |
| **Pricing snapshot (F12)**                         | `Session.ppInSnap / ppOutSnap`                                                                     | "owner cannot grief user by re-pricing mid-session" — re-lists at 100× mid-session, asserts settled at original prices.   |
| **ReentrancyGuardTransient on all ETH-moving fns** | `subscribe`, `purchaseInference`, `settleInference`, `reclaim`, `withdraw`, `deposit`, `mintModel` | Transient storage (EIP-1153 `TSTORE`/`TLOAD`) means the guard costs ~100 gas vs the ~20K of legacy `SSTORE`-based guards. |
| **Soulbound (EIP-5192)**                           | `BadgeSBT._update` revert                                                                          | Dedicated transfer-revert test + `locked() == true` test.                                                                 |
| **Anti-dip node exit (`openSessions`)**            | `ComputeRegistry.deregister` revert + Marketplace bumps                                            | 3 new lifecycle tests: purchase → block dereg → settle/reclaim → allow dereg.                                             |
| **Anti-rug fee jumps**                             | `Marketplace.setFees` delta cap + `FeesChanged` event                                              | 4 dedicated tests (absolute cap, delta cap, soft-timelock increase, unconstrained decrease).                              |

### Accepted Slither findings (documented, not real issues)

| Category                                              | Count | Why accepted                                                                                                                                                                                |
| ----------------------------------------------------- | ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `weak-prng` on `selectNode` scan-offset + tie-breaker | 3     | Not security-critical entropy. A miner can't rig selection toward themselves for ≥ 2% of any fee — economically unexploitable.                                                              |
| `divide-before-multiply` on `selectNode` score        | 1     | **False positive** — our actual code multiplies first (`scoreNum * 1e12`). Slither's MCP is showing cached pre-fix results; current on-disk file at lines 151–154 has the correct ordering. |
| `incorrect-equality` on UserWallet day/month indices  | 2     | `uint32 lastDay == nowDay` is a valid index-equality check, not an address or ETH-amount equality.                                                                                          |
| `uninitialized-local` on accumulator variables        | 4     | Solidity default-zero is the correct initial value for `bestScore`, `sum`, `distributed`, `ceilingCost`.                                                                                    |

Real High/Medium findings flagged and **fixed** during review: precision loss in `selectNode` (multiply-before-divide), reclaim false-positive penalizing EWMA, Badge `_safeMint` delivery failures on contract recipients, `ModelNFT.mintModel` reentrancy via `_safeMint` callback.

### Deliberately out-of-scope (production would add)

- **On-chain dispute resolution** between collaborators. Teams settle off-chain or via the Safe that holds the NFT.
- **Auto-revoke decryption on subscription expiry**. Cryptographically infeasible without per-inference re-encryption.
- **Account / NFT recovery on lost key.** Production: ERC-4337 + social recovery guardians.
- **Timelock on admin setters.** Hackathon uses per-call delta cap (+1pp/call) as a soft substitute; production should deploy behind `TimelockController` with a 7-day delay.
- **VRF for `selectNode`.** Pseudo-randomness via `blockhash` is acceptable at hackathon scale; Chainlink VRF is the production swap (drop-in for the `seed` computation).

---

## 6. Event contract (frozen — C's indexer + D's frontend depend on these)

Canonical signatures in `../../docs/00_OVERVIEW.md §5.2`. Cheat sheet:

```solidity
// ModelNFT
event ModelMinted(uint256 indexed tokenId, address indexed creator, string modelCID, string metadataCID, bytes32 indexed pipelineTag, bytes32 framework, bytes32 license);
event VersionAdded(uint256 indexed tokenId, uint256 versionIndex, string modelCID, string metadataCID, string changelog);
event ModelTagged(uint256 indexed tokenId, bytes32 indexed tag);

// Marketplace
event ModelListed(uint256 indexed tokenId, uint96 ppIn, uint96 ppOut, uint96 subDay);   // zeros = unlist
event CollaboratorsSet(uint256 indexed tokenId, address[] payees, uint16[] bps);
event Subscribed(address indexed user, uint256 indexed tokenId, uint32 expiry, uint256 paid);
event InferenceRequested(bytes32 indexed sessionId, uint256 indexed tokenId, address indexed user, address node, uint32 maxTokens, uint128 escrow);
event InferenceSettled(bytes32 indexed sessionId, uint32 inputTokens, uint32 outputTokens, uint256 charged, uint256 refunded, bytes32 resultHash);
event Distributed(uint256 indexed tokenId, address indexed payee, uint256 amount, uint8 kind);   // kind: 0=proto 1=node 2=creator
event Withdrawable(address indexed payee, uint256 amount);
event FeesChanged(uint16 prevProtocolBps, uint16 prevNodeBps, uint16 newProtocolBps, uint16 newNodeBps, address indexed admin);

// Reputation
event ModelRated(uint256 indexed tokenId, address indexed user, uint8 score);

// ComputeRegistry
event NodeRegistered(address indexed node, string endpoint, bytes32[] tasks, uint128 stake);
event NodeDeregistered(address indexed node);
event CallRecorded(address indexed node, bool success, uint32 latencyMs);

// BadgeSBT
event BadgeAwarded(address indexed user, uint8 kind, uint256 tokenId);   // kind: 0..4
event Locked(uint256 tokenId);   // EIP-5192 — tokenId NOT indexed per EIP text

// UserWallet (SCHEMA 0.3.0)
event Deposited(address indexed user, uint256 amount, uint256 newBalance);
event Withdrew(address indexed user, uint256 amount, uint256 newBalance);
event Credited(address indexed user, uint256 amount);
event LimitsSet(address indexed user, uint256 dailyLimit, uint256 monthlyLimit);
event WalletSpend(address indexed user, address indexed target, uint256 amount, bytes4 selector, uint256 newBalance);
event SponsoredTargetSet(address indexed target, bool allowed);
event MarketplaceSet(address indexed marketplace);
```

Unlist convention: no dedicated `ModelUnlisted`. The Marketplace re-emits `ModelListed(tokenId, 0, 0, 0)` and flips `pricing[tokenId].listed = false`. Ponder derives `listed` as `(ppIn > 0 || ppOut > 0 || subDay > 0)`.

---

## 7. Toolchain + version locks

| Tool                   | Version                           | Why                                                                                    |
| ---------------------- | --------------------------------- | -------------------------------------------------------------------------------------- |
| Solidity               | `0.8.26` (locked, not `^`)        | Cancun EVM (`TSTORE`/`TLOAD` for transient reentrancy guards). Sepolia is post-Dencun. |
| OpenZeppelin Contracts | `^5.1.0`                          | `ReentrancyGuardTransient`, `Ownable(initialOwner)`, `_update` override pattern.       |
| Hardhat                | `^2.22.17`                        | Network toolbox + cancun hardfork support.                                             |
| `hardhat-deploy`       | `^0.12.4`                         | Named accounts, deterministic addresses, idempotent wiring.                            |
| `solidity-coverage`    | `^0.8.13`                         | Line/branch coverage.                                                                  |
| `fast-check`           | `^3.23.1`                         | Property-based (fuzz) tests for `_distribute`.                                         |
| Slither                | via MCP or `slither-analyzer` pip | Static analysis. Config in `slither.config.json`.                                      |

EVM target **must** be `cancun` (set in `hardhat.config.ts`) for transient storage to work.

---

## 8. Further reading (curated, in order of relevance)

- **Project docs** (read first): `docs/00_OVERVIEW.md`, `docs/01_CONTRACTS.md`, `docs/SCHEMAS.md`.
- **EIP-721** (ERC-721 NFT): https://eips.ethereum.org/EIPS/eip-721
- **EIP-5192** (Minimal soulbound token): https://eips.ethereum.org/EIPS/eip-5192
- **EIP-1153** (Transient storage): https://eips.ethereum.org/EIPS/eip-1153
- **OpenZeppelin Contracts v5 docs**: https://docs.openzeppelin.com/contracts/5.x/
  - `ReentrancyGuardTransient`: https://docs.openzeppelin.com/contracts/5.x/api/utils#ReentrancyGuardTransient
  - ERC721 family (Enumerable + URIStorage): https://docs.openzeppelin.com/contracts/5.x/erc721
- **Solidity pull-payment pattern**: https://docs.soliditylang.org/en/v0.8.26/common-patterns.html#withdrawal-from-contracts
- **Checks-Effects-Interactions** pattern: https://fravoll.github.io/solidity-patterns/checks_effects_interactions.html
- **Slither detector list**: https://github.com/crytic/slither/wiki/Detector-Documentation
- **Hardhat testing with Chai matchers**: https://hardhat.org/hardhat-chai-matchers/docs/reference
- **`fast-check` property testing**: https://fast-check.dev/
- **Scaffold-ETH 2** (deploy + wagmi wiring template): https://docs.scaffoldeth.io/
- **Lit Protocol `evmContractConditions`** (access control for encrypted model weights): https://developer.litprotocol.com/concepts/access-control-concept

---

## 9. Commit-ready checklist

- [x] 75 unit/property tests pass (`npx hardhat test`)
- [x] Coverage: lines 85.19%, branches 57.27% (`npx hardhat coverage`)
- [x] Sizes within EIP-170 (largest `Marketplace` at 12.4 KiB)
- [x] `npx hardhat deploy --network hardhat --reset` runs clean end-to-end
- [x] Slither clean (all findings documented as accepted false-positives or fixed)
- [x] Events match `docs/00_OVERVIEW.md §5.2` byte-for-byte
- [x] Docs propagated: `FeesChanged` added to §5.2 of overview + §2.2 of SCHEMAS
- [x] SCHEMA 0.3.0 — UserWallet pay() + \*For variants + tests + Ponder indexing
- [ ] Deploy to Sepolia (requires `DEPLOYER_PRIVATE_KEY` + faucet ETH)
- [ ] `npm run --workspace @synapse/scripts sync-env` to propagate addresses
- [ ] Etherscan verification on testnet

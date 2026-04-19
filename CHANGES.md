# SCHEMA 0.3.0 — UserWallet Sponsored-Call Integration

**Date:** 2026-04-19

UserWallet is now the primary funding source for all paid dApp actions. Users
deposit ETH once, then call `UserWallet.pay(target, amount, data)` — a single
MetaMask signature that debits their on-chain credit, enforces daily/monthly
limits, and forwards ETH + calldata to the target contract.

## Smart Contracts

- **`UserWallet.sol`**: Added `pay(target, amount, data)`, `sponsoredTargets`
  allow-list, `setSponsoredTarget`, `setLimits`, `remainingDaily`,
  `remainingMonthly`. Events: `WalletSpend`, `Deposited`, `Withdrew`,
  `Credited`, `LimitsSet`, `SponsoredTargetSet`, `MarketplaceSet`.
- **`Marketplace.sol`**: Added `subscribeFor(user, tokenId, days)` and
  `purchaseInferenceFor(user, tokenId, maxTokens)` guarded by `onlyUserWallet`.
  `_purchaseInference` skips redundant window checks when `checkWindow=false`.
- **`ModelNFT.sol`**: Added `mintModelFor(creator, ...)` guarded by `onlyUserWallet`.
- **`ComputeRegistry.sol`**: Added `registerNodeFor(operator, ...)` guarded by
  `onlyUserWallet`.
- **`IUserWallet.sol`**: Extended with `pay`, `balance`, `remainingDaily`,
  `remainingMonthly`, `sponsoredTargets`.

## Deployment (`04_Wiring.ts`)

- Wires `UserWallet` → `ModelNFT.setUserWallet` + `ComputeRegistry.setUserWallet`.
- Allow-lists `ModelNFT` + `ComputeRegistry` on `UserWallet.sponsoredTargets`.
- Marketplace is auto-allow-listed by `setMarketplace`.

## Tests (75 total, all green)

- **`UserWallet.test.ts`**: 18 tests covering pay() success + events, access
  control, limit enforcement, target revert bubbling, setSponsoredTarget.
- **`Sponsored.test.ts`**: 8 end-to-end flows — subscribeFor, purchaseInferenceFor
  (with refund-to-wallet), mintModelFor, registerNodeFor + all direct EOA reverts.

## Frontend

- **`lib/contracts.ts`**: New helpers — `readUserWalletLimits`, `readUserWalletRemaining`,
  `writeSetLimits`, `writeWalletPay`, `writeSubscribeFromWallet`,
  `writePurchaseInferenceFromWallet`, `writeMintFromWallet`,
  `writeRegisterNodeFromWallet`, `payBest`.
- **`PaymentSourceSelect.tsx`**: New segmented control (MetaMask vs UserWallet).
- **Wired into**: subscribe, inference, upload/mint, node registration pages.
- **`settings/page.tsx`**: Save Limits now calls `writeSetLimits`; sliders
  prefill from chain; live remaining daily/monthly chips shown.

## Ponder Indexer

- **`ponder.config.ts`**: UserWallet contract registered (was deliberately excluded).
- **`ponder.schema.ts`**: 4 new tables — `walletSpend`, `walletDeposit`,
  `walletWithdraw`, `walletLimits`.
- **`src/index.ts`**: 5 event handlers — `WalletSpend`, `LimitsSet`,
  `Deposited`, `Withdrew`, `Credited`. Each inserts userEvent for contribution graph.

## ABI Sync

- `scripts/sync-env.ts`: Added `lib/abis/` as ABI copy destination.
- All ABIs refreshed from Hardhat compilation artifacts.

## Security Notes

- `setSponsoredTarget` is `onlyOwner`. Production hardening via TimelockController
  planned for v0.4.
- `onlyUserWallet` modifiers on all `*For` variants prevent direct EOA calls.
- Refunds from `settleInference` route back to UserWallet via `credit()`.

---

# Runtime Setup Changes — 2026-04-19

Steps taken after `git pull` to bring the stack from broken placeholders to a
fully running local dev environment. All secret values were sourced from
`SECRETS_FOR_FRIEND.md` (gitignored, out-of-band).

## Services running after these changes

| Service                  | Port  | Status                                 |
| ------------------------ | ----- | -------------------------------------- |
| Orchestrator (FastAPI)   | 8000  | healthy                                |
| Compute Node 1 (FastAPI) | 3011  | healthy                                |
| Compute Node 2 (FastAPI) | 3002  | healthy                                |
| Ponder GraphQL indexer   | 42069 | indexing (rate-limited but functional) |
| Next.js frontend         | 3000  | 200 OK                                 |
| Lit sidecar              | 7777  | NOT running — kill-switch enabled      |

## Files modified — Environment

### `backend/.env`

- `ALCHEMY_SEPOLIA_RPC`: `REPLACE_ME` → real Alchemy URL
- Added `DEV_MOCK_IPFS=1` + `DEV_MOCK_IPFS_DIR=/home/vraj/Programming/Hackathons/synergy/.ipfs-mock`
- `LIT_KILL_SWITCH`: `0` → `1` (Lit sidecar not running)

### `backend/.env.node1`

- `ALCHEMY_SEPOLIA_RPC`: real Alchemy URL
- `NODE_PRIVATE_KEY`: `0x_REPLACE_ME` → real key for `0xea1021DAC4D4207488b697c3eEE23B0fb5D783A8`
- Added `DEV_MOCK_IPFS=1` + path
- `LIT_KILL_SWITCH`: `0` → `1`

### `backend/.env.node2`

- `ALCHEMY_SEPOLIA_RPC`: real Alchemy URL
- `NODE_PRIVATE_KEY`: `0x_REPLACE_ME_DIFFERENT_FROM_NODE1` → real key for `0xf29481422f8d1fD41C76480ba9ee7bFa503543DE`
- Added `DEV_MOCK_IPFS=1` + path
- `LIT_KILL_SWITCH`: `0` → `1`

### `packages/ponder/.env`

- All contract addresses: `0x000...` → deployed Sepolia addresses
- `PONDER_START_BLOCK`: `0` → `10686153`
- Added `DATABASE_SCHEMA="public"`

### `packages/ponder/.env.local` ⚠️ key gotcha

- `PONDER_RPC_URL_11155111`: `REPLACE_ME` → real Alchemy URL
- Added `DATABASE_SCHEMA="public"`
- **Root-cause**: Ponder loads `.env.local` AFTER `.env`, so it was silently using the placeholder even though `.env` had the correct key.

### `scripts/.env`

- `BUYER_PRIVATE_KEY`: filled with deployer key
- `NODE_1_*` and `NODE_2_*`: filled with real addresses/keys
- `LIT_OPERATOR_*`: filled with real values

### `.env.local` (repo root) — created

- New file with all `NEXT_PUBLIC_*` vars for Next.js client

## Files modified — Dependencies

### `package.json` — React Three Fiber fix

**Error**: `TypeError: can't access property "ReactCurrentOwner", ReactSharedInternals is undefined`

**Cause**: `@react-three/fiber@9.0.4` incompatible with React 19 internal API changes.

**Fix**:

```bash
npm install @react-three/fiber@latest @react-three/drei@latest --legacy-peer-deps
```

| Package              | Before   | After    |
| -------------------- | -------- | -------- |
| `@react-three/fiber` | `9.0.4`  | `9.6.0`  |
| `@react-three/drei`  | `10.0.6` | `10.7.7` |

## Directories created

- `logs/` — uvicorn, ponder, next.js logs
- `.ipfs-mock/` — dev mock IPFS storage (when `PINATA_JWT=REPLACE_ME`)
- `.hf-cache/` — HuggingFace model cache

---

# Git Pull Changes — 2026-04-19

Summary of everything pulled from `origin/main` in the latest sync. Range:
`8465f22..540c8b9` — 7 commits, 66 files changed, **+27,927 / −11,253**.

## Commits pulled

| Hash      | Message                                                            |
| --------- | ------------------------------------------------------------------ |
| `28abdc7` | Synapse: decentralized AI model marketplace landing page           |
| `951a1e5` | added all pages necessary for the workflow                         |
| `d2e9d4d` | commit?                                                            |
| `bdae117` | Merge remote main into local (took theirs for 6 conflicting files) |
| `2cb8c7d` | updated the dashboard and all to real time                         |
| `e0f87a6` | changes and additions                                              |
| `540c8b9` | added featutres (HEAD)                                             |

## Top-level documentation

| File                  | Δ         | Notes                              |
| --------------------- | --------- | ---------------------------------- |
| `HANDOVER.md`         | +433 new  | Full backend/frontend handover doc |
| `RUNBOOK.md`          | +121 new  | Live local-dev runbook             |
| `docs/04_FRONTEND.md` | +1030 new | Frontend spec                      |
| `docs/PS.md`          | +79 new   | Problem statement                  |

## Frontend — new pages (`app/(app)/`)

| Page                             | Δ        | Purpose                     |
| -------------------------------- | -------- | --------------------------- |
| `arena/page.tsx`                 | +12 new  | Battle arena route          |
| `dna/page.tsx`                   | +64 new  | Neural DNA index            |
| `dna/[id]/page.tsx`              | +9 new   | Per-model DNA detail        |
| `flows/page.tsx`                 | +130 new | ReactFlow visualizer        |
| `live/page.tsx`                  | +192 new | Live inference feed         |
| `login/page.tsx`                 | +10      | SIWE login polish           |
| `mine/page.tsx`                  | +7 new   | Mining dashboard route      |
| `model/[id]/inference/page.tsx`  | +347 new | Inference UI per model      |
| `nodes/me/page.tsx`              | +36 new  | My nodes view               |
| `nodes/register/page.tsx`        | +147 new | Node self-registration UI   |
| `profile/[address]/page.tsx`     | +37      | User profile rewrite        |
| `profile/[address]/page.tsx.new` | +1       | Scratch file (likely stray) |
| `settings/page.tsx`              | +190 new | User settings               |
| `upload/page.tsx`                | +321     | Model upload flow overhaul  |

Existing pages updated: `browse/`, `compare/`, `dashboard/`, `nodes/`, `model/[id]/`.

## Frontend — new shared libs (`lib/`)

| File           | Δ        | Purpose                                                                                        |
| -------------- | -------- | ---------------------------------------------------------------------------------------------- |
| `api.ts`       | +399 new | Typed client for orchestrator + node health, `/api/infer`, `/api/models/{id}/download`, upload |
| `contracts.ts` | +172 new | viem contract bindings for the 6 Sepolia contracts                                             |
| `platform.ts`  | +596 new | High-level platform SDK (wallet + contracts + Ponder)                                          |
| `ponder.ts`    | +438 new | GraphQL client for Ponder indexer                                                              |
| `wallet.tsx`   | +225     | Real `window.ethereum` provider + SIWE helpers (replaces old mock)                             |

### ABI imports (new under `lib/abis/`)

- `BadgeSBT.json` (+926)
- `ComputeRegistry.json` (+562)
- `Marketplace.json` (+1306)
- `ModelNFT.json` (+1174)
- `Reputation.json` (+326)
- `UserWallet.json` (+399)

## Frontend — components

| File                                     | Δ        | Purpose                                       |
| ---------------------------------------- | -------- | --------------------------------------------- |
| `components/app-shell/BackendStatus.tsx` | +108 new | Polls 3 backend `/health` endpoints every 10s |
| `components/app-shell/ModelActions.tsx`  | +297 new | Buy / download / infer buttons                |
| `components/app-shell/ModelCard.tsx`     | +4       | Minor                                         |
| `components/app-shell/Sidebar.tsx`       | +18      | Nav additions for new routes                  |
| `components/app-shell/SiwePanel.tsx`     | +110 new | SIWE sign + round-trip test                   |
| `components/arena/BattleArena.tsx`       | +608 new | Arena visualizer                              |
| `components/dna/NeuralDNA.tsx`           | +397 new | DNA visualization component                   |
| `components/flows/nodes.tsx`             | +2       | Minor                                         |
| `components/mine/MiningDashboard.tsx`    | +496 new | Mining stats UI                               |

## Backend

| File                                      | Δ        | Purpose                                                                        |
| ----------------------------------------- | -------- | ------------------------------------------------------------------------------ |
| `backend/.env.example`                    | +6       | New env keys (likely `DEV_MOCK_IPFS*`, `PONDER_URL`, etc.)                     |
| `backend/main.py`                         | +21      | Startup wiring update                                                          |
| `backend/orchestrator/ponder_client.py`   | +325 new | HTTP client for Ponder GraphQL                                                 |
| `backend/orchestrator/routes_platform.py` | +840 new | New `/api/platform/*` routes aggregating on-chain + Ponder data                |
| `backend/settings.py`                     | +7       | New config fields                                                              |
| `backend/shared/ipfs.py`                  | +83      | Dev mock IPFS branch (`DEV_MOCK_IPFS=1` writes to local dir instead of Pinata) |

## Ponder indexer

| File                                 | Δ       | Purpose                |
| ------------------------------------ | ------- | ---------------------- |
| `packages/ponder/package-lock.json`  | +5210   | Deps refreshed         |
| `packages/ponder/ponder-env.d.ts`    | +15 new | Generated types        |
| `packages/ponder/postcss.config.mjs` | +8 new  | PostCSS config         |
| `packages/ponder/src/api/index.ts`   | +17 new | GraphQL API entrypoint |

## Scripts & tooling

| File                        | Δ              | Purpose                                                 |
| --------------------------- | -------------- | ------------------------------------------------------- |
| `scripts/package-lock.json` | +801           | Deps refreshed                                          |
| `scripts/seed.ts`           | +13            | Seed flow tweaks (uses Pinata or mock IPFS)             |
| `package.json`              | +33            | New deps (viem, wagmi, reactflow, graphql client, etc.) |
| `package-lock.json`         | +19576 / −lots | Regenerated lockfile                                    |
| `tsconfig.json`             | +37            | Path aliases for new `lib/` modules                     |
| `tsconfig.vite.json`        | +21 new        | Vite-specific TS config (legacy)                        |

## Dev artifacts committed (probably unintended)

Multiple `.ipfs-mock/bafk...`-prefixed files were committed (mock IPFS blobs from
someone's local run). These appear as top-of-diffstat entries with 18–28 lines
each. Consider adding `.ipfs-mock/` to `.gitignore` and removing from git
history if this was accidental.

## Net effect

- **Frontend is now feature-complete** for the hackathon flow: browse, compare, upload, inference, mining, DNA, arena, nodes, profile, settings, live feed.
- **Backend grew a Platform API** (`routes_platform.py` +840) that fans out to Ponder for indexed reads, and a **dev mock IPFS path** (`DEV_MOCK_IPFS=1`) so the upload flow works without a Pinata JWT.
- **All contract ABIs are now vendored into `lib/abis/`** so the frontend reads/writes chain state directly via viem.
- **Ponder indexer has a GraphQL endpoint** (`packages/ponder/src/api/index.ts`) that the frontend + orchestrator both query.

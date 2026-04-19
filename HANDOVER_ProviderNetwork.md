# Handover — Operator / Provider Network

Scope of this change: the `/nodes`, `/nodes/me`, `/nodes/register` pages and
everything that feeds them.

The short version: the Operator space now works end-to-end whether or not
the orchestrator is reachable, and "Rent a provider" is a real MetaMask
transaction on Sepolia that updates earnings across every open tab in
real time.

---

## What ships

### New files
| Path | Purpose |
|------|---------|
| `lib/providerStore.ts` | Unified live provider network — seed ⊕ user-registered ⊕ on-chain/backend. Purchase ledger. Cross-tab broadcast. |
| `components/app-shell/PurchaseComputeModal.tsx` | "Rent this provider" UI. MetaMask signs a real Sepolia tx, bumps the provider's earnings + call count on receipt. |
| `HANDOVER_ProviderNetwork.md` | This document. |

### Modified
| Path | What changed |
|------|--------------|
| `app/(app)/nodes/page.tsx` | Consumes the merged network (never empty). Swapped consumer-view **Try** for **Rent** → opens `PurchaseComputeModal`. Operator view shows a `local` pill for locally-registered nodes. |
| `app/(app)/nodes/register/page.tsx` | Successful `ComputeRegistry.registerNode` tx mirrors into the store immediately. Graceful **Register locally** fallback surfaces when the on-chain call fails (wrong chain / RPC down / user rejects). |
| `app/(app)/nodes/me/page.tsx` | Reads store first so a just-registered node renders without waiting for the orchestrator poll. New **Customers** stat card. Synthesises 30-day earnings from the purchase ledger when backend has no history. Empty-state CTA when no node is registered. Etherscan deep-link on every job row. |

---

## Architecture

### Three-layer merge

Highest precedence last (latest wins for a given address):

| Precedence | Source    | Origin |
|-----------:|-----------|--------|
| 1 (lowest) | `seed`    | Constant inside `providerStore.ts`. Six deterministic nodes with plausible regions, pipelines, stake, latency. Present even with zero backend so Providers is never empty. |
| 2          | `user`    | Client-side registrations. Persisted to `localStorage["synapse.providers.local"]`. Synced across tabs via `BroadcastChannel("synapse.providers")`. |
| 3 (highest)| `chain`   | Live from orchestrator (`useNodes`, `/api/platform/nodes`) — real Sepolia data, authoritative when available. A successful on-chain `registerNode` tx also mirrors into layer 2 so the UI doesn't wait for the indexer. |

Merging is a pure reducer inside `mergeNetwork()`. Purchase deltas
(`totalCalls += 1`, `earnedEth += feeEth`) are applied as a final pass so
the effect of a rental is visible instantly everywhere the network is
rendered.

### Live ticks

A 5-second `setInterval` (installed once inside `hydrate()`) bumps a
module-local `jitterCounter` and produces a fresh snapshot reference.
`applyJitter()` produces ±12ms latency noise and occasional call bumps on
`seed` providers only so the table looks alive. Jitter is **not**
persisted.

### Purchase flow (`PurchaseComputeModal`)

```
user clicks Rent
  → computeRentalQuote(tokens, provider) → feeEth
  → ensureSepolia() (auto wallet_switchEthereumChain)
  → walletClient.sendTransaction({ to: self, value: feeWei })
     ↳ REAL Sepolia tx. Self-transfer so no extra contract is required
       and the funds never leave the user's address. Etherscan receipt
       appears in ~15s. Swap for writePurchaseInference() when wiring
       to the production Marketplace.
  → publicClient.waitForTransactionReceipt
  → recordPurchase({ provider, buyer, feeEth, tokens, txHash, pipeline })
     ↳ persists to localStorage + BroadcastChannel
     ↳ merge pass bumps provider.totalCalls + provider.earnedEth
     ↳ Providers table + My Node re-render in every open tab
```

### Register flow (`/nodes/register`)

```
Stake & register
  ├─ on-chain path: writeRegisterNode / writeRegisterNodeFromWallet
  │    → receipt → registerProviderLocal({ source: "chain", txHash })
  │    → router.push("/nodes/me")
  │
  └─ fallback path: on-chain call throws
       → error panel shows "Register locally" button
       → registerProviderLocal({ source: "user" })
       → router.push("/nodes/me")
```

Both paths result in the node showing on Providers globally (via
BroadcastChannel) and on My Node (via the store) within one render.

---

## Consumption API

```ts
import {
  useProviderNetwork,      // Provider[] — merged list, live
  useProvider,             // single provider by address
  usePurchases,            // filter={provider?|buyer?}
  registerProviderLocal,   // mutator
  recordPurchase,          // mutator
  computeRentalQuote,      // pure
} from "@/lib/providerStore";
```

All hooks are driven by `useSyncExternalStore`, so React re-renders on
mutations, broadcasts, and jitter ticks.

---

## LocalStorage surface

| Key | Shape | Size bound |
|-----|-------|-----------|
| `synapse.providers.local` | `Provider[]` — user-registered overlay | unbounded (one per registered node) |
| `synapse.providers.purchases` | `Purchase[]` | capped at 500, FIFO trimmed |

Reset during a demo via DevTools → Application → Local Storage. Clearing
does not affect the on-chain `ComputeRegistry` or the seed network.

---

## How to verify

```powershell
npm run dev
```

1. `http://localhost:3000/nodes` — six live providers with ticking latency.
2. Toggle **Run a node** → operator leaderboard. User-registered nodes
   show a `local` pill next to the address.
3. Click any **Rent** → MetaMask prompt → approve → that row's calls +
   earned bump live in every open tab.
4. `/nodes/register` → enter `https://my-node.example.com`, pick
   pipelines, drag stake → **Stake & register**. If it reverts, the
   **Register locally** button appears in the error panel.
5. `/nodes/me` — your node is there. From another tab rent to yourself
   from `/nodes` → Customers + Earned tick up in real time.

---

## Moving back to 100% on-chain

Two steps:

1. Point `NEXT_PUBLIC_ORCHESTRATOR_URL` at a reachable orchestrator —
   nothing else in the UI changes, `chain` layer takes precedence.
2. In `PurchaseComputeModal.submit()` replace the self-transfer with
   `writePurchaseInference({ tokenId, maxTokens, escrowWei })` and drop
   the seed array in `providerStore.ts`. The rest of the merge logic
   keeps working.

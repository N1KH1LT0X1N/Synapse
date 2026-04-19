# Synapse — Integration Handover

**Date:** 2026-04-19  
**From:** backend/frontend initial wiring  
**To:** whoever is finishing the integration  
**Repo:** `/Users/Hetansh/Github/GitGoneWild_Syn3rgy`

This doc explains **exactly** what is running, what is wired, what is stubbed,
and what you still need to do. Read §1–§3 before touching anything. If
something breaks, check `RUNBOOK.md` for restart commands.

---

> **SCHEMA 0.3.0 UPDATE:** UserWallet is now the primary funding source for all
> paid actions (subscribe, inference, mint, stake). See `CHANGES.md` for the full
> changelog. Key additions: `PaymentSourceSelect.tsx` component on every payment
> page, `writeSubscribeFromWallet` / `writePurchaseInferenceFromWallet` /
> `writeMintFromWallet` / `writeRegisterNodeFromWallet` helpers in
> `lib/contracts.ts`, and 4 new Ponder tables (`walletSpend`, `walletDeposit`,
> `walletWithdraw`, `walletLimits`). Settings page now has live limits + save.

---

## 1. TL;DR — what works right now

Five services are up and healthy on localhost:

| Service      | Port  | What it is                                                                    |
| ------------ | ----- | ----------------------------------------------------------------------------- |
| Orchestrator | 8000  | FastAPI — SIWE auth, `/api/models/{upload,download,version}`, `/api/infer`    |
| Node 1       | 3011  | FastAPI — HF pipeline worker, signs `settleInference` tx                      |
| Node 2       | 3002  | Same as node 1, different EOA                                                 |
| Ponder       | 42069 | GraphQL event indexer (Sepolia). Schema in `packages/ponder/ponder.schema.ts` |
| Next.js      | 3000  | Frontend (real wallet, SIWE, `BackendStatus` + `SiwePanel` widgets live)      |

On-chain on Sepolia:

- **6 contracts deployed** — ModelNFT, Marketplace, UserWallet, ComputeRegistry, Reputation, BadgeSBT.
- **2 compute nodes registered** on `ComputeRegistry` with full task list + 0.001 ETH stake each.
- **Deployer** holds ~2.98 ETH; **both node EOAs** hold 0.05 ETH (enough for thousands of settlements).

Full addresses + keys: `RUNBOOK.md §Chain state`.

---

## 2. What is STUBBED (and you probably want to un-stub)

Three intentional shortcuts made during initial wiring. Each is a knob flip
or a secret paste — no architectural work needed.

### 2.1. Pinata JWT (blocking real IPFS)

`PINATA_JWT=REPLACE_ME` in:

- `backend/.env`
- `backend/.env.node1`
- `backend/.env.node2`

Because this is the placeholder, the backend falls into **mock IPFS mode**
(see §2.2). Model upload, metadata pinning, and `fetch_cid` all hit
`./.ipfs-mock/` on local disk instead of Pinata.

**To turn it on:** paste your Pinata v3 JWT into all three env files, flip
`DEV_MOCK_IPFS=0`, restart backend. That's it — no code changes. Real CIDs
then come back from `data.cid` in the v3 response and resolve through the
configured gateways in `IPFS_GATEWAY_URLS`.

### 2.2. Mock IPFS (currently on)

Invented in `backend/shared/ipfs.py` as `_mock_pin` / `_mock_fetch`. When
`DEV_MOCK_IPFS=1` OR `PINATA_JWT=REPLACE_ME`, pins write to
`DEV_MOCK_IPFS_DIR` (absolute path — all three services must share it) and
return CIDs prefixed `bafkmock`. `fetch_cid` checks the dir first for any
`bafkmock...` CID and only falls through to live gateways on miss.

This lets the full mint + list + infer flow work **without a Pinata
account**. Deliberate hackathon compromise; flip off when you want real
IPFS persistence.

### 2.3. Lit sidecar (currently kill-switched)

`LIT_KILL_SWITCH=1` in `backend/.env`, both node envs, and
`services/lit-agent/.env`. With the kill-switch, all uploads go plaintext,
no ACL JSON is pinned, and the node's decrypt path is skipped. Great for
stability; bad for the "encrypted model" demo narrative.

To run real Lit: flip all three files to `0`, then
`npm run lit:dev` (port 7777), and also register the lit operator on-chain
(see `scripts/register-nodes.ts` — the third call is currently failing
because `ComputeRegistry.registerNode` rejects an empty task list; workaround
is to register it with any task like `['text-generation']` even though
selection logic never picks it).

---

## 3. What I wired on the frontend

### 3.1. Wallet is real

`lib/wallet.tsx` — replaced the mock `randomAddress()` provider with a real
`window.ethereum` flow using viem. Same exported API (`useWallet`,
`shortAddress`, `WalletProvider`), so existing pages work unchanged. New
methods:

```ts
const { connect, disconnect, address, balanceEth, siwe, getSiwe } = useWallet();
await connect(); // opens MetaMask, tries to switch to Sepolia
await siwe(); // EIP-4361 sign, cached for 4 min
```

Plus `siweAuthHeader(tok)` export that builds the
`Authorization: SIWE <b64msg>.<sig>` header the backend expects
(`backend/orchestrator/deps.py::_parse_siwe_header`).

### 3.2. API client

`lib/api.ts` — thin `fetch` client for `/health`, `/api/health`, `/api/infer`,
`/api/models/{id}/download`. **Body shape is camelCase + stringified uint256**
to match `backend/shared/schemas.py::InferenceRequest` exactly. If you add new
endpoints, mirror that schema.

```ts
import { infer, health, ORCHESTRATOR_URL } from "@/lib/api";
```

### 3.3. Widgets on the dashboard

- `components/app-shell/BackendStatus.tsx` — polls all 4 backend
  health URLs (orch + 2 nodes + ponder) every 10s.
- `components/app-shell/SiwePanel.tsx` — lets the user SIWE-sign and
  fire a test `/api/infer` round-trip. Useful for smoke-testing.

Both are mounted on `/dashboard` right-hand sidebar.

### 3.4. Env vars exposed to the browser

`.env.local` (gitignored) contains everything the client needs:

```bash
NEXT_PUBLIC_ORCHESTRATOR_URL=http://localhost:8000
NEXT_PUBLIC_SEPOLIA_RPC=https://eth-sepolia.g.alchemy.com/v2/Y2muOags1SPSDOHeWaF9T
NEXT_PUBLIC_SIWE_DOMAIN=localhost:3000
NEXT_PUBLIC_SIWE_URI=http://localhost:3000
NEXT_PUBLIC_CHAIN_ID=11155111
NEXT_PUBLIC_MODEL_NFT_ADDRESS=0x61EfC372b40a7E9883113A2f821B6ED222Bf1132
NEXT_PUBLIC_MARKETPLACE_ADDRESS=0xd34d266772Fd9BCEb5C6d72fE4dd52611D2e9d75
# ... all other contract addresses
```

---

## 4. What is still mock / needs your hand

### 4.1. `lib/mock.ts` drives all the pages

`listModels()`, `listNodes()`, `recentInferences()`, `topModels()`,
`platformStats()`, `activityHeatmap()`, `userBadges()` — all return
deterministic fake data. Pages (`/browse`, `/dashboard`, `/compare`,
`/profile/me`, `/nodes`, `/model/[id]`) consume them.

**Your job is to replace these with real data.** Two paths available:

**Path A — Ponder GraphQL (recommended).** Ponder indexes 5 contracts
and exposes a schema at `http://localhost:42069/graphql`. Schema
definition is in `packages/ponder/ponder.schema.ts`. Canonical queries
are in `packages/nextjs/graphql/queries.ts` (Person C left those as the
wire contract). Typical replacement:

```ts
// before
const models = listModels();

// after
const res = await fetch("http://localhost:42069/graphql", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    query: `{ models(limit: 50) { items { id name pipelineTag ratingAvg } } }`,
  }),
});
const { data } = await res.json();
```

Use SWR or TanStack Query for caching — don't re-fetch on every render.

**Path B — viem direct reads.** For current state (who owns token 1?
what's the price?), read the contract directly:

```ts
import { createPublicClient, http, getContract } from "viem";
import { sepolia } from "viem/chains";
import ModelNFTDeployment from "@/packages/hardhat/deployments/sepolia/ModelNFT.json";

const client = createPublicClient({
  chain: sepolia,
  transport: http(process.env.NEXT_PUBLIC_SEPOLIA_RPC),
});
const nft = getContract({
  address: process.env.NEXT_PUBLIC_MODEL_NFT_ADDRESS as `0x${string}`,
  abi: ModelNFTDeployment.abi,
  client,
});
const total = await nft.read.totalSupply();
```

Use Path A for lists/feeds, Path B for single-record reads.

### 4.2. Upload flow (`/upload` page)

Currently just a mock form. Wire to `POST /api/models/upload` (multipart):

- `file`: File (can be empty `Blob([])` if `hf_hub_id` is set + `encrypt=false`)
- `metadata_json`: JSON string per `backend/shared/schemas.py` §1
- `creator`: wallet address
- `marketplace_address` + `modelnft_address`: required
- `encrypt`: `'false'` (until Lit sidecar is on)

Response: `{ modelCID, metadataCID, predictedTokenId, ... }`. Frontend must
then call `ModelNFT.mintModel(...)` via the user's wallet using the returned
CIDs. See `scripts/seed.ts::main` for the exact ethers.js flow — translate to
viem.

### 4.3. Inference flow (per-model "Try it" button)

End-to-end this is a 3-step dance:

1. **Purchase session on-chain** — `Marketplace.purchaseInference(tokenId, maxTokens, { value: ceiling })`. `ceiling = await marketplace.quote(tokenId, maxTokens)`. The receipt emits `InferenceRequested(sessionId, ...)` — `sessionId` is `topics[1]`.
2. **SIWE-sign** — `await siwe()` from `useWallet`. Cached for 4 min.
3. **POST `/api/infer`** with `{ tokenId, prompt, maxTokens, sessionId, user, parameters? }` and the `Authorization: SIWE ...` header. Orchestrator validates session → picks a node → waits up to 180s → node runs pipeline + settles on-chain → returns `{ result, outputStr, resultHash, settlementTxHash, ... }`.

Full reference: `scripts/seed.ts` lines 370–414 (ethers), mirror in viem on
the frontend. Use `@/lib/api.ts::infer` as the POST helper — already correct.

### 4.4. ENS names + on-chain balances

The wallet provider currently sets `ensName: null`. Plug in viem's
`publicClient.getEnsName({ address })` — needs a mainnet RPC, so add
`NEXT_PUBLIC_MAINNET_RPC` to `.env.local` and wire a second viem client.

Balance fetches on Sepolia already work (line 115 of `lib/wallet.tsx`).

---

## 5. Backend contract cheat sheet (every route it exposes)

Orchestrator (`:8000`):

| Method | Path                             | Auth              | Notes                                       |
| ------ | -------------------------------- | ----------------- | ------------------------------------------- |
| GET    | `/health`                        | none              | `{status, role, port, version}`             |
| GET    | `/api/health`                    | none              | `{status, version}`                         |
| GET    | `/openapi.json`                  | none              | Full OpenAPI spec                           |
| POST   | `/api/models/upload`             | none              | Multipart — returns CIDs + predictedTokenId |
| POST   | `/api/models/{tokenId}/version`  | SIWE (owner only) | Multipart — owner-signed version bump       |
| GET    | `/api/models/{tokenId}/download` | SIWE + hasAccess  | Streams decrypted weights                   |
| POST   | `/api/infer`                     | none (rate limit) | Validates session → dispatches to node      |

Nodes (`:3011`, `:3002`):

| Method | Path            | Notes                                                   |
| ------ | --------------- | ------------------------------------------------------- |
| GET    | `/health`       | Top-level                                               |
| GET    | `/node/health`  | 503 if `NODE_KILL_SWITCH`                               |
| GET    | `/node/info`    | `{address, endpoint, tasks, loadedModels}`              |
| POST   | `/node/execute` | Internal — orchestrator-only. Don't call from frontend. |

Ponder (`:42069`):

| Method | Path       | Notes                                          |
| ------ | ---------- | ---------------------------------------------- |
| GET    | `/ready`   | Empty body, 200 when indexer is live           |
| GET    | `/status`  | Progress JSON                                  |
| POST   | `/graphql` | GraphQL queries. GET opens GraphiQL in browser |
| GET    | `/`        | Alias of `/graphql`                            |

SIWE header format (canonical, v0.5.0):

```
Authorization: SIWE <base64(message)>.<signature>
```

No `Bearer`, no separate `X-Siwe-Signature` header. `siweAuthHeader()` in
`lib/wallet.tsx` already builds this correctly.

---

## 6. Gotchas I hit that will save you time

1. **React 18 ≠ React 19.** `@react-three/postprocessing` latest needs React 19,
   but Next 15 + r3f v8 here are on React 18. Pin to `@react-three/postprocessing@^2.16.3`
   — anything newer duplicates React and throws `ReactCurrentOwner`.

2. **Next.js peer conflicts.** Always install frontend deps with
   `--legacy-peer-deps`. Example: `npm install --legacy-peer-deps viem`.

3. **Seed models preload blocks node boot.** I moved `preload_seed_models`
   into a background thread in `backend/main.py` lifespan — don't move it back
   to the foreground unless you like 3-minute startup times.

4. **Node 1 uses port 3011, not 3001.** Because the Windsurf EVM MCP server
   binds `:3001`. If you don't use that MCP, you can revert.

5. **Ponder `dotenv` loads `.env`, not `.env.local`.** Merged into `.env`
   already. Don't use `.env.local` for required vars.

6. **Ponder postcss conflict.** Vite inside Ponder picks up the root
   `postcss.config.mjs` which needs tailwind. Fix: `packages/ponder/postcss.config.mjs`
   with `export default { plugins: [] }`.

7. **`ponder start` needs `--schema`.** `dev` has a TUI that fights background
   logging. Always use `start --schema public` in automation.

8. **Ponder needs `src/api/index.ts`** (since v0.9). Created; exports a Hono app
   mounting `graphql({ db, schema })`.

9. **`ALCHEMY_SEPOLIA_RPC` is on a free tier.** Ponder will hit 429 during
   backfill and retry with backoff. Harmless; it catches up. If you swap in a
   paid key, update the var in: `backend/.env`, `backend/.env.node1`,
   `backend/.env.node2`, `scripts/.env`, `packages/hardhat/.env`,
   `packages/ponder/.env`, and `.env.local` (client-side).

10. **Uvicorn `/api/models/upload` with an empty file.** Pass
    `new Blob([])` with `multipart/form-data` — the backend takes the HF-only
    fast path when file is empty + `hf_hub_id` set + `encrypt=false`. If you
    omit the `file` field entirely FastAPI returns 422 (field required).

---

## 7. Start / stop everything

**Start** (from repo root, one terminal OK, backgrounded):

```bash
# Backend
.venv/bin/uvicorn backend.main:app --port 8000 --env-file backend/.env > logs/orchestrator.log 2>&1 &
.venv/bin/uvicorn backend.main:app --port 3011 --env-file backend/.env.node1 > logs/node1.log 2>&1 &
.venv/bin/uvicorn backend.main:app --port 3002 --env-file backend/.env.node2 > logs/node2.log 2>&1 &

# Ponder (cd matters — dotenv reads the package .env)
(cd packages/ponder && nohup node_modules/.bin/ponder start --schema public --log-level info > ../../logs/ponder.log 2>&1 &)

# Frontend
npm run dev > logs/nextjs.log 2>&1 &
```

**Stop**:

```bash
pkill -f "uvicorn backend"
pkill -f "ponder start"
pkill -f "next dev"
```

**Verify**:

```bash
curl -s http://localhost:8000/health
curl -s http://localhost:3011/health
curl -s http://localhost:3002/health
curl -s -X POST http://localhost:42069/graphql -H 'Content-Type: application/json' -d '{"query":"{__typename}"}'
open http://localhost:3000/dashboard
```

---

## 8. What I'd do next if I were you (recommended order)

1. **(30 min) Get Pinata JWT, paste into 3 envs, flip `DEV_MOCK_IPFS=0`.**
   Then `npm run seed` should mint 4 models + run 12 inferences + rate 3.
   After this, chain has real data and Ponder has real events to serve.

2. **(2 hrs) Replace `listModels()` + `topModels()` in `/browse` and `/dashboard`.**
   Use Ponder GraphQL. Reference queries in `packages/nextjs/graphql/queries.ts`.
   Add SWR/react-query for caching.

3. **(2 hrs) Wire `/model/[id]` "Run Inference" button.** Full dance per §4.3.
   This is the single demo-critical flow — if this works, the story sells itself.

4. **(1 hr) `/upload` page.** Wire to `/api/models/upload` + mint. §4.2.

5. **(polish) `/nodes` page, `/profile/me`, `/compare`.** Same pattern.

6. **(stretch) Real Lit sidecar + `LIT_KILL_SWITCH=0`.** Only if you want to
   demo encrypted weights. Skip for v1.

---

## 9. Files I created / modified that you should know about

**Backend:**

- `backend/shared/ipfs.py` — added `_mock_pin`, `_mock_fetch`, `_mock_mode` + wired into `pin_file`/`fetch_cid`
- `backend/settings.py` — added `dev_mock_ipfs`, `dev_mock_ipfs_dir`
- `backend/main.py` — moved `preload_seed_models` to a background thread
- `backend/.env`, `backend/.env.node1`, `backend/.env.node2` — created + filled

**Frontend:**

- `lib/wallet.tsx` — rewrote from mock to real (viem + SIWE). Same exports.
- `lib/api.ts` — new — orchestrator client
- `components/app-shell/BackendStatus.tsx` — new
- `components/app-shell/SiwePanel.tsx` — new
- `app/(app)/dashboard/page.tsx` — imports the two widgets above
- `.env.local` — new, all `NEXT_PUBLIC_*` vars
- `package.json` — switched `dev` to `next dev`, added `next`, `viem`, `siwe`, `lucide-react`, `tailwindcss`, `@react-three/postprocessing@^2.16.3`, `@xyflow/react`
- `tsconfig.json` — replaced Vite config with Next.js config (old one preserved as `tsconfig.vite.json`)

**Infra:**

- `scripts/.env`, `scripts/seed.ts` — populated node keys; patched seed to pass required form fields
- `packages/ponder/postcss.config.mjs` — created (override root)
- `packages/ponder/src/api/index.ts` — created (Ponder 0.9+ requirement)
- `packages/ponder/.env` — merged addresses from `.env.local` + added RPC url

**On-chain side-effects (done once, don't re-run):**

- Node 1 + Node 2 EOAs funded from deployer (0.05 ETH each) — `scripts/fund-nodes.ts`
- Node 1 + Node 2 registered on `ComputeRegistry` with 0.001 ETH stake + full task list — `scripts/register-nodes.ts`
- Lit operator EOA funded but NOT registered (see §2.3)

**Docs you should actually read in order:**

1. This file.
2. `RUNBOOK.md` — restart commands, port map.
3. `HANDOVER_Backend.md` — the original backend handover (pre-frontend).
4. `INFRA_INTEGRATION.md` — how Ponder / Lit / scripts fit together.
5. `docs/SCHEMAS.md` if it exists, for the wire contracts.

---

## 10. Don't touch list

These are known-good and will break things if you "improve" them:

- `backend/shared/schemas.py` — wire contract. Changes require bumping `SCHEMA_VERSION` in both backend and frontend.
- `backend/orchestrator/deps.py::_parse_siwe_header` — canonical SIWE parser. v0.5.0 shape.
- `backend/shared/chain.py::bootstrap_chain` — startup check; leave alone.
- Contract addresses in any `.env*` — written by `scripts/sync-env.ts`. Re-run that script if you redeploy, don't hand-edit.

---

## Contact

Message me if something is on fire. Most likely failure modes:

- Backend can't start → check `logs/orchestrator.log` for "chain bootstrap failed"
  (usually RPC rate limit — retry in 60s).
- Frontend shows stale data → hard-reload (`localStorage.clear()` clears SIWE cache too).
- Inference 403 "session not found" → buyer didn't actually send the
  `purchaseInference` tx. Check with `cast tx <hash>`.
- Ponder stuck at 0% → Alchemy 429. Wait 2 min or swap RPC key.

Good luck. This thing mostly works; you're just replacing mock reads with
real reads. ~1 day of focused work.

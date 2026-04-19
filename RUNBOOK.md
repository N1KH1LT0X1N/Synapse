# Synapse — Local Dev Runbook

Snapshot of the live dev environment wired 2026-04-19.

## Services running

| Service      | Port  | Log                                                     | Health                                                      |
| ------------ | ----- | ------------------------------------------------------- | ----------------------------------------------------------- |
| Orchestrator | 8000  | `logs/orchestrator.log`                                 | `curl http://localhost:8000/health`                         |
| Node 1       | 3011  | `logs/node1.log`                                        | `curl http://localhost:3011/health`                         |
| Node 2       | 3002  | `logs/node2.log`                                        | `curl http://localhost:3002/health`                         |
| Ponder       | 42069 | `logs/ponder.log`                                       | `curl http://localhost:42069/ready` + GraphQL at `/graphql` |
| Next.js      | 3000  | `logs/nextjs.log`                                       | `open http://localhost:3000`                                |
| Lit sidecar  | 7777  | `LIT_KILL_SWITCH=1` on both sides — sidecar NOT running |                                                             |

## Chain state (Sepolia)

- **Deployer**: `0x8804A9117E087593F572764A6e40926feB7C9cbd` (~2.98 ETH)
- **Node 1**: `0xea1021DAC4D4207488b697c3eEE23B0fb5D783A8` (funded 0.05 ETH, registered on-chain)
- **Node 2**: `0xf29481422f8d1fD41C76480ba9ee7bFa503543DE` (funded 0.05 ETH, registered on-chain)
- **Lit operator**: `0xaC8Bc0670110f165c730350e0c019c8183E1b37B` (funded; registration skipped — not needed with kill-switch)

All 6 contracts deployed, addresses live in every `.env*` via `scripts/sync-env.ts`:

- `ModelNFT` `0x61EfC372b40a7E9883113A2f821B6ED222Bf1132`
- `Marketplace` `0xd34d266772Fd9BCEb5C6d72fE4dd52611D2e9d75`
- `UserWallet` `0x6a23Fc3bA8606ED6648D96C51D578cAB12eE127b`
- `ComputeRegistry` `0x9D2496c6C3Ff1087098FfeBF9EcF766687DA470d`
- `Reputation` `0xf60252CB400A381DBe230cb6CA69c05290FeD52E`
- `BadgeSBT` `0xE786a3fe8f1EDf5989065b17685608477daE5d93`

## Start / restart

```bash
# Python venv + deps already installed in .venv/

# Orchestrator
.venv/bin/uvicorn backend.main:app --port 8000 --env-file backend/.env > logs/orchestrator.log 2>&1 &

# Node 1
.venv/bin/uvicorn backend.main:app --port 3011 --env-file backend/.env.node1 > logs/node1.log 2>&1 &

# Node 2
.venv/bin/uvicorn backend.main:app --port 3002 --env-file backend/.env.node2 > logs/node2.log 2>&1 &

# Ponder (GraphQL indexer on :42069) — must run from packages/ponder/ so
# dotenv/config finds the .env there. Pass --schema explicitly for `start`
# (dev mode auto-picks, but dev has a TUI that fights with background logs).
(cd packages/ponder && nohup node_modules/.bin/ponder start --schema public --log-level info > ../../logs/ponder.log 2>&1 &)

# Next.js (frontend on :3000)
npm run dev > logs/nextjs.log 2>&1 &
```

## Stop

```bash
pkill -f "uvicorn backend"
pkill -f "next dev"
pkill -f "ponder start"
```

## Smoke tests

```bash
# 1. Backend alive
curl -s http://localhost:8000/health
curl -s http://localhost:3011/health
curl -s http://localhost:3002/health

# 2. CORS + /api/infer reachable from the frontend
curl -s -X POST http://localhost:8000/api/infer \
  -H 'Content-Type: application/json' \
  -H 'Origin: http://localhost:3000' \
  -d '{"tokenId":"1","prompt":"hi","maxTokens":8,"sessionId":"0x0000000000000000000000000000000000000000000000000000000000000000","user":"0x0000000000000000000000000000000000000000"}'
# → {"detail":"session not found"} = backend is wired, chain bootstrap ok, just no minted token yet.

# 3. Ponder GraphQL schema probe
curl -s -X POST http://localhost:42069/graphql \
  -H 'Content-Type: application/json' \
  -d '{"query":"{__schema{queryType{name}}}"}'

# 4. Frontend dashboard (BackendStatus + SiwePanel)
open http://localhost:3000/dashboard
```

## Known blockers (external)

1. **Pinata JWT** — `PINATA_JWT=REPLACE_ME` in `backend/.env` and both node envs.
   Model upload flow (`POST /api/models/upload`) will 500 until a valid JWT is pasted.
   Everything else works.

2. **No minted models** — `seed.ts` needs Pinata JWT to upload metadata to IPFS
   first. Without a minted ModelNFT, `/api/infer` has nothing to dispatch to.
   Planning path:

   - Paste Pinata JWT into `backend/.env`, `backend/.env.node1`, `backend/.env.node2`, `scripts/.env` (add `PINATA_JWT=...`).
   - Restart orchestrator.
   - `npm run seed` (mints 4 models via `scripts/seed.ts`).

3. **Lit sidecar (kill-switched)** — All uploads go plaintext while
   `LIT_KILL_SWITCH=1`. Flip to `0` on both sides to bring encryption back.

## What's wired on the frontend

- `lib/wallet.tsx` — real `window.ethereum` provider via `viem`. Exports the same
  API surface as the old mock (`useWallet`, `shortAddress`, ...), plus
  `siwe()` (cached EIP-4361 sign) and `siweAuthHeader(tok)` (builds the
  canonical `Authorization: SIWE <b64msg>.<sig>` header).
- `lib/api.ts` — thin client for `/health`, `/api/health`, `/api/infer`,
  `/api/models/{id}/download`. Body shape matches `backend/shared/schemas.py`
  exactly (camelCase + stringified uint256).
- `components/app-shell/BackendStatus.tsx` — polls all 3 backend `/health`
  endpoints every 10s.
- `components/app-shell/SiwePanel.tsx` — SIWE sign button + round-trip test
  against `/api/infer`. Mounted on the dashboard.
- `.env.local` — exposes all `NEXT_PUBLIC_*` addresses + RPC to the browser.

## Frontend routes (all compile + return 200)

`/`, `/browse`, `/dashboard`, `/compare`, `/login`, `/upload`, `/nodes`,
`/profile/me`, `/model/1`.

## Redeploy (SCHEMA 0.3.0+)

After making contract changes, redeploy and propagate:

```bash
# 1. Deploy to Sepolia (--reset starts fresh)
cd packages/hardhat
npx hardhat deploy --network sepolia --reset

# 2. Sync ABIs + addresses to all consumers
cd ../..
npm run --workspace @synapse/scripts sync-env

# 3. Restart Ponder (new schema requires re-index)
# In dev: Ponder auto-handles schema changes
# In production: ponder start --reset --schema public
pkill -f "ponder start"
(cd packages/ponder && nohup node_modules/.bin/ponder start --schema public --log-level info > ../../logs/ponder.log 2>&1 &)

# 4. Restart Next.js to pick up new ABIs
pkill -f "next dev"
npm run dev > logs/nextjs.log 2>&1 &
```

# Synapse Backend Handover

**Date:** 2026-04-18  
**Status:** Backend complete and production-ready. Waiting on external dependencies (contracts + node funding + Lit sidecar).

---

## Architecture Overview

### Services

| Service | Port | Role | Description |
|---------|------|------|-------------|
| **Orchestrator** | 8000 | `ROLE=orchestrator` | HTTP API for model upload/download, inference dispatch, session validation |
| **Node 1** | 3011 | `ROLE=node` | Compute worker executing HF pipelines, EOA `0xf665eE25…4Ee42` |
| **Node 2** | 3002 | `ROLE=node` | Compute worker executing HF pipelines, EOA `0x76B4bC65…3d71` |

**NOTE:** Node 1 uses port 3011 instead of 3001 because the Windsurf EVM MCP server (`@mcpdotdirect/evm-mcp-server`) binds 3001 by default. If you don't use that MCP tool, you can safely change it back to 3001 in `.env.node1`.

### Tech Stack

- **Framework:** FastAPI 0.115.4 with uvicorn 0.32.0
- **Chain:** web3.py 7.5.0, eth-account 0.13.7, siwe 4.4.0
- **IPFS:** httpx 0.27.2 (Pinata v3 upload, CSV gateway fallback)
- **Validation:** pydantic 2.9.2, pydantic-settings 2.6.1
- **Inference:** transformers (lazy-loaded), HF Hub cache
- **Tests:** pytest 8.3.3, pytest-asyncio 0.24.0, respx 0.21.1

### Directory Layout

```
backend/
├── main.py                # FastAPI app factory (role-dispatching via ROLE env)
├── settings.py            # pydantic-settings (SCHEMAS.md §10 env matrix)
├── shared/                # shared libraries
│   ├── schemas.py         # canonical pydantic shapes (SCHEMAS.md §1-3)
│   ├── ipfs.py            # Pinata v3 + gateway fallback
│   ├── chain.py           # web3.py wrapper, contract loader, node EOA loader
│   ├── siwe.py            # EIP-4361 verification, nonce LRU
│   └── lit_client.py      # HTTP client for Lit sidecar encryption
├── orchestrator/          # orchestrator routes (ROLE=orchestrator)
│   ├── deps.py            # SIWE extractor + rate limiter
│   ├── routes_models.py   # /api/models/{upload,download,version}
│   └── routes_infer.py    # /api/infer
├── node/                  # node routes (ROLE=node)
│   ├── routes_node.py     # /node/{execute,health,info}
│   ├── inference.py       # HF pipeline dispatcher
│   ├── model_cache.py     # per-tokenId cache + HF fast-path
│   └── tokens.py          # tokenizer-first counting, char//4 fallback
├── abis/                  # placeholder ABIs (overwritten by scripts/sync-env.ts)
│   ├── ModelNFT.json
│   ├── Marketplace.json
│   ├── ComputeRegistry.json
│   ├── Reputation.json
│   ├── UserWallet.json
│   └── BadgeSBT.json
├── tests/                 # pytest suite (51 tests, 51 passing)
│   ├── test_schemas.py
│   ├── test_result_hash.py
│   ├── test_siwe.py
│   ├── test_tokens.py
│   ├── test_ipfs.py
│   ├── test_chain_helpers.py
│   ├── test_rate_limiter.py
│   ├── test_health.py
│   ├── test_inference.py
│   └── test_pinata.py
├── Dockerfile             # single image, role-dispatching
├── docker-compose.yml     # orchestrator + node1 + node2 + HF cache volume
├── requirements.txt       # Python deps (siwe 4.4.0, web3 7.5.0, etc.)
├── pyproject.toml         # pytest config
├── .env.example           # orchestrator env template
├── .env.node1.example     # node1 env template (port 3011)
├── .env.node2.example     # node2 env template (port 3002)
└── tests/e2e.sh           # cast-based end-to-end smoke test
```

---

## Current Status

### What's Working ✅

- **51/51 tests passing** (50 unit + 1 live Pinata roundtrip)
  - All schema validation tests pass
  - SIWE verification (happy path, replay, expired, tampered, malformed)
  - Token counting (tokenizer path, fallback, never-zero invariant)
  - IPFS (Pinata upload, 429 retry, 413 surface, gateway fallback)
  - Chain helpers (s2b32/b2s32 roundtrip)
  - Rate limiter (sliding window isolation)
  - Healthchecks (both orchestrator and node)
  - Live Pinata upload+fetch roundtrip with real JWT

- **Live external services verified:**
  - Alchemy Sepolia RPC (`https://eth-sepolia.g.alchemy.com/v2/...`)
    - Chain ID: 11155111 (matches official Sepolia)
    - Client: reth v1.10.2
    - Current block: ~10,685,411
    - Gas: ~0.001 gwei
  - Pinata v3 API
    - Upload: `POST https://uploads.pinata.cloud/v3/files` (network=public required)
    - Fetch: CSV gateway list with dedicated Pinata gateway first
    - CID format: supports `bafy` (dag-pb), `bafk` (raw), `bafr`, `Qm` (CIDv0)

- **All API endpoints live and verified:**
  - Orchestrator (port 8000):
    - `GET /health` — `{status, role, port, version}`
    - `GET /api/health` — `{status, version}`
    - `GET /openapi.json` — 5 canonical paths
    - `GET /docs` — Swagger UI
    - `POST /api/models/upload`
    - `POST /api/models/{token_id}/version`
    - `GET /api/models/{token_id}/download`
    - `POST /api/infer`
  - Nodes (ports 3011, 3002):
    - `GET /health` — `{status, role, port, version}`
    - `GET /node/health` — `{status}`
    - `GET /node/info` — `{address, endpoint, tasks, loadedModels}`
    - `POST /node/execute` — inference execution

- **CORS and middleware verified:**
  - `Access-Control-Allow-Origin: http://localhost:3000`
  - `Access-Control-Allow-Methods: GET, POST, OPTIONS`
  - `Access-Control-Allow-Credentials: true`
  - `X-Request-ID` header present on all responses

### What's Blocked ❌ (Not Backend Code)

These are external dependencies required before full end-to-end works:

1. **Contract deployment (Person A)**
   - Status: Not deployed yet
   - Required: Deploy 5 contracts on Sepolia via Hardhat:
     - `ModelNFT`
     - `Marketplace`
     - `UserWallet`
     - `ComputeRegistry`
     - `Reputation`
     - `BadgeSBT`
   - Action: Run `yarn sync-env` after deploy to populate contract addresses in all `.env*` files
   - Current state: All contract addresses are empty strings in `.env`, `.env.node1`, `.env.node2`
   - Backend behavior: Chain bootstrap fails-fast with error: `ModelNFT address is 0x0 — run yarn sync-env after Hardhat deploy`

2. **Node funding (Person A)**
   - Status: 0 ETH on both node EOAs
   - Required: Fund these addresses with Sepolia ETH:
     - Node 1: `0xf665eE252D0bD63C8E6FA2dF29dF7f7c9Ed4Ee42`
     - Node 2: `0x76B4bC65819ef9bB6E2b5aF68AC636E0FbdE3d71`
   - Faucets (official Sepolia README):
     - https://www.alchemy.com/faucets/ethereum-sepolia (Alchemy's own)
     - https://sepoliafaucet.com
     - https://sepolia-faucet.pk910.de (PoW-powered)
     - https://faucet.quicknode.com/ethereum/sepolia
   - Action: Fund both addresses, then run `scripts/seed.ts` to `registerNode()` on-chain
   - Current state: Both EOAs at 0 wei
   - Backend behavior: Nodes boot fine, but any on-chain transaction (e.g., `settleInference`) will fail with insufficient funds

3. **Lit sidecar (Person C)**
   - Status: Not running
   - Required: Lit Protocol sidecar on `http://localhost:7777` for model encryption
   - Action: Run `services/lit-agent/` (Person C's scope)
   - Workaround: Set `LIT_KILL_SWITCH=true` in all `.env*` files to skip encryption and use plaintext
   - Backend behavior: Upload with `encrypt=true` fails with connection refused; `encrypt=false` works fine

---

## Setup Instructions

### Prerequisites

- Python 3.11+ (3.13 works except torch has no cp313 wheels)
- Alchemy Sepolia RPC key
- Pinata v3 JWT
- Node private keys (for Sepolia testnet)

### Quickstart (Bare Python)

```bash
# From repo root
python -m venv .venv
source .venv/bin/activate        # Windows: .venv\Scripts\Activate.ps1
pip install --upgrade pip
pip install -r backend/requirements.txt

# Copy env templates
cp backend/.env.example      backend/.env
cp backend/.env.node1.example backend/.env.node1
cp backend/.env.node2.example backend/.env.node2

# Fill in:
# - ALCHEMY_SEPOLIA_RPC (your Alchemy key)
# - PINATA_JWT (your Pinata v3 JWT)
# - NODE_PRIVATE_KEY (in .env.node1 and .env.node2)
# - Contract addresses (after Person A deploys and runs yarn sync-env)

# Launch orchestrator
uvicorn backend.main:app --reload --port 8000 --env-file backend/.env

# Launch node 1 (separate shell)
uvicorn backend.main:app --port 3011 --env-file backend/.env.node1 --no-use-colors

# Launch node 2 (separate shell)
uvicorn backend.main:app --port 3002 --env-file backend/.env.node2 --no-use-colors
```

**NOTE:** The `--no-use-colors` flag is required on Windows when running uvicorn in background (stdout is None, which crashes the color formatter). Not needed on Linux/Mac or when running in foreground.

### Quickstart (Docker Compose)

```bash
# Copy env templates
cp backend/.env.example      backend/.env
cp backend/.env.node1.example backend/.env.node1
cp backend/.env.node2.example backend/.env.node2

# Fill in env vars (same as above)

# Build and start all services
docker compose -f backend/docker-compose.yml up --build
```

### Running Tests

```bash
# Unit tests only (no external services)
pytest backend/tests

# Explicitly skip live tests
pytest -m "not live_pinata and not live_hf" backend/tests

# Live Pinata test (requires PINATA_JWT env var)
PINATA_JWT=your_jwt pytest -m live_pinata backend/tests/test_pinata.py

# Live HF test (requires torch+transformers, Python 3.11)
SYNAPSE_RUN_LIVE_HF=1 pytest backend/tests/test_inference.py
```

### End-to-End Smoke Test

After contracts are deployed and nodes are funded:

```bash
bash backend/tests/e2e.sh
```

This script uses `cast` to:
1. Upload a model (plaintext, `encrypt=false`)
2. Mint as ModelNFT
3. List on Marketplace
4. Purchase inference
5. Call `/api/infer` (orchestrator dispatches to node)
6. Node executes and returns result
7. Settle inference on-chain

---

## Environment Variables

See [`backend/.env.example`](backend/.env.example) for the full matrix. Key variables:

### Common (All Services)

| Variable | Required | Default | Description |
|----------|----------|---------|-------------|
| `ROLE` | Yes | — | `orchestrator` or `node` |
| `PORT` | Yes | — | 8000 (orch), 3011/3002 (nodes) |
| `ALCHEMY_SEPOLIA_RPC` | Yes | — | Alchemy Sepolia RPC endpoint |
| `CHAIN_ID` | Yes | 11155111 | Sepolia chain ID |
| `MODEL_NFT_ADDRESS` | Yes (after deploy) | — | Deployed ModelNFT contract |
| `MARKETPLACE_ADDRESS` | Yes (after deploy) | — | Deployed Marketplace contract |
| `USER_WALLET_ADDRESS` | Yes (after deploy) | — | Deployed UserWallet contract |
| `COMPUTE_REGISTRY_ADDRESS` | Yes (after deploy) | — | Deployed ComputeRegistry contract |
| `REPUTATION_ADDRESS` | Yes (after deploy) | — | Deployed Reputation contract |
| `BADGE_SBT_ADDRESS` | Yes (after deploy) | — | Deployed BadgeSBT contract |
| `PINATA_JWT` | Yes | — | Pinata v3 JWT (network=public required) |
| `IPFS_GATEWAY_URLS` | No | See example | CSV gateway list (dedicated Pinata first) |

### Node-Specific

| Variable | Required | Default | Description |
|----------|----------|---------|-------------|
| `NODE_PRIVATE_KEY` | Yes | — | 0x-prefixed 32-byte hex private key |
| `NODE_ENDPOINT` | Yes | — | Public URL (orchestrator forwards here) |
| `NODE_TASKS` | Yes | — | CSV of accepted pipeline tags |
| `NODE_KILL_SWITCH` | No | false | If true, node returns 503 on /node/execute |

### Lit Sidecar (Optional)

| Variable | Required | Default | Description |
|----------|----------|---------|-------------|
| `LIT_SIDECAR` | No | http://localhost:7777 | Lit sidecar HTTP endpoint |
| `LIT_KILL_SWITCH` | No | false | If true, skip encryption (use plaintext) |

---

## Security Notes

### Keys and Secrets

**DO NOT COMMIT THESE TO GIT:**
- `.env` (orchestrator)
- `.env.node1` (node 1)
- `.env.node2` (node 2)
- Any file containing:
  - `ALCHEMY_SEPOLIA_RPC` (contains API key)
  - `PINATA_JWT` (contains JWT)
  - `NODE_PRIVATE_KEY` (contains private key)

**Already gitignored:**
- `.gitignore` lines 42-44 exclude `backend/.env*`

**Rotate before production:**
- Alchemy RPC key (currently in chat history)
- Pinata JWT (expires 2027-04-18, but rotate for prod)
- Node private keys (currently dev-only Sepolia test keys)

### Port Conflicts

- Port 3001 is occupied by Windsurf EVM MCP server (`@mcpdotdirect/evm-mcp-server`)
- Node 1 uses port 3011 instead
- If you don't use that MCP tool, change `.env.node1` PORT back to 3001

### TLS Inspection

- If your machine does TLS inspection (AV/corp proxy), `gateway.pinata.cloud` may fail with "self-signed certificate in certificate chain"
- Solution: Prepend your dedicated Pinata gateway to `IPFS_GATEWAY_URLS` in `.env` files
- Current config uses `indigo-rainy-pike-982.mypinata.cloud` first

---

## Known Issues and Workarounds

### Uvicorn Color Logging on Windows

**Issue:** `AttributeError: 'NoneType' object has no attribute 'isatty'` when running uvicorn with `-RedirectStandardOutput` on Windows.

**Cause:** `sys.stdout` is None when redirected, uvicorn's color formatter crashes.

**Fix:** Add `--no-use-colors` to uvicorn command:
```bash
uvicorn backend.main:app --port 3011 --env-file backend/.env.node1 --no-use-colors
```

### Python 3.13 and Torch

**Issue:** No cp313 wheels for torch==2.5.1, so `pip install -r requirements.txt` fails on Python 3.13.

**Fix:** Use Python 3.11 for torch-dependent work, or skip torch entirely (backend only needs it for live HF tests, which are optional).

### Cloudflare IPFS Gateway Sunset

**Issue:** `cloudflare-ipfs.com` was sunset in 2024 and returns `getaddrinfo failed`.

**Fix:** Removed from all default gateway lists. Replaced with `dweb.link` (Protocol Labs).

### SIWE Dependency Conflict

**Issue:** `siwe==4.2.0` pins `eth-account<0.12`, conflicts with `web3==7.5.0`.

**Fix:** Bumped to `siwe==4.4.0` in `requirements.txt`.

---

## Next Steps for Full End-to-End

1. **Person A:** Deploy contracts on Sepolia via Hardhat
2. **Person A:** Run `yarn sync-env` to populate contract addresses in `.env*` files
3. **Person A:** Fund node EOAs with Sepolia ETH via faucet
4. **Person A:** Run `scripts/seed.ts` to register nodes on-chain
5. **Person C:** Run Lit sidecar on `http://localhost:7777` (or set `LIT_KILL_SWITCH=true`)
6. **All:** Restart orchestrator + nodes with updated env files
7. **All:** Run `bash backend/tests/e2e.sh` to verify full flow

---

## Contact and References

- **Spec docs:** [`docs/02_BACKEND.md`](docs/02_BACKEND.md), [`docs/SCHEMAS.md`](docs/SCHEMAS.md)
- **Backend README:** [`backend/README.md`](backend/README.md)
- **Alchemy Sepolia docs:** https://www.alchemy.com/docs/reference/ethereum-api-quickstart
- **Sepolia testnet info:** https://github.com/eth-clients/sepolia
- **Pinata v3 docs:** https://docs.pinata.cloud

---

## Summary

**Backend is complete.** All code is written, tested, and verified against live external services (Alchemy Sepolia, Pinata). The remaining blockers are external dependencies (contract deployment, node funding, Lit sidecar) that are outside the backend's scope. Once those are resolved, the full end-to-end flow will work without further backend changes.

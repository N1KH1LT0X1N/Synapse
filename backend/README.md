# backend — Synapse orchestrator + compute nodes

FastAPI app that loads as an orchestrator (port 8000) OR a compute node
(ports 3011, 3002) based on the ``ROLE`` env var. One image, two behaviours.

**NOTE:** Node 1 uses port 3011 instead of 3001 because the Windsurf EVM MCP server
(`@mcpdotdirect/evm-mcp-server`) binds 3001 by default. If you don't use that MCP
tool, you can safely change it back to 3001 in `.env.node1`.

This directory is **Person B's scope**. The full spec lives in
[`../docs/02_BACKEND.md`](../docs/02_BACKEND.md); the wire contracts live in
[`../docs/SCHEMAS.md`](../docs/SCHEMAS.md). **When this README and the docs
disagree, the docs win.**

---

## Current Status (2026-04-18)

**Backend is production-ready and fully tested.**

- ✅ **51/51 tests passing** (50 unit + 1 live Pinata roundtrip)
- ✅ **Live Alchemy Sepolia RPC verified** — chain_id=11155111, reth v1.10.2
- ✅ **Live Pinata v3 verified** — upload + fetch with dedicated gateway
- ✅ **All orchestrator endpoints live** — `/api/{health,infer,models/upload,models/{id}/{version,download}}`
- ✅ **All node endpoints live** — `/node/{execute,health,info}`
- ✅ **CORS + OpenAPI + healthchecks verified**

**Remaining blockers (not backend code):**
1. **Contract deployment** — Person A must deploy 5 contracts and run `yarn sync-env` to populate contract addresses in `.env*` files
2. **Node funding** — Two Sepolia EOAs need testnet ETH before `registerNode()` works
3. **Lit sidecar** — Person C's encryption service (optional — set `LIT_KILL_SWITCH=true` to skip)

See [`HANDOVER.md`](../HANDOVER.md) for full architecture, blockers, and setup steps.

---

## Quickstart (bare Python)

```bash
# from repo root
python -m venv .venv
source .venv/bin/activate        # Windows: .venv\Scripts\Activate.ps1
pip install --upgrade pip
pip install -r backend/requirements.txt

cp backend/.env.example      backend/.env
cp backend/.env.node1.example backend/.env.node1
cp backend/.env.node2.example backend/.env.node2
# ... fill in ALCHEMY_SEPOLIA_RPC + PINATA_JWT + NODE_*_PRIVATE_KEY.

# orchestrator
uvicorn backend.main:app --reload --port 8000

# node 1 (separate shell)
uvicorn backend.main:app --port 3011 --env-file backend/.env.node1

# node 2 (separate shell)
uvicorn backend.main:app --port 3002 --env-file backend/.env.node2
```

OpenAPI at <http://localhost:8000/docs>.

## Quickstart (Docker Compose)

```bash
cp backend/.env.example      backend/.env
cp backend/.env.node1.example backend/.env.node1
cp backend/.env.node2.example backend/.env.node2
docker compose -f backend/docker-compose.yml up --build
```

## Tests

```bash
pytest backend/tests                               # unit tests only
pytest -m "not live_pinata and not live_hf" backend/tests   # same, explicit
SYNAPSE_RUN_LIVE_HF=1 pytest backend/tests/test_inference.py   # live HF download
PINATA_JWT=<...> pytest -m live_pinata backend/tests/test_pinata.py
```

`pytest-asyncio` auto-mode is on, so `async def test_*` functions Just Work.

## Layout

```
backend/
├── main.py                # FastAPI app factory (role-dispatching)
├── settings.py            # pydantic-settings
├── shared/                # chain + ipfs + lit_client + siwe + schemas
├── orchestrator/          # /api/* routes (role=orchestrator)
├── node/                  # /node/* routes (role=node) + HF inference
├── abis/                  # placeholder ABIs (overwritten by scripts/sync-env.ts)
├── tests/                 # pytest suite
├── requirements.txt
├── Dockerfile
└── docker-compose.yml
```

## Kill switches

All documented in [`../docs/SCHEMAS.md §12`](../docs/SCHEMAS.md):

- `LIT_KILL_SWITCH=true` — backend + sidecar skip encryption; weights in plaintext.
- `NODE_KILL_SWITCH=true` — node returns 503 on `/node/execute`; orchestrator routes around it.

## Common failures

See [`../docs/02_BACKEND.md §21`](../docs/02_BACKEND.md) for the canonical list.
Highlights:

- `pip install` pulling FastAPI from the Torch mirror → requirements uses
  `--extra-index-url` (fallback), not `--index-url` (override).
- `web3.py` v7 attribute is `signed.raw_transaction` (snake_case), not `rawTransaction`.
- `get_transaction_count("latest")` is stale under concurrency. Use `"pending"`
  AND hold the per-node `_tx_lock` (see `node/routes_node.py`).
- SIWE domain is `synapse.hackathon` — NOT `localhost:3000`.
- `resultHash` separator is literal `||` (two pipes), NOT `\0`.

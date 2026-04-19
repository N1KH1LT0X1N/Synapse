# Infra Integration Notes

> **Status (v0.5.0 — reconciled).** All four backend code-level drifts vs
> `docs/SCHEMAS(1).md` are fixed (Lit ACL field name, SIWE auth header, SIWE
> domain env, resultHash separator). Hardhat now defines a `sepolia` network
> (chainId 11155111) so `scripts/sync-env.ts` finds deployments under the path
> it expects. The Lit kill-switch parses the same truthy values on both sides.
> ABIs export to all three consumers from a single source. Root
> `package.json` has `workspaces` wired but **no `demo:up`** (the frontend
> layout decision is deferred).
>
> Backend test suite: **47 / 47 passing** as of v0.5.0.

---

## 1. What's in this repo today

```
packages/ponder/                  # Ponder indexer (Person C)
├── package.json
├── ponder.config.ts              # reads addrs from .env.local
├── ponder.schema.ts              # matches docs/03_INFRA.md §3
├── tsconfig.json
├── .env.example                  # copy to .env.local
├── .gitignore
├── abis/                         # populated by scripts/sync-env.ts
│   └── README.md
└── src/
    ├── index.ts                  # handlers for every event in §5.2
    └── utils.ts                  # b32str, ue(), ZERO_BYTES32, badge kinds

services/lit-agent/               # Lit Protocol v7 sidecar (Person C)
├── package.json
├── tsconfig.json
├── Dockerfile
├── .env.example
├── .gitignore
└── src/
    └── server.ts                 # /encrypt /decrypt /health

scripts/                          # integration glue (Person C)
├── package.json
├── tsconfig.json
├── .env.example
├── sync-env.ts                   # deployments → all .env files + ABIs
├── fund-nodes.ts                 # deployer → nodes + lit operator
├── register-nodes.ts             # registerNode(...) ×3 (2 serving + 1 ACL-only)
└── seed.ts                       # mint 4 models, run inferences, rate

packages/nextjs/graphql/
└── queries.ts                    # canonical GraphQL (Person C writes, D consumes)
```

**Frontend layout still TBD.** The Vite landing page sits at the repo root
(`src/`, `index.html`, root `package.json`) and a partial Next.js shell sits
in sibling root dirs (`app/`, `components/`, `next.config.mjs`). Neither
lives under `packages/nextjs/` (which only holds `graphql/queries.ts`). The
integration scripts deliberately don't reference the frontend so they keep
working regardless of where it ends up.

---

## 2. Root `package.json` workspaces (already applied, minimal)

The root `package.json` keeps every existing Vite script (so `npm run dev`
still serves the landing page) and adds:

- `workspaces` — just the four ready-to-link packages so `npm install` /
  `yarn install` resolves them as a monorepo.
- Pass-through scripts so the integration commands don't require a `cd`:
  - `npm run sync-env`
  - `npm run fund-nodes`
  - `npm run register-nodes`
  - `npm run seed`
  - `npm run chain:deploy:sepolia` (deploy + sync-env in one command)
  - `npm run ponder:dev`
  - `npm run lit:dev`

**Deliberately NOT added** (because the frontend isn't in `packages/nextjs/`
yet, and `concurrently` / `wait-on` aren't installed):

- `web`, `orch`, `node1`, `node2`, `demo:up`, `full-seed`.

When the frontend layout is finalized, layer the full snippet from the
v0.4 history of this file (or `docs/03_INFRA(1).md §8`) on top.

---

## 3. First-run checklist (manual orchestration)

No `demo:up` aggregator yet — each service starts in its own terminal. All
commands run from the repo root unless noted.

```bash
# 0. Install workspace dependencies (links packages/, services/, scripts/).
npm install

# 1. Set DEPLOYER_PRIVATE_KEY + ETHERSCAN_API_KEY in packages/hardhat/.env.
#    Optionally set SEPOLIA_RPC_URL or ALCHEMY_SEPOLIA_RPC for a private RPC.
#    Then deploy + sync addresses + ABIs to ponder/backend/lit.
npm run chain:deploy:sepolia

# 2. Fund node + Lit-operator EOAs from deployer (uses scripts/.env).
npm run fund-nodes

# 3. Register the two serving nodes + the Lit operator (empty task list).
npm run register-nodes

# 4. Start the long-running services in three terminals.
npm run lit:dev                                            # :7777
npm run ponder:dev                                         # :42069 (default)
# Terminal 3 — backend (orchestrator + nodes), Python venv:
python -m venv .venv && source .venv/bin/activate
pip install -r backend/requirements.txt
uvicorn backend.main:app --reload --port 8000 --env-file backend/.env
uvicorn backend.main:app --port 3011 --env-file backend/.env.node1
uvicorn backend.main:app --port 3002 --env-file backend/.env.node2

# 5. Seed demo activity (mints 4 models, runs 12 inferences, posts 3 ratings).
npm run seed
```

Note: `backend/.env.node1.example` defaults `PORT=3011` (3001 conflicts with
the Windsurf EVM MCP server). Update the `NODE_ENDPOINT` env var to match
before `register-nodes` runs.

---

## 4. Env vars expected per workspace

Each workspace has its own `.env.example`. Copy to `.env.local` (or `.env`
where noted) and fill in secrets. The contract-address lines are
overwritten by `yarn sync-env` — don't hand-edit those.

| Workspace            | File                               | Who fills secrets                                          |
| -------------------- | ---------------------------------- | ---------------------------------------------------------- |
| `packages/ponder`    | `.env.local`                       | C (`PONDER_RPC_URL_11155111`)                              |
| `services/lit-agent` | `.env`                             | C (`LIT_OPERATOR_PRIVATE_KEY`)                             |
| `scripts`            | `.env`                             | C (`DEPLOYER_PRIVATE_KEY`, `BUYER_PRIVATE_KEY`, node keys) |
| `packages/nextjs`    | `.env.local`                       | D (plus `NEXT_PUBLIC_GRAPHQL_URL`)                         |
| `backend/`           | `.env`, `.env.node1`, `.env.node2` | B (Pinata keys, SIWE domain, node keys)                    |

---

## 5. What's NOT in this deliverable

| Out-of-scope                        | Owner                 | Where                                            |
| ----------------------------------- | --------------------- | ------------------------------------------------ |
| Solidity contracts + Hardhat deploy | A                     | `packages/hardhat/`                              |
| FastAPI orchestrator + both nodes   | B                     | `backend/`                                       |
| Next.js pages + components          | D                     | `packages/nextjs/` (except `graphql/queries.ts`) |
| Root `package.json` wiring          | A                     | repo root                                        |
| Railway deploy of Ponder            | C (manual, demo-time) | see `docs/03_INFRA.md §9`                        |
| Vercel deploy of frontend           | D (manual)            |                                                  |

---

## 6. Known gotchas (still relevant after v0.5.0)

- **Ponder ABIs** — `scripts/sync-env.ts` copies Hardhat's full deployment
  JSON (`{ address, abi, receipt, ... }`) directly. `ponder.config.ts`
  reads `.abi` off that object. `packages/hardhat/scripts/export-abis.ts`
  also writes the same shape into `packages/ponder/abis/` and
  `backend/abis/` so both flows produce identical files. Do NOT pre-strip.
- **Lit operator must be a registered compute node.** Handled by
  `scripts/register-nodes.ts` (third call, empty task list). If you skip
  this, `decrypt` fails at the operator-auth fallback with "Unauthorized".
- **Start block** — `sync-env.ts` picks the minimum `receipt.blockNumber`
  across all 6 deployments and writes it as `PONDER_START_BLOCK`. If A
  redeploys only one contract, re-run `sync-env` or Ponder will miss its
  events.
- **SIWE auth header** — v0.5.0 canonicalized as a single header
  `Authorization: SIWE <base64(message)>.<signature>`. Backend rejects
  the legacy `Bearer + X-Siwe-Signature` form (parsed in
  `backend/orchestrator/deps.py::_parse_siwe_header`).
- **SIWE_EXPECTED_DOMAIN env** — no default; the orchestrator refuses to
  verify if it's unset. The frontend's `window.location.host` at signing
  time must equal it byte-for-byte. Dev: `localhost:3000`. Demo: the
  deployed Vercel host. See `docs/SCHEMAS(1).md §4` and
  `docs/02_BACKEND.md §10`.
- **Lit kill-switch** — mirror `LIT_KILL_SWITCH` in both
  `services/lit-agent/.env` and `backend/.env`. Both sides accept `1`,
  `true`, `yes`, `on` (case-insensitive). If only one side is set, the
  encrypt/decrypt round-trip breaks silently.
- **ACL JSON pinned shape** — `{"evmContractConditions": [...]}` (Lit v7
  custom-contract-call shape, per `docs/SCHEMAS(1).md §7`). Backend
  download + node-side decrypt also tolerate the legacy
  `accessControlConditions` key for any pre-v0.5.0 metadata still pinned.
- **resultHash separator** — single NUL byte (`\x00`) between fields, NOT
  `||`. Reproduce from spec: `keccak256(prompt || 0x00 || outputStr || 0x00 || metadataCID)`.
- **Hardhat networks** — `sepolia` (chainId 11155111) is the only live network.
  Mantle Sepolia support was removed; Lit Protocol is Sepolia-only anyway.

---

## 7. Things to build next (if there's time)

Listed in `docs/03_INFRA.md §11`. Top three:

1. **Materialised views in Ponder** for "top creators this week" so the UI
   doesn't aggregate client-side.
2. **WebSocket subscription** on `InferenceSettled` so the settle-progress
   widget updates without polling.
3. **Sidecar session-sig cache** (10 min TTL) to speed repeated decrypts on
   a warm node.

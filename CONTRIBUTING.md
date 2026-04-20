# Contributing to Synapse

Thanks for taking the time to contribute. This repo is a multi-language monorepo — please skim the relevant section before opening a PR.

## Repo Layout

- `app/`, `components/`, `lib/` — Next.js 15 frontend
- `backend/` — FastAPI orchestrator + compute node (Python 3.11+)
- `packages/hardhat/` — Solidity 0.8.26 contracts + Hardhat deploy scripts
- `packages/ponder/` — Ponder v7 GraphQL indexer
- `packages/shared/abis/` — generated ABI mirror (do not hand-edit)
- `services/lit-agent/` — Lit Protocol v7 encryption sidecar
- `scripts/` — cross-package tooling (sync-env, seed, e2e)

## Prerequisites

- Node.js ≥ 20
- Python 3.11+
- MetaMask on Sepolia (for integration testing)

## Workflow

1. Fork + create a feature branch off `main`.
2. Keep PRs focused — one concern per PR.
3. Run the checks below locally before pushing.
4. Open a PR with a clear description of what changed and why.

## Local Checks

```bash
# Type-check the Next.js app
npx tsc --noEmit

# Build the frontend
npm run build

# Compile contracts
npm run --workspace @synapse/hardhat compile

# Run contract tests
npm run --workspace @synapse/hardhat test

# Python linting (if configured)
# pip install -r backend/requirements.txt
# pytest backend/tests
```

CI runs the same checks on every PR — see `.github/workflows/ci.yml`.

## Contract Changes

Any change to `packages/hardhat/contracts/` requires regenerating ABIs:

```bash
npm run --workspace @synapse/hardhat export-abis:local
```

Commit the updated `packages/shared/abis/`, `packages/ponder/abis/`, and `backend/abis/` in the same PR.

## Commit Messages

Use conventional-commits-ish prefixes where practical:

- `feat(scope): ...` — new feature
- `fix(scope): ...` — bugfix
- `chore: ...` — tooling, deps, cleanup
- `docs: ...` — README/docs only

## Secrets

Never commit `.env`, `.env.local`, `.env.node*`, private keys, or JWTs. The `.gitignore` covers all known patterns — if you add a new secret file, add it there too.

## Reporting Security Issues

See [SECURITY.md](./SECURITY.md). Do not open public issues for vulnerabilities.

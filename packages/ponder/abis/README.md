# ABIs

This directory is populated by `scripts/sync-env.ts` which copies deployment
JSON artefacts from `packages/hardhat/deployments/sepolia/*.json` into this
folder. Each file here has the shape `{ "address": "0x...", "abi": [...] }`
(Hardhat's default deployment artefact shape — Ponder happily consumes it via
`.abi`).

Expected files (one per contract):

- `ModelNFT.json`
- `Marketplace.json`
- `UserWallet.json`
- `ComputeRegistry.json`
- `Reputation.json`
- `BadgeSBT.json`

If any of these are missing, `ponder.config.ts` will fail to start with a
`MODULE_NOT_FOUND` error. Run `yarn sync-env` from the repo root after every
deploy.

**Do not hand-edit** — changes are overwritten.

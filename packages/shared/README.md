# `packages/shared` — cross-package artifacts

Anything in this folder is **generated** by a tool in another package and **committed** so that downstream packages don't need to run generator tooling.

## `abis/` — Contract ABIs (source of truth for Person B, C, D)

Produced by `packages/hardhat/scripts/export-abis.ts`.

### What's here

| File | Purpose | When it updates |
|---|---|---|
| `abis/<ContractName>.json` | Raw Solidity ABI for each of the 6 contracts | Whenever contracts change + Person A runs export |
| `abis/addresses.<network>.json` | `{ ContractName: "0x..." }` map per deployed network | Whenever Person A deploys |
| `abis/index.ts` | Barrel import for TS consumers (ponder + Next.js) | Regenerated on every export run |

### How to consume

**Person B (backend, Python / `web3.py`):**

```python
import json
from pathlib import Path
from web3 import Web3

ABIS = Path(__file__).parents[2] / "packages" / "shared" / "abis"

marketplace_abi = json.loads((ABIS / "Marketplace.json").read_text())["abi"]
addresses = json.loads((ABIS / "addresses.mantleSepolia.json").read_text())["addresses"]

w3 = Web3(Web3.HTTPProvider("https://rpc.sepolia.mantle.xyz"))
marketplace = w3.eth.contract(address=addresses["Marketplace"], abi=marketplace_abi)

# Then e.g.:
session = marketplace.functions.sessions(b"<32-byte sessionId>").call()
```

**Person C (Ponder indexer, TypeScript):**

```ts
import { MarketplaceArtifact } from "@synapse/shared/abis";
// Use MarketplaceArtifact.abi in ponder.config.ts contracts block
```

**Person D (Next.js / wagmi):**

Scaffold-ETH 2's `deployedContracts.ts` generator will pick up `addresses.mantleSepolia.json` + ABIs automatically after you point it here — see `docs/04_FRONTEND.md`.

### When do I need to regenerate?

Person A regenerates after:

- Contract source change that alters the ABI (renamed function, new/removed event, new error).
- Fresh deploy to a new network (updates the `addresses.<network>.json` file).

To regenerate:

```bash
cd packages/hardhat
npm run export-abis:local             # refreshes ABIs only (local addresses file omitted if no deploy)
npm run export-abis:mantle-sepolia    # refreshes ABIs + Mantle Sepolia addresses
```

Commit the changes to `packages/shared/abis/` so downstream packages pick them up on `git pull`.

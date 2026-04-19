# backend/abis

These JSON files are placeholders — **minimal ABIs** covering every function
and event the backend invokes. They are committed so the Python package
imports cleanly even before Person A has deployed contracts to Sepolia.

After each Hardhat deploy, `scripts/sync-env.ts` (Person C) overwrites these
files with the full Hardhat artifact ABIs. The schema loaded by
`backend/shared/chain.py::_abi()` accepts both forms:

- Hardhat artifact shape: `{ "contractName": "...", "abi": [...] }`
- Bare ABI array: `[...]`

**Do not hand-edit these after sync-env has run.** If you need a new contract
function in the backend, first make sure Hardhat emits it in the ABI; the next
`yarn sync-env` will propagate it automatically.

### Function / event coverage (as of SCHEMA_VERSION 0.4.1)

| Contract          | Functions                                                                                   | Events                                                                                               |
| ----------------- | ------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `ModelNFT`        | `totalSupply`, `ownerOf`, `model`                                                           | `ModelMinted`, `VersionAdded`, `ModelTagged`                                                         |
| `Marketplace`     | `sessions`, `hasAccess`, `settleInference`, `purchaseInference`, `quote`, `list`, `pricing` | `ModelListed`, `Subscribed`, `InferenceRequested`, `InferenceSettled`, `Distributed`, `Withdrawable` |
| `ComputeRegistry` | `node`, `selectNode`, `isActiveNode`, `registerNode`, `recordCall`, `deregister`            | `NodeRegistered`, `NodeDeregistered`, `CallRecorded`                                                 |
| `Reputation`      | `hasUsed`, `onInferenceServed`, `rateModel`, `averageRating`                                | `ModelRated`                                                                                         |
| `UserWallet`      | `balance`, `deposit`, `withdraw`, `credit`, `spendAndCheck`, `limits`                       | —                                                                                                    |
| `BadgeSBT`        | `has`, `checkAndAward`, `locked`                                                            | `BadgeAwarded`, `Locked`                                                                             |

import "dotenv/config"; // MUST be the first import so env vars are live below.
import { HardhatUserConfig } from "hardhat/config";
import "@nomicfoundation/hardhat-toolbox";
import "hardhat-contract-sizer";
import "hardhat-deploy";
import "hardhat-deploy-ethers";
import "solidity-coverage";

/**
 * Synapse Hardhat config.
 *
 * - Solidity pinned to 0.8.26 (cancun EVM for TSTORE/TLOAD → ReentrancyGuardTransient).
 * - viaIR enabled to handle stack-pressure in Marketplace.settleInference without regression.
 * - Optimizer runs kept at the default 200 for reasonable deploy-size / runtime tradeoff.
 * - `hardhat-deploy` provides named-accounts + deterministic deploy ordering.
 */

// Named accounts resolved by hardhat-deploy. `deployer` receives all deployments;
// `treasury` is the protocol-fee receiver injected into ModelNFT / Marketplace constructors.
// `treasury` defaults to the deployer so live networks (which only ship a single
// DEPLOYER_PRIVATE_KEY) don't fail with `_treasury=undefined`. Override per-network
// by setting TREASURY_ADDRESS in the env, or by adding a named override below.
const TREASURY_ADDRESS = process.env.TREASURY_ADDRESS;
const treasuryEntry: { [network: string]: string | number } = {
  default: 0,
  hardhat: 1,
  localhost: 1,
};
if (TREASURY_ADDRESS) treasuryEntry.sepolia = TREASURY_ADDRESS;
const namedAccounts = {
  deployer: { default: 0 },
  treasury: treasuryEntry,
};

const PK = process.env.DEPLOYER_PRIVATE_KEY;
// Sepolia ETH (the canonical demo target — see docs/03_INFRA(1).md, backend/.env.example,
// packages/ponder/.env.example). Resolved in priority order:
//   1. SEPOLIA_RPC_URL — Hardhat 3 docs convention.
//   2. ALCHEMY_SEPOLIA_RPC — what the rest of the monorepo (backend, scripts) already use.
//   3. https://rpc.sepolia.org — public fallback (rate-limited; fine for `chain:deploy` once).
const SEPOLIA_RPC =
  process.env.SEPOLIA_RPC_URL ??
  process.env.ALCHEMY_SEPOLIA_RPC ??
  "https://rpc.sepolia.org";
const ETHERSCAN_API_KEY = process.env.ETHERSCAN_API_KEY ?? "";

const config: HardhatUserConfig = {
  solidity: {
    version: "0.8.26",
    settings: {
      evmVersion: "cancun",
      optimizer: { enabled: true, runs: 200 },
      viaIR: true,
    },
  },
  namedAccounts,
  networks: {
    hardhat: {
      hardfork: "cancun",
      allowUnlimitedContractSize: false,
      accounts: { count: 20 },
    },
    localhost: {
      url: "http://127.0.0.1:8545",
    },
    // Sepolia ETH — primary demo target. Deployments land in deployments/sepolia/
    // which is what scripts/sync-env.ts reads.
    sepolia: {
      url: SEPOLIA_RPC,
      chainId: 11155111,
      accounts: PK ? [PK] : [],
    },
  },
  mocha: {
    timeout: 60_000,
  },
  gasReporter: {
    enabled: process.env.REPORT_GAS === "true",
    currency: "USD",
    excludeContracts: [],
  },
  contractSizer: {
    alphaSort: true,
    runOnCompile: false,
    disambiguatePaths: false,
  },
  // `@nomicfoundation/hardhat-verify` is loaded via hardhat-toolbox.
  // Reference: https://docs.etherscan.io/etherscan-v2
  etherscan: {
    apiKey: {
      sepolia: ETHERSCAN_API_KEY,
    },
  },
  sourcify: {
    enabled: false,
  },
};

export default config;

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
const namedAccounts = {
  deployer: { default: 0 },
  treasury: { default: 1 },
};

const PK = process.env.DEPLOYER_PRIVATE_KEY;
const MANTLE_SEPOLIA_RPC =
  process.env.MANTLE_SEPOLIA_RPC ?? "https://rpc.sepolia.mantle.xyz";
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
    mantleSepolia: {
      url: MANTLE_SEPOLIA_RPC,
      chainId: 5003,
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
  // `@nomicfoundation/hardhat-verify` is loaded via hardhat-toolbox. The V2 Etherscan
  // unified API covers Mantlescan; one key works across all supported chains.
  // Reference: https://docs.etherscan.io/etherscan-v2
  etherscan: {
    apiKey: {
      mantleSepolia: ETHERSCAN_API_KEY,
    },
    customChains: [
      {
        network: "mantleSepolia",
        chainId: 5003,
        urls: {
          apiURL: "https://api-sepolia.mantlescan.xyz/api",
          browserURL: "https://sepolia.mantlescan.xyz",
        },
      },
    ],
  },
  sourcify: {
    // Disabled by default because Mantle Sepolia is not in the public Sourcify
    // registry yet; Etherscan verification alone is sufficient for the demo.
    enabled: false,
  },
};

export default config;

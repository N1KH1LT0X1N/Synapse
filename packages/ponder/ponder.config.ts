import { createConfig } from "ponder";
import "dotenv/config";

// ABIs are copied from packages/hardhat/deployments/sepolia/*.json by
// scripts/sync-env.ts. Hardhat's artefact shape is { address, abi }.
// We import `.abi` explicitly so Ponder's ABI types resolve cleanly.
import ModelNFTDeployment from "./abis/ModelNFT.json" with { type: "json" };
import MarketplaceDeployment from "./abis/Marketplace.json" with { type: "json" };
import ComputeRegistryDeployment from "./abis/ComputeRegistry.json" with { type: "json" };
import ReputationDeployment from "./abis/Reputation.json" with { type: "json" };
import BadgeSBTDeployment from "./abis/BadgeSBT.json" with { type: "json" };
import UserWalletDeployment from "./abis/UserWallet.json" with { type: "json" };

// ---------------------------------------------------------------------------
// Env helpers — fail loudly if a required var is missing. Silent defaults
// cause Ponder to start indexing from genesis against the zero address, which
// looks like "it works" until hour 16 when you realise nothing's ever emitted.
// ---------------------------------------------------------------------------
function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`ponder.config.ts: missing env var ${name}`);
  return v;
}

const SEPOLIA_RPC = required("PONDER_RPC_URL_11155111");
const START_BLOCK = Number(process.env.PONDER_START_BLOCK ?? "0");

const MODEL_NFT = required("MODEL_NFT_ADDRESS") as `0x${string}`;
const MARKETPLACE = required("MARKETPLACE_ADDRESS") as `0x${string}`;
const COMPUTE_REGISTRY = required("COMPUTE_REGISTRY_ADDRESS") as `0x${string}`;
const REPUTATION = required("REPUTATION_ADDRESS") as `0x${string}`;
const BADGE_SBT = required("BADGE_SBT_ADDRESS") as `0x${string}`;
const USER_WALLET = required("USER_WALLET_ADDRESS") as `0x${string}`;

export default createConfig({
  chains: {
    sepolia: { id: 11155111, rpc: SEPOLIA_RPC },
  },
  contracts: {
    ModelNFT: {
      abi: ModelNFTDeployment.abi,
      chain: "sepolia",
      address: MODEL_NFT,
      startBlock: START_BLOCK,
    },
    Marketplace: {
      abi: MarketplaceDeployment.abi,
      chain: "sepolia",
      address: MARKETPLACE,
      startBlock: START_BLOCK,
    },
    ComputeRegistry: {
      abi: ComputeRegistryDeployment.abi,
      chain: "sepolia",
      address: COMPUTE_REGISTRY,
      startBlock: START_BLOCK,
    },
    Reputation: {
      abi: ReputationDeployment.abi,
      chain: "sepolia",
      address: REPUTATION,
      startBlock: START_BLOCK,
    },
    BadgeSBT: {
      abi: BadgeSBTDeployment.abi,
      chain: "sepolia",
      address: BADGE_SBT,
      startBlock: START_BLOCK,
    },
    UserWallet: {
      abi: UserWalletDeployment.abi,
      chain: "sepolia",
      address: USER_WALLET,
      startBlock: START_BLOCK,
    },
  },
});

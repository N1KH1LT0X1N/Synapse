// -----------------------------------------------------------------------------
// scripts/sync-env.ts
//
// Reads Hardhat deployment artefacts from packages/hardhat/deployments/sepolia/
// and propagates:
//   (a) contract addresses → every consumer's .env file
//   (b) full ABI JSON → packages/ponder/abis/ and backend/abis/
//
// Run this AFTER Person A deploys. It's idempotent — keys only. Pre-existing
// env entries (e.g. secrets) are preserved; only the listed keys are updated.
// -----------------------------------------------------------------------------
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = fileURLToPath(new URL("..", import.meta.url));
const DEPLOY_DIR = path.join(REPO_ROOT, "packages/hardhat/deployments/sepolia");

const CONTRACTS = [
  "ModelNFT",
  "Marketplace",
  "UserWallet",
  "ComputeRegistry",
  "Reputation",
  "BadgeSBT",
] as const;
type ContractName = (typeof CONTRACTS)[number];

// Destinations for the ABI-JSON copies. ABIs are Hardhat's full deployment shape
// ({ address, abi, receipt, ... }) — Ponder reads `.abi`, backend reads `.abi`.
const ABI_DESTS: { dest: string; names: readonly ContractName[] }[] = [
  { dest: path.join(REPO_ROOT, "lib/abis"), names: CONTRACTS },
  { dest: path.join(REPO_ROOT, "packages/ponder/abis"), names: CONTRACTS },
  { dest: path.join(REPO_ROOT, "backend/abis"), names: CONTRACTS },
];

// -----------------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------------

type Deployment = {
  address: `0x${string}`;
  abi: unknown[];
  receipt?: { blockNumber?: number };
};

function readDeployment(name: ContractName): Deployment {
  const p = path.join(DEPLOY_DIR, `${name}.json`);
  if (!fs.existsSync(p)) {
    throw new Error(
      `[sync-env] missing deployment: ${p}\n` +
        `          Person A must run 'yarn workspace @se-2/hardhat deploy --network sepolia' first.`
    );
  }
  return JSON.parse(fs.readFileSync(p, "utf-8")) as Deployment;
}

/**
 * Upsert the listed keys in a dotenv file. Everything already present that
 * isn't in our key set is preserved verbatim (ordering of other lines may
 * drift; that's fine for .env semantics).
 */
function upsertEnv(filePath: string, vars: Record<string, string>): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const existing = fs.existsSync(filePath)
    ? fs.readFileSync(filePath, "utf-8")
    : "";

  const lines = existing.split(/\r?\n/);
  const seen = new Set<string>();
  const out: string[] = [];

  for (const line of lines) {
    const m = line.match(/^([A-Z0-9_]+)\s*=/i);
    if (!m) {
      out.push(line);
      continue;
    }
    const key = m[1]!;
    if (key in vars) {
      out.push(`${key}="${vars[key]}"`);
      seen.add(key);
    } else {
      out.push(line);
    }
  }

  // Append keys that weren't present yet.
  for (const [k, v] of Object.entries(vars)) {
    if (!seen.has(k)) out.push(`${k}="${v}"`);
  }

  // Trim trailing blank lines, ensure single trailing newline.
  while (out.length && out[out.length - 1] === "") out.pop();
  fs.writeFileSync(filePath, out.join("\n") + "\n");
}

// -----------------------------------------------------------------------------
// Main
// -----------------------------------------------------------------------------

function main(): void {
  if (!fs.existsSync(DEPLOY_DIR)) {
    throw new Error(
      `[sync-env] ${DEPLOY_DIR} does not exist. Waiting on Person A's Sepolia deploy.`
    );
  }

  const addrs = {} as Record<ContractName, `0x${string}`>;
  const blocks: number[] = [];
  for (const c of CONTRACTS) {
    const d = readDeployment(c);
    addrs[c] = d.address;
    if (typeof d.receipt?.blockNumber === "number")
      blocks.push(d.receipt.blockNumber);
  }
  const firstDeployBlock = blocks.length ? Math.min(...blocks) : 0;

  // (a) Copy ABIs
  for (const { dest, names } of ABI_DESTS) {
    fs.mkdirSync(dest, { recursive: true });
    for (const n of names) {
      const src = path.join(DEPLOY_DIR, `${n}.json`);
      fs.copyFileSync(src, path.join(dest, `${n}.json`));
    }
  }

  // (b) Frontend — Next.js app lives at repo root, reads `.env.local`.
  upsertEnv(path.join(REPO_ROOT, ".env.local"), {
    NEXT_PUBLIC_MODEL_NFT_ADDRESS: addrs.ModelNFT,
    NEXT_PUBLIC_MARKETPLACE_ADDRESS: addrs.Marketplace,
    NEXT_PUBLIC_USER_WALLET_ADDRESS: addrs.UserWallet,
    NEXT_PUBLIC_COMPUTE_REGISTRY_ADDRESS: addrs.ComputeRegistry,
    NEXT_PUBLIC_REPUTATION_ADDRESS: addrs.Reputation,
    NEXT_PUBLIC_BADGE_SBT_ADDRESS: addrs.BadgeSBT,
  });

  // (c) Ponder — reads `.env` (not `.env.local`) at runtime.
  upsertEnv(path.join(REPO_ROOT, "packages/ponder/.env"), {
    MODEL_NFT_ADDRESS: addrs.ModelNFT,
    MARKETPLACE_ADDRESS: addrs.Marketplace,
    USER_WALLET_ADDRESS: addrs.UserWallet,
    COMPUTE_REGISTRY_ADDRESS: addrs.ComputeRegistry,
    REPUTATION_ADDRESS: addrs.Reputation,
    BADGE_SBT_ADDRESS: addrs.BadgeSBT,
    PONDER_START_BLOCK: String(firstDeployBlock),
  });

  // (d) Backend orchestrator + both nodes
  const backendVars: Record<string, string> = {
    MODEL_NFT_ADDRESS: addrs.ModelNFT,
    MARKETPLACE_ADDRESS: addrs.Marketplace,
    USER_WALLET_ADDRESS: addrs.UserWallet,
    COMPUTE_REGISTRY_ADDRESS: addrs.ComputeRegistry,
    REPUTATION_ADDRESS: addrs.Reputation,
    BADGE_SBT_ADDRESS: addrs.BadgeSBT,
  };
  upsertEnv(path.join(REPO_ROOT, "backend/.env"), backendVars);
  upsertEnv(path.join(REPO_ROOT, "backend/.env.node1"), backendVars);
  upsertEnv(path.join(REPO_ROOT, "backend/.env.node2"), backendVars);

  // (e) Lit sidecar — only needs Marketplace + ComputeRegistry + ModelNFT for the ACL.
  upsertEnv(path.join(REPO_ROOT, "services/lit-agent/.env"), {
    MARKETPLACE_ADDRESS: addrs.Marketplace,
    MODEL_NFT_ADDRESS: addrs.ModelNFT,
    COMPUTE_REGISTRY_ADDRESS: addrs.ComputeRegistry,
  });

  console.log(
    `[sync-env] done. firstDeployBlock=${firstDeployBlock}`,
    `\n           ModelNFT         ${addrs.ModelNFT}`,
    `\n           Marketplace      ${addrs.Marketplace}`,
    `\n           UserWallet       ${addrs.UserWallet}`,
    `\n           ComputeRegistry  ${addrs.ComputeRegistry}`,
    `\n           Reputation       ${addrs.Reputation}`,
    `\n           BadgeSBT         ${addrs.BadgeSBT}`
  );
}

main();

// -----------------------------------------------------------------------------
// scripts/register-nodes.ts
//
// Each node registers itself on-chain by calling ComputeRegistry.registerNode
// with its own key (the contract uses msg.sender as the node identity).
//
// Three registrations:
//   1. node1  — full task list, real endpoint (serves inference)
//   2. node2  — full task list, real endpoint (serves inference)
//   3. lit-operator — EMPTY task list + endpoint "lit-operator". Registered
//      ONLY so isActiveNode(operator)==true for the Lit ACL's OR branch.
//      selectNode(tag) cannot pick it because an empty task array means it's
//      never inserted into nodesByTask[...] buckets. See 03_INFRA.md §6.3.
// -----------------------------------------------------------------------------
import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { ethers } from "ethers";

const REPO_ROOT = path.resolve(new URL("..", import.meta.url).pathname);
const COMPUTE_REGISTRY_DEPLOY = path.join(
  REPO_ROOT,
  "packages/hardhat/deployments/sepolia/ComputeRegistry.json"
);

// Canonical task list. Mirrors 03_INFRA.md §7.3 and matches the HF pipeline
// tags that backend/node/inference.py::extract_output_text dispatches on.
const TASKS = [
  "text-classification",
  "summarization",
  "text-generation",
  "question-answering",
] as const;

function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`register-nodes: missing env var ${name}`);
  return v;
}

type DeploymentJson = { address: `0x${string}`; abi: unknown[] };

function loadComputeRegistry(): DeploymentJson {
  if (!fs.existsSync(COMPUTE_REGISTRY_DEPLOY)) {
    throw new Error(
      `[register] ${COMPUTE_REGISTRY_DEPLOY} missing — run 'yarn sync-env' after Person A's deploy.`
    );
  }
  return JSON.parse(
    fs.readFileSync(COMPUTE_REGISTRY_DEPLOY, "utf-8")
  ) as DeploymentJson;
}

async function register(args: {
  name: string;
  privKey: string;
  endpoint: string;
  tasks: readonly string[];
  rpc: string;
  registry: DeploymentJson;
}): Promise<void> {
  const provider = new ethers.JsonRpcProvider(args.rpc);
  const wallet = new ethers.Wallet(args.privKey, provider);
  const cr = new ethers.Contract(
    args.registry.address,
    args.registry.abi as never,
    wallet
  );

  const tasksB32 = args.tasks.map((t) => {
    if (Buffer.byteLength(t, "utf-8") > 31) {
      throw new Error(
        `[register] task "${t}" exceeds 31 bytes (bytes32 limit)`
      );
    }
    return ethers.encodeBytes32String(t);
  });

  // Stake deposit. 0.001 ETH — plenty for hackathon stake semantics;
  // Marketplace#selectNode doesn't gate on exact amount, only > 0.
  const tx = await cr.registerNode(args.endpoint, tasksB32, {
    value: ethers.parseEther("0.001"),
  });
  const receipt = await tx.wait();
  console.log(
    `[register] ${args.name}`,
    `endpoint=${args.endpoint}`,
    `tasks=[${args.tasks.join(",") || "(empty — ACL-only)"}]`,
    `tx=${receipt?.hash ?? tx.hash}`
  );
}

async function main(): Promise<void> {
  const rpc = required("ALCHEMY_SEPOLIA_RPC");
  const registry = loadComputeRegistry();

  // Real serving nodes.
  await register({
    name: "node1",
    privKey: required("NODE_1_PRIVATE_KEY"),
    endpoint: required("NODE_1_ENDPOINT"),
    tasks: TASKS,
    rpc,
    registry,
  });
  await register({
    name: "node2",
    privKey: required("NODE_2_PRIVATE_KEY"),
    endpoint: required("NODE_2_ENDPOINT"),
    tasks: TASKS,
    rpc,
    registry,
  });

  // Lit operator — ACL-only, empty task list. See §6.3.
  await register({
    name: "lit-operator",
    privKey: required("LIT_OPERATOR_PRIVATE_KEY"),
    endpoint: "lit-operator",
    tasks: [],
    rpc,
    registry,
  });
}

main().catch((e: unknown) => {
  console.error(e);
  process.exitCode = 1;
});

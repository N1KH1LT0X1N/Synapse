// -----------------------------------------------------------------------------
// scripts/e2e-one.ts
//
// Single-model end-to-end smoke test. Picks the model that nodes preload on
// boot (distilbert-sst-2, ~250MB, already warm in HF cache) so inference
// lands in <5s instead of pulling fresh weights.
//
// Flow:
//   1. POST /api/models/upload (HF fast-path, empty blob + hf_hub_id, encrypt=false)
//   2. DEPLOYER calls ModelNFT.mintModel(...) with mintFee
//   3. DEPLOYER calls Marketplace.list(tokenId, ppIn, ppOut, subDay)
//   4. BUYER calls Marketplace.purchaseInference(tokenId, maxTokens, {value: quote})
//      → extract sessionId from InferenceRequested log
//   5. POST /api/infer { tokenId, prompt, maxTokens, sessionId, user: buyer }
//   6. Print orchestrator response (node, latencyMs, settlementTxHash, outputStr)
//
// Run: npx tsx scripts/e2e-one.ts
// -----------------------------------------------------------------------------
import fs from "node:fs";
import path from "node:path";
import { config as dotenvConfig } from "dotenv";
import { ethers } from "ethers";

const REPO_ROOT = path.resolve(new URL("..", import.meta.url).pathname);
dotenvConfig({ path: path.join(REPO_ROOT, "scripts/.env") });
const DEPLOY_DIR = path.join(REPO_ROOT, "packages/hardhat/deployments/sepolia");
const ORCH = process.env.ORCHESTRATOR_URL ?? "http://localhost:8000";

const MODEL = {
  // Pre-loaded on both nodes (backend/node/model_cache.py::preload_seed_models).
  // → inference is nearly instant; no 200MB download at test time.
  name: "e2e-distilbert-sst2",
  hfHubId: "distilbert-base-uncased-finetuned-sst-2-english",
  pipelineTag: "text-classification",
  framework: "huggingface",
  license: "apache-2.0",
  tags: ["e2e", "sentiment"],
  ppIn: 1_000_000_000n,
  ppOut: 2_000_000_000n,
  subDay: 0n,
  prompt: "the synapse hackathon demo is absolutely firing today",
  maxTokens: 32,
};

function req(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`missing env: ${name}`);
  return v;
}
function load(name: string): { address: `0x${string}`; abi: unknown[] } {
  const p = path.join(DEPLOY_DIR, `${name}.json`);
  return JSON.parse(fs.readFileSync(p, "utf-8"));
}
function b32(s: string): `0x${string}` {
  return ethers.encodeBytes32String(s) as `0x${string}`;
}
function log(step: string, msg: string) {
  console.log(`[${step.padEnd(8)}] ${msg}`);
}

async function uploadToOrchestrator(args: {
  creator: string;
  marketplaceAddress: string;
  modelnftAddress: string;
}) {
  const meta = {
    name: MODEL.name,
    version: "0.1.0",
    pipeline_tag: MODEL.pipelineTag,
    framework: MODEL.framework,
    license: MODEL.license,
    tags: MODEL.tags,
    input_spec: { type: "text", max_length: 512 },
    output_spec: { type: "task-shaped" },
    max_tokens: MODEL.maxTokens,
    synapse: { hf_hub_id: MODEL.hfHubId, encrypted: false },
  };
  const fd = new FormData();
  fd.append("metadata_json", JSON.stringify(meta));
  fd.append("creator", args.creator);
  fd.append("marketplace_address", args.marketplaceAddress);
  fd.append("modelnft_address", args.modelnftAddress);
  fd.append("encrypt", "false");
  fd.append("file", new Blob([]), "placeholder.bin");
  const r = await fetch(`${ORCH}/api/models/upload`, { method: "POST", body: fd });
  if (!r.ok) throw new Error(`upload ${r.status}: ${await r.text()}`);
  return (await r.json()) as {
    modelCID: string;
    metadataCID: string;
    predictedTokenId: string;
  };
}

function parseMintedTokenId(
  receipt: ethers.TransactionReceipt,
  modelNFTAddress: string,
  abi: unknown[],
): bigint {
  const iface = new ethers.Interface(abi as never);
  const topic = iface.getEvent("ModelMinted")!.topicHash;
  for (const log of receipt.logs) {
    if (log.address.toLowerCase() !== modelNFTAddress.toLowerCase()) continue;
    if (log.topics[0] !== topic) continue;
    const parsed = iface.parseLog({ topics: [...log.topics], data: log.data });
    if (parsed) return parsed.args.tokenId as bigint;
  }
  throw new Error("no ModelMinted event");
}

function parseSessionId(
  receipt: ethers.TransactionReceipt,
  marketplaceAddress: string,
  abi: unknown[],
): `0x${string}` {
  const iface = new ethers.Interface(abi as never);
  const topic = iface.getEvent("InferenceRequested")!.topicHash;
  for (const log of receipt.logs) {
    if (log.address.toLowerCase() !== marketplaceAddress.toLowerCase()) continue;
    if (log.topics[0] !== topic) continue;
    return log.topics[1] as `0x${string}`;
  }
  throw new Error("no InferenceRequested event");
}

async function main() {
  const provider = new ethers.JsonRpcProvider(req("ALCHEMY_SEPOLIA_RPC"));
  const deployer = new ethers.Wallet(req("DEPLOYER_PRIVATE_KEY"), provider);
  const buyer = new ethers.Wallet(req("BUYER_PRIVATE_KEY"), provider);
  const nft = load("ModelNFT");
  const mp = load("Marketplace");
  const modelNFT = new ethers.Contract(nft.address, nft.abi as never, deployer);
  const marketplace = new ethers.Contract(mp.address, mp.abi as never, deployer);

  log("init", `deployer=${deployer.address} buyer=${buyer.address}`);
  log("init", `orchestrator=${ORCH}`);
  log("init", `model=${MODEL.name} (${MODEL.hfHubId})`);

  // 1. upload
  const up = await uploadToOrchestrator({
    creator: deployer.address,
    marketplaceAddress: mp.address,
    modelnftAddress: nft.address,
  });
  log("upload", `modelCID=${up.modelCID.slice(0, 14)}… metadataCID=${up.metadataCID.slice(0, 14)}… predicted=#${up.predictedTokenId}`);

  // 2. mint
  const mintFee: bigint = await modelNFT.mintFee();
  log("mint", `fee=${ethers.formatEther(mintFee)} ETH — sending mintModel()…`);
  const mintTx = await modelNFT.mintModel(
    up.modelCID,
    up.metadataCID,
    b32(MODEL.framework),
    b32(MODEL.pipelineTag),
    b32(MODEL.license),
    MODEL.tags.map(b32),
    { value: mintFee },
  );
  const mintRc = await mintTx.wait();
  const tokenId = parseMintedTokenId(mintRc!, nft.address, nft.abi);
  const match = tokenId.toString() === up.predictedTokenId;
  log("mint", `tx=${mintRc!.hash} tokenId=#${tokenId} ${match ? "✓ matches predicted" : "✗ MISMATCH"}`);

  // 3. list
  log("list", `ppIn=${MODEL.ppIn} ppOut=${MODEL.ppOut} subDay=${MODEL.subDay}`);
  const listTx = await marketplace.list(tokenId, MODEL.ppIn, MODEL.ppOut, MODEL.subDay);
  await listTx.wait();
  log("list", `tx=${listTx.hash}`);

  // 4. purchaseInference (as buyer)
  const buyerMp = marketplace.connect(buyer) as ethers.Contract;
  const ceiling: bigint = await buyerMp.quote(tokenId, MODEL.maxTokens);
  log("purchase", `quote=${ethers.formatEther(ceiling)} ETH for ${MODEL.maxTokens} tokens`);
  const pTx = await buyerMp.purchaseInference(tokenId, MODEL.maxTokens, { value: ceiling });
  const pRc = await pTx.wait();
  const sessionId = parseSessionId(pRc!, mp.address, mp.abi);
  log("purchase", `tx=${pRc!.hash} sessionId=${sessionId}`);

  // 5. infer (no SIWE — orchestrator infer is session-gated, not SIWE-gated)
  log("infer", `POST ${ORCH}/api/infer — may take 30–90s if node is cold…`);
  const t0 = Date.now();
  const r = await fetch(`${ORCH}/api/infer`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      tokenId: tokenId.toString(),
      prompt: MODEL.prompt,
      maxTokens: MODEL.maxTokens,
      sessionId,
      user: buyer.address,
    }),
  });
  const wall = Date.now() - t0;
  if (!r.ok) {
    const text = await r.text();
    throw new Error(`infer ${r.status} (wall=${wall}ms): ${text}`);
  }
  const res = await r.json();
  log("infer", `wall=${wall}ms node=${res.nodeAddress} latency=${res.latencyMs}ms`);
  log("infer", `outputStr=${JSON.stringify(res.outputStr)}`);
  log("infer", `inputTokens=${res.inputTokens} outputTokens=${res.outputTokens}`);
  log("infer", `settlementTx=${res.settlementTxHash}`);
  log("infer", `resultHash=${res.resultHash}`);

  console.log(`\n✓ end-to-end succeeded — tokenId=#${tokenId}, etherscan: https://sepolia.etherscan.io/tx/${res.settlementTxHash}`);
}

main().catch((e) => {
  console.error("\n✗ e2e failed:", e instanceof Error ? e.message : e);
  process.exitCode = 1;
});

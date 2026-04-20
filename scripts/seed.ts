// -----------------------------------------------------------------------------
// scripts/seed.ts
//
// Brings the demo to life: mints 4 models (HF Hub weights — no Pinata file
// pin, see 02_BACKEND.md §9), lists them on the marketplace, runs 3
// inferences per model as a synthetic buyer, then rates 3 of the 4.
//
// Prereqs (run FIRST):
//   1. Person A has deployed contracts on Sepolia.
//   2. `yarn sync-env` has been run.
//   3. `yarn fund-nodes` has been run (deployer + buyer + 2 nodes + operator funded).
//   4. `yarn register-nodes` has been run (both serving nodes + lit operator active).
//   5. Orchestrator (:8000) + both nodes (:3001, :3002) + lit-agent (:7777) up.
//
// Everything here is idempotent-ish: mints can't be un-done, but re-running
// the whole script will just mint 4 NEW models rather than clobber state.
// -----------------------------------------------------------------------------
import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { ethers } from "ethers";

const REPO_ROOT = path.resolve(new URL("..", import.meta.url).pathname);
const DEPLOY_DIR = path.join(REPO_ROOT, "packages/hardhat/deployments/sepolia");

// -----------------------------------------------------------------------------
// Seed inventory (docs/03_INFRA.md §7.4)
// -----------------------------------------------------------------------------
type SeedModel = {
  name: string;
  hfHubId: string;
  pipelineTag: string;
  framework: string;
  license: string;
  tags: string[];
  // Prices in wei (per token / per day). Tiny values so buyer can run many
  // inferences on 0.05 ETH of Sepolia.
  ppIn: bigint; // per input token
  ppOut: bigint; // per output token
  subDay: bigint; // per day of subscription
  // Sample prompts to seed demo activity (3 per model).
  prompts: string[];
  // Score 1..5; if null, model isn't rated. Seeds a spread of ratings so the
  // sort-by-rating UI has something to show.
  rating: number | null;
};

const SEED_MODELS: SeedModel[] = [
  {
    name: "distilbert-sentiment",
    hfHubId: "distilbert-base-uncased-finetuned-sst-2-english",
    pipelineTag: "text-classification",
    framework: "huggingface",
    license: "apache-2.0",
    tags: ["sentiment", "nlp", "english"],
    ppIn: 1_000_000_000n,
    ppOut: 2_000_000_000n,
    subDay: 1_000_000_000_000_000n,
    prompts: [
      "the hackathon is going incredibly well",
      "I can't believe this failed at demo time",
      "a perfectly fine afternoon",
    ],
    rating: 5,
  },
  {
    name: "distilbart-summarize",
    hfHubId: "sshleifer/distilbart-cnn-12-6",
    pipelineTag: "summarization",
    framework: "huggingface",
    license: "apache-2.0",
    tags: ["summarization", "news", "distilled"],
    ppIn: 1_000_000_000n,
    ppOut: 2_000_000_000n,
    subDay: 1_000_000_000_000_000n,
    prompts: [
      "The Synapse platform is a decentralized marketplace for AI models. Creators mint models as NFTs, buyers pay per inference, and compute nodes serve the requests.",
      "Scaffold-ETH 2 is a dev stack for building dapps on Ethereum. It bundles Hardhat, Next.js, wagmi, and viem.",
      "Ponder is an open-source backend framework for indexing and querying Ethereum data using TypeScript.",
    ],
    rating: 4,
  },
  {
    name: "gpt2-small",
    hfHubId: "gpt2",
    pipelineTag: "text-generation",
    framework: "huggingface",
    license: "mit",
    tags: ["generative", "creative", "classic"],
    ppIn: 1_000_000_000n,
    ppOut: 2_000_000_000n,
    subDay: 1_000_000_000_000_000n,
    prompts: [
      "The future of decentralized AI is",
      "In a surprising turn of events, the hackathon judges",
      "Once upon a time in Sepolia,",
    ],
    rating: 5,
  },
  {
    name: "distilbert-squad",
    hfHubId: "distilbert-base-uncased-distilled-squad",
    pipelineTag: "question-answering",
    framework: "huggingface",
    license: "apache-2.0",
    tags: ["qa", "squad", "english"],
    ppIn: 1_000_000_000n,
    ppOut: 2_000_000_000n,
    subDay: 1_000_000_000_000_000n,
    prompts: [
      // QA pipelines take {question, context}. We pack them as JSON so the
      // backend can parse — see 02_BACKEND §InferenceRequest.parameters.
      JSON.stringify({
        question: "What is Synapse?",
        context:
          "Synapse is a decentralized AI model marketplace built on Ethereum. Models are NFTs, weights are encrypted on IPFS, and inference is metered on-chain.",
      }),
      JSON.stringify({
        question: "Who owns the model?",
        context:
          "When a creator mints a ModelNFT, they become the initial owner. Ownership can be transferred via standard ERC-721 transfers.",
      }),
      JSON.stringify({
        question: "How are nodes paid?",
        context:
          "Each inference settlement triggers a _distribute call. Nodes receive 15% of the charged amount. Creators and collaborators split the remainder per their configured bps.",
      }),
    ],
    // Unrated — seeds variety in the browse sort.
    rating: null,
  },
];

const MAX_TOKENS_PER_CALL = 128;

// -----------------------------------------------------------------------------
// Env + deployment loading
// -----------------------------------------------------------------------------

function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`seed: missing env var ${name}`);
  return v;
}

type Deployment = { address: `0x${string}`; abi: unknown[] };

function loadDeployment(name: string): Deployment {
  const p = path.join(DEPLOY_DIR, `${name}.json`);
  if (!fs.existsSync(p)) {
    throw new Error(
      `[seed] missing ${p} — run 'yarn sync-env' after Person A's deploy first.`
    );
  }
  return JSON.parse(fs.readFileSync(p, "utf-8")) as Deployment;
}

// -----------------------------------------------------------------------------
// Orchestrator HTTP helpers
// -----------------------------------------------------------------------------

const ORCH = process.env.ORCHESTRATOR_URL ?? "http://localhost:8000";

async function orchUpload(args: {
  creator: string;
  meta: Record<string, unknown>;
  marketplaceAddress: string;
  modelnftAddress: string;
}): Promise<{
  modelCID: string;
  metadataCID: string;
  predictedTokenId: string;
}> {
  // Multipart — FormData is in Node 20+. We pass an EMPTY blob because the
  // seed models come from HF Hub; backend's upload route takes the
  // `hf_hub_id && !file.size && !encrypt` fast path (see 02_BACKEND.md §9).
  const fd = new FormData();
  fd.append("metadata_json", JSON.stringify(args.meta));
  fd.append("creator", args.creator);
  fd.append("marketplace_address", args.marketplaceAddress);
  fd.append("modelnft_address", args.modelnftAddress);
  fd.append("encrypt", "false");
  fd.append("file", new Blob([]), "placeholder.bin");

  const resp = await fetch(`${ORCH}/api/models/upload`, {
    method: "POST",
    body: fd,
  });
  if (!resp.ok) {
    throw new Error(`[seed] upload ${resp.status}: ${await resp.text()}`);
  }
  return (await resp.json()) as {
    modelCID: string;
    metadataCID: string;
    predictedTokenId: string;
  };
}

async function orchInfer(args: {
  tokenId: bigint;
  prompt: string;
  maxTokens: number;
  sessionId: `0x${string}`;
  user: string;
}): Promise<void> {
  const body = {
    tokenId: args.tokenId.toString(),
    prompt: args.prompt,
    maxTokens: args.maxTokens,
    sessionId: args.sessionId,
    user: args.user,
  };
  const resp = await fetch(`${ORCH}/api/infer`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!resp.ok) {
    // Don't explode the whole seed if one inference fails — log + continue.
    // The seed is about VISIBLE activity, not 100% success.
    console.warn(
      `[seed] infer failed (${resp.status}) for session ${args.sessionId}:`,
      await resp.text()
    );
    return;
  }
}

// -----------------------------------------------------------------------------
// Chain helpers
// -----------------------------------------------------------------------------

function toBytes32(s: string): `0x${string}` {
  if (Buffer.byteLength(s, "utf-8") > 31) {
    throw new Error(`[seed] string "${s}" too long for bytes32`);
  }
  return ethers.encodeBytes32String(s) as `0x${string}`;
}

function buildMetadata(m: SeedModel): Record<string, unknown> {
  return {
    name: m.name,
    version: "0.1.0",
    pipeline_tag: m.pipelineTag,
    framework: m.framework,
    license: m.license,
    tags: m.tags,
    input_spec: { type: "text", max_length: 512 },
    output_spec: { type: "task-shaped" },
    max_tokens: MAX_TOKENS_PER_CALL,
    synapse: {
      // Backend fills model_cid / metadata_cid / predicted_token_id during upload.
      hf_hub_id: m.hfHubId,
      encrypted: false,
    },
  };
}

/**
 * Extract the emitted tokenId from the ModelMinted log in the receipt. We
 * parse the log manually rather than reading `totalSupply()` back — the
 * latter is susceptible to races if other mints happen concurrently.
 */
function parseMintedTokenId(
  receipt: ethers.TransactionReceipt,
  modelNFTAddress: string,
  modelNFTAbi: unknown[]
): bigint {
  const iface = new ethers.Interface(modelNFTAbi as never);
  const topic = iface.getEvent("ModelMinted")?.topicHash;
  if (!topic) throw new Error("[seed] ModelMinted topic not found in ABI");
  for (const log of receipt.logs) {
    if (log.address.toLowerCase() !== modelNFTAddress.toLowerCase()) continue;
    if (log.topics[0] !== topic) continue;
    const parsed = iface.parseLog({ topics: [...log.topics], data: log.data });
    if (!parsed) continue;
    return parsed.args.tokenId as bigint;
  }
  throw new Error("[seed] no ModelMinted event in receipt");
}

/**
 * Extract the emitted sessionId from the InferenceRequested log.
 */
function parseSessionId(
  receipt: ethers.TransactionReceipt,
  marketplaceAddress: string,
  marketplaceAbi: unknown[]
): `0x${string}` {
  const iface = new ethers.Interface(marketplaceAbi as never);
  const topic = iface.getEvent("InferenceRequested")?.topicHash;
  if (!topic)
    throw new Error("[seed] InferenceRequested topic not found in ABI");
  for (const log of receipt.logs) {
    if (log.address.toLowerCase() !== marketplaceAddress.toLowerCase())
      continue;
    if (log.topics[0] !== topic) continue;
    // sessionId is indexed topic[1].
    return log.topics[1] as `0x${string}`;
  }
  throw new Error("[seed] no InferenceRequested event in receipt");
}

// -----------------------------------------------------------------------------
// Main
// -----------------------------------------------------------------------------

async function main(): Promise<void> {
  const provider = new ethers.JsonRpcProvider(required("ALCHEMY_SEPOLIA_RPC"));
  const deployer = new ethers.Wallet(
    required("DEPLOYER_PRIVATE_KEY"),
    provider
  );
  const buyer = new ethers.Wallet(required("BUYER_PRIVATE_KEY"), provider);

  const modelNFTDep = loadDeployment("ModelNFT");
  const marketplaceDep = loadDeployment("Marketplace");
  const reputationDep = loadDeployment("Reputation");

  const modelNFT = new ethers.Contract(
    modelNFTDep.address,
    modelNFTDep.abi as never,
    deployer
  );
  const marketplace = new ethers.Contract(
    marketplaceDep.address,
    marketplaceDep.abi as never,
    deployer
  );

  // Mint fee — read from chain rather than hardcoding.
  // `mintFee` is public storage on ModelNFT (see 01_CONTRACTS §4.1).
  const mintFee: bigint = (await modelNFT.mintFee?.()) ?? 0n;
  console.log(`[seed] deployer=${deployer.address} buyer=${buyer.address}`);
  console.log(`[seed] mintFee=${ethers.formatEther(mintFee)} ETH`);

  const minted: { tokenId: bigint; model: SeedModel }[] = [];

  // -------- MINT + LIST --------
  for (const m of SEED_MODELS) {
    console.log(`\n[seed] ===== ${m.name} (${m.hfHubId}) =====`);

    // 1. orchestrator pins stub file + metadata, returns predicted tokenId.
    const { modelCID, metadataCID, predictedTokenId } = await orchUpload({
      creator: deployer.address,
      meta: buildMetadata(m),
      marketplaceAddress: marketplaceDep.address,
      modelnftAddress: modelNFTDep.address,
    });
    console.log(
      `[seed] uploaded modelCID=${modelCID.slice(
        0,
        12
      )}… metadataCID=${metadataCID.slice(
        0,
        12
      )}… predicted=${predictedTokenId}`
    );

    // 2. mint on-chain.
    const mintTx = await modelNFT.mintModel(
      modelCID,
      metadataCID,
      toBytes32(m.framework),
      toBytes32(m.pipelineTag),
      toBytes32(m.license),
      m.tags.map((t) => toBytes32(t)),
      { value: mintFee }
    );
    const mintReceipt = await mintTx.wait();
    if (!mintReceipt) throw new Error("[seed] mint receipt null");
    const tokenId = parseMintedTokenId(
      mintReceipt,
      modelNFTDep.address,
      modelNFTDep.abi
    );
    if (tokenId.toString() !== predictedTokenId) {
      console.warn(
        `[seed] WARN predicted ${predictedTokenId} but got ${tokenId} — lost the race. Metadata ACL will be off by one for this model.`
      );
    } else {
      console.log(`[seed] minted tokenId=${tokenId} tx=${mintReceipt.hash}`);
    }

    // 3. list.
    const listTx = await marketplace.list(tokenId, m.ppIn, m.ppOut, m.subDay);
    await listTx.wait();
    console.log(
      `[seed] listed ppIn=${m.ppIn} ppOut=${m.ppOut} subDay=${m.subDay} tx=${listTx.hash}`
    );

    minted.push({ tokenId, model: m });
  }

  // Fast-path: skip the expensive inference + rating loops for demo builds
  // where you only care that browse/mine/compare pages have content. Each
  // inference is 2 chain txs (purchaseInference + settleInference) + an
  // orchestrator round-trip, so 12 inferences ≈ 8 minutes on Sepolia.
  if (process.env.SEED_SKIP_INFER === "1") {
    console.log(
      `\n[seed] SEED_SKIP_INFER=1 — stopping after mint+list. ${minted.length} models live.`
    );
    return;
  }

  // -------- INFERENCE (as buyer) --------
  const buyerMarketplace = new ethers.Contract(
    marketplaceDep.address,
    marketplaceDep.abi as never,
    buyer
  );
  for (const { tokenId, model: m } of minted) {
    for (const prompt of m.prompts) {
      try {
        const ceiling: bigint = await buyerMarketplace.quote(
          tokenId,
          MAX_TOKENS_PER_CALL
        );
        const tx = await buyerMarketplace.purchaseInference(
          tokenId,
          MAX_TOKENS_PER_CALL,
          { value: ceiling }
        );
        const receipt = await tx.wait();
        if (!receipt) throw new Error("[seed] purchaseInference receipt null");
        const sessionId = parseSessionId(
          receipt,
          marketplaceDep.address,
          marketplaceDep.abi
        );
        console.log(
          `[seed] tokenId=${tokenId} purchaseInference ceiling=${ceiling} session=${sessionId.slice(
            0,
            10
          )}…`
        );

        // Orchestrator picks up the session from chain state, dispatches to
        // the node the contract selected, and node settles on-chain.
        await orchInfer({
          tokenId,
          prompt,
          maxTokens: MAX_TOKENS_PER_CALL,
          sessionId,
          user: buyer.address,
        });
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        console.warn(`[seed] inference failed for tokenId=${tokenId}: ${msg}`);
      }
    }
  }

  // -------- RATE (as buyer) --------
  const reputation = new ethers.Contract(
    reputationDep.address,
    reputationDep.abi as never,
    buyer
  );
  for (const { tokenId, model: m } of minted) {
    if (m.rating == null) continue;
    try {
      const tx = await reputation.rateModel(tokenId, m.rating);
      await tx.wait();
      console.log(`[seed] rated tokenId=${tokenId} score=${m.rating}`);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      // Most likely reason: !hasUsed (inference still pending or failed above).
      console.warn(`[seed] rate failed for tokenId=${tokenId}: ${msg}`);
    }
  }

  console.log(`\n[seed] done. ${minted.length} models minted + listed.`);
}

main().catch((e: unknown) => {
  console.error(e);
  process.exitCode = 1;
});

// lib/contracts.ts — Real on-chain contract client for Synapse.
//
// This is the single source of truth for every write to Sepolia. All pages
// replace `fakeTxHash()` with calls through this module so transactions show
// up on Etherscan, NFTs are actually minted, and payments actually settle.
//
// Architecture:
//   publicClient (read)  → viem JSON-RPC over NEXT_PUBLIC_SEPOLIA_RPC
//   walletClient (write) → viem custom(window.ethereum), user signs in MetaMask
//   waitForReceipt       → publicClient.waitForTransactionReceipt
//
// Addresses come from deployments on Sepolia (Apr 2026).

"use client";

import {
  createPublicClient,
  createWalletClient,
  custom,
  http,
  parseEther,
  formatEther,
  keccak256,
  toBytes,
  stringToHex,
  getAddress,
  encodeFunctionData,
  type Address,
  type Hash,
  type Hex,
  type Log,
  type TransactionReceipt,
} from "viem";
import { sepolia } from "viem/chains";

import ModelNFTArtifact from "./abis/ModelNFT.json";
import MarketplaceArtifact from "./abis/Marketplace.json";
import ComputeRegistryArtifact from "./abis/ComputeRegistry.json";
import UserWalletArtifact from "./abis/UserWallet.json";
import ReputationArtifact from "./abis/Reputation.json";
import BadgeSBTArtifact from "./abis/BadgeSBT.json";

// ---------------------------------------------------------------------------
// Deployed Sepolia addresses (from packages/hardhat/deployments/sepolia/*)
// ---------------------------------------------------------------------------

// Addresses are sourced from the ABI artefacts (which `scripts/sync-env.ts`
// copies from `packages/hardhat/deployments/sepolia/*.json`), so a fresh
// Hardhat deploy + `npm run sync-env` propagates the new addresses to the
// frontend automatically. The `NEXT_PUBLIC_*` env vars override when set.
export const ADDRESSES = {
  ModelNFT: (process.env.NEXT_PUBLIC_MODEL_NFT_ADDRESS ??
    (ModelNFTArtifact as { address: Address }).address) as Address,
  Marketplace: (process.env.NEXT_PUBLIC_MARKETPLACE_ADDRESS ??
    (MarketplaceArtifact as { address: Address }).address) as Address,
  ComputeRegistry: (process.env.NEXT_PUBLIC_COMPUTE_REGISTRY_ADDRESS ??
    (ComputeRegistryArtifact as { address: Address }).address) as Address,
  UserWallet: (process.env.NEXT_PUBLIC_USER_WALLET_ADDRESS ??
    (UserWalletArtifact as { address: Address }).address) as Address,
  Reputation: (process.env.NEXT_PUBLIC_REPUTATION_ADDRESS ??
    (ReputationArtifact as { address: Address }).address) as Address,
  BadgeSBT: (process.env.NEXT_PUBLIC_BADGE_SBT_ADDRESS ??
    (BadgeSBTArtifact as { address: Address }).address) as Address,
} as const;

export const ABI = {
  ModelNFT: ModelNFTArtifact.abi as any,
  Marketplace: MarketplaceArtifact.abi as any,
  ComputeRegistry: ComputeRegistryArtifact.abi as any,
  UserWallet: UserWalletArtifact.abi as any,
  Reputation: ReputationArtifact.abi as any,
  BadgeSBT: BadgeSBTArtifact.abi as any,
};

export const SEPOLIA_CHAIN_ID = 11155111;
// PublicNode: CORS-enabled, no API key required, generous rate limits.
// Override via NEXT_PUBLIC_SEPOLIA_RPC if you have a dedicated key.
export const SEPOLIA_RPC =
  process.env.NEXT_PUBLIC_SEPOLIA_RPC ??
  "https://eth-sepolia.g.alchemy.com/v2/Y2muOags1SPSDOHeWaF9T";

// ---------------------------------------------------------------------------
// Public (read) client — always available, no wallet needed
// ---------------------------------------------------------------------------

export const publicClient = createPublicClient({
  chain: sepolia,
  transport: http(SEPOLIA_RPC),
});

// ---------------------------------------------------------------------------
// Wallet client factory — caller passes the connected address
// ---------------------------------------------------------------------------

function getEthereum(): any {
  if (typeof window === "undefined") throw new Error("not in browser");
  // @ts-ignore
  const eth = window.ethereum;
  if (!eth) throw new Error("no injected wallet found (install MetaMask)");
  return eth;
}

export function getWalletClient(account: Address) {
  return createWalletClient({
    account,
    chain: sepolia,
    transport: custom(getEthereum()),
  });
}

// ---------------------------------------------------------------------------
// Utilities
// ---------------------------------------------------------------------------

/** Convert short string to bytes32 (right-padded). Required for framework / license / tags. */
export function toBytes32(s: string): Hex {
  if (!s) return ("0x" + "0".repeat(64)) as Hex;
  const b = toBytes(s);
  if (b.length > 32) throw new Error(`string too long for bytes32: ${s}`);
  const padded = new Uint8Array(32);
  padded.set(b);
  return ("0x" +
    Array.from(padded)
      .map((x) => x.toString(16).padStart(2, "0"))
      .join("")) as Hex;
}

/** Convert bytes32 back to short string (strip trailing zeros). */
export function fromBytes32(h: Hex): string {
  const raw = h.replace(/^0x/, "");
  let out = "";
  for (let i = 0; i < raw.length; i += 2) {
    const c = parseInt(raw.slice(i, i + 2), 16);
    if (c === 0) break;
    out += String.fromCharCode(c);
  }
  return out;
}

export function etherscanTx(hash: Hash): string {
  return `https://sepolia.etherscan.io/tx/${hash}`;
}

export function etherscanAddress(addr: string): string {
  return `https://sepolia.etherscan.io/address/${addr}`;
}

/** Wait for tx and throw if reverted. */
export async function waitReceipt(hash: Hash): Promise<TransactionReceipt> {
  const rec = await publicClient.waitForTransactionReceipt({ hash });
  if (rec.status === "reverted") {
    throw new Error(`tx ${hash} reverted`);
  }
  return rec;
}

/** Prompt wallet to switch to Sepolia if on wrong chain. */
export async function ensureSepolia(): Promise<void> {
  const eth = getEthereum();
  const cid = await eth.request({ method: "eth_chainId" });
  if (parseInt(cid, 16) === SEPOLIA_CHAIN_ID) return;
  try {
    await eth.request({
      method: "wallet_switchEthereumChain",
      params: [{ chainId: "0xaa36a7" }],
    });
  } catch (e: any) {
    if (e?.code === 4902) {
      await eth.request({
        method: "wallet_addEthereumChain",
        params: [
          {
            chainId: "0xaa36a7",
            chainName: "Sepolia",
            nativeCurrency: {
              name: "Sepolia ETH",
              symbol: "ETH",
              decimals: 18,
            },
            rpcUrls: [SEPOLIA_RPC],
            blockExplorerUrls: ["https://sepolia.etherscan.io"],
          },
        ],
      });
    } else {
      throw e;
    }
  }
}

// ---------------------------------------------------------------------------
// Read helpers (typed wrappers around readContract)
// ---------------------------------------------------------------------------

export async function readModelMetadata(tokenId: bigint | number) {
  return (await publicClient.readContract({
    address: ADDRESSES.ModelNFT,
    abi: ABI.ModelNFT,
    functionName: "model",
    args: [BigInt(tokenId)],
  })) as {
    modelCID: string;
    metadataCID: string;
    creator: Address;
    createdAt: number;
    framework: Hex;
    pipelineTag: Hex;
    license: Hex;
  };
}

export async function readOwnerOf(tokenId: bigint | number): Promise<Address> {
  return (await publicClient.readContract({
    address: ADDRESSES.ModelNFT,
    abi: ABI.ModelNFT,
    functionName: "ownerOf",
    args: [BigInt(tokenId)],
  })) as Address;
}

export async function readTotalSupply(): Promise<bigint> {
  return (await publicClient.readContract({
    address: ADDRESSES.ModelNFT,
    abi: ABI.ModelNFT,
    functionName: "totalSupply",
  })) as bigint;
}

export async function readMintFee(): Promise<bigint> {
  return (await publicClient.readContract({
    address: ADDRESSES.ModelNFT,
    abi: ABI.ModelNFT,
    functionName: "mintFee",
  })) as bigint;
}

export async function readPricing(tokenId: bigint | number) {
  const result = (await publicClient.readContract({
    address: ADDRESSES.Marketplace,
    abi: ABI.Marketplace,
    functionName: "pricing",
    args: [BigInt(tokenId)],
  })) as readonly [bigint, bigint, boolean, bigint];
  return {
    pricePerInputToken: result[0],
    pricePerOutputToken: result[1],
    listed: result[2],
    subscriptionPricePerDay: result[3],
  };
}

export async function readCollaborators(tokenId: bigint | number) {
  const result = (await publicClient.readContract({
    address: ADDRESSES.Marketplace,
    abi: ABI.Marketplace,
    functionName: "collaboratorsOf",
    args: [BigInt(tokenId)],
  })) as readonly [Address[], number[]];
  return { addresses: result[0], bps: result[1] };
}

export async function readHasAccess(
  tokenId: bigint | number,
  user: Address
): Promise<boolean> {
  return (await publicClient.readContract({
    address: ADDRESSES.Marketplace,
    abi: ABI.Marketplace,
    functionName: "hasAccess",
    args: [BigInt(tokenId), user],
  })) as boolean;
}

export async function readSubscriptionExpiry(
  tokenId: bigint | number,
  user: Address
): Promise<number> {
  const exp = (await publicClient.readContract({
    address: ADDRESSES.Marketplace,
    abi: ABI.Marketplace,
    functionName: "subscriptionExpiry",
    args: [BigInt(tokenId), user],
  })) as bigint;
  return Number(exp);
}

export async function readPendingWithdrawals(user: Address): Promise<bigint> {
  return (await publicClient.readContract({
    address: ADDRESSES.Marketplace,
    abi: ABI.Marketplace,
    functionName: "pendingWithdrawals",
    args: [user],
  })) as bigint;
}

export async function readUserWalletBalance(user: Address): Promise<bigint> {
  return (await publicClient.readContract({
    address: ADDRESSES.UserWallet,
    abi: ABI.UserWallet,
    functionName: "balance",
    args: [user],
  })) as bigint;
}

export async function readQuote(
  tokenId: bigint | number,
  maxTokens: number
): Promise<bigint> {
  return (await publicClient.readContract({
    address: ADDRESSES.Marketplace,
    abi: ABI.Marketplace,
    functionName: "quote",
    args: [BigInt(tokenId), maxTokens],
  })) as bigint;
}

// ---------------------------------------------------------------------------
// Write helpers — each returns the tx hash; caller awaits receipt separately
// ---------------------------------------------------------------------------

export type MintArgs = {
  account: Address;
  modelCID: string;
  metadataCID: string;
  framework: string; // e.g. "huggingface"
  pipelineTag: string; // e.g. "text-generation"
  license: string; // e.g. "apache-2.0"
  tags: string[];
  mintFeeWei: bigint;
};

export async function writeMintModel(args: MintArgs): Promise<Hash> {
  await ensureSepolia();
  const wallet = getWalletClient(args.account);
  return wallet.writeContract({
    address: ADDRESSES.ModelNFT,
    abi: ABI.ModelNFT,
    functionName: "mintModel",
    args: [
      args.modelCID,
      args.metadataCID,
      toBytes32(args.framework),
      toBytes32(args.pipelineTag),
      toBytes32(args.license),
      args.tags.map((t) => toBytes32(t)),
    ],
    value: args.mintFeeWei,
  });
}

/** Parse `tokenId` out of ModelMinted event in a receipt. */
export function parseMintedTokenId(receipt: TransactionReceipt): bigint | null {
  const topic = keccak256(
    toBytes(
      "ModelMinted(uint256,address,string,string,bytes32,bytes32,bytes32)"
    )
  );
  for (const log of receipt.logs) {
    if (
      log.address.toLowerCase() === ADDRESSES.ModelNFT.toLowerCase() &&
      log.topics[0] === topic
    ) {
      return BigInt(log.topics[1]!);
    }
  }
  return null;
}

export async function writeListModel(args: {
  account: Address;
  tokenId: bigint | number;
  pricePerInputTokenEth: number;
  pricePerOutputTokenEth: number;
  subscriptionPerDayEth: number;
}): Promise<Hash> {
  await ensureSepolia();
  const wallet = getWalletClient(args.account);
  return wallet.writeContract({
    address: ADDRESSES.Marketplace,
    abi: ABI.Marketplace,
    functionName: "list",
    args: [
      BigInt(args.tokenId),
      parseEther(args.pricePerInputTokenEth.toString()),
      parseEther(args.pricePerOutputTokenEth.toString()),
      parseEther(args.subscriptionPerDayEth.toString()),
    ],
  });
}

export async function writeSetCollaborators(args: {
  account: Address;
  tokenId: bigint | number;
  payees: Address[];
  bps: number[]; // basis points, must sum to 10000
}): Promise<Hash> {
  await ensureSepolia();
  const sum = args.bps.reduce((a, b) => a + b, 0);
  if (sum !== 10_000)
    throw new Error(`collaborator bps must sum to 10000, got ${sum}`);
  const wallet = getWalletClient(args.account);
  return wallet.writeContract({
    address: ADDRESSES.Marketplace,
    abi: ABI.Marketplace,
    functionName: "setCollaborators",
    args: [BigInt(args.tokenId), args.payees, args.bps],
  });
}

export async function writeTransferModel(args: {
  account: Address;
  from: Address;
  to: Address;
  tokenId: bigint | number;
}): Promise<Hash> {
  await ensureSepolia();
  const wallet = getWalletClient(args.account);
  return wallet.writeContract({
    address: ADDRESSES.ModelNFT,
    abi: ABI.ModelNFT,
    functionName: "safeTransferFrom",
    args: [args.from, args.to, BigInt(args.tokenId)],
  });
}

export async function writeSubscribe(args: {
  account: Address;
  tokenId: bigint | number;
  daysCount: number;
  costWei: bigint;
}): Promise<Hash> {
  await ensureSepolia();
  const wallet = getWalletClient(args.account);
  return wallet.writeContract({
    address: ADDRESSES.Marketplace,
    abi: ABI.Marketplace,
    functionName: "subscribe",
    args: [BigInt(args.tokenId), args.daysCount],
    value: args.costWei,
    gas: 500_000n,
  });
}

export async function writePurchaseInference(args: {
  account: Address;
  tokenId: bigint | number;
  maxTokens: number;
  /** Optional hint; the real value is always recomputed from chain state below. */
  escrowWei?: bigint;
}): Promise<Hash> {
  await ensureSepolia();
  // Always recompute value from chain state — the caller's hint is a cache
  // that can be stale/null due to page-mount races. We hit 3 confirmed
  // MP_Underpaid reverts in a row from that exact bug; now impossible.
  const subscribed = await readHasAccess(BigInt(args.tokenId), args.account);
  let value: bigint;
  if (subscribed) {
    value = 0n;
  } else {
    value = await readQuote(BigInt(args.tokenId), args.maxTokens);
    if (!value || value === 0n) {
      throw new Error(
        "purchaseInference refused: model has no price / not listed on-chain."
      );
    }
  }
  // eslint-disable-next-line no-console
  console.info(
    `[synapse] purchaseInference tokenId=${args.tokenId} maxTokens=${args.maxTokens} ` +
      `subscribed=${subscribed} value=${value} wei`
  );
  const wallet = getWalletClient(args.account);
  // Explicit gas cap — MetaMask's client-side estimator occasionally
  // mis-labels Marketplace calls as "gas limit too high" on Sepolia.
  return wallet.writeContract({
    address: ADDRESSES.Marketplace,
    abi: ABI.Marketplace,
    functionName: "purchaseInference",
    args: [BigInt(args.tokenId), args.maxTokens],
    value,
    gas: 900_000n,
  });
}

/** Parse `sessionId` from `InferenceRequested(bytes32 indexed sessionId, ...)`. */
export function parseSessionId(receipt: TransactionReceipt): Hex | null {
  const topic = keccak256(
    toBytes(
      "InferenceRequested(bytes32,uint256,address,address,uint32,uint128)"
    )
  );
  for (const log of receipt.logs) {
    if (
      log.address.toLowerCase() === ADDRESSES.Marketplace.toLowerCase() &&
      log.topics[0] === topic
    ) {
      return log.topics[1] as Hex;
    }
  }
  return null;
}

export async function writeMarketplaceWithdraw(
  account: Address
): Promise<Hash> {
  await ensureSepolia();
  const wallet = getWalletClient(account);
  return wallet.writeContract({
    address: ADDRESSES.Marketplace,
    abi: ABI.Marketplace,
    functionName: "withdraw",
  });
}

export async function writeUserWalletDeposit(args: {
  account: Address;
  amountWei: bigint;
}): Promise<Hash> {
  await ensureSepolia();
  const wallet = getWalletClient(args.account);
  return wallet.writeContract({
    address: ADDRESSES.UserWallet,
    abi: ABI.UserWallet,
    functionName: "deposit",
    value: args.amountWei,
  });
}

export async function writeUserWalletWithdraw(args: {
  account: Address;
  amountWei: bigint;
}): Promise<Hash> {
  await ensureSepolia();
  const wallet = getWalletClient(args.account);
  return wallet.writeContract({
    address: ADDRESSES.UserWallet,
    abi: ABI.UserWallet,
    functionName: "withdraw",
    args: [args.amountWei],
  });
}

export async function writeAddVersion(args: {
  account: Address;
  tokenId: bigint | number;
  modelCID: string;
  metadataCID: string;
  changelog: string;
}): Promise<Hash> {
  await ensureSepolia();
  const wallet = getWalletClient(args.account);
  return wallet.writeContract({
    address: ADDRESSES.ModelNFT,
    abi: ABI.ModelNFT,
    functionName: "addVersion",
    args: [
      BigInt(args.tokenId),
      args.modelCID,
      args.metadataCID,
      args.changelog,
    ],
  });
}

export async function writeRegisterNode(args: {
  account: Address;
  endpoint: string;
  supportedTasks: string[];
  stakeWei: bigint;
}): Promise<Hash> {
  await ensureSepolia();
  const wallet = getWalletClient(args.account);
  return wallet.writeContract({
    address: ADDRESSES.ComputeRegistry,
    abi: ABI.ComputeRegistry,
    functionName: "registerNode",
    args: [args.endpoint, args.supportedTasks.map((t) => toBytes32(t))],
    value: args.stakeWei,
  });
}

export async function readMinStake(): Promise<bigint> {
  return (await publicClient.readContract({
    address: ADDRESSES.ComputeRegistry,
    abi: ABI.ComputeRegistry,
    functionName: "MIN_STAKE",
  })) as bigint;
}

export async function readNodeInfo(node: Address) {
  return (await publicClient.readContract({
    address: ADDRESSES.ComputeRegistry,
    abi: ABI.ComputeRegistry,
    functionName: "node",
    args: [node],
  })) as any;
}

export async function writeDeregisterNode(account: Address): Promise<Hash> {
  await ensureSepolia();
  const wallet = getWalletClient(account);
  return wallet.writeContract({
    address: ADDRESSES.ComputeRegistry,
    abi: ABI.ComputeRegistry,
    functionName: "deregister",
  });
}

export async function readInferenceSettled(
  fromBlock: bigint,
  sessionId: Hex
): Promise<{
  inputTokens: number;
  outputTokens: number;
  charged: bigint;
  refunded: bigint;
  resultHash: Hex;
} | null> {
  const topic = keccak256(
    toBytes("InferenceSettled(bytes32,uint32,uint32,uint256,uint256,bytes32)")
  );
  const logs = await publicClient.getLogs({
    address: ADDRESSES.Marketplace,
    event: {
      type: "event",
      name: "InferenceSettled",
      inputs: [
        { indexed: true, name: "sessionId", type: "bytes32" },
        { indexed: false, name: "inputTokens", type: "uint32" },
        { indexed: false, name: "outputTokens", type: "uint32" },
        { indexed: false, name: "charged", type: "uint256" },
        { indexed: false, name: "refunded", type: "uint256" },
        { indexed: false, name: "resultHash", type: "bytes32" },
      ],
    },
    args: { sessionId },
    fromBlock,
    toBlock: "latest",
  });
  if (logs.length === 0) return null;
  const l: any = logs[0];
  return {
    inputTokens: Number(l.args.inputTokens),
    outputTokens: Number(l.args.outputTokens),
    charged: l.args.charged as bigint,
    refunded: l.args.refunded as bigint,
    resultHash: l.args.resultHash as Hex,
  };
}

export { parseEther, formatEther };

// ---------------------------------------------------------------------------
// UserWallet — SCHEMA 0.3.0: limits, remaining, pay() relay
// ---------------------------------------------------------------------------

export async function readUserWalletLimits(
  user: Address
): Promise<{ dailyLimit: bigint; monthlyLimit: bigint }> {
  const result = (await publicClient.readContract({
    address: ADDRESSES.UserWallet,
    abi: ABI.UserWallet,
    functionName: "limits",
    args: [user],
  })) as readonly [bigint, bigint];
  return { dailyLimit: result[0], monthlyLimit: result[1] };
}

export async function readUserWalletRemaining(
  user: Address
): Promise<{ daily: bigint; monthly: bigint }> {
  const [daily, monthly] = await Promise.all([
    publicClient.readContract({
      address: ADDRESSES.UserWallet,
      abi: ABI.UserWallet,
      functionName: "remainingDaily",
      args: [user],
    }) as Promise<bigint>,
    publicClient.readContract({
      address: ADDRESSES.UserWallet,
      abi: ABI.UserWallet,
      functionName: "remainingMonthly",
      args: [user],
    }) as Promise<bigint>,
  ]);
  return { daily, monthly };
}

export async function writeSetLimits(args: {
  account: Address;
  dailyWei: bigint;
  monthlyWei: bigint;
}): Promise<Hash> {
  await ensureSepolia();
  const wallet = getWalletClient(args.account);
  return wallet.writeContract({
    address: ADDRESSES.UserWallet,
    abi: ABI.UserWallet,
    functionName: "setLimits",
    args: [args.dailyWei, args.monthlyWei],
  });
}

/** Generic `UserWallet.pay(target, amount, data)` write. */
export async function writeWalletPay(args: {
  account: Address;
  target: Address;
  amount: bigint;
  data: Hex;
}): Promise<Hash> {
  await ensureSepolia();
  const wallet = getWalletClient(args.account);
  return wallet.writeContract({
    address: ADDRESSES.UserWallet,
    abi: ABI.UserWallet,
    functionName: "pay",
    args: [args.target, args.amount, args.data],
    // pay() → target.call(data) can hit any Marketplace / ModelNFT /
    // ComputeRegistry entry point. 1.5M covers the worst case
    // (purchaseInferenceFor: ~300k + pay wrapper overhead ~60k).
    gas: 1_500_000n,
  });
}

// ---------------------------------------------------------------------------
// Wallet-funded action wrappers — each encodes *For() calldata and routes
// through UserWallet.pay(). The user signs ONE tx; UserWallet debits balance,
// enforces limits, and forwards ETH to the target contract.
// ---------------------------------------------------------------------------

export async function writeSubscribeFromWallet(args: {
  account: Address;
  tokenId: bigint | number;
  daysCount: number;
  costWei: bigint;
}): Promise<Hash> {
  const data = encodeFunctionData({
    abi: ABI.Marketplace,
    functionName: "subscribeFor",
    args: [args.account, BigInt(args.tokenId), args.daysCount],
  });
  return writeWalletPay({
    account: args.account,
    target: ADDRESSES.Marketplace,
    amount: args.costWei,
    data,
  });
}

export async function writePurchaseInferenceFromWallet(args: {
  account: Address;
  tokenId: bigint | number;
  maxTokens: number;
  escrowWei: bigint;
}): Promise<Hash> {
  const data = encodeFunctionData({
    abi: ABI.Marketplace,
    functionName: "purchaseInferenceFor",
    args: [args.account, BigInt(args.tokenId), args.maxTokens],
  });
  return writeWalletPay({
    account: args.account,
    target: ADDRESSES.Marketplace,
    amount: args.escrowWei,
    data,
  });
}

export async function writeMintFromWallet(args: {
  account: Address;
  modelCID: string;
  metadataCID: string;
  framework: string;
  pipelineTag: string;
  license: string;
  tags: string[];
  mintFeeWei: bigint;
}): Promise<Hash> {
  const data = encodeFunctionData({
    abi: ABI.ModelNFT,
    functionName: "mintModelFor",
    args: [
      args.account,
      args.modelCID,
      args.metadataCID,
      toBytes32(args.framework),
      toBytes32(args.pipelineTag),
      toBytes32(args.license),
      args.tags.map((t) => toBytes32(t)),
    ],
  });
  return writeWalletPay({
    account: args.account,
    target: ADDRESSES.ModelNFT,
    amount: args.mintFeeWei,
    data,
  });
}

export async function writeRegisterNodeFromWallet(args: {
  account: Address;
  endpoint: string;
  supportedTasks: string[];
  stakeWei: bigint;
}): Promise<Hash> {
  const data = encodeFunctionData({
    abi: ABI.ComputeRegistry,
    functionName: "registerNodeFor",
    args: [
      args.account,
      args.endpoint,
      args.supportedTasks.map((t) => toBytes32(t)),
    ],
  });
  return writeWalletPay({
    account: args.account,
    target: ADDRESSES.ComputeRegistry,
    amount: args.stakeWei,
    data,
  });
}

/**
 * Router helper: decides whether to pay from EOA or UserWallet.
 * Returns `"wallet"` if the wallet has enough balance AND user prefers it;
 * otherwise `"eoa"`.
 */
export function payBest(opts: {
  preferWallet: boolean;
  walletBalance: bigint;
  costWei: bigint;
}): "eoa" | "wallet" {
  if (opts.preferWallet && opts.walletBalance >= opts.costWei) return "wallet";
  return "eoa";
}

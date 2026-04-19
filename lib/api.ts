// Thin client for the Synapse orchestrator (backend/).
//
// Base URL is NEXT_PUBLIC_ORCHESTRATOR_URL or localhost:8000.
// SIWE auth header shape is `Authorization: SIWE <b64msg>.<sig>` — build via
// siweAuthHeader() from lib/wallet.

import { siweAuthHeader } from "./wallet";

export const ORCHESTRATOR_URL =
  process.env.NEXT_PUBLIC_ORCHESTRATOR_URL ?? "http://localhost:8000";

export type InferenceRequest = {
  tokenId: number | string;
  prompt: string;
  pipelineTag:
    | "text-classification"
    | "summarization"
    | "text-generation"
    | "question-answering";
  maxTokens?: number;
  /** 0x-prefixed 32-byte session id from Marketplace.purchaseInference. */
  sessionId?: string;
  /** user's wallet address (must match session.user on-chain). */
  user?: string;
  parameters?: Record<string, unknown>;
};

export type InferenceResponse = {
  output: string;
  latencyMs: number;
  node: string;
  resultHash: string;
  feeEth: string;
  pipelineTag: string;
  tokenId: number;
  [k: string]: unknown;
};

export type HealthResponse = {
  status: string;
  role: string;
  port: number;
  version: string;
};

type SiweToken = {
  address: string;
  message: string;
  signature: string;
  issuedAt: number;
};

export async function health(): Promise<HealthResponse> {
  const r = await fetch(`${ORCHESTRATOR_URL}/health`, { cache: "no-store" });
  if (!r.ok) throw new Error(`health ${r.status}`);
  return r.json();
}

export async function apiHealth(): Promise<{
  status: string;
  version: string;
}> {
  const r = await fetch(`${ORCHESTRATOR_URL}/api/health`, {
    cache: "no-store",
  });
  if (!r.ok) throw new Error(`api/health ${r.status}`);
  return r.json();
}

export async function infer(
  req: InferenceRequest,
  tok: SiweToken
): Promise<InferenceResponse> {
  // Schema (backend/shared/schemas.py::InferenceRequest): camelCase,
  // tokenId stringified, maxTokens 1..4096, sessionId/user REQUIRED.
  const body: Record<string, unknown> = {
    tokenId: String(req.tokenId),
    prompt: req.prompt,
    maxTokens: req.maxTokens ?? 128,
    sessionId: req.sessionId ?? "0x" + "0".repeat(64),
    user: req.user ?? tok.address,
  };
  if (req.parameters) body.parameters = req.parameters;

  const r = await fetch(`${ORCHESTRATOR_URL}/api/infer`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: siweAuthHeader(tok),
    },
    body: JSON.stringify(body),
  });
  const text = await r.text();
  if (!r.ok) {
    throw new Error(`infer ${r.status}: ${text}`);
  }
  return JSON.parse(text) as InferenceResponse;
}

export async function downloadModel(
  tokenId: number,
  tok: SiweToken
): Promise<Blob> {
  const r = await fetch(`${ORCHESTRATOR_URL}/api/models/${tokenId}/download`, {
    headers: { Authorization: siweAuthHeader(tok) },
  });
  if (!r.ok) throw new Error(`download ${r.status}`);
  return r.blob();
}

export type UploadMetadata = {
  name: string;
  version: string;
  pipeline_tag: string;
  license: string;
  description?: string;
  tags?: string[];
  synapse?: {
    framework?: string;
    hf_hub_id?: string;
    [k: string]: unknown;
  };
};

export type UploadModelResponse = {
  modelCID: string;
  metadataCID: string;
  predictedTokenId: string;
  encrypted: boolean;
  litDataHash?: string | null;
  litAccessControlConditionsCid?: string | null;
};

/**
 * Upload model file + metadata to the orchestrator. Backend handles:
 *   - metadata validation (pipeline_tag / license / tags whitelist)
 *   - IPFS pinning (Pinata)
 *   - Lit Protocol encryption against the predicted tokenId (if encrypt=true)
 *
 * After success, caller MUST send `ModelNFT.mintModel(modelCID, metadataCID, ...)`
 * from the connected wallet so the predicted tokenId is actually claimed.
 */
export async function uploadModel(args: {
  file: File | Blob;
  filename: string;
  metadata: UploadMetadata;
  creator: string;
  marketplaceAddress: string;
  modelNFTAddress: string;
  encrypt?: boolean;
  isTarArchive?: boolean;
}): Promise<UploadModelResponse> {
  const fd = new FormData();
  // If caller passed a Blob (not a File), wrap it into a File so multipart includes filename.
  const asFile =
    args.file instanceof File
      ? args.file
      : new File([args.file], args.filename, {
          type: "application/octet-stream",
        });
  fd.append("file", asFile, args.filename);
  fd.append("metadata_json", JSON.stringify(args.metadata));
  fd.append("creator", args.creator);
  fd.append("marketplace_address", args.marketplaceAddress);
  fd.append("modelnft_address", args.modelNFTAddress);
  fd.append("is_tar_archive", String(!!args.isTarArchive));
  fd.append("encrypt", String(args.encrypt ?? true));

  const r = await fetch(`${ORCHESTRATOR_URL}/api/models/upload`, {
    method: "POST",
    body: fd,
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`upload ${r.status}: ${text}`);
  return JSON.parse(text) as UploadModelResponse;
}

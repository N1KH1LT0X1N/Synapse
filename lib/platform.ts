// lib/platform.ts — live backend client + React hooks for the Synapse dashboards.
//
// All data lands here from the orchestrator at /api/platform/* (see
// backend/orchestrator/routes_platform.py). Hooks poll on an interval so the
// UI updates in realtime without hand-wiring WebSockets.

"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export const ORCHESTRATOR_URL =
  process.env.NEXT_PUBLIC_ORCHESTRATOR_URL ?? "http://localhost:8000";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type Pipeline =
  | "text-generation"
  | "summarization"
  | "text-classification"
  | "question-answering"
  | "image-classification"
  | "translation";

export type License = "apache-2.0" | "mit" | "gpl-3.0" | "cc-by-4.0";

export type Framework = "huggingface" | "onnx" | "pytorch";

export type PlatformModel = {
  id: string;
  name: string;
  symbol: string;
  pipeline: Pipeline;
  framework: Framework;
  license: License;
  owner: string;
  createdAt: number | string;
  version: number;
  description: string;
  tags: string[];
  ratingAvg: number;
  ratingCount: number;
  totalInferences: number;
  totalEarnedEth: number;
  pricePerKInputEth: number;
  pricePerKOutputEth: number;
  subscriptionPerDayEth: number;
  weeklyRoiPct: number;
  weeklyVolumeEth: number;
  collaborators: { address: string; bps: number; label?: string }[];
  benchmarks: {
    task: string;
    dataset: string;
    metric: string;
    value: number;
  }[];
  readme: string;
};

export type PlatformNode = {
  address: string;
  endpoint: string;
  stakeEth: number;
  uptimePct?: number;
  successPct: number;
  medianLatencyMs: number;
  totalCalls: number;
  status: "online" | "offline";
  earnedEth?: number;
  pipelines?: Pipeline[];
  tasks?: string[];
  onchain?: boolean;
};

export type PlatformInference = {
  id: string;
  modelId: string;
  modelName?: string;
  user: string;
  node: string;
  feeEth: number;
  latencyMs: number;
  ts: number;
  prompt?: string;
  output?: string;
  pipeline?: Pipeline;
  txHash?: string;
};

export type PlatformStats = {
  models: number;
  onchainModels: number;
  inferences: number;
  inferencesPerMinute: number;
  nodes: number;
  onlineNodes: number;
  onchainNodes: number;
  totalEarnedEth: number;
  uptimeSeconds: number;
  chainId: number;
};

export type ProfilePayload = {
  address: string;
  joinedAt: number;
  ownedModels: PlatformModel[];
  totalInferences: number;
  totalEarnedEth: number;
  activity: { date: string; count: number }[];
  badges: { kind: string; label: string; earnedOn: string }[];
  followers: number;
  following: number;
};

export type DashboardPayload = {
  address: string;
  myModels: PlatformModel[];
  myEarnedEth: number;
  pendingEth: number;
  subscribers: number;
  revenue30d: { day: number; eth: number }[];
  revenue30dTotal: number;
  wowPct: number;
  liveFeed: PlatformInference[];
  topModels: PlatformModel[];
  nodesOnline: number;
  nodesTotal: number;
  platformInferences: number;
};

export type NodeDetailPayload = {
  address: string;
  node: PlatformNode;
  earnings30d: number[];
  earnings30dTotal: number;
  jobs: (PlatformInference & { modelName: string })[];
};

// ---------------------------------------------------------------------------
// Low-level fetch helpers
// ---------------------------------------------------------------------------

async function getJSON<T>(
  path: string,
  params?: Record<string, string | number | undefined>
): Promise<T> {
  const qs = params
    ? "?" +
      Object.entries(params)
        .filter(([, v]) => v !== undefined && v !== null && v !== "")
        .map(
          ([k, v]) =>
            `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`
        )
        .join("&")
    : "";
  const r = await fetch(`${ORCHESTRATOR_URL}${path}${qs}`, {
    cache: "no-store",
  });
  if (!r.ok) {
    throw new Error(`GET ${path} failed: ${r.status}`);
  }
  return (await r.json()) as T;
}

export function fetchStats() {
  return getJSON<PlatformStats>("/api/platform/stats");
}

export function fetchModels(
  opts: {
    pipeline?: string | null;
    license?: string | null;
    owner?: string | null;
    q?: string;
    sort?: string;
    limit?: number;
  } = {}
) {
  return getJSON<{ models: PlatformModel[] }>("/api/platform/models", {
    pipeline: opts.pipeline ?? undefined,
    license: opts.license ?? undefined,
    owner: opts.owner ?? undefined,
    q: opts.q ?? undefined,
    sort: opts.sort ?? undefined,
    limit: opts.limit ?? undefined,
  });
}

export function fetchModel(id: string) {
  return getJSON<PlatformModel>(
    `/api/platform/models/${encodeURIComponent(id)}`
  );
}

export function fetchNodes() {
  return getJSON<{ nodes: PlatformNode[] }>("/api/platform/nodes");
}

export function fetchInferences(
  opts: {
    limit?: number;
    modelId?: string;
    address?: string;
  } = {}
) {
  return getJSON<{ inferences: PlatformInference[] }>(
    "/api/platform/inferences/recent",
    {
      limit: opts.limit,
      modelId: opts.modelId,
      address: opts.address,
    }
  );
}

export function fetchProfile(address: string) {
  return getJSON<ProfilePayload>(`/api/platform/profile/${address}`);
}

export function fetchDashboard(address: string) {
  return getJSON<DashboardPayload>(`/api/platform/dashboard/${address}`);
}

export function fetchNodeDetail(address: string) {
  return getJSON<NodeDetailPayload>(`/api/platform/node/${address}`);
}

// ---------------------------------------------------------------------------
// Polling hook factory
// ---------------------------------------------------------------------------

type LiveState<T> = {
  data: T | null;
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
};

export function useLive<T>(
  fetcher: () => Promise<T>,
  deps: unknown[] = [],
  intervalMs = 4000
): LiveState<T> {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const mountedRef = useRef(false);
  const fetcherRef = useRef(fetcher);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Consecutive error count → drives exponential backoff so a persistently
  // missing resource (e.g. a tokenId that doesn't exist yet, backend restart)
  // doesn't generate 10 req/min of console spam.
  const errorStreakRef = useRef(0);

  useEffect(() => {
    fetcherRef.current = fetcher;
  }, [fetcher]);

  const refresh = useCallback(async () => {
    try {
      const r = await fetcherRef.current();
      if (!mountedRef.current) return;
      setData(r);
      setError(null);
      errorStreakRef.current = 0;
    } catch (e) {
      if (!mountedRef.current) return;
      setError((e as Error).message);
      errorStreakRef.current += 1;
    } finally {
      if (mountedRef.current) setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  useEffect(() => {
    mountedRef.current = true;
    refresh();
    if (intervalMs <= 0) return () => { mountedRef.current = false; };

    // Self-scheduling loop (not setInterval) so we can extend the delay on
    // consecutive errors without firing stale callbacks.
    function schedule() {
      // Backoff: 1x → 2x → 4x → 8x, capped at 32x. Resets on any success.
      const mult = Math.min(32, 2 ** Math.max(0, errorStreakRef.current - 1));
      const delay = intervalMs * mult;
      timerRef.current = setTimeout(async () => {
        if (!mountedRef.current) return;
        await refresh();
        if (mountedRef.current) schedule();
      }, delay);
    }
    schedule();

    return () => {
      mountedRef.current = false;
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [refresh, intervalMs]);

  return { data, loading, error, refresh };
}

// ---------------------------------------------------------------------------
// Domain hooks
// ---------------------------------------------------------------------------

export function usePlatformStats(intervalMs = 5000) {
  return useLive(fetchStats, [], intervalMs);
}

export function useModels(
  opts: Parameters<typeof fetchModels>[0] = {},
  intervalMs = 8000
) {
  const key = JSON.stringify(opts);
  return useLive<{ models: PlatformModel[] }>(
    () => fetchModels(opts),
    [key],
    intervalMs
  );
}

export function useModel(id: string | null | undefined, intervalMs = 6000) {
  return useLive<PlatformModel>(
    () => (id ? fetchModel(id) : Promise.reject(new Error("no id"))),
    [id],
    id ? intervalMs : 0
  );
}

export function useNodes(intervalMs = 8000) {
  return useLive<{ nodes: PlatformNode[] }>(fetchNodes, [], intervalMs);
}

export function useLiveInferences(
  opts: Parameters<typeof fetchInferences>[0] = {},
  intervalMs = 3000
) {
  const key = JSON.stringify(opts);
  return useLive<{ inferences: PlatformInference[] }>(
    () => fetchInferences(opts),
    [key],
    intervalMs
  );
}

export function useProfile(
  address: string | null | undefined,
  intervalMs = 6000
) {
  return useLive<ProfilePayload>(
    () =>
      address ? fetchProfile(address) : Promise.reject(new Error("no address")),
    [address],
    address ? intervalMs : 0
  );
}

export function useDashboard(
  address: string | null | undefined,
  intervalMs = 5000
) {
  return useLive<DashboardPayload>(
    () =>
      address
        ? fetchDashboard(address)
        : Promise.reject(new Error("no address")),
    [address],
    address ? intervalMs : 0
  );
}

export function useNodeDetail(
  address: string | null | undefined,
  intervalMs = 6000
) {
  return useLive<NodeDetailPayload>(
    () =>
      address
        ? fetchNodeDetail(address)
        : Promise.reject(new Error("no address")),
    [address],
    address ? intervalMs : 0
  );
}

// ---------------------------------------------------------------------------
// Model events (live on-chain timeline)
// ---------------------------------------------------------------------------

export type ModelEventKind =
  | "mint"
  | "version"
  | "tagged"
  | "transfer"
  | "listed"
  | "collaborators"
  | "subscribed"
  | "inference_requested"
  | "inference_settled"
  | "distributed";

export type ModelEvent = {
  kind: ModelEventKind;
  event: string;
  tx: string;
  block: number;
  logIndex: number;
  timestamp: number;
  actor: string | null;
  args: Record<string, any>;
};

export type ModelEncryptionInfo = {
  encrypted: boolean;
  litDataHash: string | null;
  aclCid: string | null;
  litNetwork: string | null;
  framework: string | null;
  isTarArchive: boolean;
  hfHubId: string | null;
};

export type ModelEventsPayload = {
  tokenId: string;
  events: ModelEvent[];
  count: number;
  fromBlock: number;
  toBlock: number;
  chainId: number;
  creator?: string;
  modelCID?: string;
  metadataCID?: string;
  encryption?: ModelEncryptionInfo;
};

export type MineChallenge = {
  challenge: string;
  difficulty: number;
  source: "ponder" | "synthetic";
  issuedAt: number;
  expiresAt: number;
  algorithm: string;
  rewardFormula: string;
};

export type MineLeaderboardRow = {
  address: string;
  credits: number;
  shares: number;
  hashes: number;
  lastSeen: number;
  active: boolean;
};

export type MineLeaderboard = {
  leaderboard: MineLeaderboardRow[];
  totalCredits: number;
  totalShares: number;
  totalMiners: number;
  activeMiners: number;
  updatedAt: number;
};

export type MineSubmitResponse = {
  accepted: boolean;
  hash: string;
  reward: number;
  creditBalance: number;
  totalShares: number;
  pool: { totalShares: number; totalCredits: number };
};

export type NodeProbe = {
  address: string;
  endpoint: string;
  reachable: boolean;
  latencyMs: number;
  status?: number;
  role?: string;
  version?: string;
  reason?: string;
  tasks: string[];
  stakeEth: number;
  totalCalls: number;
  successfulCalls: number;
  medianLatencyMs: number;
  openSessions: number;
  activeOnChain: boolean;
};

export type NodeProbePayload = {
  nodes: NodeProbe[];
  total: number;
  reachable: number;
  probedAt: number;
};

export const fetchModelEvents = (id: string) =>
  getJSON<ModelEventsPayload>(
    `/api/platform/models/${encodeURIComponent(id)}/events`
  );

export const fetchMineChallenge = () =>
  getJSON<MineChallenge>("/api/mine/challenge");

export const fetchMineLeaderboard = (limit = 20) =>
  getJSON<MineLeaderboard>("/api/mine/leaderboard", { limit });

export const fetchMineMe = (addr: string) =>
  getJSON<{ address: string; credits: number; shares: number; hashes: number; lastSeen: number }>(
    `/api/mine/me/${addr}`
  );

export const fetchNodesProbe = () =>
  getJSON<NodeProbePayload>("/api/nodes/probe");

export async function submitMineShare(body: {
  address: string;
  challenge: string;
  nonce: number;
  difficulty: number;
  hashesInTick: number;
}): Promise<MineSubmitResponse> {
  const r = await fetch(`${ORCHESTRATOR_URL}/api/mine/submit`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!r.ok) {
    const text = await r.text();
    const err = new Error(`submit ${r.status}: ${text}`) as Error & { status?: number };
    err.status = r.status;
    throw err;
  }
  return (await r.json()) as MineSubmitResponse;
}

export function useModelEvents(id: string | null | undefined, intervalMs = 10_000) {
  return useLive<ModelEventsPayload>(
    () => (id ? fetchModelEvents(id) : Promise.reject(new Error("no id"))),
    [id],
    id ? intervalMs : 0
  );
}

export function useMineChallenge(intervalMs = 10_000) {
  return useLive<MineChallenge>(fetchMineChallenge, [], intervalMs);
}

export function useMineLeaderboard(intervalMs = 5000) {
  return useLive<MineLeaderboard>(() => fetchMineLeaderboard(20), [], intervalMs);
}

export function useNodesProbe(intervalMs = 15_000) {
  return useLive<NodeProbePayload>(fetchNodesProbe, [], intervalMs);
}

// ---------------------------------------------------------------------------
// Utility: format relative time for feeds
// ---------------------------------------------------------------------------

export function formatRelative(ts: number): string {
  const diff = (Date.now() - ts) / 1000;
  if (diff < 60) return `${Math.max(1, Math.floor(diff))}s ago`;
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
}

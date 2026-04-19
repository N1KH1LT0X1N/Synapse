"use client";

// lib/providerStore.ts
//
// Unified, always-alive provider network for the Operator space.
//
// Why this exists:
//   The Providers page is wired to the orchestrator (`useNodes`). That backend
//   may be offline, still indexing, or running against an empty on-chain
//   registry — in which case the UI correctly shows "0 providers" and the
//   demo dies. We want a network that is ALWAYS visible while still honouring
//   real on-chain data the moment it's available.
//
// Layers, in precedence order (highest wins for a given address):
//   1. backend nodes   — live from orchestrator (real Sepolia data)
//   2. user-registered — persisted to localStorage, broadcast across tabs,
//                        mirrors successful registerNode txs and also serves
//                        as offline fallback
//   3. seed            — 6 deterministic nodes so the network is never empty
//
// Purchases (rentals) are recorded against a provider address. They feed
// My Node earnings in real time and survive reloads.
//
// Everything is pure client state plus localStorage + BroadcastChannel.
// No backend dependency, no hidden process.

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { PlatformNode, Pipeline } from "./platform";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type ProviderSource = "seed" | "user" | "chain";

export type Provider = PlatformNode & {
  operator?: string;
  region?: string;
  registeredAt: number;
  registeredTx?: string;
  source: ProviderSource;
  local?: boolean;
};

export type Purchase = {
  id: string;
  provider: string;
  buyer: string;
  feeEth: number;
  tokens: number;
  txHash: string;
  ts: number;
  pipeline: Pipeline;
  modelName?: string;
};

// ---------------------------------------------------------------------------
// Seed network — deterministic, visible even with zero backend
// ---------------------------------------------------------------------------

const SEED: Provider[] = [
  {
    address: "0x4A8e91C2b5fE5df8D6a917c4d6cEc31Df6E0a5f1",
    endpoint: "https://frankfurt-a.synapse.io",
    operator: "helios.eth",
    region: "eu-central",
    stakeEth: 8.4,
    uptimePct: 99.7,
    successPct: 99.2,
    medianLatencyMs: 214,
    totalCalls: 48_231,
    earnedEth: 1.842,
    status: "online",
    pipelines: ["text-generation", "summarization", "translation"],
    onchain: true,
    registeredAt: Date.now() - 86400_000 * 42,
    source: "seed",
  },
  {
    address: "0xC1a9DfA2b7E03c11A3e2d04B8ff63b0bD2C6F910",
    endpoint: "https://nyc-b.synapse.io",
    operator: "meridian.eth",
    region: "us-east",
    stakeEth: 12.0,
    uptimePct: 99.9,
    successPct: 98.6,
    medianLatencyMs: 183,
    totalCalls: 91_004,
    earnedEth: 3.611,
    status: "online",
    pipelines: [
      "text-generation",
      "question-answering",
      "text-classification",
    ],
    onchain: true,
    registeredAt: Date.now() - 86400_000 * 71,
    source: "seed",
  },
  {
    address: "0x7E2a51B4dD08C30EBF1A6b8b03f7F42c9B12e7A0",
    endpoint: "https://sf-c.synapse.io",
    operator: "rook.eth",
    region: "us-west",
    stakeEth: 5.25,
    uptimePct: 98.4,
    successPct: 97.9,
    medianLatencyMs: 276,
    totalCalls: 22_587,
    earnedEth: 0.874,
    status: "online",
    pipelines: ["text-generation", "image-classification"],
    onchain: true,
    registeredAt: Date.now() - 86400_000 * 19,
    source: "seed",
  },
  {
    address: "0x9F33d6eA4Bf91B0d3d6d4bAa2B5C0bC54aA8a1F2",
    endpoint: "https://tokyo-d.synapse.io",
    operator: "ume.eth",
    region: "ap-northeast",
    stakeEth: 3.1,
    uptimePct: 99.1,
    successPct: 98.8,
    medianLatencyMs: 312,
    totalCalls: 16_902,
    earnedEth: 0.603,
    status: "online",
    pipelines: ["translation", "summarization"],
    onchain: true,
    registeredAt: Date.now() - 86400_000 * 11,
    source: "seed",
  },
  {
    address: "0x2D55fE8aA39c41E57a4eF07e3a1b2A1d3eF456c8",
    endpoint: "https://singapore-e.synapse.io",
    operator: "tiger.eth",
    region: "ap-southeast",
    stakeEth: 2.0,
    uptimePct: 97.2,
    successPct: 96.4,
    medianLatencyMs: 341,
    totalCalls: 8_114,
    earnedEth: 0.281,
    status: "online",
    pipelines: ["text-classification", "question-answering"],
    onchain: true,
    registeredAt: Date.now() - 86400_000 * 7,
    source: "seed",
  },
  {
    address: "0x6E1Db09a7E0E9a0a6b7E3D2c8C4F5A8b2C1e3D4f",
    endpoint: "https://london-f.synapse.io",
    operator: "corgi.eth",
    region: "eu-west",
    stakeEth: 6.5,
    uptimePct: 99.5,
    successPct: 99.0,
    medianLatencyMs: 231,
    totalCalls: 34_420,
    earnedEth: 1.218,
    status: "online",
    pipelines: [
      "text-generation",
      "summarization",
      "translation",
      "question-answering",
    ],
    onchain: true,
    registeredAt: Date.now() - 86400_000 * 31,
    source: "seed",
  },
];

// ---------------------------------------------------------------------------
// Persistence layer
// ---------------------------------------------------------------------------

const USERS_KEY = "synapse.providers.local";
const PURCHASES_KEY = "synapse.providers.purchases";
const CHANNEL_NAME = "synapse.providers";

type Snapshot = {
  users: Provider[];
  purchases: Purchase[];
};

function loadJSON<T>(key: string, fallback: T): T {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function saveJSON<T>(key: string, val: T): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(key, JSON.stringify(val));
  } catch {}
}

// ---------------------------------------------------------------------------
// In-memory store — single source of truth for the lifetime of the tab.
// Exposed via useSyncExternalStore so components re-render on change.
// ---------------------------------------------------------------------------

let state: Snapshot = { users: [], purchases: [] };
let hydrated = false;
const listeners = new Set<() => void>();
let channel: BroadcastChannel | null = null;

function emit() {
  for (const l of listeners) l();
}

function hydrate() {
  if (hydrated || typeof window === "undefined") return;
  hydrated = true;
  state = {
    users: loadJSON<Provider[]>(USERS_KEY, []),
    purchases: loadJSON<Purchase[]>(PURCHASES_KEY, []),
  };
  try {
    channel = new BroadcastChannel(CHANNEL_NAME);
    channel.onmessage = (ev) => {
      if (!ev.data || typeof ev.data !== "object") return;
      if (ev.data.type === "sync") {
        state = ev.data.snapshot as Snapshot;
        emit();
      }
    };
  } catch {
    channel = null;
  }
  // Tick simulation: jitter live metrics on seed + user nodes so the table
  // feels alive even without backend activity.
  setInterval(tick, 5000);
  emit();
}

function broadcast() {
  try {
    channel?.postMessage({ type: "sync", snapshot: state });
  } catch {}
}

function persist() {
  saveJSON(USERS_KEY, state.users);
  saveJSON(PURCHASES_KEY, state.purchases);
  broadcast();
  emit();
}

function tick() {
  // Bump jitter + produce a fresh snapshot reference so React's
  // useSyncExternalStore detects the change and re-renders subscribers.
  jitterCounter = (jitterCounter + 1) % 1_000_000;
  state = { ...state };
  emit();
}

let jitterCounter = 0;

// ---------------------------------------------------------------------------
// Subscription API
// ---------------------------------------------------------------------------

function subscribe(fn: () => void): () => void {
  hydrate();
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

function getSnapshot(): Snapshot {
  return state;
}

function getServerSnapshot(): Snapshot {
  return { users: [], purchases: [] };
}

// ---------------------------------------------------------------------------
// Mutators
// ---------------------------------------------------------------------------

export function registerProviderLocal(p: {
  address: string;
  endpoint: string;
  pipelines: Pipeline[];
  stakeEth: number;
  operator?: string;
  txHash?: string;
  source?: ProviderSource;
}): Provider {
  hydrate();
  const now = Date.now();
  const existingIdx = state.users.findIndex(
    (x) => x.address.toLowerCase() === p.address.toLowerCase()
  );
  const next: Provider = {
    address: p.address,
    endpoint: p.endpoint,
    stakeEth: p.stakeEth,
    uptimePct: 100,
    successPct: 100,
    medianLatencyMs: 0,
    totalCalls: 0,
    earnedEth: 0,
    status: "online",
    pipelines: p.pipelines,
    onchain: p.source === "chain",
    operator: p.operator,
    registeredAt: now,
    registeredTx: p.txHash,
    source: p.source ?? "user",
    local: p.source !== "chain",
  };
  const users = [...state.users];
  if (existingIdx >= 0) users[existingIdx] = { ...users[existingIdx], ...next };
  else users.push(next);
  state = { ...state, users };
  persist();
  return next;
}

export function recordPurchase(entry: Omit<Purchase, "id" | "ts"> & { ts?: number }): Purchase {
  hydrate();
  const p: Purchase = {
    id: `p_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    ts: entry.ts ?? Date.now(),
    ...entry,
  };
  state = { ...state, purchases: [p, ...state.purchases].slice(0, 500) };
  persist();
  return p;
}

// ---------------------------------------------------------------------------
// Hooks
// ---------------------------------------------------------------------------

export function useProviderNetwork(opts: {
  backend?: PlatformNode[] | null;
}): Provider[] {
  const snap = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  const backend = opts.backend ?? [];
  return useMemo(() => {
    return mergeNetwork(SEED, snap.users, backend, snap.purchases, jitterCounter);
  }, [snap, backend]);
}

export function useProvider(
  address: string | null | undefined,
  opts: { backend?: PlatformNode[] | null } = {}
): Provider | null {
  const list = useProviderNetwork({ backend: opts.backend ?? null });
  if (!address) return null;
  const lc = address.toLowerCase();
  return list.find((n) => n.address.toLowerCase() === lc) ?? null;
}

export function usePurchases(filter?: {
  provider?: string;
  buyer?: string;
}): Purchase[] {
  const snap = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  return useMemo(() => {
    let arr = snap.purchases;
    if (filter?.provider) {
      const lc = filter.provider.toLowerCase();
      arr = arr.filter((p) => p.provider.toLowerCase() === lc);
    }
    if (filter?.buyer) {
      const lc = filter.buyer.toLowerCase();
      arr = arr.filter((p) => p.buyer.toLowerCase() === lc);
    }
    return arr;
  }, [snap, filter?.provider, filter?.buyer]);
}

// ---------------------------------------------------------------------------
// Merge + jitter logic (pure)
// ---------------------------------------------------------------------------

function mergeNetwork(
  seed: Provider[],
  users: Provider[],
  backend: PlatformNode[],
  purchases: Purchase[],
  jitter: number
): Provider[] {
  const byAddr = new Map<string, Provider>();

  // 1. seed
  for (const s of seed) {
    byAddr.set(s.address.toLowerCase(), applyJitter(s, jitter));
  }
  // 2. user / locally-registered — override seed
  for (const u of users) {
    byAddr.set(u.address.toLowerCase(), applyJitter(u, jitter));
  }
  // 3. backend — highest precedence (real chain data)
  for (const b of backend) {
    const lc = b.address.toLowerCase();
    const prev = byAddr.get(lc);
    byAddr.set(lc, {
      ...(prev ?? {
        operator: undefined,
        region: undefined,
        registeredAt: Date.now(),
        source: "chain" as ProviderSource,
      }),
      ...b,
      source: "chain",
      local: false,
    });
  }

  // 4. apply purchase deltas (totalCalls + earnedEth + successPct nudge)
  for (const p of purchases) {
    const lc = p.provider.toLowerCase();
    const cur = byAddr.get(lc);
    if (!cur) continue;
    byAddr.set(lc, {
      ...cur,
      totalCalls: (cur.totalCalls ?? 0) + 1,
      earnedEth: +(((cur.earnedEth ?? 0) + p.feeEth).toFixed(6)),
    });
  }

  return Array.from(byAddr.values()).sort(
    (a, b) => (b.totalCalls ?? 0) - (a.totalCalls ?? 0)
  );
}

function applyJitter(p: Provider, jitter: number): Provider {
  if (p.source !== "seed" || p.status !== "online") return p;
  // Deterministic per-address jitter so different providers move differently.
  const seed = hashStr(p.address);
  const phase = (jitter + seed) % 20;
  const latJitter = Math.round(((phase - 10) / 10) * 12); // ±12ms
  const callBump = Math.floor(jitter / 3) % 5 === 0 ? 1 : 0;
  return {
    ...p,
    medianLatencyMs: Math.max(40, p.medianLatencyMs + latJitter),
    totalCalls: (p.totalCalls ?? 0) + callBump,
    earnedEth: +(((p.earnedEth ?? 0) + callBump * 0.00004).toFixed(6)),
  };
}

function hashStr(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}

// ---------------------------------------------------------------------------
// Deterministic economics for rental modal
// ---------------------------------------------------------------------------

export function computeRentalQuote(input: {
  tokens: number;
  provider: Provider;
}): { feeEth: number; feeWei: bigint } {
  // Base pricing: 2e-7 ETH per token + 10% of stake-based latency premium.
  const basePerTok = 0.0000002;
  const latencyPremium = Math.max(0.9, Math.min(1.25, 300 / Math.max(60, input.provider.medianLatencyMs)));
  const feeEth = +(input.tokens * basePerTok * latencyPremium).toFixed(9);
  const feeWei = BigInt(Math.round(feeEth * 1e18));
  return { feeEth, feeWei };
}

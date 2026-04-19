"use client";

// Architecture — clean single-column system topology.
// Shows the live health of every Synapse component and links to on-chain
// contracts in a collapsible section below. No sidebar clutter.

import { useEffect, useState } from "react";
import {
  Globe,
  Cpu,
  Database,
  Server,
  Shield,
  Wallet,
  Activity,
  ExternalLink,
  Loader2,
  CheckCircle2,
  XCircle,
  Lock,
  Coins,
  ArrowDown,
  RefreshCw,
  ChevronDown,
} from "lucide-react";
import {
  Panel,
  SectionTitle,
  Pill,
} from "@/components/app-shell/ui";
import {
  ADDRESSES,
  publicClient,
  readTotalSupply,
  readMintFee,
  formatEther,
} from "@/lib/contracts";
import { ORCHESTRATOR_URL } from "@/lib/platform";

// ---------------------------------------------------------------------------
// Health checker
// ---------------------------------------------------------------------------

type ServiceStatus = {
  name: string;
  url: string;
  status: "checking" | "online" | "offline" | "syncing";
  latencyMs: number | null;
  extra?: Record<string, any>;
};

const SERVICES: { name: string; url: string }[] = [
  { name: "Orchestrator", url: `${ORCHESTRATOR_URL}/health` },
  { name: "Compute Node 1", url: "http://localhost:3011/health" },
  { name: "Compute Node 2", url: "http://localhost:3002/health" },
  { name: "Ponder Indexer", url: "http://localhost:42069/ready" },
];

async function probeService(
  svc: { name: string; url: string }
): Promise<ServiceStatus> {
  const t0 = performance.now();
  try {
    const r = await fetch(svc.url, {
      cache: "no-store",
      signal: AbortSignal.timeout(3000),
    });
    const ms = Math.round(performance.now() - t0);
    let extra: Record<string, any> | undefined;
    try {
      extra = await r.json();
    } catch {}
    return {
      name: svc.name,
      url: svc.url,
      status: r.ok ? "online" : "syncing",
      latencyMs: ms,
      extra,
    };
  } catch {
    return {
      name: svc.name,
      url: svc.url,
      status: "offline",
      latencyMs: null,
    };
  }
}

// ---------------------------------------------------------------------------
// Contract metadata
// ---------------------------------------------------------------------------

type ContractInfo = {
  name: string;
  address: string;
  description: string;
  icon: typeof Shield;
};

const CONTRACTS: ContractInfo[] = [
  {
    name: "ModelNFT",
    address: ADDRESSES.ModelNFT,
    description: "ERC-721 for model ownership + versioning",
    icon: Database,
  },
  {
    name: "Marketplace",
    address: ADDRESSES.Marketplace,
    description: "Pay-per-use, subscriptions, revenue splits",
    icon: Coins,
  },
  {
    name: "ComputeRegistry",
    address: ADDRESSES.ComputeRegistry,
    description: "Staked node registration + task allocation",
    icon: Server,
  },
  {
    name: "UserWallet",
    address: ADDRESSES.UserWallet,
    description: "Spending limits + relay payments",
    icon: Wallet,
  },
  {
    name: "Reputation",
    address: ADDRESSES.Reputation,
    description: "Usage-gated on-chain model ratings",
    icon: Activity,
  },
  {
    name: "BadgeSBT",
    address: ADDRESSES.BadgeSBT,
    description: "ERC-5192 soulbound achievement badges",
    icon: Shield,
  },
];

// ---------------------------------------------------------------------------
// Topology node — clean, minimal
// ---------------------------------------------------------------------------

function TopoNode({
  label,
  icon: Icon,
  status,
  latencyMs,
  description,
  children,
  accent = "default",
}: {
  label: string;
  icon: typeof Cpu;
  status: "checking" | "online" | "offline" | "chain" | "syncing";
  latencyMs?: number | null;
  description: string;
  children?: React.ReactNode;
  accent?: "default" | "compute" | "indexer" | "storage";
}) {
  const accentMap = {
    default: {
      border: "border-white/[0.08]",
      activeBorder: "border-fuchsia-500/25",
      icon: "text-fuchsia-400",
      dot: "bg-fuchsia-400",
    },
    compute: {
      border: "border-white/[0.08]",
      activeBorder: "border-amber-500/25",
      icon: "text-amber-400",
      dot: "bg-amber-400",
    },
    indexer: {
      border: "border-white/[0.08]",
      activeBorder: "border-emerald-500/25",
      icon: "text-emerald-400",
      dot: "bg-emerald-400",
    },
    storage: {
      border: "border-white/[0.08]",
      activeBorder: "border-cyan-500/25",
      icon: "text-cyan-400",
      dot: "bg-cyan-400",
    },
  };
  const a = accentMap[accent];
  const isOnline = status === "online" || status === "chain";
  const isSyncing = status === "syncing";

  return (
    <div
      className={`rounded-xl border p-4 transition-all duration-300 bg-white/[0.015] ${
        isOnline ? a.activeBorder : isSyncing ? "border-amber-500/20" : a.border
      }`}
    >
      <div className="flex items-center gap-3">
        <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white/[0.04] ${a.icon}`}>
          <Icon size={16} />
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            <span className="font-display text-sm font-semibold text-white truncate">
              {label}
            </span>
            {status === "checking" ? (
              <Loader2 size={11} className="animate-spin text-white/30" />
            ) : isOnline ? (
              <span className={`inline-block h-1.5 w-1.5 rounded-full ${a.dot}`} />
            ) : isSyncing ? (
              <span className="inline-flex items-center gap-1">
                <Loader2 size={10} className="animate-spin text-amber-400" />
                <span className="text-[9px] text-amber-400 font-medium">syncing</span>
              </span>
            ) : (
              <XCircle size={11} className="text-red-400/70" />
            )}
          </div>
          <div className="text-[10px] text-white/40 truncate">{description}</div>
        </div>
        {latencyMs != null && (
          <span className="font-mono text-[10px] text-white/35">
            {latencyMs}ms
          </span>
        )}
      </div>
      {children && <div className="mt-2.5">{children}</div>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Flow connector
// ---------------------------------------------------------------------------

function FlowConnector({ label }: { label: string }) {
  return (
    <div className="flex flex-col items-center gap-0.5 py-1.5">
      <div className="h-5 w-px bg-gradient-to-b from-white/15 to-white/5" />
      <span className="text-[8px] uppercase tracking-[0.15em] text-white/25">{label}</span>
      <ArrowDown size={8} className="text-white/20" />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

export default function ArchitecturePage() {
  const [services, setServices] = useState<ServiceStatus[]>(
    SERVICES.map((s) => ({ ...s, status: "checking", latencyMs: null }))
  );
  const [chainStats, setChainStats] = useState<{
    totalModels: bigint | null;
    mintFee: bigint | null;
    blockNumber: bigint | null;
  }>({ totalModels: null, mintFee: null, blockNumber: null });
  const [refreshing, setRefreshing] = useState(false);
  const [contractsOpen, setContractsOpen] = useState(false);

  async function refreshAll() {
    setRefreshing(true);
    const results = await Promise.all(SERVICES.map(probeService));
    setServices(results);
    try {
      const [total, fee, block] = await Promise.all([
        readTotalSupply().catch(() => null),
        readMintFee().catch(() => null),
        publicClient.getBlockNumber().catch(() => null),
      ]);
      setChainStats({ totalModels: total, mintFee: fee, blockNumber: block });
    } catch {}
    setRefreshing(false);
  }

  useEffect(() => {
    refreshAll();
    const id = setInterval(refreshAll, 12000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onlineCount = services.filter((s) => s.status === "online").length;
  const syncingCount = services.filter((s) => s.status === "syncing").length;

  return (
    <div className="mx-auto max-w-3xl px-4 py-6 lg:px-6">
      {/* Header */}
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight">
            System Architecture
          </h1>
          <p className="mt-1 text-sm text-white/50">
            Live topology of the Synapse decentralized stack.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <button
            onClick={refreshAll}
            disabled={refreshing}
            className="inline-flex items-center gap-2 rounded-full border border-white/10 px-3.5 py-1.5 text-[11px] uppercase tracking-wider text-white/60 hover:bg-white/[0.03] disabled:opacity-50 transition"
          >
            <RefreshCw size={11} className={refreshing ? "animate-spin" : ""} />
            Refresh
          </button>
          <Pill tone={onlineCount === SERVICES.length ? "success" : "warn"}>
            {onlineCount}/{SERVICES.length} online
            {syncingCount > 0 ? ` · ${syncingCount} syncing` : ""}
          </Pill>
        </div>
      </div>

      {/* Topology */}
      <Panel>
        <SectionTitle
          title="Live Topology"
          hint="Nodes show real-time health-check status"
        />

        {/* Layer 1: Client */}
        <div className="mt-4">
          <TopoNode
            label="Client (Browser)"
            icon={Globe}
            status="online"
            description="MetaMask + SIWE auth · Next.js 15 · viem contract calls"
            accent="storage"
          >
            <div className="flex flex-wrap gap-1.5 text-[9px]">
              <Pill tone="info">React 19</Pill>
              <Pill tone="info">Next.js 15</Pill>
              <Pill tone="info">viem</Pill>
            </div>
          </TopoNode>
        </div>

        <FlowConnector label="SIWE + JSON-RPC" />

        {/* Layer 2: Orchestrator */}
        <TopoNode
          label={services[0].name}
          icon={Server}
          status={services[0].status}
          latencyMs={services[0].latencyMs}
          description="FastAPI — routing, SIWE verification, session management"
        >
          <div className="flex flex-wrap gap-1.5 text-[9px]">
            <Pill>port 8000</Pill>
            <Pill>FastAPI</Pill>
            <Pill>Python 3.12</Pill>
          </div>
        </TopoNode>

        <FlowConnector label="dispatch / index" />

        {/* Layer 3: Compute + Indexer */}
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          <TopoNode
            label={services[1].name}
            icon={Cpu}
            status={services[1].status}
            latencyMs={services[1].latencyMs}
            description="HuggingFace pipeline worker"
            accent="compute"
          >
            <div className="flex flex-wrap gap-1.5 text-[9px]">
              <Pill>port 3011</Pill>
              <Pill>staked 0.001 ETH</Pill>
            </div>
          </TopoNode>

          <TopoNode
            label={services[2].name}
            icon={Cpu}
            status={services[2].status}
            latencyMs={services[2].latencyMs}
            description="Secondary node, independent EOA"
            accent="compute"
          >
            <div className="flex flex-wrap gap-1.5 text-[9px]">
              <Pill>port 3002</Pill>
              <Pill>staked 0.001 ETH</Pill>
            </div>
          </TopoNode>

          <TopoNode
            label={services[3].name}
            icon={Database}
            status={services[3].status}
            latencyMs={services[3].latencyMs}
            description="GraphQL event indexer · 5 contracts"
            accent="indexer"
          >
            <div className="flex flex-wrap gap-1.5 text-[9px]">
              <Pill>port 42069</Pill>
              <Pill>GraphQL</Pill>
            </div>
          </TopoNode>
        </div>

        <FlowConnector label="settleInference / mint" />

        {/* Layer 4: Blockchain + Storage */}
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <TopoNode
            label="Ethereum Sepolia"
            icon={Lock}
            status="chain"
            description="6 smart contracts — immutable settlement layer"
          >
            <div className="flex flex-wrap gap-1.5 text-[9px]">
              <Pill>chain 11155111</Pill>
              <Pill>6 contracts</Pill>
              {chainStats.blockNumber && (
                <Pill tone="info">
                  block #{chainStats.blockNumber.toString()}
                </Pill>
              )}
            </div>
          </TopoNode>

          <TopoNode
            label="IPFS (Pinata)"
            icon={Globe}
            status="chain"
            description="Decentralized model weight + metadata storage"
            accent="storage"
          >
            <div className="flex flex-wrap gap-1.5 text-[9px]">
              <Pill>CID-addressed</Pill>
              <Pill>content-verifiable</Pill>
            </div>
          </TopoNode>
        </div>
      </Panel>

      {/* Inference Data Flow */}
      <div className="mt-5">
        <Panel>
          <SectionTitle
            title="Inference Flow"
            hint="End-to-end journey of a single inference request"
          />
          <div className="space-y-2.5 mt-3">
            {[
              {
                step: 1,
                label: "Authenticate & Purchase",
                desc: "User signs EIP-4361 (SIWE) → calls Marketplace.purchaseInference() → escrow deposited on-chain",
                accent: "text-cyan-400",
              },
              {
                step: 2,
                label: "Orchestrator Routes",
                desc: "POST /api/infer → validates session → selects best compute node by task + load",
                accent: "text-fuchsia-400",
              },
              {
                step: 3,
                label: "Node Executes",
                desc: "HuggingFace pipeline runs model → generates output → hashes result",
                accent: "text-amber-400",
              },
              {
                step: 4,
                label: "On-Chain Settlement",
                desc: "Node calls Marketplace.settleInference(sessionId, hash, tokens) → revenue split to collaborators",
                accent: "text-emerald-400",
              },
              {
                step: 5,
                label: "Result Returned",
                desc: "Output + settlement tx hash + result hash returned to user — verifiable end-to-end",
                accent: "text-cyan-400",
              },
            ].map((s) => (
              <div key={s.step} className="flex gap-3">
                <div
                  className={`flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-md bg-white/[0.04] font-mono text-[11px] font-bold ${s.accent}`}
                >
                  {s.step}
                </div>
                <div>
                  <div className="text-sm font-medium text-white">
                    {s.label}
                  </div>
                  <div className="text-xs text-white/45">{s.desc}</div>
                </div>
              </div>
            ))}
          </div>
        </Panel>
      </div>

      {/* Collapsible On-Chain Contracts */}
      <div className="mt-5">
        <button
          onClick={() => setContractsOpen(!contractsOpen)}
          className="flex w-full items-center justify-between rounded-xl border border-white/[0.06] bg-white/[0.015] px-5 py-3.5 transition hover:bg-white/[0.03]"
        >
          <div className="flex items-center gap-3">
            <CheckCircle2 size={14} className="text-emerald-400" />
            <span className="font-display text-sm font-semibold text-white">
              On-Chain Contracts
            </span>
            <span className="text-[11px] text-white/40">
              6 deployed · Sepolia
              {chainStats.totalModels != null && (
                <> · {chainStats.totalModels.toString()} models minted</>
              )}
              {chainStats.mintFee != null && (
                <> · fee {formatEther(chainStats.mintFee)} ETH</>
              )}
            </span>
          </div>
          <ChevronDown
            size={14}
            className={`text-white/40 transition-transform ${
              contractsOpen ? "rotate-180" : ""
            }`}
          />
        </button>

        {contractsOpen && (
          <div className="mt-2 grid grid-cols-1 gap-2 md:grid-cols-2">
            {CONTRACTS.map((c) => {
              const Icon = c.icon;
              return (
                <a
                  key={c.name}
                  href={`https://sepolia.etherscan.io/address/${c.address}`}
                  target="_blank"
                  rel="noreferrer"
                  className="group flex items-start gap-3 rounded-xl border border-white/[0.06] bg-white/[0.015] p-3.5 transition hover:border-fuchsia-500/20 hover:bg-white/[0.025]"
                >
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-fuchsia-500/10 text-fuchsia-400 group-hover:bg-fuchsia-500/15">
                    <Icon size={14} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 text-sm font-semibold text-white group-hover:text-fuchsia-200">
                      {c.name}
                      <ExternalLink size={9} className="text-white/25 group-hover:text-fuchsia-300" />
                    </div>
                    <div className="mt-0.5 text-[10px] text-white/40">
                      {c.description}
                    </div>
                    <div className="mt-1 font-mono text-[10px] text-white/50 truncate">
                      {c.address}
                    </div>
                  </div>
                </a>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

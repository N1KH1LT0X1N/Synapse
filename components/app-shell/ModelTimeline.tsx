"use client";

// ModelTimeline — live on-chain activity feed for a single model.
//
// Every entry is a real event scraped from Sepolia via the orchestrator's
// /api/platform/models/{id}/events endpoint. No hardcoding.

import { useMemo, useState } from "react";
import {
  Sparkles,
  Zap,
  ArrowRightLeft,
  Tag,
  DollarSign,
  Users,
  Crown,
  Check,
  GitCommit,
  Activity,
  Loader2,
  Coins,
} from "lucide-react";
import {
  useModelEvents,
  formatRelative,
  type ModelEvent,
  type ModelEventKind,
} from "@/lib/platform";
import { Panel, SectionTitle, Pill, AddressChip, TxLink } from "./ui";

const KIND_META: Record<
  ModelEventKind,
  { label: string; icon: React.ComponentType<{ size?: number; className?: string }>; tone: "brand" | "success" | "info" | "warn" | "neutral" }
> = {
  mint: { label: "Minted", icon: Sparkles, tone: "brand" },
  version: { label: "Version", icon: GitCommit, tone: "info" },
  tagged: { label: "Tagged", icon: Tag, tone: "neutral" },
  transfer: { label: "Transfer", icon: ArrowRightLeft, tone: "warn" },
  listed: { label: "Listed", icon: DollarSign, tone: "success" },
  collaborators: { label: "Collaborators", icon: Users, tone: "info" },
  subscribed: { label: "Subscribed", icon: Crown, tone: "brand" },
  inference_requested: { label: "Inference", icon: Zap, tone: "info" },
  inference_settled: { label: "Settled", icon: Check, tone: "success" },
  distributed: { label: "Distributed", icon: Coins, tone: "success" },
};

const ALL_KINDS = Object.keys(KIND_META) as ModelEventKind[];

function summarizeEvent(e: ModelEvent): string {
  const a = e.args || {};
  switch (e.kind) {
    case "mint":
      return "Minted on ModelNFT";
    case "version":
      return `v${a.version ?? "?"}${a.changelog ? ` — ${String(a.changelog).slice(0, 60)}` : ""}`;
    case "tagged":
      return `tag ${a.tag ?? ""}`;
    case "transfer":
      return `${shortAddr(a.from)} → ${shortAddr(a.to)}`;
    case "listed":
      return "listed on Marketplace";
    case "collaborators":
      return `${Array.isArray(a.payees) ? a.payees.length : 0} payees`;
    case "subscribed":
      return `${a.daysCount ?? "?"}d for ${fmtEth(a.price)}Ξ`;
    case "inference_requested":
      return `maxTokens=${a.maxTokens ?? "?"} escrow=${fmtEth(a.escrow)}Ξ`;
    case "inference_settled":
      return `${a.inputTokens ?? 0}→${a.outputTokens ?? 0} tok · ${fmtEth(a.charged)}Ξ`;
    case "distributed":
      return `paid ${fmtEth(a.amount)}Ξ to ${shortAddr(a.payee)}`;
    default:
      return e.event;
  }
}

function fmtEth(v: unknown): string {
  if (v === null || v === undefined) return "0";
  try {
    const n = typeof v === "string" ? Number(v) : (v as number);
    if (!Number.isFinite(n)) return "0";
    // values come as wei strings/numbers in some cases
    const asNum = n > 1e14 ? n / 1e18 : n;
    return asNum.toFixed(6).replace(/0+$/, "").replace(/\.$/, "");
  } catch {
    return String(v);
  }
}
function shortAddr(a: unknown): string {
  if (!a || typeof a !== "string") return "?";
  return `${a.slice(0, 6)}…${a.slice(-4)}`;
}

export function ModelTimeline({ tokenId }: { tokenId: string }) {
  const { data, loading, error } = useModelEvents(tokenId, 10_000);
  const [active, setActive] = useState<ModelEventKind | "all">("all");

  const events = data?.events ?? [];

  const counts = useMemo(() => {
    const m: Record<string, number> = {};
    for (const e of events) m[e.kind] = (m[e.kind] ?? 0) + 1;
    return m;
  }, [events]);

  const filtered = useMemo(() => {
    if (active === "all") return events;
    return events.filter((e) => e.kind === active);
  }, [events, active]);

  return (
    <Panel>
      <SectionTitle
        title="On-chain timeline"
        hint={
          data
            ? `${data.count} events · blocks ${data.fromBlock.toLocaleString()}–${data.toBlock.toLocaleString()}`
            : loading
            ? "Scanning Sepolia logs…"
            : error
            ? "Failed to load events"
            : "—"
        }
        right={
          <Pill tone="success">
            <span className="mr-1 inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
            live
          </Pill>
        }
      />

      <div className="mb-4 flex flex-wrap gap-1.5">
        <FilterChip
          label={`all (${events.length})`}
          active={active === "all"}
          onClick={() => setActive("all")}
        />
        {ALL_KINDS.filter((k) => (counts[k] ?? 0) > 0).map((k) => (
          <FilterChip
            key={k}
            label={`${KIND_META[k].label} (${counts[k]})`}
            active={active === k}
            onClick={() => setActive(k)}
          />
        ))}
      </div>

      {loading && events.length === 0 ? (
        <div className="flex items-center justify-center py-8 text-xs text-white/55">
          <Loader2 size={12} className="mr-2 animate-spin" /> awaiting first on-chain event…
        </div>
      ) : filtered.length === 0 ? (
        <div className="flex items-center justify-center gap-2 py-8 text-xs text-white/50">
          <Activity size={12} /> No events for this filter.
        </div>
      ) : (
        <ol className="relative space-y-2">
          {filtered.map((e) => {
            const meta = KIND_META[e.kind] ?? KIND_META.mint;
            const Icon = meta.icon;
            return (
              <li
                key={`${e.tx}-${e.logIndex}`}
                className="flex items-start gap-3 rounded-lg border border-white/[0.04] bg-white/[0.02] px-3 py-2.5 text-xs"
              >
                <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-white/10 bg-black/40">
                  <Icon size={13} className="text-fuchsia-300" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Pill tone={meta.tone}>{meta.label}</Pill>
                    {e.actor ? (
                      <AddressChip address={e.actor} chars={4} />
                    ) : null}
                    <span className="truncate text-white/70">
                      {summarizeEvent(e)}
                    </span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-3 text-[10px] text-white/40">
                    <span className="font-mono">blk {e.block.toLocaleString()}</span>
                    <span>•</span>
                    <span>{formatRelative(e.timestamp * 1000)}</span>
                    <span>•</span>
                    <TxLink hash={e.tx} />
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </Panel>
  );
}

function FilterChip({
  label,
  active,
  onClick,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className={`rounded-full border px-2.5 py-0.5 text-[10px] font-medium uppercase tracking-wider transition ${
        active
          ? "border-fuchsia-500/40 bg-fuchsia-500/15 text-fuchsia-100"
          : "border-white/10 bg-white/[0.03] text-white/55 hover:text-white"
      }`}
    >
      {label}
    </button>
  );
}

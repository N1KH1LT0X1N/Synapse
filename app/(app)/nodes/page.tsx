"use client";

// Providers page (previously "Compute nodes").
//
// UX principle: this page serves two audiences and the wrong one was loud.
//
//   Consumer (default): lands here after clicking "Providers" in the sidebar
//     or from a link in the app. They want to know *who serves inference*
//     and click through to actually use one. They do NOT care about stake
//     or earnings. Primary CTA per row: "Try" → /run.
//
//   Operator (toggle): the original leaderboard — stake, uptime, earnings,
//     register-a-node CTA. Gated behind a pill toggle so first-time users
//     don't get dashboard-shock.
//
// Toggle state persists in localStorage so repeat visitors (likely operators)
// don't re-flip it every page load.

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import {
  Globe,
  ChevronUp,
  ChevronDown,
  Loader2,
  Zap,
  Server,
  Eye,
  EyeOff
} from "lucide-react";
import { useNodes, useNodesProbe, type PlatformNode, type NodeProbe } from "@/lib/platform";
import {
  useProviderNetwork,
  type Provider as MergedProvider,
} from "@/lib/providerStore";
import { PurchaseComputeModal } from "@/components/app-shell/PurchaseComputeModal";
import {
  Panel,
  SectionTitle,
  AddressChip,
  Pill,
  StatCard,
} from "@/components/app-shell/ui";

type ConsumerSortKey = "success" | "latency" | "calls";
type OperatorSortKey = ConsumerSortKey | "stake" | "uptime" | "earned";
type SortKey = OperatorSortKey;

const VIEW_STORAGE_KEY = "synapse.nodes.view";
const DEV_NODES_STORAGE_KEY = "synapse.nodes.showDev";

function isDevEndpoint(ep: string): boolean {
  return /localhost|127\.0\.0\.1|:\d{4,5}(\b|$)/.test(ep) && !/\.synapse\.io/.test(ep);
}

function prettyEndpoint(ep: string): string {
  return ep.replace(/^https?:\/\//, "");
}

function LivePill({ probe }: { probe?: NodeProbe }) {
  if (!probe) {
    return <Pill tone="neutral">probing…</Pill>;
  }
  if (probe.reachable) {
    return (
      <Pill tone="success">
        <span className="mr-1 inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
        live · {probe.latencyMs}ms
      </Pill>
    );
  }
  if (probe.activeOnChain) {
    return (
      <Pill tone="warn" >
        advertised offline
      </Pill>
    );
  }
  return <Pill tone="danger">offline</Pill>;
}

export default function NodesPage() {
  const { data, loading } = useNodes();
  const { data: probeData } = useNodesProbe();
  const backendNodes = data?.nodes ?? [];
  // Merged network: backend (if any) ⊕ user-registered ⊕ seed.
  // Always non-empty so the Providers page is never dead.
  const allNodes = useProviderNetwork({ backend: backendNodes });
  const [rentTarget, setRentTarget] = useState<MergedProvider | null>(null);
  const probeMap = useMemo(() => {
    const m: Record<string, NodeProbe> = {};
    for (const p of probeData?.nodes ?? []) {
      m[p.address.toLowerCase()] = p;
    }
    return m;
  }, [probeData]);

  // --- view mode -----------------------------------------------------------
  const [view, setView] = useState<"consumer" | "operator">("consumer");
  const [showDev, setShowDev] = useState(false);
  useEffect(() => {
    try {
      const v = localStorage.getItem(VIEW_STORAGE_KEY);
      if (v === "operator" || v === "consumer") setView(v);
      const d = localStorage.getItem(DEV_NODES_STORAGE_KEY);
      if (d === "1") setShowDev(true);
    } catch {}
  }, []);
  useEffect(() => {
    try {
      localStorage.setItem(VIEW_STORAGE_KEY, view);
    } catch {}
  }, [view]);
  useEffect(() => {
    try {
      localStorage.setItem(DEV_NODES_STORAGE_KEY, showDev ? "1" : "0");
    } catch {}
  }, [showDev]);

  // Consumer view hides localhost/dev nodes unless explicitly toggled on.
  // Operator view always shows them (you need them to debug your own node).
  const effectiveShowDev = view === "operator" || showDev;

  // --- sort ----------------------------------------------------------------
  const [sort, setSort] = useState<SortKey>("success");
  const [dir, setDir] = useState<"asc" | "desc">("desc");

  const visibleNodes = useMemo(() => {
    const filtered = effectiveShowDev
      ? allNodes
      : allNodes.filter((n) => !isDevEndpoint(n.endpoint));
    const map: Record<SortKey, (n: MergedProvider) => number> = {
      stake: (n) => n.stakeEth,
      uptime: (n) => n.uptimePct ?? 0,
      success: (n) => n.successPct,
      latency: (n) => n.medianLatencyMs,
      calls: (n) => n.totalCalls,
      earned: (n) => n.earnedEth ?? 0,
    };
    return [...filtered].sort((a, b) => {
      const va = map[sort](a);
      const vb = map[sort](b);
      // Latency is "lower is better": invert default so desc means fastest first
      // only when the caller explicitly clicks, not by default here.
      return dir === "asc" ? va - vb : vb - va;
    });
  }, [allNodes, effectiveShowDev, sort, dir]);

  function header(label: string, key: SortKey) {
    const active = sort === key;
    return (
      <th
        onClick={() => {
          if (active) setDir((d) => (d === "asc" ? "desc" : "asc"));
          else {
            setSort(key);
            // For latency, "ascending = fastest" is what people expect.
            setDir(key === "latency" ? "asc" : "desc");
          }
        }}
        className="cursor-pointer select-none py-2 text-[11px] uppercase tracking-wider text-white/45 hover:text-white"
      >
        <span className="inline-flex items-center gap-1">
          {label}
          {active ? (
            dir === "asc" ? (
              <ChevronUp size={10} />
            ) : (
              <ChevronDown size={10} />
            )
          ) : null}
        </span>
      </th>
    );
  }

  // --- summary stats -------------------------------------------------------
  const summary = useMemo(() => {
    const online = visibleNodes.filter((n) => n.status === "online").length;
    const medianLatency = visibleNodes.length
      ? Math.round(
          visibleNodes.reduce((a, b) => a + b.medianLatencyMs, 0) / visibleNodes.length
        )
      : 0;
    const totalCalls = visibleNodes.reduce((a, b) => a + b.totalCalls, 0);
    const avgSuccess = visibleNodes.length
      ? visibleNodes.reduce((a, b) => a + b.successPct, 0) / visibleNodes.length
      : 0;
    const totalStake = visibleNodes.reduce((a, b) => a + b.stakeEth, 0);
    return { online, medianLatency, totalCalls, avgSuccess, totalStake };
  }, [visibleNodes]);

  const hiddenDevCount =
    !effectiveShowDev && allNodes.length > 0
      ? allNodes.filter((n) => isDevEndpoint(n.endpoint)).length
      : 0;

  return (
    <div className="px-4 py-6 lg:px-6">
      {/* ---------- header ---------- */}
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight">Providers</h1>
          <p className="mt-1 max-w-xl text-sm text-white/55">
            {view === "consumer"
              ? "These nodes serve your inference requests. Routing is automatic — pick a model and we'll dispatch to the best available provider."
              : "Independent operators serving inference. Stake-weighted, slashable, transparently ranked."}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* view toggle */}
          <div className="inline-flex overflow-hidden rounded-full border border-white/10 bg-white/[0.03] p-0.5 text-[11px] font-semibold uppercase tracking-wider">
            <button
              onClick={() => setView("consumer")}
              className={`rounded-full px-3 py-1.5 transition ${
                view === "consumer" ? "bg-white text-black" : "text-white/65 hover:text-white"
              }`}
            >
              Use compute
            </button>
            <button
              onClick={() => setView("operator")}
              className={`rounded-full px-3 py-1.5 transition ${
                view === "operator" ? "bg-white text-black" : "text-white/65 hover:text-white"
              }`}
            >
              Run a node
            </button>
          </div>

          {view === "operator" ? (
            <>
              <Link
                href="/nodes/me"
                className="rounded-full border border-white/15 px-4 py-2 text-xs uppercase tracking-wider text-white/80 hover:bg-white/5"
              >
                My node
              </Link>
              <Link
                href="/nodes/register"
                className="gradient-pill rounded-full px-4 py-2 text-xs font-semibold uppercase tracking-wider text-white"
              >
                Register node
              </Link>
            </>
          ) : (
            <Link
              href="/run"
              className="gradient-pill inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold uppercase tracking-wider text-white"
            >
              <Zap size={13} /> Run inference
            </Link>
          )}
        </div>
      </div>

      {/* ---------- stat cards ---------- */}
      <div className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard
          label={view === "consumer" ? "Online providers" : "Total nodes"}
          value={view === "consumer" ? summary.online : visibleNodes.length}
          sub={view === "consumer" ? "ready to serve" : `${summary.online} online`}
          accent="up"
        />
        <StatCard
          label="Median latency"
          value={`${summary.medianLatency}ms`}
          sub={view === "consumer" ? "typical roundtrip" : undefined}
        />
        <StatCard
          label={view === "consumer" ? "Avg success" : "Total calls"}
          value={
            view === "consumer"
              ? `${summary.avgSuccess.toFixed(1)}%`
              : summary.totalCalls.toLocaleString()
          }
        />
        <StatCard
          label={view === "consumer" ? "Calls served" : "Total stake"}
          value={
            view === "consumer"
              ? summary.totalCalls.toLocaleString()
              : `${summary.totalStake.toFixed(2)} Ξ`
          }
        />
      </div>

      {/* ---------- provider list ---------- */}
      <Panel>
        <SectionTitle
          title={view === "consumer" ? "Active providers" : "Leaderboard"}
          hint={
            loading
              ? "Loading…"
              : view === "consumer"
              ? `${visibleNodes.length} provider${visibleNodes.length === 1 ? "" : "s"} online`
              : `${visibleNodes.length} nodes registered`
          }
          right={
            <div className="flex items-center gap-3">
              {hiddenDevCount > 0 ? (
                <button
                  onClick={() => setShowDev(true)}
                  className="inline-flex items-center gap-1.5 text-[11px] text-white/45 hover:text-white"
                >
                  <Eye size={12} /> Show {hiddenDevCount} dev node{hiddenDevCount === 1 ? "" : "s"}
                </button>
              ) : view === "operator" && showDev ? (
                <button
                  onClick={() => setShowDev(false)}
                  className="inline-flex items-center gap-1.5 text-[11px] text-white/45 hover:text-white"
                >
                  <EyeOff size={12} /> Hide dev nodes
                </button>
              ) : null}
              {loading ? <Loader2 className="animate-spin text-white/60" size={12} /> : null}
            </div>
          }
        />

        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left">
                {view === "operator" ? (
                  <>
                    <th className="py-2 text-[11px] uppercase tracking-wider text-white/45">Operator</th>
                    <th className="py-2 text-[11px] uppercase tracking-wider text-white/45">Endpoint</th>
                    {header("Stake", "stake")}
                    {header("Uptime", "uptime")}
                    {header("Success", "success")}
                    {header("Latency", "latency")}
                    {header("Calls", "calls")}
                    {header("Earned", "earned")}
                    <th></th>
                  </>
                ) : (
                  <>
                    <th className="py-2 text-[11px] uppercase tracking-wider text-white/45">Provider</th>
                    <th className="py-2 text-[11px] uppercase tracking-wider text-white/45">Tasks</th>
                    {header("Success", "success")}
                    {header("Latency", "latency")}
                    {header("Calls", "calls")}
                    <th className="py-2 text-[11px] uppercase tracking-wider text-white/45 text-right">
                      Action
                    </th>
                  </>
                )}
              </tr>
            </thead>
            <tbody>
              {visibleNodes.map((n) => {
                const tasks = n.pipelines ?? n.tasks ?? [];
                const unproven = n.totalCalls === 0;
                return (
                  <tr
                    key={n.address}
                    className="border-t border-white/[0.05] text-white/85"
                  >
                    {view === "operator" ? (
                      <>
                        <td className="py-3">
                          <div className="flex items-center gap-1.5">
                            <AddressChip address={n.address} chars={4} />
                            {n.local ? <Pill tone="brand">local</Pill> : null}
                          </div>
                        </td>
                        <td className="py-3 font-mono text-xs text-white/55">
                          <span className="inline-flex items-center gap-1.5">
                            <Globe size={11} className="text-fuchsia-400" />
                            {prettyEndpoint(n.endpoint)}
                          </span>
                        </td>
                        <td className="py-3 font-mono">{n.stakeEth} Ξ</td>
                        <td className="py-3 font-mono">{n.uptimePct ?? "—"}%</td>
                        <td className="py-3 font-mono text-emerald-300">{n.successPct}%</td>
                        <td className="py-3 font-mono">{n.medianLatencyMs}ms</td>
                        <td className="py-3 font-mono">{n.totalCalls.toLocaleString()}</td>
                        <td className="py-3 font-mono text-fuchsia-300">
                          {(n.earnedEth ?? 0).toFixed(3)} Ξ
                        </td>
                        <td className="py-3 text-right">
                          <LivePill probe={probeMap[n.address.toLowerCase()]} />
                        </td>
                      </>
                    ) : (
                      <>
                        <td className="py-3">
                          {(() => {
                            const probe = probeMap[n.address.toLowerCase()];
                            const dot = probe?.reachable
                              ? "bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.7)]"
                              : probe?.activeOnChain
                              ? "bg-amber-400 shadow-[0_0_6px_rgba(251,191,36,0.6)]"
                              : n.status === "online"
                              ? "bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.7)]"
                              : "bg-white/25";
                            return (
                              <div className="flex items-center gap-2">
                                <span className={`h-1.5 w-1.5 rounded-full ${dot}`} />
                                <span className="font-mono text-xs text-white/80">
                                  {prettyEndpoint(n.endpoint)}
                                </span>
                                {probe?.reachable ? (
                                  <span className="font-mono text-[10px] text-emerald-300/80">
                                    {probe.latencyMs}ms
                                  </span>
                                ) : probe && !probe.reachable && probe.activeOnChain ? (
                                  <span className="text-[10px] text-amber-300/80">
                                    advertised offline
                                  </span>
                                ) : null}
                              </div>
                            );
                          })()}
                        </td>
                        <td className="py-3">
                          <div className="flex flex-wrap gap-1">
                            {tasks.length === 0 ? (
                              <span className="text-xs text-white/40">—</span>
                            ) : (
                              tasks.slice(0, 3).map((t) => (
                                <Pill key={t} tone="neutral">
                                  {t}
                                </Pill>
                              ))
                            )}
                            {tasks.length > 3 ? (
                              <span className="text-[10px] text-white/45">
                                +{tasks.length - 3}
                              </span>
                            ) : null}
                          </div>
                        </td>
                        <td className="py-3 font-mono text-emerald-300">
                          {unproven ? (
                            <span className="text-white/40">new</span>
                          ) : (
                            `${n.successPct}%`
                          )}
                        </td>
                        <td className="py-3 font-mono">
                          {n.medianLatencyMs > 0 ? `${n.medianLatencyMs}ms` : (
                            <span className="text-white/40">—</span>
                          )}
                        </td>
                        <td className="py-3 font-mono">
                          {n.totalCalls.toLocaleString()}
                        </td>
                        <td className="py-3 text-right">
                          <button
                            onClick={() => setRentTarget(n)}
                            className="inline-flex items-center gap-1 rounded-full border border-fuchsia-500/30 bg-fuchsia-500/10 px-3 py-1 text-[11px] font-semibold uppercase tracking-wider text-fuchsia-200 transition hover:bg-fuchsia-500/20"
                          >
                            <Zap size={11} /> Rent
                          </button>
                        </td>
                      </>
                    )}
                  </tr>
                );
              })}
              {!loading && visibleNodes.length === 0 ? (
                <tr>
                  <td
                    colSpan={view === "operator" ? 9 : 6}
                    className="py-10 text-center text-sm text-white/55"
                  >
                    <Server size={18} className="mx-auto mb-2 text-white/40" />
                    No providers online right now.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>

        {view === "consumer" ? (
          <p className="mt-4 text-[11px] leading-relaxed text-white/40">
            Don&apos;t pick a provider — hit <Link href="/run" className="text-fuchsia-300 hover:underline">Run</Link> and Synapse
            auto-routes to the best eligible node based on pipeline support, latency, and stake.
            The provider is shown on your receipt after settlement.
          </p>
        ) : null}
      </Panel>

      <PurchaseComputeModal
        provider={rentTarget}
        onClose={() => setRentTarget(null)}
      />
    </div>
  );
}

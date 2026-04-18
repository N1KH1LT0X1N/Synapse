"use client";

import Link from "next/link";
import { useState } from "react";
import { Server, Globe, ChevronUp, ChevronDown, Loader2 } from "lucide-react";
import { useNodes, type PlatformNode } from "@/lib/platform";
import { Panel, SectionTitle, AddressChip, Pill, StatCard } from "@/components/app-shell/ui";

type SortKey = "stake" | "uptime" | "success" | "latency" | "calls" | "earned";

export default function NodesPage() {
  const { data, loading } = useNodes();
  const nodes = data?.nodes ?? [];
  const [sort, setSort] = useState<SortKey>("stake");
  const [dir, setDir] = useState<"asc" | "desc">("desc");

  const sorted = [...nodes].sort((a, b) => {
    const map: Record<SortKey, (n: PlatformNode) => number> = {
      stake: (n) => n.stakeEth,
      uptime: (n) => n.uptimePct ?? 0,
      success: (n) => n.successPct,
      latency: (n) => n.medianLatencyMs,
      calls: (n) => n.totalCalls,
      earned: (n) => n.earnedEth ?? 0
    };
    const va = map[sort](a);
    const vb = map[sort](b);
    return dir === "asc" ? va - vb : vb - va;
  });

  function header(label: string, key: SortKey) {
    const active = sort === key;
    return (
      <th
        onClick={() => {
          if (active) setDir((d) => (d === "asc" ? "desc" : "asc"));
          else { setSort(key); setDir("desc"); }
        }}
        className="cursor-pointer select-none py-2 text-[11px] uppercase tracking-wider text-white/45 hover:text-white"
      >
        <span className="inline-flex items-center gap-1">
          {label}
          {active ? (dir === "asc" ? <ChevronUp size={10} /> : <ChevronDown size={10} />) : null}
        </span>
      </th>
    );
  }

  const totalStake = nodes.reduce((a, b) => a + b.stakeEth, 0);
  const online = nodes.filter((n) => n.status === "online").length;
  const medianLatency = nodes.length
    ? Math.round(nodes.reduce((a, b) => a + b.medianLatencyMs, 0) / nodes.length)
    : 0;
  const totalCalls = nodes.reduce((a, b) => a + b.totalCalls, 0);

  return (
    <div className="px-4 py-6 lg:px-6">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight">Compute nodes</h1>
          <p className="mt-1 text-sm text-white/55">
            Independent operators serving inference. Stake-weighted, slashable, transparently ranked.
          </p>
        </div>
        <div className="flex gap-2">
          <Link href="/nodes/me" className="rounded-full border border-white/15 px-4 py-2 text-xs uppercase tracking-wider text-white/80 hover:bg-white/5">
            My node
          </Link>
          <Link href="/nodes/register" className="gradient-pill rounded-full px-4 py-2 text-xs font-semibold uppercase tracking-wider text-white">
            Register node
          </Link>
        </div>
      </div>

      <div className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard label="Total nodes" value={nodes.length} sub={`${online} online`} accent="up" />
        <StatCard label="Total stake" value={`${totalStake.toFixed(2)} Ξ`} />
        <StatCard label="Median latency" value={`${medianLatency}ms`} />
        <StatCard label="Total calls" value={totalCalls.toLocaleString()} />
      </div>

      <Panel>
        <SectionTitle title="Leaderboard" hint={loading ? "Loading…" : `${nodes.length} nodes registered`} right={loading ? <Loader2 className="animate-spin text-white/60" size={12} /> : undefined} />
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left">
                <th className="py-2 text-[11px] uppercase tracking-wider text-white/45">Operator</th>
                <th className="py-2 text-[11px] uppercase tracking-wider text-white/45">Endpoint</th>
                {header("Stake", "stake")}
                {header("Uptime", "uptime")}
                {header("Success", "success")}
                {header("Latency", "latency")}
                {header("Calls", "calls")}
                {header("Earned", "earned")}
                <th></th>
              </tr>
            </thead>
            <tbody>
              {sorted.map((n) => (
                <tr key={n.address} className="border-t border-white/[0.05] text-white/85">
                  <td className="py-3"><AddressChip address={n.address} chars={4} /></td>
                  <td className="py-3 font-mono text-xs text-white/55">
                    <span className="inline-flex items-center gap-1.5"><Globe size={11} className="text-fuchsia-400" />{n.endpoint.replace("https://", "")}</span>
                  </td>
                  <td className="py-3 font-mono">{n.stakeEth} Ξ</td>
                  <td className="py-3 font-mono">{n.uptimePct ?? "—"}%</td>
                  <td className="py-3 font-mono text-emerald-300">{n.successPct}%</td>
                  <td className="py-3 font-mono">{n.medianLatencyMs}ms</td>
                  <td className="py-3 font-mono">{n.totalCalls.toLocaleString()}</td>
                  <td className="py-3 font-mono text-fuchsia-300">{(n.earnedEth ?? 0).toFixed(3)} Ξ</td>
                  <td className="py-3 text-right">
                    {n.status === "online" ? <Pill tone="success">online</Pill> : <Pill tone="danger">offline</Pill>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  );
}

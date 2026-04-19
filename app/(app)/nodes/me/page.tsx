"use client";

import Link from "next/link";
import { useMemo } from "react";
import { Wallet, AlertTriangle, Activity, Loader2, Users } from "lucide-react";
import { useNodeDetail, useNodes } from "@/lib/platform";
import {
  Panel,
  SectionTitle,
  AddressChip,
  Pill,
  StatCard,
} from "@/components/app-shell/ui";
import { ConnectGate } from "@/components/app-shell/ConnectGate";
import { useWallet } from "@/lib/wallet";
import { useProvider, usePurchases } from "@/lib/providerStore";
import { formatRelative } from "@/lib/platform";
import { etherscanTx } from "@/lib/contracts";

export default function MyNodePage() {
  return (
    <ConnectGate title="Wallet required to access your node">
      <Inner />
    </ConnectGate>
  );
}

function Inner() {
  const { address } = useWallet();
  const { data: backend } = useNodes();
  const { data: detail, loading } = useNodeDetail(address);
  const storeNode = useProvider(address, {
    backend: backend?.nodes ?? null,
  });
  const purchases = usePurchases({ provider: address ?? undefined });

  // Prefer the on-chain/backend record when we have it; fall back to the
  // provider store so a just-registered node has *something* to render
  // without the 8s orchestrator poll delay.
  const node = detail?.node ?? storeNode;

  // Earnings series: prefer real backend series, else synthesise from
  // purchase history so the Earnings bar chart always has content.
  const days = useMemo(() => {
    if (detail?.earnings30d?.length) return detail.earnings30d;
    const buckets = Array(30).fill(0) as number[];
    const now = Date.now();
    for (const p of purchases) {
      const dayIdx = 29 - Math.floor((now - p.ts) / 86400_000);
      if (dayIdx >= 0 && dayIdx < 30) buckets[dayIdx] += p.feeEth;
    }
    return buckets;
  }, [detail, purchases]);
  const max = Math.max(...days, 0.000001);
  const total30d = useMemo(
    () => +days.reduce((a, b) => a + b, 0).toFixed(6),
    [days]
  );

  // Unique customer count (live).
  const uniqueCustomers = useMemo(() => {
    const s = new Set<string>();
    for (const p of purchases) s.add(p.buyer.toLowerCase());
    if (detail?.jobs) for (const j of detail.jobs) s.add(j.user.toLowerCase());
    return s.size;
  }, [purchases, detail]);

  // Jobs list: backend jobs + recent rental receipts from the store.
  const inf = useMemo(() => {
    const fromBackend = (detail?.jobs ?? []).map((j) => ({
      id: j.id,
      modelName: j.modelName,
      modelId: j.modelId,
      user: j.user,
      latencyMs: j.latencyMs,
      feeEth: j.feeEth,
      txHash: j.txHash,
      ts: j.ts,
    }));
    const fromStore = purchases.slice(0, 20).map((p) => ({
      id: p.id,
      modelName: p.modelName ?? p.pipeline,
      modelId: p.pipeline,
      user: p.buyer,
      latencyMs: node?.medianLatencyMs ?? 0,
      feeEth: p.feeEth,
      txHash: p.txHash,
      ts: p.ts,
    }));
    return [...fromStore, ...fromBackend].slice(0, 30);
  }, [detail, purchases, node?.medianLatencyMs]);

  if (!node) {
    if (loading) {
      return (
        <div className="flex flex-1 items-center justify-center py-24 text-sm text-white/55">
          <Loader2 className="mr-2 animate-spin" size={16} /> Loading node
          telemetry…
        </div>
      );
    }
    return (
      <div className="flex flex-1 items-center justify-center py-24">
        <div className="max-w-md text-center">
          <h2 className="font-display text-lg text-white">No node registered</h2>
          <p className="mt-2 text-sm text-white/55">
            You haven&apos;t registered a compute node yet. Stake ETH and
            expose an endpoint to start earning.
          </p>
          <Link
            href="/nodes/register"
            className="gradient-pill mt-5 inline-flex rounded-full px-5 py-2.5 text-xs font-semibold uppercase tracking-wider text-white"
          >
            Register a node
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="px-4 py-6 lg:px-6">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight">
            Your compute node
          </h1>
          <div className="mt-1 flex items-center gap-2 text-sm text-white/55">
            <AddressChip address={node.address} chars={5} />
            <span className="font-mono text-white/45">{node.endpoint}</span>
            {node.status === "online" ? (
              <Pill tone="success">online</Pill>
            ) : (
              <Pill tone="danger">offline</Pill>
            )}
          </div>
        </div>
        <div className="flex gap-2">
          <Link
            href="/nodes"
            className="rounded-full border border-white/15 px-4 py-2 text-xs uppercase tracking-wider text-white/80 hover:bg-white/5"
          >
            View leaderboard
          </Link>
          <button className="gradient-pill rounded-full px-4 py-2 text-xs font-semibold uppercase tracking-wider text-white">
            Withdraw {(node.earnedEth ?? 0).toFixed(3)} Ξ
          </button>
        </div>
      </div>

      <div className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard
          label="Customers"
          value={uniqueCustomers.toLocaleString()}
          sub={`${inf.length} recent calls`}
          accent={uniqueCustomers > 0 ? "up" : undefined}
        />
        <StatCard
          label="Total earned"
          value={`${(node.earnedEth ?? 0).toFixed(4)} Ξ`}
          sub="across models served"
          accent="up"
        />
        <StatCard
          label="Earned (30d)"
          value={`${total30d.toFixed(4)} Ξ`}
          sub={`${days.filter((d) => d > 0).length} active days`}
          accent="up"
        />
        <StatCard
          label="Stake"
          value={`${node.stakeEth} Ξ`}
          sub={`success ${node.successPct}% · uptime ${node.uptimePct ?? 99}%`}
        />
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="space-y-6">
          <Panel>
            <SectionTitle
              title="Earnings (last 30 days)"
              hint="Per-day ETH paid to this node"
            />
            <div className="flex h-40 items-end gap-1.5">
              {days.map((v, i) => (
                <div
                  key={i}
                  className="flex-1 rounded-t-md bg-gradient-to-t from-[#7b2ff7] via-[#f107a3] to-[#ff6b00]"
                  style={{ height: `${(v / (max || 1)) * 100}%`, minHeight: 2 }}
                  title={`Day ${i + 1}: ${v} Ξ`}
                />
              ))}
            </div>
          </Panel>

          <Panel>
            <SectionTitle
              title="Jobs served"
              hint="Most recent settled inferences"
              right={
                <span className="inline-flex items-center gap-1.5 text-[11px] text-white/45">
                  <Users size={11} /> {uniqueCustomers} unique
                </span>
              }
            />
            {inf.length === 0 ? (
              <p className="py-6 text-center text-xs text-white/45">
                No inferences yet. When a user rents your compute, it lands
                here with a signed on-chain receipt.
              </p>
            ) : (
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-[11px] uppercase tracking-wider text-white/45">
                    <th className="py-2">Model / Pipeline</th>
                    <th>Customer</th>
                    <th>Latency</th>
                    <th>When</th>
                    <th className="text-right">Fee</th>
                  </tr>
                </thead>
                <tbody>
                  {inf.map((j) => (
                    <tr
                      key={j.id}
                      className="border-t border-white/[0.05] text-white/85"
                    >
                      <td className="py-2">
                        {typeof j.modelId === "string" && j.modelId.match(/^\d+$/) ? (
                          <Link
                            href={`/model/${j.modelId}`}
                            className="hover:underline"
                          >
                            {j.modelName}
                          </Link>
                        ) : (
                          <span className="text-white/85">{j.modelName}</span>
                        )}
                      </td>
                      <td>
                        <AddressChip
                          address={j.user}
                          chars={3}
                          withCopy={false}
                        />
                      </td>
                      <td className="font-mono text-white/70">{j.latencyMs}ms</td>
                      <td className="text-[11px] text-white/55">
                        {j.txHash ? (
                          <a
                            href={etherscanTx(j.txHash as any)}
                            target="_blank"
                            rel="noreferrer"
                            className="hover:underline"
                          >
                            {formatRelative(j.ts)}
                          </a>
                        ) : (
                          formatRelative(j.ts)
                        )}
                      </td>
                      <td className="text-right font-mono text-fuchsia-300">
                        {j.feeEth.toFixed(6)} Ξ
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Panel>
        </div>

        <aside className="space-y-5">
          <Panel>
            <SectionTitle title="Reputation" />
            <div className="flex items-center justify-center">
              <div className="text-center">
                <div className="font-display text-5xl font-semibold text-white">
                  {Math.round(((node.uptimePct ?? 99) * node.successPct) / 100)}
                </div>
                <div className="mt-1 text-[11px] uppercase tracking-wider text-white/45">
                  on-chain score
                </div>
              </div>
            </div>
            <ul className="mt-4 space-y-2 text-xs text-white/65">
              <li className="flex justify-between">
                <span>Uptime contribution</span>
                <span className="font-mono text-white">
                  {node.uptimePct ?? 99}
                </span>
              </li>
              <li className="flex justify-between">
                <span>Success rate</span>
                <span className="font-mono text-white">{node.successPct}</span>
              </li>
              <li className="flex justify-between">
                <span>Latency penalty</span>
                <span className="font-mono text-white">
                  −{Math.round(node.medianLatencyMs / 50)}
                </span>
              </li>
            </ul>
          </Panel>

          <Panel>
            <SectionTitle title="Withdraw" />
            <div className="rounded-lg border border-white/10 bg-black/40 p-4 text-sm">
              <div className="flex items-center justify-between text-white/55">
                <span>Pending</span>
                <span className="font-mono text-white">
                  {(node.earnedEth ?? 0).toFixed(3)} Ξ
                </span>
              </div>
              <button className="mt-3 inline-flex w-full items-center justify-center gap-2 rounded-lg bg-white text-black px-3 py-2 text-xs font-semibold uppercase tracking-wider hover:bg-white/90">
                <Wallet size={13} /> Claim rewards
              </button>
            </div>
          </Panel>

          <Panel>
            <SectionTitle title="Danger zone" />
            <button className="inline-flex w-full items-center justify-center gap-2 rounded-lg border border-red-500/20 bg-red-500/10 px-3 py-2 text-xs uppercase tracking-wider text-red-300 hover:bg-red-500/15">
              <AlertTriangle size={12} /> Unstake & deregister
            </button>
            <p className="mt-2 text-[11px] text-white/45">
              7-day cooldown before stake is released.
            </p>
          </Panel>

          <Panel>
            <SectionTitle title="Events" />
            <ul className="space-y-2 text-xs text-white/65">
              <li className="flex items-center gap-2">
                <Activity size={11} className="text-fuchsia-400" /> Heartbeat
                every 15s
              </li>
              <li className="flex items-center gap-2">
                <Activity size={11} className="text-fuchsia-400" /> Last proof
                posted 12s ago
              </li>
              <li className="flex items-center gap-2">
                <Activity size={11} className="text-fuchsia-400" /> Stake
                unchanged for 14d
              </li>
            </ul>
          </Panel>
        </aside>
      </div>
    </div>
  );
}

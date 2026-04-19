"use client";

import Link from "next/link";
import { Wallet, AlertTriangle, Activity, Loader2 } from "lucide-react";
import { useNodeDetail } from "@/lib/platform";
import {
  Panel,
  SectionTitle,
  AddressChip,
  Pill,
  StatCard,
} from "@/components/app-shell/ui";
import { ConnectGate } from "@/components/app-shell/ConnectGate";
import { useWallet } from "@/lib/wallet";

export default function MyNodePage() {
  return (
    <ConnectGate title="Wallet required to access your node">
      <Inner />
    </ConnectGate>
  );
}

function Inner() {
  const { address } = useWallet();
  const { data, loading } = useNodeDetail(address);

  if (loading || !data) {
    return (
      <div className="flex flex-1 items-center justify-center py-24 text-sm text-white/55">
        <Loader2 className="mr-2 animate-spin" size={16} /> Loading node
        telemetry…
      </div>
    );
  }

  const node = data.node;
  const inf = data.jobs;
  const days = data.earnings30d;
  const max = Math.max(...days);
  const total30d = data.earnings30dTotal;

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
          label="Stake"
          value={`${node.stakeEth} Ξ`}
          sub="slashable bond"
        />
        <StatCard
          label="Uptime"
          value={`${node.uptimePct ?? 99}%`}
          sub="last 30d"
          accent={(node.uptimePct ?? 0) > 98 ? "up" : undefined}
        />
        <StatCard
          label="Success rate"
          value={`${node.successPct}%`}
          sub="signed proofs"
          accent="up"
        />
        <StatCard
          label="Earned (30d)"
          value={`${total30d} Ξ`}
          sub={`${days.filter((d) => d > 0).length} active days`}
          accent="up"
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
            />
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-[11px] uppercase tracking-wider text-white/45">
                  <th className="py-2">Model</th>
                  <th>User</th>
                  <th>Latency</th>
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
                      <Link
                        href={`/model/${j.modelId}`}
                        className="hover:underline"
                      >
                        {j.modelName}
                      </Link>
                    </td>
                    <td>
                      <AddressChip
                        address={j.user}
                        chars={3}
                        withCopy={false}
                      />
                    </td>
                    <td className="font-mono text-white/70">{j.latencyMs}ms</td>
                    <td className="text-right font-mono text-fuchsia-300">
                      {j.feeEth.toFixed(6)} Ξ
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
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

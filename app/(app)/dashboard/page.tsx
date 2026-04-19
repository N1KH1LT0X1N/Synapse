"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  TrendingUp,
  Wallet,
  Users,
  Layers,
  Loader2,
  AlertCircle,
  Check,
} from "lucide-react";
import {
  useDashboard,
  useLiveInferences,
  formatRelative,
} from "@/lib/platform";
import {
  Panel,
  SectionTitle,
  StatCard,
  AddressChip,
  Pill,
  TxLink,
} from "@/components/app-shell/ui";
import { ConnectGate } from "@/components/app-shell/ConnectGate";
import { BackendStatus } from "@/components/app-shell/BackendStatus";
import { SiwePanel } from "@/components/app-shell/SiwePanel";
import { useWallet } from "@/lib/wallet";
import {
  readPendingWithdrawals,
  writeMarketplaceWithdraw,
  waitReceipt,
  formatEther,
} from "@/lib/contracts";
import type { Address } from "viem";

export default function DashboardPage() {
  return (
    <ConnectGate title="Wallet required to view your dashboard">
      <Inner />
    </ConnectGate>
  );
}

// Real on-chain pending withdrawals + Marketplace.withdraw()
function WithdrawPanel() {
  const { address } = useWallet();
  const [pending, setPending] = useState<bigint>(0n);
  const [status, setStatus] = useState<{
    kind: "idle" | "signing" | "mining" | "done" | "error";
    tx?: string;
    msg?: string;
  }>({ kind: "idle" });

  async function refresh() {
    if (!address) return;
    try {
      const p = await readPendingWithdrawals(address as Address);
      setPending(p);
    } catch {}
  }

  useEffect(() => {
    refresh();
    const id = setInterval(refresh, 10_000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [address]);

  async function onWithdraw() {
    if (!address) return;
    setStatus({ kind: "signing", msg: "Confirm in wallet…" });
    try {
      const hash = await writeMarketplaceWithdraw(address as Address);
      setStatus({ kind: "mining", tx: hash, msg: "Mining withdrawal…" });
      await waitReceipt(hash);
      setStatus({ kind: "done", tx: hash, msg: "Withdrawn" });
      refresh();
    } catch (e: any) {
      setStatus({
        kind: "error",
        msg: e?.shortMessage || e?.message || "failed",
      });
    }
  }

  const pendingEth = parseFloat(formatEther(pending));
  const busy = status.kind === "signing" || status.kind === "mining";
  return (
    <Panel>
      <SectionTitle
        title="Withdrawals"
        hint="Marketplace revenue settlements (pull-payment)"
      />
      <div className="rounded-lg border border-white/10 bg-black/40 p-4 text-sm">
        <div className="flex items-center justify-between text-white/55">
          <span>Pending on-chain</span>
          <span className="font-mono text-white">
            {pendingEth.toFixed(6)} Ξ
          </span>
        </div>
        <button
          onClick={onWithdraw}
          disabled={pending === 0n || busy}
          className="mt-3 inline-flex w-full items-center justify-center gap-2 rounded-lg bg-white text-black px-3 py-2 text-xs font-semibold uppercase tracking-wider hover:bg-white/90 disabled:opacity-40"
        >
          {busy ? (
            <Loader2 size={12} className="animate-spin" />
          ) : (
            <Wallet size={13} />
          )}
          {busy ? "Mining…" : "Withdraw"}
        </button>
        {status.tx ? (
          <div className="mt-2 text-[11px] text-white/65">
            tx <TxLink hash={status.tx} />
          </div>
        ) : null}
        {status.kind === "done" ? (
          <div className="mt-1 flex items-center gap-1 text-[11px] text-emerald-300">
            <Check size={11} /> {status.msg}
          </div>
        ) : null}
        {status.kind === "error" ? (
          <div className="mt-1 flex items-start gap-1 text-[11px] text-red-300">
            <AlertCircle size={11} className="mt-0.5" /> {status.msg}
          </div>
        ) : null}
      </div>
    </Panel>
  );
}

function Inner() {
  const { address, balanceEth, ensName } = useWallet();
  const { data, loading } = useDashboard(address);
  const { data: liveFeed } = useLiveInferences({ limit: 10 }, 3000);

  if (loading || !data) {
    return (
      <div className="flex flex-1 items-center justify-center py-24 text-sm text-white/55">
        <Loader2 className="mr-2 animate-spin" size={16} /> Loading live
        dashboard…
      </div>
    );
  }

  const myModels = data.myModels;
  const myEarned = data.myEarnedEth;
  const subscribers = data.subscribers;
  const days = data.revenue30d;
  const maxBar = Math.max(...days.map((d) => d.eth));
  const feedInferences = liveFeed?.inferences ?? data.liveFeed;

  return (
    <div className="px-4 py-6 lg:px-6">
      {/* hero */}
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight">
            Welcome back, {ensName ?? "creator"}.
          </h1>
          <p className="mt-1 text-sm text-white/55">
            Your on-chain earnings, pending withdrawals and live inferences in
            one place.
          </p>
        </div>
        <Link
          href="/upload"
          className="gradient-pill rounded-full px-4 py-2 text-xs font-semibold uppercase tracking-wider text-white"
        >
          Publish a model
        </Link>
      </div>

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard
          label="Total earned"
          value={`${myEarned.toFixed(3)} Ξ`}
          sub={`≈ $${(myEarned * 3241).toFixed(0)} USD`}
          accent="up"
        />
        <StatCard
          label="Wallet balance"
          value={`${balanceEth} Ξ`}
          sub={`${ensName ?? address?.slice(0, 10)}…`}
        />
        <StatCard
          label="Models owned"
          value={myModels.length}
          sub={`${subscribers} active subs`}
        />
        <StatCard
          label="Network online"
          value={`${data.nodesOnline}/${data.nodesTotal}`}
          sub="compute nodes"
          accent="up"
        />
      </div>

      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="space-y-6">
          <Panel>
            <SectionTitle
              title="Revenue (last 30 days)"
              hint={`Total ${data.revenue30dTotal.toFixed(3)} Ξ • WoW ${
                data.wowPct >= 0 ? "+" : ""
              }${data.wowPct}%`}
              right={
                <Pill tone={data.wowPct >= 0 ? "success" : "warn"}>
                  <TrendingUp size={10} className="mr-1" />{" "}
                  {data.wowPct >= 0 ? "+" : ""}
                  {data.wowPct}%
                </Pill>
              }
            />
            <div className="flex h-40 items-end gap-1.5">
              {days.map((d, i) => (
                <div
                  key={i}
                  className="flex-1 rounded-t-md bg-gradient-to-t from-[#7b2ff7] via-[#f107a3] to-[#ff6b00] transition hover:opacity-80"
                  style={{
                    height: `${(d.eth / (maxBar || 1)) * 100}%`,
                    minHeight: 2,
                  }}
                  title={`Day ${i + 1}: ${d.eth} Ξ`}
                />
              ))}
            </div>
            <div className="mt-2 flex justify-between text-[10px] text-white/40">
              <span>30d ago</span>
              <span>today</span>
            </div>
          </Panel>

          <Panel>
            <SectionTitle
              title="Your models"
              right={
                <Link
                  href="/upload"
                  className="text-xs text-fuchsia-300 hover:underline"
                >
                  + Upload
                </Link>
              }
            />
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-[11px] uppercase tracking-wider text-white/40">
                  <th className="py-2">Model</th>
                  <th>Inferences</th>
                  <th>Earned</th>
                  <th>Price (out)</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {myModels.map((m) => (
                  <tr
                    key={m.id}
                    className="border-t border-white/[0.05] text-white/85"
                  >
                    <td className="py-2">
                      <Link href={`/model/${m.id}`} className="hover:underline">
                        {m.name}
                      </Link>
                      <span className="ml-2 text-xs text-white/40">
                        v{m.version}
                      </span>
                    </td>
                    <td className="font-mono text-white/70">
                      {m.totalInferences.toLocaleString()}
                    </td>
                    <td className="font-mono text-emerald-300">
                      {m.totalEarnedEth.toFixed(3)} Ξ
                    </td>
                    <td className="font-mono text-white/70">
                      {m.pricePerKOutputEth} Ξ
                    </td>
                    <td className="text-right">
                      <Link
                        href={`/model/${m.id}`}
                        className="text-xs text-fuchsia-300 hover:underline"
                      >
                        manage →
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Panel>

          <Panel>
            <SectionTitle
              title="Live inferences"
              hint="Streaming from the orchestrator"
              right={
                <Pill tone="success">
                  <span className="mr-1 inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400"></span>
                  live
                </Pill>
              }
            />
            <ul className="divide-y divide-white/[0.05]">
              {feedInferences.map((inf) => (
                <li
                  key={inf.id}
                  className="flex items-center justify-between py-2 text-xs"
                >
                  <div className="flex items-center gap-2">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                    <Link
                      href={`/model/${inf.modelId}`}
                      className="text-white hover:underline"
                    >
                      {inf.modelName ?? `model #${inf.modelId}`}
                    </Link>
                    <span className="text-white/40">←</span>
                    <AddressChip
                      address={inf.user}
                      chars={3}
                      withCopy={false}
                    />
                  </div>
                  <div className="flex items-center gap-3 text-white/55">
                    <span className="font-mono">{inf.latencyMs}ms</span>
                    <span className="font-mono text-fuchsia-300">
                      {inf.feeEth.toFixed(6)} Ξ
                    </span>
                    <span className="font-mono text-white/40">
                      {formatRelative(inf.ts)}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          </Panel>
        </div>

        <aside className="space-y-5">
          <BackendStatus />
          <SiwePanel />
          <WithdrawPanel />

          <Panel>
            <SectionTitle title="Subscribers" />
            <div className="text-xs text-white/65">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-2">
                  <Users size={12} className="text-fuchsia-400" /> Active
                </span>
                <span className="font-mono text-white">{subscribers}</span>
              </div>
              <ul className="mt-3 space-y-1.5">
                {feedInferences.slice(0, 4).map((s, i) => (
                  <li
                    key={`${s.user}-${i}`}
                    className="flex items-center justify-between rounded-md bg-white/[0.02] px-2 py-1"
                  >
                    <AddressChip address={s.user} chars={3} withCopy={false} />
                    <span className="text-white/45">
                      renews in {1 + (parseInt(s.user.slice(-2), 16) % 28)}d
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          </Panel>

          <Panel>
            <SectionTitle title="Top this week" />
            <ul className="space-y-2">
              {data.topModels.map((m, i) => (
                <li
                  key={m.id}
                  className="flex items-center justify-between text-xs"
                >
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-white/40 w-4">
                      #{i + 1}
                    </span>
                    <Link
                      href={`/model/${m.id}`}
                      className="text-white hover:underline"
                    >
                      {m.name}
                    </Link>
                  </div>
                  <span
                    className={`font-mono ${
                      m.weeklyRoiPct >= 0 ? "text-emerald-400" : "text-red-400"
                    }`}
                  >
                    {m.weeklyRoiPct >= 0 ? "+" : ""}
                    {m.weeklyRoiPct.toFixed(1)}%
                  </span>
                </li>
              ))}
            </ul>
          </Panel>

          <Panel>
            <SectionTitle title="Network" />
            <ul className="space-y-2 text-xs text-white/65">
              <li className="flex items-center gap-2">
                <Layers size={12} className="text-fuchsia-400" />{" "}
                {data.myModels.length} models owned
              </li>
              <li className="flex items-center gap-2">
                <Layers size={12} className="text-fuchsia-400" />{" "}
                {data.platformInferences.toLocaleString()} total inferences
              </li>
              <li className="flex items-center gap-2">
                <Layers size={12} className="text-fuchsia-400" />{" "}
                {data.nodesOnline}/{data.nodesTotal} nodes online
              </li>
            </ul>
          </Panel>
        </aside>
      </div>
    </div>
  );
}

"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { Activity, Cpu, Coins, Clock, Loader2, Filter } from "lucide-react";
import {
  useLiveInferences,
  usePlatformStats,
  useModels,
  formatRelative,
  type Pipeline,
} from "@/lib/platform";
import {
  Panel,
  SectionTitle,
  StatCard,
  Pill,
  AddressChip,
  TxLink,
} from "@/components/app-shell/ui";

const PIPELINES: Pipeline[] = [
  "text-generation",
  "summarization",
  "text-classification",
  "question-answering",
  "image-classification",
  "translation",
];

export default function LiveInferencesPage() {
  const [pipeline, setPipeline] = useState<Pipeline | null>(null);
  const [modelFilter, setModelFilter] = useState<string | null>(null);
  const { data: stats } = usePlatformStats(5000);
  const { data: modelsResp } = useModels({ limit: 32 });
  const { data: liveResp, loading: liveLoading } = useLiveInferences(
    { limit: 30, modelId: modelFilter ?? undefined },
    2500
  );
  const list = liveResp?.inferences ?? [];
  const allModels = modelsResp?.models ?? [];

  const shown = useMemo(() => {
    if (!pipeline) return list;
    return list.filter((i) => i.pipeline === pipeline);
  }, [list, pipeline]);

  const aggFee = shown.reduce((a, b) => a + b.feeEth, 0);
  const aggLat = shown.length
    ? Math.round(shown.reduce((a, b) => a + b.latencyMs, 0) / shown.length)
    : 0;

  return (
    <div className="px-4 py-6 lg:px-6">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight">
            Live inferences
          </h1>
          <p className="mt-1 text-sm text-white/55">
            Every call settled across the platform. Streaming from the
            orchestrator in realtime.
          </p>
        </div>
        <Pill tone="success">
          <span className="mr-1 inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400"></span>
          {liveLoading ? "connecting" : "live"}
        </Pill>
      </div>

      <div className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard
          label="Inferences / min"
          value={stats?.inferencesPerMinute ?? "—"}
          sub={
            <span>
              <Activity size={10} className="inline mr-1" />
              platform-wide
            </span>
          }
          accent="up"
        />
        <StatCard
          label="Total inferences"
          value={stats ? stats.inferences.toLocaleString() : "—"}
          sub="all-time settled"
        />
        <StatCard
          label="Nodes online"
          value={stats ? `${stats.onlineNodes}/${stats.nodes}` : "—"}
          sub={
            <span>
              <Cpu size={10} className="inline mr-1" />
              serving traffic
            </span>
          }
          accent="up"
        />
        <StatCard
          label="Earned (all creators)"
          value={stats ? `${stats.totalEarnedEth.toFixed(3)} Ξ` : "—"}
          sub={
            <span>
              <Coins size={10} className="inline mr-1" />
              paid via splits
            </span>
          }
        />
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_300px]">
        <Panel>
          <SectionTitle
            title="Stream"
            hint={`${
              shown.length
            } events in window • avg ${aggLat}ms • ${aggFee.toFixed(6)} Ξ`}
            right={
              <div className="flex items-center gap-2 text-xs">
                <Filter size={11} className="text-white/45" />
                <select
                  value={pipeline ?? ""}
                  onChange={(e) =>
                    setPipeline((e.target.value || null) as Pipeline | null)
                  }
                  className="rounded-md border border-white/10 bg-black/40 px-2 py-1 text-[11px] text-white focus:outline-none"
                >
                  <option value="">all pipelines</option>
                  {PIPELINES.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
                <select
                  value={modelFilter ?? ""}
                  onChange={(e) => setModelFilter(e.target.value || null)}
                  className="rounded-md border border-white/10 bg-black/40 px-2 py-1 text-[11px] text-white focus:outline-none"
                >
                  <option value="">all models</option>
                  {allModels.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
              </div>
            }
          />
          {liveLoading && shown.length === 0 ? (
            <div className="flex items-center justify-center gap-2 py-10 text-sm text-white/55">
              <Loader2 className="animate-spin" size={14} /> Waiting for events…
            </div>
          ) : shown.length === 0 ? (
            <div className="py-10 text-center text-sm text-white/55">
              No events match the filter.
            </div>
          ) : (
            <ul className="divide-y divide-white/[0.06]">
              {shown.map((inf) => (
                <li
                  key={inf.id}
                  className="grid grid-cols-[auto_minmax(0,1fr)_auto_auto_auto] items-center gap-3 py-3 text-xs"
                >
                  <span className="h-2 w-2 rounded-full bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.7)]" />
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <Link
                        href={`/model/${inf.modelId}`}
                        className="truncate text-white hover:underline"
                      >
                        {inf.modelName ?? `model #${inf.modelId}`}
                      </Link>
                      {inf.pipeline && <Pill tone="brand">{inf.pipeline}</Pill>}
                    </div>
                    {inf.prompt && (
                      <div className="mt-0.5 truncate font-mono text-[10px] text-white/45">
                        {inf.prompt}
                      </div>
                    )}
                  </div>
                  <AddressChip address={inf.user} chars={3} withCopy={false} />
                  <span className="font-mono text-fuchsia-300">
                    {inf.feeEth.toFixed(6)} Ξ
                  </span>
                  <div className="flex items-center gap-2 text-white/55">
                    <span className="font-mono">{inf.latencyMs}ms</span>
                    <span className="inline-flex items-center gap-1 font-mono text-white/40">
                      <Clock size={10} />
                      {formatRelative(inf.ts)}
                    </span>
                    {inf.txHash && <TxLink hash={inf.txHash} />}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <aside className="space-y-5">
          <Panel>
            <SectionTitle title="Hot pipelines" hint="Last 30s" />
            <ul className="space-y-2 text-xs">
              {PIPELINES.map((p) => {
                const count = list.filter((i) => i.pipeline === p).length;
                return (
                  <li
                    key={p}
                    className="flex items-center justify-between rounded-md bg-white/[0.02] px-2 py-1.5"
                  >
                    <span className="text-white/75">{p}</span>
                    <span className="font-mono text-white/70">{count}</span>
                  </li>
                );
              })}
            </ul>
          </Panel>

          <Panel>
            <SectionTitle title="Top nodes (this window)" />
            <ul className="space-y-2 text-xs">
              {Object.entries(
                list.reduce<Record<string, number>>((acc, inf) => {
                  acc[inf.node] = (acc[inf.node] ?? 0) + 1;
                  return acc;
                }, {})
              )
                .sort((a, b) => b[1] - a[1])
                .slice(0, 5)
                .map(([addr, n]) => (
                  <li
                    key={addr}
                    className="flex items-center justify-between rounded-md bg-white/[0.02] px-2 py-1.5"
                  >
                    <AddressChip address={addr} chars={4} withCopy={false} />
                    <span className="font-mono text-white/70">{n} calls</span>
                  </li>
                ))}
            </ul>
          </Panel>
        </aside>
      </div>
    </div>
  );
}

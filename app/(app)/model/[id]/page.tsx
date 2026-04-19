"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { Star, Zap, Lock, Unlock, ChevronRight, Crown, Loader2, AlertCircle, RefreshCw } from "lucide-react";
import { useModel, useLiveInferences, formatRelative } from "@/lib/platform";
import {
  Panel,
  SectionTitle,
  Pill,
  AddressChip,
  StatCard,
} from "@/components/app-shell/ui";
import {
  SubscribePanel,
  TeamManager,
} from "@/components/app-shell/ModelActions";
import { ModelTimeline } from "@/components/app-shell/ModelTimeline";
import { EncryptionBadge } from "@/components/app-shell/EncryptionBadge";
import { TransferOwnership } from "@/components/app-shell/TransferOwnership";
import { ADDRESSES } from "@/lib/contracts";
import { useWallet } from "@/lib/wallet";
import { ExternalLink } from "lucide-react";

const COLORS = ["#f107a3", "#7b2ff7", "#ff6b00", "#3b82f6", "#10b981"];

export default function ModelDetail() {
  const params = useParams<{ id: string }>();
  const { data: model, loading, error, refresh } = useModel(params.id);
  const { data: liveResp } = useLiveInferences({ modelId: params.id, limit: 5 }, 3000);
  const { address, isConnected } = useWallet();

  // First fetch still in flight — genuine loading state.
  if (loading && !model && !error) {
    return (
      <div className="flex flex-1 items-center justify-center py-24 text-sm text-white/55">
        <Loader2 className="mr-2 animate-spin" size={16} /> Loading model…
      </div>
    );
  }

  // Persistent error with no cached model — show a useful explanation + retry,
  // instead of an eternal spinner. This happens when the orchestrator is down
  // or the tokenId genuinely doesn't exist yet (indexing lag).
  if (!model) {
    const isNotFound = (error || "").includes("404");
    const isConnRefused = (error || "").toLowerCase().includes("failed to fetch");
    return (
      <div className="mx-auto max-w-2xl px-4 py-12 lg:px-6">
        <Panel className="text-center">
          <AlertCircle size={24} className="mx-auto mb-3 text-amber-400" />
          <h2 className="font-display text-xl font-semibold text-white">
            {isConnRefused
              ? "Backend orchestrator is unreachable"
              : isNotFound
              ? `Model #${params.id} isn't available yet`
              : "Couldn't load this model"}
          </h2>
          <p className="mx-auto mt-2 max-w-md text-sm text-white/60">
            {isConnRefused ? (
              <>
                The app can't reach the orchestrator at{" "}
                <code className="rounded bg-white/5 px-1 font-mono text-[11px]">localhost:8000</code>.
                Start (or restart) the backend:
                <br />
                <code className="mt-2 inline-block rounded bg-black/50 px-2 py-1 font-mono text-[11px] text-fuchsia-200">
                  cd backend && uvicorn orchestrator.main:app --reload --port 8000
                </code>
              </>
            ) : isNotFound ? (
              <>
                This usually means the Ponder indexer is still catching up after your mint
                (takes ~10-30s on Sepolia). The backend will read directly from the ModelNFT
                contract as soon as the orchestrator is restarted to pick up the latest fix.
              </>
            ) : (
              <>Error: {error}</>
            )}
          </p>
          <div className="mt-5 flex items-center justify-center gap-2">
            <button
              onClick={() => refresh()}
              className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/[0.05] px-4 py-2 text-xs uppercase tracking-wider text-white hover:bg-white/[0.1]"
            >
              <RefreshCw size={12} /> Retry now
            </button>
            <Link
              href="/browse"
              className="inline-flex items-center gap-2 rounded-full border border-white/15 px-4 py-2 text-xs uppercase tracking-wider text-white/75 hover:bg-white/5"
            >
              Back to browse
            </Link>
          </div>
          {error ? (
            <details className="mx-auto mt-4 max-w-md text-left text-[11px] text-white/40">
              <summary className="cursor-pointer hover:text-white/60">Technical detail</summary>
              <pre className="mt-1 overflow-x-auto font-mono">{error}</pre>
            </details>
          ) : null}
        </Panel>
      </div>
    );
  }

  const isOwner =
    isConnected && address?.toLowerCase() === model.owner.toLowerCase();
  // mock subscription / access state derived from connected address
  const subscribed = isConnected
    ? parseInt(address!.slice(-2), 16) % 5 === 0
    : false;
  const access: "owner" | "subscribed" | "pay" | "none" = isOwner
    ? "owner"
    : subscribed
    ? "subscribed"
    : isConnected
    ? "pay"
    : "none";

  return (
    <div className="grid grid-cols-1 gap-6 px-4 py-6 lg:grid-cols-[minmax(0,1fr)_360px] lg:px-6">
      {/* LEFT 8 cols: model card */}
      <section className="space-y-5">
        <Panel bracket>
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex items-center gap-4">
              <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-[#7b2ff7] via-[#f107a3] to-[#ff6b00] font-display text-lg font-bold">
                {model.symbol.slice(0, 2)}
              </div>
              <div>
                <h1 className="font-display text-2xl font-semibold tracking-tight text-white">
                  {model.name}
                  <span className="ml-2 text-xs font-normal text-white/40">
                    {model.symbol}
                  </span>
                </h1>
                <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-white/55">
                  <span>by</span>
                  <AddressChip address={model.owner} />
                  <a
                    href={`https://sepolia.etherscan.io/token/${ADDRESSES.ModelNFT}?a=${model.id}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-0.5 text-fuchsia-300 hover:underline"
                    title="View token on Etherscan"
                  >
                    Etherscan <ExternalLink size={10} />
                  </a>
                  <span>•</span>
                  <span>v{model.version}</span>
                  <span>•</span>
                  <span>{new Date(model.createdAt).toLocaleDateString()}</span>
                  <span>•</span>
                  <Star size={12} className="text-amber-400" />
                  <span className="font-mono">
                    {model.ratingAvg.toFixed(1)} ({model.ratingCount})
                  </span>
                </div>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Link
                href={`/model/${model.id}/inference`}
                className="gradient-pill inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold uppercase tracking-wider text-white"
              >
                <Zap size={13} /> Run inference
              </Link>
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-1.5">
            <Pill tone="brand">{model.pipeline}</Pill>
            <Pill tone="info">{model.framework}</Pill>
            <Pill>{model.license}</Pill>
            {model.tags.map((t) => (
              <Pill key={t}>{t}</Pill>
            ))}
            <EncryptionBadge tokenId={model.id} />
          </div>

          <p className="mt-4 max-w-3xl text-sm leading-relaxed text-white/70">
            {model.description}
          </p>
        </Panel>

        <ModelTimeline tokenId={model.id} />

        <Panel>
          <SectionTitle
            title="Model card"
            hint="HuggingFace-style README rendered from IPFS metadata"
          />
          <article className="prose prose-invert max-w-none text-sm leading-relaxed text-white/75 whitespace-pre-line">
            {model.readme}
          </article>
        </Panel>

        <Panel>
          <SectionTitle
            title="Benchmarks"
            hint="Reported by author, verified by node ensemble"
          />
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-[11px] uppercase tracking-wider text-white/40">
                <th className="py-2">Task</th>
                <th>Dataset</th>
                <th>Metric</th>
                <th className="text-right">Value</th>
              </tr>
            </thead>
            <tbody>
              {model.benchmarks.map((b, i) => (
                <tr
                  key={i}
                  className="border-t border-white/[0.05] text-white/80"
                >
                  <td className="py-2">{b.task}</td>
                  <td className="text-white/55">{b.dataset}</td>
                  <td className="text-white/55">{b.metric}</td>
                  <td className="text-right font-mono text-emerald-300">
                    {b.value}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>

        <Panel>
          <SectionTitle
            title="Recent inferences"
            right={
              <Pill tone="success">
                <span className="mr-1 inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400"></span>
                live
              </Pill>
            }
          />
          <ul className="space-y-2">
            {(liveResp?.inferences ?? []).map((inf) => (
              <li
                key={inf.id}
                className="flex items-center justify-between rounded-lg bg-white/[0.02] px-3 py-2 text-xs"
              >
                <div className="flex items-center gap-2">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                  <AddressChip address={inf.user} chars={3} withCopy={false} />
                  <span className="text-white/40">→</span>
                  <span className="text-white/55">
                    node {inf.node.slice(0, 8)}…
                  </span>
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
      </section>

      {/* RIGHT 4 cols sticky sidebar */}
      <aside className="space-y-5">
        <Panel>
          <SectionTitle title="Access" />
          {access === "owner" ? (
            <div className="flex items-center gap-2 rounded-lg border border-amber-400/20 bg-amber-400/10 p-3 text-amber-200">
              <Crown size={16} />{" "}
              <span className="text-sm">You own this model</span>
            </div>
          ) : access === "subscribed" ? (
            <div className="flex items-center gap-2 rounded-lg border border-emerald-500/20 bg-emerald-500/10 p-3 text-emerald-200">
              <Unlock size={16} />{" "}
              <span className="text-sm">
                Subscribed — unlimited until next epoch
              </span>
            </div>
          ) : access === "pay" ? (
            <div className="flex items-center gap-2 rounded-lg border border-sky-500/20 bg-sky-500/10 p-3 text-sky-200">
              <Zap size={16} />{" "}
              <span className="text-sm">Pay-per-use unlocked</span>
            </div>
          ) : (
            <div className="flex items-center gap-2 rounded-lg border border-white/10 bg-white/[0.04] p-3 text-white/70">
              <Lock size={16} />{" "}
              <span className="text-sm">Connect wallet to unlock</span>
            </div>
          )}
        </Panel>

        <Panel>
          <SectionTitle title="Pricing" />
          <div className="space-y-3 text-sm">
            <div className="flex items-center justify-between">
              <span className="text-white/55">Input</span>
              <span className="font-mono text-white">
                {model.pricePerKInputEth} ETH / 1K tok
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-white/55">Output</span>
              <span className="font-mono text-white">
                {model.pricePerKOutputEth} ETH / 1K tok
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-white/55">Subscription</span>
              <span className="font-mono text-white">
                {model.subscriptionPerDayEth > 0
                  ? `${model.subscriptionPerDayEth} ETH / day`
                  : "—"}
              </span>
            </div>
          </div>
          <Link
            href={`/model/${model.id}/inference`}
            className="mt-4 flex w-full items-center justify-center gap-1 rounded-lg bg-white text-black px-4 py-2 text-xs font-semibold uppercase tracking-wider transition hover:bg-white/90"
          >
            Run inference <ChevronRight size={13} />
          </Link>
        </Panel>

        <Panel>
          <SectionTitle title="Stats" />
          <div className="grid grid-cols-2 gap-3">
            <StatCard
              label="Inferences"
              value={model.totalInferences.toLocaleString()}
            />
            <StatCard
              label="Earned"
              value={`${model.totalEarnedEth.toFixed(3)} Ξ`}
            />
            <StatCard
              label="Weekly ROI"
              value={`${
                model.weeklyRoiPct >= 0 ? "+" : ""
              }${model.weeklyRoiPct.toFixed(2)}%`}
              accent={model.weeklyRoiPct >= 0 ? "up" : "down"}
            />
            <StatCard
              label="Volume"
              value={`${model.weeklyVolumeEth.toFixed(2)} Ξ`}
            />
          </div>
        </Panel>

        <Panel>
          <SectionTitle
            title="Revenue split"
            hint="Enforced on-chain by Marketplace.setCollaborators"
          />
          <RevenueSplitPie collabs={model.collaborators} />
        </Panel>

        <SubscribePanel model={model} />
        <TeamManager model={model} />
        <TransferOwnership model={model} onTransferred={refresh} />
      </aside>
    </div>
  );
}

function RevenueSplitPie({
  collabs,
}: {
  collabs: { address: string; bps: number; label?: string }[];
}) {
  const total = collabs.reduce((a, b) => a + b.bps, 0);
  // build conic gradient stops
  let acc = 0;
  const stops = collabs
    .map((c, i) => {
      const start = (acc / total) * 100;
      acc += c.bps;
      const end = (acc / total) * 100;
      return `${COLORS[i % COLORS.length]} ${start}% ${end}%`;
    })
    .join(", ");

  return (
    <div className="flex items-center gap-5">
      <div
        className="relative h-28 w-28 shrink-0 rounded-full"
        style={{ background: `conic-gradient(${stops})` }}
      >
        <div className="absolute inset-3 rounded-full bg-[#0d0d10] flex items-center justify-center">
          <span className="font-mono text-[10px] text-white/55">100%</span>
        </div>
      </div>
      <ul className="flex-1 space-y-2 text-xs">
        {collabs.map((c, i) => (
          <li
            key={c.address}
            className="flex items-center justify-between gap-2"
          >
            <span className="flex items-center gap-2">
              <span
                className="inline-block h-2.5 w-2.5 rounded-sm"
                style={{ background: COLORS[i % COLORS.length] }}
              />
              <span className="text-white/65">{c.label ?? "Collaborator"}</span>
            </span>
            <div className="flex items-center gap-2">
              <AddressChip address={c.address} chars={3} withCopy={false} />
              <span className="font-mono text-white">
                {(c.bps / 100).toFixed(1)}%
              </span>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

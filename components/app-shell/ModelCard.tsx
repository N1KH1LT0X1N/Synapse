"use client";

import Link from "next/link";
import { Star, Zap } from "lucide-react";
import type { PlatformModel } from "@/lib/platform";
import { AddressChip, Pill } from "./ui";

export function ModelCard({ model }: { model: PlatformModel }) {
  const roiUp = model.weeklyRoiPct >= 0;
  return (
    <Link
      href={`/model/${model.id}`}
      className="group relative block overflow-hidden rounded-2xl border border-white/[0.06] bg-[#0d0d10] p-4 transition hover:border-white/15 hover:bg-[#101015]"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-[#7b2ff7] via-[#f107a3] to-[#ff6b00] font-display text-xs font-bold">
            {model.symbol.slice(0, 2)}
          </div>
          <div className="leading-tight">
            <div className="font-display text-sm font-semibold text-white">
              {model.name}
              <span className="ml-1.5 text-[10px] font-normal text-white/40">
                {model.symbol}
              </span>
            </div>
            <div className="mt-1 flex items-center gap-2 text-[11px] text-white/55">
              <AddressChip address={model.owner} chars={4} withCopy={false} />
              <span>•</span>
              <span>v{model.version}</span>
            </div>
          </div>
        </div>
        <div className="flex items-center gap-1 text-[11px] text-white/55">
          <Star size={11} className="text-amber-400" />
          <span className="font-mono text-white">
            {model.ratingAvg.toFixed(1)}
          </span>
          <span className="text-white/40">({model.ratingCount})</span>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap gap-1.5">
        <Pill tone="brand">{model.pipeline}</Pill>
        <Pill tone="info">{model.framework}</Pill>
        <Pill>{model.license}</Pill>
      </div>

      {model.tags && model.tags.length > 0 ? (
        <div className="mt-2 flex flex-wrap gap-1">
          {model.tags.slice(0, 6).map((t) => (
            <span
              key={t}
              className="rounded-full border border-white/5 bg-white/[0.03] px-1.5 py-0.5 text-[10px] text-white/55"
            >
              #{t}
            </span>
          ))}
          {model.tags.length > 6 ? (
            <span className="text-[10px] text-white/35">+{model.tags.length - 6}</span>
          ) : null}
        </div>
      ) : null}

      <p className="mt-3 line-clamp-2 text-xs leading-relaxed text-white/55">
        {model.description}
      </p>

      <div className="mt-4 grid grid-cols-3 gap-3 border-t border-white/[0.05] pt-3">
        <div>
          <div className="text-[9px] uppercase tracking-wider text-white/40">
            Weekly ROI
          </div>
          <div
            className={`mt-0.5 font-mono text-sm ${
              roiUp ? "text-emerald-400" : "text-red-400"
            }`}
          >
            {roiUp ? "+" : ""}
            {model.weeklyRoiPct.toFixed(2)}%
          </div>
        </div>
        <div>
          <div className="text-[9px] uppercase tracking-wider text-white/40">
            Inferences
          </div>
          <div className="mt-0.5 font-mono text-sm text-white">
            {model.totalInferences.toLocaleString()}
          </div>
        </div>
        <div>
          <div className="text-[9px] uppercase tracking-wider text-white/40">
            Earned
          </div>
          <div className="mt-0.5 font-mono text-sm text-white">
            {model.totalEarnedEth.toFixed(3)} ETH
          </div>
        </div>
      </div>

      <div className="mt-3 flex items-center justify-between border-t border-white/[0.05] pt-3 text-[11px]">
        <div className="flex items-center gap-1.5 text-emerald-300">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.7)]" />
          Live
        </div>
        <div className="flex items-center gap-1 text-white/55 group-hover:text-white">
          <Zap size={11} className="text-fuchsia-400" />
          Try it →
        </div>
      </div>
    </Link>
  );
}

"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { Trophy, Cpu, Coins, Layers, Loader2 } from "lucide-react";
import { useProfile } from "@/lib/platform";
import {
  Panel,
  SectionTitle,
  AddressChip,
  StatCard,
  Pill,
} from "@/components/app-shell/ui";
import { ModelCard } from "@/components/app-shell/ModelCard";
import { shortAddress } from "@/lib/wallet";

export default function ProfilePage() {
  const { address: raw } = useParams<{ address: string }>();
  const address = String(raw);
  const { data, loading, error } = useProfile(address);

  if (loading || !data) {
    return (
      <div className="flex flex-1 items-center justify-center py-24 text-sm text-white/55">
        <Loader2 className="mr-2 animate-spin" size={16} /> Loading profile…
      </div>
    );
  }
  if (error) {
    return (
      <div className="px-4 py-6 lg:px-6">
        <Panel className="text-center text-sm text-red-300">
          Failed to load profile: {error}
        </Panel>
      </div>
    );
  }

  const badges = data.badges;
  const owned = data.ownedModels;

  // Build contribution heatmap anchored to actual model upload dates.
  // Start from backend activity, then spike the day each owned model was
  // minted (+10) and add a small trailing tail for the following week to
  // reflect the initial inference burst after a new release.
  const uploadDates = new Set<string>();
  const uploadDayMap = new Map<string, number>();
  for (const m of owned) {
    const ts =
      typeof m.createdAt === "number"
        ? m.createdAt * (m.createdAt < 1e12 ? 1000 : 1)
        : Date.parse(String(m.createdAt));
    if (!Number.isFinite(ts)) continue;
    const key = new Date(ts).toISOString().slice(0, 10);
    uploadDates.add(key);
    uploadDayMap.set(key, (uploadDayMap.get(key) || 0) + 10);
  }
  const heat = data.activity.map((d) => {
    let count = d.count;
    if (uploadDayMap.has(d.date)) count += uploadDayMap.get(d.date)!;
    // Trailing tail: 7 days after any upload → +2
    for (const uk of uploadDates) {
      const diff =
        (Date.parse(d.date) - Date.parse(uk)) / (1000 * 60 * 60 * 24);
      if (diff > 0 && diff <= 7) count += 2;
    }
    return { date: d.date, count };
  });
  const totalInf = data.totalInferences;
  const totalEarn = data.totalEarnedEth;
  const joined = new Date(data.joinedAt * 1000);

  // group heatmap into weeks (53 cols * 7 rows)
  const weeks: { date: string; count: number }[][] = [];
  for (let i = 0; i < heat.length; i += 7) weeks.push(heat.slice(i, i + 7));
  const maxCount = Math.max(...heat.map((d) => d.count));

  function colorFor(count: number) {
    if (count === 0) return "rgba(255,255,255,0.04)";
    const t = count / (maxCount || 1);
    if (t < 0.25) return "rgba(123,47,247,0.35)";
    if (t < 0.5) return "rgba(241,7,163,0.45)";
    if (t < 0.75) return "rgba(241,7,163,0.7)";
    return "#ff6b00";
  }

  return (
    <div className="px-4 py-6 lg:px-6">
      <Panel bracket className="mb-6">
        <div className="flex flex-wrap items-center gap-5">
          <div className="h-20 w-20 rounded-2xl bg-gradient-to-br from-[#7b2ff7] via-[#f107a3] to-[#ff6b00] ring-1 ring-white/15" />
          <div className="min-w-0 flex-1">
            <h1 className="font-display text-2xl font-semibold tracking-tight">
              {shortAddress(address, 6)}
            </h1>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-white/55">
              <AddressChip address={address} chars={5} />
              <span>•</span>
              <span>Joined {joined.toLocaleDateString()}</span>
            </div>
          </div>
          <div className="flex gap-2">
            <Link
              href="/upload"
              className="rounded-full border border-white/15 px-4 py-2 text-xs uppercase tracking-wider text-white/80 hover:bg-white/5"
            >
              Publish
            </Link>
            <button className="gradient-pill rounded-full px-4 py-2 text-xs font-semibold uppercase tracking-wider text-white">
              Follow
            </button>
          </div>
        </div>
      </Panel>

      <div className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard
          label="Models owned"
          value={owned.length}
          sub={
            <span>
              <Layers size={10} className="inline mr-1" />
              on-chain NFTs
            </span>
          }
        />
        <StatCard
          label="Inferences served"
          value={totalInf.toLocaleString()}
          sub={
            <span>
              <Cpu size={10} className="inline mr-1" />
              all-time
            </span>
          }
        />
        <StatCard
          label="ETH earned"
          value={`${totalEarn.toFixed(3)} Ξ`}
          sub={
            <span>
              <Coins size={10} className="inline mr-1" />
              paid out via splits
            </span>
          }
          accent="up"
        />
        <StatCard
          label="Badges"
          value={badges.length}
          sub={
            <span>
              <Trophy size={10} className="inline mr-1" />
              soulbound
            </span>
          }
        />
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="space-y-6">
          <Panel>
            <SectionTitle
              title="Contribution heatmap"
              hint="365 days of mints, inferences and reviews"
            />
            <div className="overflow-x-auto">
              <div className="flex gap-1">
                {weeks.map((w, i) => (
                  <div key={i} className="flex flex-col gap-1">
                    {w.map((d) => (
                      <div
                        key={d.date}
                        title={`${d.date}: ${d.count}`}
                        style={{ background: colorFor(d.count) }}
                        className="h-3 w-3 rounded-sm"
                      />
                    ))}
                  </div>
                ))}
              </div>
            </div>
            <div className="mt-3 flex items-center justify-end gap-2 text-[10px] text-white/45">
              <span>less</span>
              {[0, 1, 2, 4, 8].map((c) => (
                <span
                  key={c}
                  className="h-3 w-3 rounded-sm"
                  style={{ background: colorFor(c) }}
                />
              ))}
              <span>more</span>
            </div>
          </Panel>

          <Panel>
            <SectionTitle title="Models" hint={`${owned.length} owned`} />
            {owned.length === 0 ? (
              <div className="text-sm text-white/55">No models yet.</div>
            ) : (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                {owned.map((m) => (
                  <ModelCard key={m.id} model={m} />
                ))}
              </div>
            )}
          </Panel>
        </div>

        <aside className="space-y-5">
          <Panel>
            <SectionTitle title="Achievements" />
            {badges.length === 0 ? (
              <div className="text-sm text-white/55">
                No badges yet — publish a model to earn one.
              </div>
            ) : (
              <div className="grid grid-cols-3 gap-3">
                {badges.map((b) => (
                  <div
                    key={b.kind}
                    title={`${b.label} · ${b.earnedOn}`}
                    className="flex flex-col items-center rounded-lg border border-white/[0.06] bg-white/[0.02] p-3"
                  >
                    <div className="flex h-10 w-10 items-center justify-center rounded-full bg-gradient-to-br from-[#7b2ff7] via-[#f107a3] to-[#ff6b00]">
                      <Trophy size={16} />
                    </div>
                    <div className="mt-2 text-center text-[10px] text-white/75">
                      {b.label}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Panel>

          <Panel>
            <SectionTitle title="Activity" />
            <ul className="space-y-2 text-xs text-white/65">
              {heat
                .filter((d) => d.count > 0)
                .slice(-6)
                .reverse()
                .map((d) => (
                  <li
                    key={d.date}
                    className="flex items-center justify-between rounded-md bg-white/[0.02] px-2 py-1.5"
                  >
                    <span>{d.date}</span>
                    <Pill tone="brand">{d.count} events</Pill>
                  </li>
                ))}
            </ul>
          </Panel>
        </aside>
      </div>
    </div>
  );
}

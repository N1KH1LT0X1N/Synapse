"use client";

import { useMemo, useState, useEffect } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import { Search, SlidersHorizontal } from "lucide-react";
import { listModels, topModels, recentInferences, type Pipeline, type License } from "@/lib/mock";
import { ModelCard } from "@/components/app-shell/ModelCard";
import { Panel, SectionTitle, Pill, AddressChip } from "@/components/app-shell/ui";

const PIPELINES: Pipeline[] = [
  "text-generation",
  "summarization",
  "text-classification",
  "question-answering",
  "image-classification",
  "translation"
];
const LICENSES: License[] = ["apache-2.0", "mit", "gpl-3.0", "cc-by-4.0"];
const SORTS = [
  { key: "popular", label: "Popular" },
  { key: "newest", label: "Newest" },
  { key: "rated", label: "Highest rated" },
  { key: "cheapest", label: "Cheapest" }
];

export default function BrowsePage() {
  const sp = useSearchParams();
  const router = useRouter();

  const [q, setQ] = useState(sp.get("q") ?? "");
  const [pipeline, setPipeline] = useState<string | null>(sp.get("pipeline"));
  const [licenses, setLicenses] = useState<string[]>(sp.getAll("license"));
  const [sort, setSort] = useState(sp.get("sort") ?? "popular");
  const [minRating, setMinRating] = useState(0);

  // keep URL in sync
  useEffect(() => {
    const params = new URLSearchParams();
    if (q) params.set("q", q);
    if (pipeline) params.set("pipeline", pipeline);
    licenses.forEach((l) => params.append("license", l));
    if (sort !== "popular") params.set("sort", sort);
    router.replace(`/browse${params.toString() ? "?" + params.toString() : ""}`, { scroll: false });
  }, [q, pipeline, licenses, sort, router]);

  const all = listModels();

  const filtered = useMemo(() => {
    let out = all.filter((m) => {
      if (q && !m.name.toLowerCase().includes(q.toLowerCase()) && !m.description.toLowerCase().includes(q.toLowerCase())) return false;
      if (pipeline && m.pipeline !== pipeline) return false;
      if (licenses.length && !licenses.includes(m.license)) return false;
      if (m.ratingAvg < minRating) return false;
      return true;
    });
    out = [...out];
    if (sort === "newest") out.sort((a, b) => +new Date(b.createdAt) - +new Date(a.createdAt));
    else if (sort === "rated") out.sort((a, b) => b.ratingAvg - a.ratingAvg);
    else if (sort === "cheapest") out.sort((a, b) => a.pricePerKOutputEth - b.pricePerKOutputEth);
    else out.sort((a, b) => b.totalInferences - a.totalInferences);
    return out;
  }, [all, q, pipeline, licenses, sort, minRating]);

  return (
    <div className="grid grid-cols-1 gap-6 px-4 py-6 lg:grid-cols-[260px_minmax(0,1fr)_320px] lg:px-6">
      {/* LEFT: filters */}
      <aside>
        <Panel className="sticky top-20">
          <div className="mb-4 flex items-center gap-2 text-sm text-white">
            <SlidersHorizontal size={14} className="text-fuchsia-400" />
            <span className="font-display font-semibold">Filters</span>
          </div>

          <div className="mb-4">
            <div className="mb-2 text-[11px] uppercase tracking-wider text-white/40">Search</div>
            <div className="flex items-center gap-2 rounded-lg border border-white/10 bg-black/40 px-3 py-2">
              <Search size={13} className="text-white/40" />
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="distilbart, qa, …"
                className="w-full bg-transparent text-xs text-white placeholder:text-white/35 focus:outline-none"
              />
            </div>
          </div>

          <div className="mb-4">
            <div className="mb-2 text-[11px] uppercase tracking-wider text-white/40">Pipeline tag</div>
            <div className="space-y-1">
              <button
                onClick={() => setPipeline(null)}
                className={`block w-full rounded-md px-2 py-1 text-left text-xs ${pipeline === null ? "bg-white/[0.06] text-white" : "text-white/65 hover:bg-white/[0.03]"}`}
              >
                All
              </button>
              {PIPELINES.map((p) => (
                <button
                  key={p}
                  onClick={() => setPipeline(p)}
                  className={`block w-full rounded-md px-2 py-1 text-left text-xs ${pipeline === p ? "bg-white/[0.06] text-white" : "text-white/65 hover:bg-white/[0.03]"}`}
                >
                  {p}
                </button>
              ))}
            </div>
          </div>

          <div className="mb-4">
            <div className="mb-2 text-[11px] uppercase tracking-wider text-white/40">License</div>
            <div className="space-y-1">
              {LICENSES.map((l) => (
                <label key={l} className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-xs text-white/70 hover:bg-white/[0.03]">
                  <input
                    type="checkbox"
                    checked={licenses.includes(l)}
                    onChange={(e) =>
                      setLicenses((prev) =>
                        e.target.checked ? [...prev, l] : prev.filter((x) => x !== l)
                      )
                    }
                    className="accent-fuchsia-500"
                  />
                  {l}
                </label>
              ))}
            </div>
          </div>

          <div>
            <div className="mb-2 text-[11px] uppercase tracking-wider text-white/40">Min rating</div>
            <input
              type="range"
              min={0}
              max={5}
              step={0.5}
              value={minRating}
              onChange={(e) => setMinRating(parseFloat(e.target.value))}
              className="w-full accent-fuchsia-500"
            />
            <div className="mt-1 text-right font-mono text-xs text-white/55">≥ {minRating.toFixed(1)} ★</div>
          </div>
        </Panel>
      </aside>

      {/* CENTER: grid */}
      <section>
        <div className="mb-5 flex flex-wrap items-center gap-3">
          <h1 className="font-display text-2xl font-semibold tracking-tight">Browse Models</h1>
          <Pill>{filtered.length} models</Pill>
          <div className="ml-auto flex items-center gap-2 text-xs text-white/55">
            Sort by:
            <select
              value={sort}
              onChange={(e) => setSort(e.target.value)}
              className="rounded-md border border-white/10 bg-black/40 px-2 py-1 text-xs text-white focus:outline-none"
            >
              {SORTS.map((s) => (
                <option key={s.key} value={s.key}>{s.label}</option>
              ))}
            </select>
          </div>
        </div>

        {filtered.length === 0 ? (
          <Panel className="text-center text-sm text-white/55">
            No models match your filters. Try clearing them.
          </Panel>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-2 2xl:grid-cols-3">
            {filtered.map((m) => (
              <ModelCard key={m.id} model={m} />
            ))}
          </div>
        )}
      </section>

      {/* RIGHT: leaderboard + live */}
      <aside className="space-y-5">
        <Panel>
          <SectionTitle title="Leaderboard" hint="Top by inferences this week" />
          <div className="space-y-2">
            {topModels(5).map((m, i) => (
              <a
                key={m.id}
                href={`/model/${m.id}`}
                className="flex items-center gap-3 rounded-lg p-2 hover:bg-white/[0.04]"
              >
                <span className="font-mono text-xs text-white/40 w-4">#{i + 1}</span>
                <div className="flex h-7 w-7 items-center justify-center rounded-md bg-gradient-to-br from-[#7b2ff7] via-[#f107a3] to-[#ff6b00] text-[10px] font-bold">
                  {m.symbol.slice(0, 2)}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="truncate text-xs text-white">{m.name}</div>
                  <div className="text-[10px] text-white/40">{m.totalInferences.toLocaleString()} runs</div>
                </div>
                <div className={`font-mono text-xs ${m.weeklyRoiPct >= 0 ? "text-emerald-400" : "text-red-400"}`}>
                  {m.weeklyRoiPct >= 0 ? "+" : ""}{m.weeklyRoiPct.toFixed(1)}%
                </div>
              </a>
            ))}
          </div>
        </Panel>

        <Panel>
          <SectionTitle title="Live Inferences" hint="On-chain settlement feed" />
          <ul className="space-y-3">
            {recentInferences(6).map((inf) => (
              <li key={inf.id} className="flex items-start gap-2 text-xs">
                <span className="mt-1 h-1.5 w-1.5 rounded-full bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.7)]" />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-1.5 text-white">
                    <AddressChip address={inf.user} chars={3} withCopy={false} />
                    <span className="text-white/45">paid</span>
                    <span className="font-mono text-fuchsia-300">{inf.feeEth.toFixed(6)} Ξ</span>
                  </div>
                  <div className="mt-0.5 truncate text-[10px] text-white/45">
                    {inf.latencyMs}ms via node {inf.node.slice(0, 8)}…
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </Panel>
      </aside>
    </div>
  );
}

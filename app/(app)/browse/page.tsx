"use client";

import { Suspense, useMemo, useState, useEffect } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import { Search, SlidersHorizontal, Loader2, X } from "lucide-react";
import { useModels, useLiveInferences, type Pipeline, type License, type Framework } from "@/lib/platform";
import { ModelCard } from "@/components/app-shell/ModelCard";
import {
  Panel,
  SectionTitle,
  Pill,
  AddressChip,
} from "@/components/app-shell/ui";

const PIPELINES: Pipeline[] = [
  "text-generation",
  "summarization",
  "text-classification",
  "question-answering",
  "image-classification",
  "translation",
];
const LICENSES: License[] = ["apache-2.0", "mit", "gpl-3.0", "cc-by-4.0"];
const FRAMEWORKS: Framework[] = ["huggingface", "onnx", "pytorch"];
const SORTS = [
  { key: "popular", label: "Popular" },
  { key: "newest", label: "Newest" },
  { key: "rated", label: "Highest rated" },
  { key: "cheapest", label: "Cheapest" },
];

export default function BrowsePage() {
  return (
    <Suspense fallback={null}>
      <BrowseInner />
    </Suspense>
  );
}

function BrowseInner() {
  const sp = useSearchParams();
  const router = useRouter();

  const [q, setQ] = useState(sp.get("q") ?? "");
  const [pipeline, setPipeline] = useState<string | null>(sp.get("pipeline"));
  const [licenses, setLicenses] = useState<string[]>(sp.getAll("license"));
  const [frameworks, setFrameworks] = useState<string[]>(sp.getAll("framework"));
  const [selectedTags, setSelectedTags] = useState<string[]>(sp.getAll("tag"));
  const [tagQuery, setTagQuery] = useState("");
  const [sort, setSort] = useState(sp.get("sort") ?? "popular");
  const [minRating, setMinRating] = useState(parseFloat(sp.get("minRating") ?? "0") || 0);
  const [maxPrice, setMaxPrice] = useState(parseFloat(sp.get("maxPrice") ?? "0.001") || 0.001);
  const [freeOnly, setFreeOnly] = useState(sp.get("free") === "1");
  const [subOnly, setSubOnly] = useState(sp.get("sub") === "1");

  // keep URL in sync
  useEffect(() => {
    const params = new URLSearchParams();
    if (q) params.set("q", q);
    if (pipeline) params.set("pipeline", pipeline);
    licenses.forEach((l) => params.append("license", l));
    frameworks.forEach((f) => params.append("framework", f));
    selectedTags.forEach((t) => params.append("tag", t));
    if (sort !== "popular") params.set("sort", sort);
    if (minRating > 0) params.set("minRating", String(minRating));
    if (maxPrice !== 0.001) params.set("maxPrice", String(maxPrice));
    if (freeOnly) params.set("free", "1");
    if (subOnly) params.set("sub", "1");
    router.replace(`/browse${params.toString() ? "?" + params.toString() : ""}`, { scroll: false });
  }, [q, pipeline, licenses, frameworks, selectedTags, sort, minRating, maxPrice, freeOnly, subOnly, router]);

  const { data: modelsResp, loading: modelsLoading } = useModels(
    { pipeline: pipeline ?? undefined, q: q || undefined, sort },
    6000
  );
  const all = modelsResp?.models ?? [];

  // Build the tag cloud from the currently-loaded models (HF-style: live facets).
  const tagFacets = useMemo(() => {
    const counts = new Map<string, number>();
    for (const m of all) for (const t of m.tags ?? []) counts.set(t, (counts.get(t) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [all]);

  const filtered = useMemo(() => {
    return all.filter((m) => {
      if (licenses.length && !licenses.includes(m.license)) return false;
      if (frameworks.length && !frameworks.includes(m.framework)) return false;
      if (selectedTags.length && !selectedTags.every((t) => m.tags?.includes(t))) return false;
      if (m.ratingAvg < minRating) return false;
      if (m.pricePerKOutputEth > maxPrice) return false;
      if (freeOnly && m.pricePerKOutputEth > 0) return false;
      if (subOnly && m.subscriptionPerDayEth <= 0) return false;
      return true;
    });
  }, [all, licenses, frameworks, selectedTags, minRating, maxPrice, freeOnly, subOnly]);

  const activeCount =
    (pipeline ? 1 : 0) + licenses.length + frameworks.length + selectedTags.length +
    (minRating > 0 ? 1 : 0) + (maxPrice !== 0.001 ? 1 : 0) + (freeOnly ? 1 : 0) + (subOnly ? 1 : 0);

  function clearAll() {
    setQ(""); setPipeline(null); setLicenses([]); setFrameworks([]);
    setSelectedTags([]); setMinRating(0); setMaxPrice(0.001);
    setFreeOnly(false); setSubOnly(false); setSort("popular");
  }
  function toggle<T>(set: (v: T[]) => void, list: T[], v: T) {
    set(list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  }

  const { data: liveResp } = useLiveInferences({ limit: 6 }, 3000);
  const liveList = liveResp?.inferences ?? [];
  const leaderboard = [...all]
    .sort((a, b) => b.totalInferences - a.totalInferences)
    .slice(0, 5);

  return (
    <div className="grid grid-cols-1 gap-6 px-4 py-6 lg:grid-cols-[260px_minmax(0,1fr)_320px] lg:px-6">
      {/* LEFT: filters */}
      <aside>
        <Panel className="sticky top-20 max-h-[calc(100vh-6rem)] overflow-y-auto">
          <div className="mb-4 flex items-center gap-2 text-sm text-white">
            <SlidersHorizontal size={14} className="text-fuchsia-400" />
            <span className="font-display font-semibold">Filters</span>
            {activeCount > 0 ? (
              <>
                <Pill tone="brand">{activeCount}</Pill>
                <button
                  onClick={clearAll}
                  className="ml-auto text-[10px] uppercase tracking-wider text-white/45 hover:text-white"
                >
                  Clear all
                </button>
              </>
            ) : null}
          </div>

          <div className="mb-4">
            <div className="mb-2 text-[11px] uppercase tracking-wider text-white/40">
              Search
            </div>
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

          <FilterGroup label="Pipeline tag">
            <div className="space-y-1">
              <button
                onClick={() => setPipeline(null)}
                className={`block w-full rounded-md px-2 py-1 text-left text-xs ${
                  pipeline === null
                    ? "bg-white/[0.06] text-white"
                    : "text-white/65 hover:bg-white/[0.03]"
                }`}
              >
                All
              </button>
              {PIPELINES.map((p) => (
                <button
                  key={p}
                  onClick={() => setPipeline(p)}
                  className={`block w-full rounded-md px-2 py-1 text-left text-xs ${
                    pipeline === p
                      ? "bg-white/[0.06] text-white"
                      : "text-white/65 hover:bg-white/[0.03]"
                  }`}
                >
                  {p}
                </button>
              ))}
            </div>
          </FilterGroup>

          <FilterGroup label="Framework">
            <div className="space-y-1">
              {FRAMEWORKS.map((f) => (
                <label key={f} className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-xs text-white/70 hover:bg-white/[0.03]">
                  <input
                    type="checkbox"
                    checked={frameworks.includes(f)}
                    onChange={() => toggle(setFrameworks, frameworks, f)}
                    className="accent-fuchsia-500"
                  />
                  {f}
                </label>
              ))}
            </div>
          </FilterGroup>

          <FilterGroup label="License">
            <div className="space-y-1">
              {LICENSES.map((l) => (
                <label
                  key={l}
                  className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-xs text-white/70 hover:bg-white/[0.03]"
                >
                  <input
                    type="checkbox"
                    checked={licenses.includes(l)}
                    onChange={() => toggle(setLicenses, licenses, l)}
                    className="accent-fuchsia-500"
                  />
                  {l}
                </label>
              ))}
            </div>
          </FilterGroup>

          <FilterGroup label={`Tags (${tagFacets.length})`}>
            {selectedTags.length > 0 ? (
              <div className="mb-2 flex flex-wrap gap-1">
                {selectedTags.map((t) => (
                  <button
                    key={t}
                    onClick={() => toggle(setSelectedTags, selectedTags, t)}
                    className="inline-flex items-center gap-1 rounded-full bg-fuchsia-500/20 px-2 py-0.5 text-[10px] text-fuchsia-200 ring-1 ring-fuchsia-500/40 hover:bg-fuchsia-500/30"
                  >
                    #{t} <X size={10} />
                  </button>
                ))}
              </div>
            ) : null}
            <div className="mb-2 flex items-center gap-2 rounded-lg border border-white/10 bg-black/40 px-2 py-1">
              <Search size={11} className="text-white/35" />
              <input
                value={tagQuery}
                onChange={(e) => setTagQuery(e.target.value)}
                placeholder="filter tags"
                className="w-full bg-transparent text-[11px] text-white placeholder:text-white/30 focus:outline-none"
              />
            </div>
            <div className="flex max-h-40 flex-wrap gap-1 overflow-y-auto">
              {tagFacets
                .filter(([t]) => !selectedTags.includes(t) && t.toLowerCase().includes(tagQuery.toLowerCase()))
                .slice(0, 40)
                .map(([t, n]) => (
                  <button
                    key={t}
                    onClick={() => toggle(setSelectedTags, selectedTags, t)}
                    className="rounded-full border border-white/10 bg-white/[0.03] px-2 py-0.5 text-[10px] text-white/65 hover:border-fuchsia-500/40 hover:text-white"
                  >
                    #{t} <span className="text-white/35">{n}</span>
                  </button>
                ))}
              {tagFacets.length === 0 ? (
                <span className="text-[10px] text-white/35">No tags in current result set.</span>
              ) : null}
            </div>
          </FilterGroup>

          <FilterGroup label="Pricing">
            <label className="mb-2 flex cursor-pointer items-center gap-2 text-xs text-white/70">
              <input
                type="checkbox"
                checked={freeOnly}
                onChange={(e) => setFreeOnly(e.target.checked)}
                className="accent-fuchsia-500"
              />
              Free (0 ETH)
            </label>
            <label className="mb-2 flex cursor-pointer items-center gap-2 text-xs text-white/70">
              <input
                type="checkbox"
                checked={subOnly}
                onChange={(e) => setSubOnly(e.target.checked)}
                className="accent-fuchsia-500"
              />
              Subscription offered
            </label>
            <div className="mt-2 text-[10px] uppercase tracking-wider text-white/40">
              Max output (ETH / 1K tokens)
            </div>
            <input
              type="range"
              min={0}
              max={0.001}
              step={0.00001}
              value={maxPrice}
              onChange={(e) => setMaxPrice(parseFloat(e.target.value))}
              className="w-full accent-fuchsia-500"
              disabled={freeOnly}
            />
            <div className="text-right font-mono text-xs text-white/55">
              ≤ {maxPrice.toFixed(5)} Ξ
            </div>
          </FilterGroup>

          <div>
            <div className="mb-2 text-[11px] uppercase tracking-wider text-white/40">
              Min rating
            </div>
            <input
              type="range"
              min={0}
              max={5}
              step={0.5}
              value={minRating}
              onChange={(e) => setMinRating(parseFloat(e.target.value))}
              className="w-full accent-fuchsia-500"
            />
            <div className="mt-1 text-right font-mono text-xs text-white/55">
              ≥ {minRating.toFixed(1)} ★
            </div>
          </div>
        </Panel>
      </aside>

      {/* CENTER: grid */}
      <section>
        <div className="mb-5 flex flex-wrap items-center gap-3">
          <h1 className="font-display text-2xl font-semibold tracking-tight">
            Browse Models
          </h1>
          <Pill>{filtered.length} models</Pill>
          <div className="ml-auto flex items-center gap-2 text-xs text-white/55">
            Sort by:
            <select
              value={sort}
              onChange={(e) => setSort(e.target.value)}
              className="rounded-md border border-white/10 bg-black/40 px-2 py-1 text-xs text-white focus:outline-none"
            >
              {SORTS.map((s) => (
                <option key={s.key} value={s.key}>
                  {s.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {modelsLoading && filtered.length === 0 ? (
          <Panel className="flex items-center justify-center gap-2 text-center text-sm text-white/55">
            <Loader2 className="animate-spin" size={14} /> Loading models…
          </Panel>
        ) : filtered.length === 0 ? (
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
          <SectionTitle
            title="Leaderboard"
            hint="Top by inferences this week"
          />
          <div className="space-y-2">
            {leaderboard.map((m, i) => (
              <a
                key={m.id}
                href={`/model/${m.id}`}
                className="flex items-center gap-3 rounded-lg p-2 hover:bg-white/[0.04]"
              >
                <span className="font-mono text-xs text-white/40 w-4">
                  #{i + 1}
                </span>
                <div className="flex h-7 w-7 items-center justify-center rounded-md bg-gradient-to-br from-[#7b2ff7] via-[#f107a3] to-[#ff6b00] text-[10px] font-bold">
                  {m.symbol.slice(0, 2)}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="truncate text-xs text-white">{m.name}</div>
                  <div className="text-[10px] text-white/40">
                    {m.totalInferences.toLocaleString()} runs
                  </div>
                </div>
                <div
                  className={`font-mono text-xs ${
                    m.weeklyRoiPct >= 0 ? "text-emerald-400" : "text-red-400"
                  }`}
                >
                  {m.weeklyRoiPct >= 0 ? "+" : ""}
                  {m.weeklyRoiPct.toFixed(1)}%
                </div>
              </a>
            ))}
          </div>
        </Panel>

        <Panel>
          <SectionTitle
            title="Live Inferences"
            hint="Streaming from the orchestrator"
            right={
              <Pill tone="success">
                <span className="mr-1 inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400"></span>
                live
              </Pill>
            }
          />
          <ul className="space-y-3">
            {liveList.map((inf) => (
              <li key={inf.id} className="flex items-start gap-2 text-xs">
                <span className="mt-1 h-1.5 w-1.5 rounded-full bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.7)]" />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-1.5 text-white">
                    <AddressChip
                      address={inf.user}
                      chars={3}
                      withCopy={false}
                    />
                    <span className="text-white/45">paid</span>
                    <span className="font-mono text-fuchsia-300">
                      {inf.feeEth.toFixed(6)} Ξ
                    </span>
                  </div>
                  <div className="mt-0.5 truncate text-[10px] text-white/45">
                    {inf.latencyMs}ms via node {inf.node.slice(0, 8)}… •{" "}
                    {inf.modelName ?? `#${inf.modelId}`}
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

function FilterGroup({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="mb-4 border-b border-white/[0.05] pb-3 last:border-0">
      <div className="mb-2 text-[11px] uppercase tracking-wider text-white/40">{label}</div>
      {children}
    </div>
  );
}

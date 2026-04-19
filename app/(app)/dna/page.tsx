"use client";

import Link from "next/link";
import { Dna, Loader2 } from "lucide-react";
import { useModels } from "@/lib/platform";
import {
  Panel,
  Pill,
  SectionTitle,
  AddressChip,
} from "@/components/app-shell/ui";

export default function DNAIndex() {
  const { data, loading } = useModels({ sort: "popular", limit: 64 }, 10000);
  const models = data?.models ?? [];
  return (
    <div className="px-4 py-6 lg:px-6">
      <Panel bracket>
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-fuchsia-500 via-violet-500 to-cyan-500">
            <Dna size={18} />
          </div>
          <div>
            <h1 className="font-display text-xl font-semibold tracking-tight text-white">
              Neural DNA
            </h1>
            <p className="mt-0.5 text-xs text-white/55">
              Pick a model to inspect its architecture fingerprint in 3D.
            </p>
          </div>
        </div>
      </Panel>

      <div className="mt-6">
        <SectionTitle
          title="Catalog"
          hint={`${models.length} models indexed`}
        />
        {loading && models.length === 0 ? (
          <Panel className="flex items-center justify-center gap-2 text-sm text-white/55">
            <Loader2 size={14} className="animate-spin" /> Loading…
          </Panel>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {models.map((m) => (
              <Link
                key={m.id}
                href={`/dna/${m.id}`}
                className="group rounded-xl border border-white/[0.06] bg-[#0d0d10] p-4 transition hover:border-fuchsia-500/30"
              >
                <div className="flex items-center justify-between">
                  <div className="font-display text-sm font-semibold text-white">
                    {m.name}
                  </div>
                  <Pill tone="brand">{m.pipeline}</Pill>
                </div>
                <div className="mt-2 flex items-center gap-2 text-[11px] text-white/55">
                  <AddressChip address={m.owner} chars={3} withCopy={false} />
                  <span>·</span>
                  <span>v{m.version}</span>
                  <span>·</span>
                  <span>{m.totalInferences.toLocaleString()} runs</span>
                </div>
                <div className="mt-3 text-[11px] text-fuchsia-300 group-hover:underline">
                  Inspect DNA →
                </div>
              </Link>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

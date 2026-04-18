"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Workflow } from "lucide-react";
import { listModels, getModel } from "@/lib/mock";
import { Panel, SectionTitle, AddressChip, Pill } from "@/components/app-shell/ui";

export default function ComparePage() {
  const sp = useSearchParams();
  const ids = (sp.get("ids") ?? "1,2,3").split(",").filter(Boolean);
  const models = ids.map((id) => getModel(id)).filter(Boolean) as ReturnType<typeof getModel>[];
  const all = listModels();

  return (
    <div className="px-4 py-6 lg:px-6">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight">Compare models</h1>
          <p className="mt-1 text-sm text-white/55">
            Side-by-side metrics. For full pipeline composition, try{" "}
            <Link href="/flows" className="text-fuchsia-300 hover:underline">Flows</Link>.
          </p>
        </div>
        <Link href="/flows" className="gradient-pill inline-flex items-center gap-2 rounded-full px-4 py-2 text-xs font-semibold uppercase tracking-wider text-white">
          <Workflow size={13} /> Compose flow
        </Link>
      </div>

      <Panel>
        <SectionTitle title="Add models" hint="Pick up to 4 from the catalogue" />
        <div className="flex flex-wrap gap-2">
          {all.slice(0, 8).map((m) => {
            const on = ids.includes(m.id);
            const next = on ? ids.filter((x) => x !== m.id) : [...ids, m.id].slice(0, 4);
            return (
              <Link
                key={m.id}
                href={`/compare?ids=${next.join(",")}`}
                className={`rounded-full border px-3 py-1.5 text-xs ${
                  on
                    ? "border-fuchsia-400/40 bg-fuchsia-500/15 text-fuchsia-100"
                    : "border-white/10 bg-white/[0.03] text-white/65 hover:bg-white/[0.06]"
                }`}
              >
                {m.name}
              </Link>
            );
          })}
        </div>
      </Panel>

      <div className="mt-6 overflow-x-auto">
        <table className="w-full min-w-[640px] text-sm">
          <thead>
            <tr className="text-left text-[11px] uppercase tracking-wider text-white/45">
              <th className="py-2 w-40">Metric</th>
              {models.map((m) => (
                <th key={m!.id} className="py-2">
                  <Link href={`/model/${m!.id}`} className="hover:underline">{m!.name}</Link>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {[
              { label: "Pipeline", get: (m: any) => <Pill tone="brand">{m.pipeline}</Pill> },
              { label: "License", get: (m: any) => m.license },
              { label: "Owner", get: (m: any) => <AddressChip address={m.owner} chars={3} withCopy={false} /> },
              { label: "Rating", get: (m: any) => `${m.ratingAvg.toFixed(1)} ★ (${m.ratingCount})` },
              { label: "Inferences", get: (m: any) => m.totalInferences.toLocaleString() },
              { label: "Earned", get: (m: any) => `${m.totalEarnedEth.toFixed(3)} Ξ` },
              { label: "Price (in)", get: (m: any) => `${m.pricePerKInputEth} Ξ` },
              { label: "Price (out)", get: (m: any) => `${m.pricePerKOutputEth} Ξ` },
              { label: "Subscription", get: (m: any) => (m.subscriptionPerDayEth ? `${m.subscriptionPerDayEth} Ξ / day` : "—") }
            ].map((row) => (
              <tr key={row.label} className="border-t border-white/[0.05] text-white/85">
                <td className="py-2 text-white/55">{row.label}</td>
                {models.map((m) => (
                  <td key={m!.id} className="py-2">{row.get(m as any)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

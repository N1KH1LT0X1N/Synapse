"use client";

import { useEffect, useState } from "react";
import { CheckCircle2, XCircle, Loader2 } from "lucide-react";

type Check = {
  label: string;
  url: string;
  status: "idle" | "loading" | "ok" | "fail" | "syncing";
  detail?: string;
  // 503 is an acceptable "syncing but alive" signal (Ponder indexer)
  okStatuses?: number[];
};

const INITIAL: Check[] = [
  {
    label: "Orchestrator",
    url: "http://localhost:8000/health",
    status: "idle",
  },
  {
    label: "Node 1 (3011)",
    url: "http://localhost:3011/health",
    status: "idle",
  },
  {
    label: "Node 2 (3002)",
    url: "http://localhost:3002/health",
    status: "idle",
  },
  {
    label: "Ponder (42069)",
    url: "http://localhost:42069/",
    status: "idle",
    okStatuses: [200, 503],
  },
];

export function BackendStatus() {
  const [checks, setChecks] = useState<Check[]>(INITIAL);

  useEffect(() => {
    let cancelled = false;

    async function ping(c: Check): Promise<Check> {
      const accept = c.okStatuses ?? [200];
      try {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), 2500);
        const r = await fetch(c.url, {
          cache: "no-store",
          signal: ctrl.signal,
        });
        clearTimeout(t);
        if (!accept.includes(r.status)) {
          return { ...c, status: "fail", detail: `HTTP ${r.status}` };
        }
        if (r.status === 503) {
          return { ...c, status: "syncing", detail: "syncing" };
        }
        const text = await r.text();
        let detail = "ok";
        try {
          const json = JSON.parse(text) as {
            status?: string;
            role?: string;
            version?: string;
          };
          if (json.role || json.version)
            detail = `${json.role ?? "ok"} v${json.version ?? ""}`;
          else if (json.status) detail = json.status;
        } catch {
          detail = text.trim().slice(0, 24) || "ready";
        }
        return { ...c, status: "ok", detail };
      } catch (e) {
        return { ...c, status: "fail", detail: (e as Error).message };
      }
    }

    async function runAll() {
      if (cancelled) return;
      setChecks((prev) => prev.map((c) => ({ ...c, status: "loading" })));
      const updated = await Promise.all(INITIAL.map(ping));
      if (!cancelled) setChecks(updated);
    }

    runAll();
    const interval = setInterval(runAll, 10_000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, []);

  return (
    <div className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-4">
      <div className="mb-3 flex items-center justify-between">
        <div className="font-display text-sm font-semibold text-white">
          Backend health
        </div>
        <div className="text-[10px] uppercase tracking-wider text-white/40">
          polls every 10s
        </div>
      </div>
      <ul className="space-y-2">
        {checks.map((c) => (
          <li
            key={c.url}
            className="flex items-center gap-2 rounded-lg border border-white/[0.05] bg-black/30 px-3 py-2 text-xs"
          >
            <StatusIcon status={c.status} />
            <span className="text-white/85">{c.label}</span>
            <span className="ml-auto font-mono text-[10px] text-white/45">
              {c.detail ?? "—"}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function StatusIcon({ status }: { status: Check["status"] }) {
  if (status === "loading")
    return <Loader2 size={14} className="animate-spin text-white/60" />;
  if (status === "ok")
    return <CheckCircle2 size={14} className="text-emerald-400" />;
  if (status === "syncing")
    return <Loader2 size={14} className="animate-spin text-amber-400" />;
  if (status === "fail") return <XCircle size={14} className="text-red-400" />;
  return <span className="h-3 w-3 rounded-full bg-white/20" />;
}

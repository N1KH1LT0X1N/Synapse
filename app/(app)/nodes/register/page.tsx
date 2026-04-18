"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Server, Sparkles, ShieldCheck, Cpu } from "lucide-react";
import { Panel, SectionTitle, fakeTxHash, TxLink } from "@/components/app-shell/ui";
import { ConnectGate } from "@/components/app-shell/ConnectGate";
import { useWallet } from "@/lib/wallet";

const PIPELINES = [
  "text-generation",
  "summarization",
  "text-classification",
  "question-answering",
  "image-classification",
  "translation"
];

export default function RegisterNodePage() {
  return (
    <ConnectGate title="Wallet required to register a compute node">
      <Inner />
    </ConnectGate>
  );
}

function Inner() {
  const router = useRouter();
  const { address } = useWallet();
  const [endpoint, setEndpoint] = useState("https://");
  const [stake, setStake] = useState(2);
  const [pipelines, setPipelines] = useState<string[]>(["text-generation"]);
  const [pingState, setPingState] = useState<"idle" | "ok" | "fail" | "pending">("idle");
  const [submitting, setSubmitting] = useState(false);
  const [tx, setTx] = useState<string | null>(null);

  function togglePipeline(p: string) {
    setPipelines((prev) => (prev.includes(p) ? prev.filter((x) => x !== p) : [...prev, p]));
  }

  async function ping() {
    if (!endpoint.startsWith("https://") || endpoint.length < 12) {
      setPingState("fail");
      return;
    }
    setPingState("pending");
    await new Promise((r) => setTimeout(r, 900));
    setPingState(Math.random() > 0.15 ? "ok" : "fail");
  }

  async function submit() {
    setSubmitting(true);
    try {
      const h = fakeTxHash();
      setTx(h);
      await new Promise((r) => setTimeout(r, 1600));
      router.push("/nodes/me");
    } finally {
      setSubmitting(false);
    }
  }

  const valid = endpoint.startsWith("https://") && endpoint.length > 14 && stake >= 1 && pipelines.length > 0;

  return (
    <div className="grid grid-cols-1 gap-6 px-4 py-6 lg:grid-cols-[minmax(0,1fr)_320px] lg:px-6">
      <section className="space-y-5">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight">Register a compute node</h1>
          <p className="mt-1 text-sm text-white/55">Stake ETH, expose an HTTPS endpoint, get paid per inference.</p>
        </div>

        <Panel>
          <SectionTitle title="Endpoint" hint="Your inference server. Must be reachable and HTTPS." />
          <div className="flex gap-2">
            <input
              value={endpoint}
              onChange={(e) => { setEndpoint(e.target.value); setPingState("idle"); }}
              placeholder="https://node.example.com"
              className="flex-1 rounded-lg border border-white/10 bg-black/40 px-3 py-2 font-mono text-sm text-white focus:border-fuchsia-500/40 focus:outline-none"
            />
            <button onClick={ping} className="rounded-lg border border-white/10 bg-white/[0.04] px-3 text-sm text-white hover:bg-white/[0.08]">
              {pingState === "pending" ? "Pinging…" : "Ping"}
            </button>
          </div>
          {pingState === "ok" ? <p className="mt-2 text-xs text-emerald-400">✓ Reachable. Latency 142ms.</p> : null}
          {pingState === "fail" ? <p className="mt-2 text-xs text-red-400">Couldn&apos;t reach the endpoint. Check HTTPS / DNS / firewall.</p> : null}
        </Panel>

        <Panel>
          <SectionTitle title="Supported pipelines" hint="What workloads will this node serve?" />
          <div className="flex flex-wrap gap-2">
            {PIPELINES.map((p) => {
              const on = pipelines.includes(p);
              return (
                <button
                  key={p}
                  onClick={() => togglePipeline(p)}
                  className={`rounded-full border px-3 py-1.5 text-xs ${
                    on
                      ? "border-fuchsia-400/40 bg-fuchsia-500/15 text-fuchsia-100"
                      : "border-white/10 bg-white/[0.03] text-white/65 hover:bg-white/[0.06]"
                  }`}
                >
                  {p}
                </button>
              );
            })}
          </div>
        </Panel>

        <Panel>
          <SectionTitle title="Stake" hint="Slashable bond. Higher stake = higher routing priority." />
          <div className="rounded-lg border border-white/10 bg-black/40 p-4">
            <div className="flex items-end justify-between">
              <input
                type="number"
                min={1}
                max={100}
                step={0.1}
                value={stake}
                onChange={(e) => setStake(parseFloat(e.target.value) || 0)}
                className="w-32 bg-transparent font-display text-3xl font-semibold text-white focus:outline-none"
              />
              <span className="text-sm text-white/55">ETH</span>
            </div>
            <input
              type="range"
              min={1}
              max={50}
              step={0.5}
              value={stake}
              onChange={(e) => setStake(parseFloat(e.target.value))}
              className="mt-3 w-full accent-fuchsia-500"
            />
            <div className="mt-2 flex justify-between text-[10px] text-white/45"><span>1 Ξ min</span><span>50 Ξ</span></div>
          </div>
        </Panel>

        {tx ? (
          <Panel>
            <SectionTitle title="Submission" />
            <p className="text-xs text-white/65">registerNode tx: <TxLink hash={tx} /></p>
          </Panel>
        ) : null}

        <button
          onClick={submit}
          disabled={!valid || submitting}
          className="gradient-pill inline-flex items-center gap-2 rounded-full px-5 py-3 text-xs font-semibold uppercase tracking-wider text-white disabled:opacity-50"
        >
          <Sparkles size={13} /> {submitting ? "Sending tx…" : `Stake ${stake} Ξ & register`}
        </button>
      </section>

      <aside className="space-y-5">
        <Panel>
          <SectionTitle title="Operator" />
          <div className="rounded-lg border border-white/10 bg-black/40 p-3 text-xs text-white/65">
            Connected as
            <div className="mt-1 font-mono text-white">{address?.slice(0, 16)}…</div>
          </div>
        </Panel>

        <Panel>
          <SectionTitle title="What you get" />
          <ul className="space-y-3 text-xs text-white/65">
            <li className="flex gap-2"><Server size={13} className="mt-0.5 text-fuchsia-400" /> Auto-routing of jobs that match your pipelines.</li>
            <li className="flex gap-2"><Cpu size={13} className="mt-0.5 text-fuchsia-400" /> Pay per call, settled per epoch with reputation boost.</li>
            <li className="flex gap-2"><ShieldCheck size={13} className="mt-0.5 text-fuchsia-400" /> Slashing only on signed mis-execution proofs.</li>
            <li className="flex gap-2"><Sparkles size={13} className="mt-0.5 text-fuchsia-400" /> Soulbound &quot;Node Operator&quot; badge on first job.</li>
          </ul>
        </Panel>
      </aside>
    </div>
  );
}

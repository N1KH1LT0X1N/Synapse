"use client";

// LangChain integration page.
// Theme matches the rest of the app shell (dark #050507, thin white/[0.06]
// borders, fuchsia/cyan accents). No heavy gradients — just solid dots and
// quiet accent borders.

import { useState } from "react";
import {
  Link2,
  ArrowRight,
  Terminal,
  Boxes,
  Plug,
  Sparkles,
  Check,
  Copy,
  Play,
  Loader2,
} from "lucide-react";
import { Panel, SectionTitle, Pill } from "@/components/app-shell/ui";

// ---------------------------------------------------------------------------
// Code blocks (before / after)
// ---------------------------------------------------------------------------

const BEFORE_CODE = `from langchain_openai import ChatOpenAI

llm = ChatOpenAI(
  model="gpt-4o-mini",
  api_key=OPENAI_API_KEY,
)

llm.invoke("Hello")`;

const AFTER_CODE = `from langchain_synapse import SynapseLLM

llm = SynapseLLM(
  token_id="1",
  user="0xYourWallet",
  base_url="http://localhost:8000",
)

llm.invoke("Hello")`;

function CodeBlock({
  title,
  code,
  tone,
  label,
}: {
  title: string;
  code: string;
  tone: "muted" | "brand";
  label: string;
}) {
  const [copied, setCopied] = useState(false);
  function copy() {
    navigator.clipboard.writeText(code).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    });
  }
  // Very light syntax coloring
  const colored = code
    .split("\n")
    .map((line, i) => {
      const m = line.match(
        /^(\s*)(from|import|def|class|return)(\s+)(.*)$/
      );
      if (m) {
        return (
          <div key={i}>
            {m[1]}
            <span className="text-fuchsia-300">{m[2]}</span>
            {m[3]}
            <span className="text-white/75">{m[4]}</span>
          </div>
        );
      }
      return (
        <div key={i} className="text-white/75">
          {line || "\u00A0"}
        </div>
      );
    });

  return (
    <div
      className={`relative rounded-xl border bg-[#0a0a0c] ${
        tone === "brand"
          ? "border-fuchsia-500/25"
          : "border-white/[0.06]"
      }`}
    >
      <div className="flex items-center justify-between border-b border-white/[0.05] px-4 py-2.5">
        <div className="flex items-center gap-2">
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              tone === "brand" ? "bg-fuchsia-400" : "bg-white/25"
            }`}
          />
          <span className="font-display text-xs font-semibold text-white">
            {title}
          </span>
          <span className="text-[10px] uppercase tracking-[0.15em] text-white/35">
            {label}
          </span>
        </div>
        <button
          onClick={copy}
          className="text-white/40 transition hover:text-white"
          aria-label="copy"
        >
          {copied ? <Check size={12} /> : <Copy size={12} />}
        </button>
      </div>
      <pre className="overflow-x-auto px-4 py-3 font-mono text-[12px] leading-relaxed">
        <code>{colored}</code>
      </pre>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Flow diagram — 3 nodes + arrows
// ---------------------------------------------------------------------------

function FlowNode({
  label,
  sub,
  icon: Icon,
  accent,
}: {
  label: string;
  sub: string;
  icon: typeof Plug;
  accent: "cyan" | "fuchsia" | "amber";
}) {
  const map = {
    cyan: { icon: "text-cyan-400", dot: "bg-cyan-400", ring: "border-cyan-500/20" },
    fuchsia: {
      icon: "text-fuchsia-400",
      dot: "bg-fuchsia-400",
      ring: "border-fuchsia-500/25",
    },
    amber: { icon: "text-amber-400", dot: "bg-amber-400", ring: "border-amber-500/20" },
  } as const;
  const a = map[accent];
  return (
    <div
      className={`flex h-full flex-col items-center rounded-xl border bg-white/[0.015] px-5 py-5 text-center ${a.ring}`}
    >
      <div
        className={`mb-3 flex h-10 w-10 items-center justify-center rounded-lg bg-white/[0.04] ${a.icon}`}
      >
        <Icon size={18} />
      </div>
      <div className="flex items-center gap-1.5">
        <span className={`h-1.5 w-1.5 rounded-full ${a.dot}`} />
        <span className="font-display text-sm font-semibold text-white">
          {label}
        </span>
      </div>
      <div className="mt-1 text-[11px] text-white/45">{sub}</div>
    </div>
  );
}

function Arrow({ label }: { label?: string }) {
  return (
    <div className="flex flex-col items-center justify-center py-2 md:py-0">
      <div className="hidden h-px w-10 bg-white/15 md:block" />
      <ArrowRight size={14} className="hidden text-white/40 md:block" />
      <div className="h-5 w-px bg-white/15 md:hidden" />
      <ArrowRight size={14} className="rotate-90 text-white/40 md:hidden" />
      {label ? (
        <span className="mt-1 text-[9px] uppercase tracking-[0.15em] text-white/30">
          {label}
        </span>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Live playground
// ---------------------------------------------------------------------------

function Playground() {
  const [prompt, setPrompt] = useState("What is Synapse, in one sentence?");
  const [loading, setLoading] = useState(false);
  const [out, setOut] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [latency, setLatency] = useState<number | null>(null);

  async function run() {
    setLoading(true);
    setErr(null);
    setOut(null);
    setLatency(null);
    const t0 = performance.now();
    try {
      const base =
        process.env.NEXT_PUBLIC_SYNAPSE_API_URL || "http://localhost:8765";
      const body = {
        tokenId: "1",
        prompt,
        maxTokens: 64,
        sessionId: "0x" + "ab".repeat(32),
        user: "0x0000000000000000000000000000000000000001",
      };
      const r = await fetch(`${base}/api/infer`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!r.ok) throw new Error(`HTTP ${r.status}: ${await r.text()}`);
      const data = await r.json();
      setOut(data.outputStr ?? JSON.stringify(data));
      setLatency(Math.round(performance.now() - t0));
    } catch (e: any) {
      setErr(e?.message ?? String(e));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="rounded-xl border border-white/[0.06] bg-[#0a0a0c] p-4">
      <div className="mb-3 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Terminal size={13} className="text-fuchsia-400" />
          <span className="font-display text-sm font-semibold text-white">
            Live playground
          </span>
          <Pill tone="brand">SynapseLLM.invoke()</Pill>
        </div>
        <span className="text-[10px] uppercase tracking-[0.15em] text-white/35">
          {latency != null ? `${latency}ms` : "idle"}
        </span>
      </div>

      <textarea
        value={prompt}
        onChange={(e) => setPrompt(e.target.value)}
        rows={2}
        className="w-full rounded-lg border border-white/[0.08] bg-[#050507] px-3 py-2 font-mono text-[12px] text-white/85 outline-none transition focus:border-fuchsia-500/40"
        placeholder='llm.invoke("...")'
      />

      <div className="mt-3 flex items-center justify-between">
        <span className="text-[10px] text-white/40">
          POSTs to <span className="font-mono">/api/infer</span> — same endpoint
          any LangChain chain would hit.
        </span>
        <button
          onClick={run}
          disabled={loading || !prompt.trim()}
          className="inline-flex items-center gap-1.5 rounded-full border border-fuchsia-500/30 bg-fuchsia-500/10 px-3.5 py-1.5 text-[11px] font-medium uppercase tracking-wider text-fuchsia-200 transition hover:bg-fuchsia-500/15 disabled:opacity-40"
        >
          {loading ? (
            <Loader2 size={11} className="animate-spin" />
          ) : (
            <Play size={11} />
          )}
          Run
        </button>
      </div>

      {(out || err) && (
        <div
          className={`mt-3 rounded-lg border px-3 py-2.5 font-mono text-[12px] leading-relaxed ${
            err
              ? "border-red-500/20 bg-red-500/[0.04] text-red-300"
              : "border-white/[0.06] bg-[#050507] text-white/80"
          }`}
        >
          {err ?? out}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

export default function LangChainPage() {
  return (
    <div className="mx-auto max-w-4xl px-4 py-8 lg:px-6">
      {/* Hero */}
      <div className="mb-8">
        <div className="mb-3 flex items-center gap-2">
          <Pill tone="brand">
            <Link2 size={9} className="mr-1" />
            Integration
          </Pill>
          <span className="text-[10px] uppercase tracking-[0.18em] text-white/35">
            langchain-synapse · v0.1.0
          </span>
        </div>
        <h1 className="font-display text-[34px] font-semibold leading-[1.05] tracking-tight text-white">
          Synapse, now a<br />
          <span className="text-fuchsia-400">first-class LangChain LLM.</span>
        </h1>
        <p className="mt-4 max-w-xl text-sm leading-relaxed text-white/55">
          A tiny Python adapter that turns the Synapse orchestrator into a
          standard{" "}
          <code className="rounded bg-white/[0.05] px-1 py-0.5 font-mono text-[11px] text-white/80">
            Runnable
          </code>
          . Any existing LangChain chain, agent, or RAG pipeline now speaks to
          our decentralized network with a one-line change.
        </p>
      </div>

      {/* Flow diagram */}
      <Panel className="mb-6">
        <SectionTitle
          title="How it plugs in"
          hint="Three boxes, one HTTP call, zero framework rewrites."
        />
        <div className="grid grid-cols-1 items-stretch gap-3 md:grid-cols-[1fr_auto_1fr_auto_1fr]">
          <FlowNode
            label="Your LangChain App"
            sub="chains · agents · RAG · LCEL"
            icon={Boxes}
            accent="cyan"
          />
          <Arrow label="invoke()" />
          <FlowNode
            label="SynapseLLM"
            sub="~60 lines of adapter code"
            icon={Plug}
            accent="fuchsia"
          />
          <Arrow label="POST /api/infer" />
          <FlowNode
            label="Synapse Network"
            sub="staked nodes · on-chain settlement"
            icon={Sparkles}
            accent="amber"
          />
        </div>
      </Panel>

      {/* Before / After */}
      <Panel className="mb-6">
        <SectionTitle
          title="One-line migration"
          hint="Drop-in replacement for any LangChain LLM provider."
        />
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <CodeBlock
            title="Before"
            label="centralized"
            code={BEFORE_CODE}
            tone="muted"
          />
          <CodeBlock
            title="After"
            label="decentralized"
            code={AFTER_CODE}
            tone="brand"
          />
        </div>
      </Panel>

      {/* Value tiles */}
      <div className="mb-6 grid grid-cols-1 gap-3 md:grid-cols-3">
        <ValueTile
          n="01"
          title="Zero rewrites"
          body="Swap ChatOpenAI for SynapseLLM. Your prompts, tools, memory, LCEL graphs — all unchanged."
          accent="text-cyan-400"
        />
        <ValueTile
          n="02"
          title="Ecosystem for free"
          body="RAG, agents, tool calling, LangSmith tracing — the full LangChain stack, running on Synapse nodes."
          accent="text-fuchsia-400"
        />
        <ValueTile
          n="03"
          title="Verifiable inference"
          body="Every call returns a resultHash + settlement tx. Decentralization without giving up LangChain DX."
          accent="text-amber-400"
        />
      </div>

      {/* Playground */}
      <Playground />

      {/* Footer spec */}
      <div className="mt-6 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Spec label="Package" value="langchain-synapse" />
        <Spec label="Language" value="Python 3.10+" />
        <Spec label="Deps" value="langchain-core" />
        <Spec label="Size" value="~60 LOC" />
      </div>
    </div>
  );
}

function ValueTile({
  n,
  title,
  body,
  accent,
}: {
  n: string;
  title: string;
  body: string;
  accent: string;
}) {
  return (
    <div className="rounded-xl border border-white/[0.06] bg-[#0d0d10] p-4">
      <div
        className={`font-mono text-[10px] font-bold uppercase tracking-[0.2em] ${accent}`}
      >
        {n}
      </div>
      <div className="mt-2 font-display text-sm font-semibold text-white">
        {title}
      </div>
      <div className="mt-1.5 text-[12px] leading-relaxed text-white/55">
        {body}
      </div>
    </div>
  );
}

function Spec({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-white/[0.05] bg-white/[0.015] px-3 py-2">
      <div className="text-[9px] uppercase tracking-[0.18em] text-white/35">
        {label}
      </div>
      <div className="mt-0.5 font-mono text-[11px] text-white/80">{value}</div>
    </div>
  );
}

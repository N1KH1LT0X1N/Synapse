"use client";

import { useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { Zap, ArrowLeft, Check, Loader2 } from "lucide-react";
import { useModel, useNodes } from "@/lib/platform";
import { Panel, SectionTitle, Pill, AddressChip, TxLink, fakeTxHash } from "@/components/app-shell/ui";
import { ConnectGate } from "@/components/app-shell/ConnectGate";
import { useWallet } from "@/lib/wallet";

type Step = "idle" | "paying" | "mining" | "running" | "done" | "error";

export default function InferencePage() {
  const params = useParams<{ id: string }>();
  return (
    <ConnectGate title="Wallet required to run inference">
      <Inner modelId={params.id} />
    </ConnectGate>
  );
}

function Inner({ modelId }: { modelId: string }) {
  const { data: model, loading: modelLoading, error: modelError } = useModel(modelId);
  const { data: nodesResp } = useNodes();
  const { address } = useWallet();
  const [prompt, setPrompt] = useState("Summarise the impact of L2 rollups on dApp UX in three bullet points.");
  const [maxTokens, setMaxTokens] = useState(256);
  const [step, setStep] = useState<Step>("idle");
  const [txHash, setTxHash] = useState<string | null>(null);
  const [node, setNode] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const inputCost = model ? (prompt.length / 4 / 1000) * model.pricePerKInputEth : 0;
  const outputCost = model ? (maxTokens / 1000) * model.pricePerKOutputEth : 0;
  const totalEth = Math.round((inputCost + outputCost) * 1e8) / 1e8;
  const totalUsd = Math.round(totalEth * 3241 * 100) / 100;

  async function run() {
    if (!model) return;
    setErr(null);
    setResult(null);
    setStep("paying");
    await delay(900);
    const hash = fakeTxHash();
    setTxHash(hash);
    setStep("mining");
    await delay(1400);
    const onlineNodes = (nodesResp?.nodes ?? []).filter((n) => n.status === "online");
    const picked = onlineNodes[Math.floor(Math.random() * Math.max(1, onlineNodes.length))];
    setNode(picked?.address ?? "0x0000000000000000000000000000000000000000");
    setStep("running");
    await delay(1800);
    setResult(
      `• L2 rollups reduce gas costs by 10–100x by batching txs off-chain and posting compressed proofs to L1.\n• Sub-second confirmation makes wallet-native UX feel like Web2 — no waiting for blocks.\n• Combined with account abstraction, paymasters can fully sponsor user gas, removing the last UX barrier for ${model.pipeline} apps like ${model.name}.`
    );
    setStep("done");
  }

  function reset() {
    setStep("idle");
    setTxHash(null);
    setNode(null);
    setResult(null);
    setErr(null);
  }

  if (modelLoading || !model) {
    return (
      <div className="flex flex-1 items-center justify-center py-24 text-sm text-white/55">
        <Loader2 className="mr-2 animate-spin" size={16} /> Loading model…
      </div>
    );
  }
  if (modelError) {
    return (
      <div className="px-4 py-6 lg:px-6">
        <Panel className="text-center text-sm text-red-300">{modelError}</Panel>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-6 px-4 py-6 lg:grid-cols-[minmax(0,1fr)_320px] lg:px-6">
      <section className="space-y-5">
        <Link href={`/model/${modelId}`} className="inline-flex items-center gap-1 text-xs text-white/55 hover:text-white">
          <ArrowLeft size={12} /> Back to model
        </Link>

        <Panel bracket>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="font-display text-xl font-semibold tracking-tight">{model.name}</h1>
              <div className="mt-1 flex items-center gap-2 text-xs text-white/55">
                <Pill tone="brand">{model.pipeline}</Pill>
                <Pill tone="info">{model.framework}</Pill>
                <span>by</span>
                <AddressChip address={model.owner} chars={3} withCopy={false} />
              </div>
            </div>
            <div className="text-right">
              <div className="text-[10px] uppercase tracking-wider text-white/40">Estimated cost</div>
              <div className="font-display text-2xl font-semibold text-white">{totalEth} Ξ</div>
              <div className="text-[10px] text-white/45">~${totalUsd.toFixed(2)} USD</div>
            </div>
          </div>
        </Panel>

        <Panel>
          <SectionTitle title="Prompt" />
          <textarea
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            rows={6}
            disabled={step === "paying" || step === "mining" || step === "running"}
            className="w-full resize-y rounded-lg border border-white/10 bg-black/40 p-3 text-sm text-white placeholder:text-white/35 focus:border-fuchsia-500/40 focus:outline-none disabled:opacity-60"
          />

          <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
            <div>
              <div className="mb-2 flex items-center justify-between text-xs">
                <span className="text-white/55">Max output tokens</span>
                <span className="font-mono text-white">{maxTokens}</span>
              </div>
              <input
                type="range"
                min={32}
                max={4096}
                step={32}
                value={maxTokens}
                onChange={(e) => setMaxTokens(parseInt(e.target.value))}
                className="w-full accent-fuchsia-500"
                disabled={step !== "idle" && step !== "done" && step !== "error"}
              />
            </div>
            <div className="rounded-lg border border-white/10 bg-black/40 p-3 text-xs text-white/65">
              <div className="flex justify-between"><span>Input cost</span><span className="font-mono text-white">{inputCost.toFixed(6)} Ξ</span></div>
              <div className="mt-1 flex justify-between"><span>Output cost</span><span className="font-mono text-white">{outputCost.toFixed(6)} Ξ</span></div>
              <div className="mt-2 border-t border-white/[0.05] pt-2 flex justify-between text-white">
                <span>Total ceiling</span><span className="font-mono">{totalEth} Ξ</span>
              </div>
            </div>
          </div>

          <div className="mt-5 flex items-center gap-3">
            <button
              onClick={run}
              disabled={step === "paying" || step === "mining" || step === "running"}
              className="gradient-pill inline-flex items-center gap-2 rounded-full px-5 py-2.5 text-xs font-semibold uppercase tracking-wider text-white disabled:opacity-60"
            >
              <Zap size={14} />
              {step === "idle" || step === "done" || step === "error" ? "Run inference" : "Running…"}
            </button>
            {(step === "done" || step === "error") && (
              <button onClick={reset} className="rounded-full border border-white/15 px-4 py-2 text-xs uppercase tracking-wider text-white/75 hover:bg-white/5">
                Reset
              </button>
            )}
          </div>
        </Panel>

        <Panel>
          <SectionTitle title="Transaction status" hint={`Caller ${address?.slice(0, 10)}…`} />
          <Stepper step={step} txHash={txHash} node={node} />
          {err ? <p className="mt-3 text-xs text-red-300">{err}</p> : null}
        </Panel>

        {result ? (
          <Panel>
            <SectionTitle title="Result" hint="Returned by the selected compute node, settled on-chain" />
            <pre className="whitespace-pre-wrap rounded-lg border border-white/10 bg-black/50 p-4 font-mono text-sm leading-relaxed text-emerald-100">
              {result}
            </pre>
          </Panel>
        ) : null}
      </section>

      <aside className="space-y-5">
        <Panel>
          <SectionTitle title="How this works" />
          <ol className="space-y-3 text-xs text-white/65">
            <li><span className="mr-2 font-mono text-fuchsia-300">1.</span> You submit a tx with msg.value ≥ price ceiling.</li>
            <li><span className="mr-2 font-mono text-fuchsia-300">2.</span> Marketplace emits InferenceRequested(sessionId).</li>
            <li><span className="mr-2 font-mono text-fuchsia-300">3.</span> A staked compute node picks it up.</li>
            <li><span className="mr-2 font-mono text-fuchsia-300">4.</span> Node returns result + signature; contract settles.</li>
            <li><span className="mr-2 font-mono text-fuchsia-300">5.</span> Refund of unused gas + reputation update.</li>
          </ol>
        </Panel>

        <Panel>
          <SectionTitle title="Subscribe" hint="Pay one daily fee, run unlimited" />
          <div className="rounded-lg border border-white/10 bg-black/40 p-3 text-xs text-white/65">
            <div className="flex items-center justify-between text-sm text-white">
              <span>Daily rate</span>
              <span className="font-mono">
                {model.subscriptionPerDayEth > 0 ? `${model.subscriptionPerDayEth} Ξ` : "—"}
              </span>
            </div>
            <button
              disabled={model.subscriptionPerDayEth === 0}
              className="mt-3 w-full rounded-lg border border-white/15 bg-white/[0.04] px-3 py-2 text-xs uppercase tracking-wider text-white hover:bg-white/[0.08] disabled:opacity-40"
            >
              {model.subscriptionPerDayEth > 0 ? "Subscribe" : "Not offered"}
            </button>
          </div>
        </Panel>
      </aside>
    </div>
  );
}

function Stepper({ step, txHash, node }: { step: Step; txHash: string | null; node: string | null }) {
  const items: { key: Step | "submit"; label: string }[] = [
    { key: "submit", label: "Awaiting wallet signature" },
    { key: "mining", label: "Mining transaction" },
    { key: "running", label: "Node executing inference" },
    { key: "done", label: "Settled on-chain" }
  ];
  const order: Step[] = ["paying", "mining", "running", "done"];
  const idx = order.indexOf(step);
  return (
    <ol className="space-y-3">
      {items.map((it, i) => {
        const reached = idx >= i || (step === "done" && i <= 3);
        const active = idx === i;
        return (
          <li key={it.label} className="flex items-start gap-3 text-sm">
            <span
              className={`mt-0.5 flex h-5 w-5 items-center justify-center rounded-full border ${
                reached
                  ? "border-fuchsia-400/40 bg-fuchsia-500/15 text-fuchsia-200"
                  : "border-white/10 bg-white/[0.03] text-white/40"
              }`}
            >
              {reached ? (active && step !== "done" ? <Loader2 size={11} className="animate-spin" /> : <Check size={11} />) : i + 1}
            </span>
            <div>
              <div className={reached ? "text-white" : "text-white/45"}>{it.label}</div>
              {it.key === "mining" && txHash ? (
                <div className="mt-0.5 text-xs"><TxLink hash={txHash} /></div>
              ) : null}
              {it.key === "running" && node ? (
                <div className="mt-0.5 text-xs text-white/55">
                  Node <AddressChip address={node} chars={4} withCopy={false} />
                </div>
              ) : null}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

function delay(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

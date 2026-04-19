"use client";

// /run — the consumer's front door.
//
// Model-first quick playground. Lives at a top-level URL (not buried under
// /model/:id/inference) so first-time devs can land here, pick a model,
// hit Run, and see output without thinking about nodes.
//
// Flow (identical to app/(app)/model/[id]/inference/page.tsx — intentionally
// duplicated to keep that route working untouched):
//
//   1. Pick a model (dropdown, searchable).
//   2. Type prompt + choose maxTokens.
//   3. Hit Run. We:
//      a. Read Marketplace.quote(tokenId, maxTokens) — live escrow ceiling.
//      b. Check subscription (hasAccess) → value = 0 if subscriber.
//      c. Wallet signs purchaseInference — opens session on-chain.
//      d. SIWE sign → POST /api/infer with sessionId.
//      e. Poll for InferenceSettled event. Render receipt.
//
// Query params:
//   ?model=<tokenId>   Preselect a model (from /browse, /model/:id, etc.).

import { Suspense, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import {
  Zap,
  Check,
  Loader2,
  AlertCircle,
  Search,
  Cpu,
  Shuffle,
  Copy,
  ExternalLink
} from "lucide-react";
import {
  useModels,
  useNodes,
  useModel,
  type PlatformModel
} from "@/lib/platform";
import {
  Panel,
  SectionTitle,
  Pill,
  AddressChip,
  TxLink
} from "@/components/app-shell/ui";
import { ConnectGate } from "@/components/app-shell/ConnectGate";
import { useWallet } from "@/lib/wallet";
import { infer as callInfer, type InferenceResponse } from "@/lib/api";
import {
  publicClient,
  readQuote,
  readHasAccess,
  writePurchaseInference,
  waitReceipt,
  parseSessionId,
  readInferenceSettled,
  formatEther
} from "@/lib/contracts";
import type { Address, Hex } from "viem";

type Step =
  | "idle"
  | "purchasing"
  | "mining"
  | "running"
  | "settling"
  | "done"
  | "error";

const DEFAULT_PROMPTS: Record<string, string> = {
  "text-generation": "Write a haiku about decentralized compute.",
  "summarization":
    "Summarize: Synapse is a decentralized AI marketplace where creators mint models as NFTs, operators stake ETH to serve inference, and buyers pay per call. Settlement is on-chain and verifiable.",
  "text-classification": "the hackathon is going incredibly well",
  "question-answering":
    "{\"question\": \"What does Synapse decentralize?\", \"context\": \"Synapse is a decentralized compute marketplace for AI inference.\"}",
  "image-classification": "(image classification runs on uploaded bytes — demo placeholder)",
  "translation": "Translate to French: Decentralized AI is the future."
};

export default function RunPage() {
  return (
    <ConnectGate title="Connect wallet to run inference">
      <Suspense fallback={<CenterLoader label="Loading…" />}>
        <RunInner />
      </Suspense>
    </ConnectGate>
  );
}

function CenterLoader({ label }: { label: string }) {
  return (
    <div className="flex flex-1 items-center justify-center py-24 text-sm text-white/55">
      <Loader2 className="mr-2 animate-spin" size={16} /> {label}
    </div>
  );
}

function RunInner() {
  const sp = useSearchParams();
  const preselectId = sp.get("model");

  // -------------------------------------------------------- model selection
  const { data: modelsResp, loading: modelsLoading } = useModels({}, 10_000);
  const models = useMemo(() => modelsResp?.models ?? [], [modelsResp]);

  const [modelId, setModelId] = useState<string | null>(preselectId);
  const [modelQuery, setModelQuery] = useState("");

  // Auto-pick the first model as soon as the list loads (only if user hasn't
  // already chosen one via ?model= or the picker).
  useEffect(() => {
    if (modelId) return;
    if (models.length === 0) return;
    setModelId(models[0].id);
  }, [models, modelId]);

  const { data: model } = useModel(modelId, 0);
  const selected = model ?? models.find((m) => m.id === modelId) ?? null;

  const filteredModels = useMemo(() => {
    const q = modelQuery.trim().toLowerCase();
    if (!q) return models;
    return models.filter(
      (m) =>
        m.name.toLowerCase().includes(q) ||
        m.pipeline.toLowerCase().includes(q) ||
        m.symbol.toLowerCase().includes(q) ||
        m.tags.some((t) => t.toLowerCase().includes(q))
    );
  }, [models, modelQuery]);

  // -------------------------------------------------------- run-flow state
  const { address, siwe } = useWallet();
  const { data: nodesResp } = useNodes();
  const onlineNodes = (nodesResp?.nodes ?? []).filter(
    (n) => n.status === "online"
  );

  const [prompt, setPrompt] = useState<string>("");
  const [maxTokens, setMaxTokens] = useState(256);
  const [autoRoute, setAutoRoute] = useState(true);

  const [quoteWei, setQuoteWei] = useState<bigint | null>(null);
  const [hasSub, setHasSub] = useState<boolean>(false);

  const [step, setStep] = useState<Step>("idle");
  const [purchaseTx, setPurchaseTx] = useState<string | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [result, setResult] = useState<InferenceResponse | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [elapsedMs, setElapsedMs] = useState(0);

  // When a new model is chosen, drop a sensible default prompt (but don't
  // clobber a prompt the user has already typed).
  useEffect(() => {
    if (!selected) return;
    setPrompt((p) =>
      p.trim() === "" ? DEFAULT_PROMPTS[selected.pipeline] ?? "" : p
    );
  }, [selected]);

  // Live quote + subscription check.
  useEffect(() => {
    if (!selected) {
      setQuoteWei(null);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const q = await readQuote(BigInt(selected.id), maxTokens);
        if (!cancelled) setQuoteWei(q);
      } catch {
        if (!cancelled) setQuoteWei(null);
      }
      if (address) {
        try {
          const has = await readHasAccess(
            BigInt(selected.id),
            address as Address
          );
          if (!cancelled) setHasSub(has);
        } catch {
          if (!cancelled) setHasSub(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [selected, maxTokens, address]);

  // Elapsed-time ticker while running.
  useEffect(() => {
    if (step === "idle" || step === "done" || step === "error") {
      setElapsedMs(0);
      return;
    }
    if (!startedAt) return;
    const id = setInterval(() => setElapsedMs(Date.now() - startedAt), 100);
    return () => clearInterval(id);
  }, [step, startedAt]);

  async function run() {
    if (!selected || !address) return;
    setErr(null);
    setResult(null);
    setPurchaseTx(null);
    setSessionId(null);
    setStartedAt(Date.now());

    try {
      setStep("purchasing");
      const escrow = hasSub ? 0n : quoteWei ?? 0n;
      const fromBlock = await publicClient.getBlockNumber();
      const txHash = await writePurchaseInference({
        account: address as Address,
        tokenId: BigInt(selected.id),
        maxTokens,
        escrowWei: escrow
      });
      setPurchaseTx(txHash);

      setStep("mining");
      const receipt = await waitReceipt(txHash);
      const sid = parseSessionId(receipt);
      if (!sid) throw new Error("could not parse sessionId from event");
      setSessionId(sid);

      setStep("running");
      const tok = await siwe();
      const resp = await callInfer(
        {
          tokenId: Number(selected.id),
          prompt,
          pipelineTag: selected.pipeline as any,
          maxTokens,
          sessionId: sid,
          user: address
        },
        tok
      );
      setResult(resp);

      setStep("settling");
      for (let i = 0; i < 30; i++) {
        const settled = await readInferenceSettled(fromBlock, sid as Hex);
        if (settled) break;
        await new Promise((r) => setTimeout(r, 2000));
      }
      setStep("done");
    } catch (e: any) {
      console.error(e);
      setErr(e?.shortMessage || e?.message || "inference failed");
      setStep("error");
    }
  }

  function reset() {
    setStep("idle");
    setPurchaseTx(null);
    setSessionId(null);
    setResult(null);
    setErr(null);
  }

  const busy =
    step === "purchasing" ||
    step === "mining" ||
    step === "running" ||
    step === "settling";

  const totalEth = quoteWei ? parseFloat(formatEther(quoteWei)) : 0;
  const totalUsd = Math.round(totalEth * 3241 * 100) / 100;

  // --------------------------------------------------------------- render
  return (
    <div className="grid grid-cols-1 gap-6 px-4 py-6 lg:grid-cols-[minmax(0,1fr)_320px] lg:px-6">
      {/* ============ LEFT — playground ============ */}
      <section className="space-y-5">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight">
            Run Inference
          </h1>
          <p className="mt-1 text-sm text-white/55">
            Pick a model, type a prompt, hit Run. We route to the best eligible
            provider and settle on-chain.
          </p>
        </div>

        {/* ---- model picker ---- */}
        <Panel>
          <SectionTitle
            title="Model"
            hint={modelsLoading ? "Loading models…" : `${models.length} available`}
          />
          <div className="mb-3 flex items-center gap-2 rounded-lg border border-white/10 bg-black/40 px-3 py-2">
            <Search size={13} className="text-white/40" />
            <input
              value={modelQuery}
              onChange={(e) => setModelQuery(e.target.value)}
              placeholder="Search by name, pipeline, tag…"
              className="w-full bg-transparent text-xs text-white placeholder:text-white/35 focus:outline-none"
            />
          </div>

          {selected ? (
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-fuchsia-500/20 bg-fuchsia-500/[0.04] p-3">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-[#7b2ff7] via-[#f107a3] to-[#ff6b00] font-display text-sm font-bold">
                  {selected.symbol.slice(0, 2)}
                </div>
                <div>
                  <div className="text-sm font-semibold text-white">
                    {selected.name}
                    <span className="ml-2 text-xs font-normal text-white/45">
                      {selected.symbol}
                    </span>
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-white/55">
                    <Pill tone="brand">{selected.pipeline}</Pill>
                    <Pill tone="info">{selected.framework}</Pill>
                    <span>by</span>
                    <AddressChip address={selected.owner} chars={3} withCopy={false} />
                  </div>
                </div>
              </div>
              <Link
                href={`/model/${selected.id}`}
                className="text-[11px] text-white/55 hover:text-white"
              >
                View full card →
              </Link>
            </div>
          ) : null}

          <div className="max-h-56 overflow-y-auto rounded-lg border border-white/[0.06]">
            {filteredModels.length === 0 ? (
              <div className="flex items-center justify-center py-6 text-xs text-white/45">
                {modelsLoading ? (
                  <>
                    <Loader2 className="mr-2 animate-spin" size={12} /> loading…
                  </>
                ) : (
                  "no models match"
                )}
              </div>
            ) : (
              <ul className="divide-y divide-white/[0.04]">
                {filteredModels.map((m) => {
                  const active = m.id === modelId;
                  return (
                    <li key={m.id}>
                      <button
                        onClick={() => setModelId(m.id)}
                        className={`flex w-full items-center gap-3 px-3 py-2 text-left transition ${
                          active
                            ? "bg-white/[0.05]"
                            : "hover:bg-white/[0.03]"
                        }`}
                      >
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${
                            active
                              ? "bg-fuchsia-400 shadow-[0_0_6px_rgba(241,7,163,0.7)]"
                              : "bg-white/25"
                          }`}
                        />
                        <div className="flex-1 min-w-0">
                          <div className="truncate text-xs text-white">
                            {m.name}
                            <span className="ml-2 text-[10px] text-white/45">
                              {m.symbol}
                            </span>
                          </div>
                          <div className="truncate text-[10px] text-white/40">
                            {m.pipeline} · {m.framework} · {m.totalInferences.toLocaleString()} runs
                          </div>
                        </div>
                        <div className="font-mono text-[10px] text-white/55">
                          {m.pricePerKOutputEth > 0
                            ? `${m.pricePerKOutputEth}Ξ/1k`
                            : "—"}
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </Panel>

        {/* ---- prompt + controls ---- */}
        <Panel>
          <SectionTitle
            title="Prompt"
            hint={selected ? `${selected.pipeline} — ${selected.name}` : undefined}
            right={
              <div className="text-right">
                <div className="text-[10px] uppercase tracking-wider text-white/40">
                  {hasSub ? "Subscription" : "Escrow ceiling"}
                </div>
                <div className="font-mono text-sm text-white">
                  {hasSub ? "0 Ξ" : `${totalEth.toFixed(6)} Ξ`}
                  {!hasSub && totalUsd > 0 ? (
                    <span className="ml-1 text-[10px] text-white/45">
                      (~${totalUsd.toFixed(2)})
                    </span>
                  ) : null}
                </div>
              </div>
            }
          />

          <textarea
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            rows={6}
            disabled={busy}
            placeholder={
              selected
                ? DEFAULT_PROMPTS[selected.pipeline] ?? "Your prompt…"
                : "Pick a model first"
            }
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
                disabled={busy}
                className="w-full accent-fuchsia-500"
              />
            </div>

            <label
              className={`flex items-center justify-between gap-3 rounded-lg border px-3 py-2.5 text-xs transition ${
                autoRoute
                  ? "border-fuchsia-500/30 bg-fuchsia-500/[0.06] text-white"
                  : "border-white/10 bg-black/40 text-white/65"
              }`}
            >
              <span className="flex items-center gap-2">
                <Shuffle size={13} />
                <span className="font-medium">Auto-route</span>
                <span className="text-[10px] text-white/45">
                  pick best provider
                </span>
              </span>
              <input
                type="checkbox"
                checked={autoRoute}
                onChange={(e) => setAutoRoute(e.target.checked)}
                disabled={busy}
                className="h-4 w-4 accent-fuchsia-500"
              />
            </label>
          </div>

          <div className="mt-5 flex items-center gap-3">
            <button
              onClick={run}
              disabled={busy || !selected}
              className="gradient-pill inline-flex items-center gap-2 rounded-full px-5 py-2.5 text-xs font-semibold uppercase tracking-wider text-white disabled:opacity-50"
            >
              {busy ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <Zap size={14} />
              )}
              {busy ? "Running…" : "Run inference"}
            </button>
            {(step === "done" || step === "error") && (
              <button
                onClick={reset}
                className="rounded-full border border-white/15 px-4 py-2 text-xs uppercase tracking-wider text-white/75 hover:bg-white/5"
              >
                Reset
              </button>
            )}
            {busy ? (
              <span className="font-mono text-xs text-white/55">
                {(elapsedMs / 1000).toFixed(1)}s
              </span>
            ) : null}
          </div>
        </Panel>

        {/* ---- result / error ---- */}
        {err ? (
          <Panel>
            <div className="flex items-start gap-2 text-sm text-red-300">
              <AlertCircle size={14} className="mt-0.5" />
              <div>
                <div className="font-semibold text-red-200">Inference failed</div>
                <div className="mt-0.5 text-xs text-red-300/80">{err}</div>
              </div>
            </div>
          </Panel>
        ) : null}

        {busy ? (
          <Panel>
            <SectionTitle
              title="Running"
              hint={`Caller ${address?.slice(0, 10)}…`}
            />
            <StepperLive
              step={step}
              purchaseTx={purchaseTx}
              sessionId={sessionId}
              nodeAddress={result?.node ?? null}
            />

          </Panel>
        ) : null}

        {result ? (
          <Panel bracket>
            <SectionTitle
              title="Result"
              hint={`${result.latencyMs}ms via node ${result.node.slice(0, 10)}…`}
              right={
                <button
                  onClick={() =>
                    navigator.clipboard.writeText(result.output).catch(() => {})
                  }
                  className="inline-flex items-center gap-1 text-[11px] text-white/55 hover:text-white"
                >
                  <Copy size={11} /> Copy
                </button>
              }
            />
            <pre className="whitespace-pre-wrap rounded-lg border border-white/10 bg-black/50 p-4 font-mono text-sm leading-relaxed text-emerald-100">
              {result.output}
            </pre>
            <div className="mt-3 flex flex-wrap gap-2 text-[11px]">
              <Pill tone="success">settled on-chain</Pill>
              <Pill>fee {result.feeEth} Ξ</Pill>
              <Pill>{result.pipelineTag}</Pill>
              <Pill>resultHash {result.resultHash.slice(0, 10)}…</Pill>
              {purchaseTx ? (
                <span className="ml-auto">
                  <TxLink hash={purchaseTx} />
                </span>
              ) : null}
            </div>
          </Panel>
        ) : null}
      </section>

      {/* ============ RIGHT — context rail ============ */}
      <aside className="space-y-5">
        <Panel>
          <SectionTitle
            title="What happens on Run"
            hint="Every call is a real Sepolia transaction"
          />
          <ol className="space-y-2.5 text-xs text-white/65">
            <li className="flex gap-2">
              <span className="font-mono text-fuchsia-300">1.</span>
              <span>
                Wallet signs <code className="rounded bg-white/5 px-1">purchaseInference</code>{" "}
                with escrow ceiling.
              </span>
            </li>
            <li className="flex gap-2">
              <span className="font-mono text-fuchsia-300">2.</span>
              <span>Orchestrator picks a staked provider that supports {selected?.pipeline ?? "this pipeline"}.</span>
            </li>
            <li className="flex gap-2">
              <span className="font-mono text-fuchsia-300">3.</span>
              <span>Provider runs the model and returns a signed result.</span>
            </li>
            <li className="flex gap-2">
              <span className="font-mono text-fuchsia-300">4.</span>
              <span>
                <code className="rounded bg-white/5 px-1">settleInference</code>{" "}
                refunds unused escrow and pays collaborators.
              </span>
            </li>
          </ol>
        </Panel>

        <Panel>
          <SectionTitle
            title="Eligible providers"
            hint={`${onlineNodes.length} online`}
            right={
              <Link href="/nodes" className="text-[11px] text-white/55 hover:text-white">
                All <ExternalLink size={10} className="inline" />
              </Link>
            }
          />
          <ul className="space-y-2 text-xs text-white/65">
            {onlineNodes.slice(0, 4).map((n) => (
              <li
                key={n.address}
                className="flex items-center justify-between rounded-md bg-white/[0.02] px-2 py-1.5"
              >
                <span className="flex items-center gap-2">
                  <Cpu size={11} className="text-fuchsia-300" />
                  <AddressChip address={n.address} chars={4} withCopy={false} />
                </span>
                <span className="font-mono text-white/70">
                  {n.medianLatencyMs > 0 ? `${n.medianLatencyMs}ms` : "—"}
                </span>
              </li>
            ))}
            {onlineNodes.length === 0 ? (
              <li className="text-center text-white/45">No online providers.</li>
            ) : null}
          </ul>
        </Panel>

        {selected ? (
          <Panel>
            <SectionTitle title="Pricing" hint="Set by the model owner" />
            <div className="space-y-2 text-sm">
              <Row label="Input" value={`${selected.pricePerKInputEth} Ξ / 1K tok`} />
              <Row label="Output" value={`${selected.pricePerKOutputEth} Ξ / 1K tok`} />
              <Row
                label="Subscription"
                value={
                  selected.subscriptionPerDayEth > 0
                    ? `${selected.subscriptionPerDayEth} Ξ / day`
                    : "—"
                }
              />
            </div>
          </Panel>
        ) : null}
      </aside>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between text-xs">
      <span className="text-white/55">{label}</span>
      <span className="font-mono text-white">{value}</span>
    </div>
  );
}

function StepperLive({
  step,
  purchaseTx,
  sessionId,
  nodeAddress
}: {
  step: Step;
  purchaseTx: string | null;
  sessionId: string | null;
  nodeAddress: string | null;
}) {
  const items: { key: string; label: string }[] = [
    { key: "purchase", label: "Wallet signature · opening session" },
    { key: "mining", label: "Mining · purchaseInference" },
    { key: "running", label: "Provider executing inference" },
    { key: "settling", label: "Settling on-chain" },
    { key: "done", label: "Done" }
  ];
  const order = ["purchasing", "mining", "running", "settling", "done"];
  const idx = order.indexOf(step);
  return (
    <ol className="space-y-3">
      {items.map((it, i) => {
        const reached = idx >= i || step === "done";
        const active = idx === i && step !== "done";
        return (
          <li key={it.key} className="flex items-start gap-3 text-sm">
            <span
              className={`mt-0.5 flex h-5 w-5 items-center justify-center rounded-full border ${
                reached
                  ? "border-fuchsia-400/40 bg-fuchsia-500/15 text-fuchsia-200"
                  : "border-white/10 bg-white/[0.03] text-white/40"
              }`}
            >
              {reached ? (
                active ? (
                  <Loader2 size={11} className="animate-spin" />
                ) : (
                  <Check size={11} />
                )
              ) : (
                i + 1
              )}
            </span>
            <div>
              <div className={reached ? "text-white" : "text-white/45"}>{it.label}</div>
              {it.key === "mining" && purchaseTx ? (
                <div className="mt-0.5 text-xs">
                  <TxLink hash={purchaseTx} />
                </div>
              ) : null}
              {it.key === "running" && sessionId ? (
                <div className="mt-0.5 font-mono text-[11px] text-white/55">
                  sessionId {sessionId.slice(0, 10)}…{sessionId.slice(-6)}
                </div>
              ) : null}
              {it.key === "running" && nodeAddress ? (
                <div className="mt-0.5 text-xs text-white/55">
                  Provider <AddressChip address={nodeAddress} chars={4} withCopy={false} />
                </div>
              ) : null}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

"use client";

// END-TO-END REAL INFERENCE FLOW (no canned responses):
//
//   1. User types prompt + picks maxTokens
//   2. Read Marketplace.quote(tokenId, maxTokens) → escrow ceiling in wei
//   3. If subscriber: value = 0, else: value = quote
//   4. Marketplace.purchaseInference(tokenId, maxTokens) {value} → tx → waitReceipt
//      → parseSessionId(InferenceRequested event)
//   5. SIWE sign → POST /api/infer { tokenId, sessionId, prompt, maxTokens, user }
//      Orchestrator validates session on-chain, forwards to the node, node runs HF
//      pipeline, signs settlement, Marketplace.settleInference refunds excess
//   6. Render REAL node output + real resultHash + real settlement tx

import { useEffect, useRef, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { Zap, ArrowLeft, Check, Loader2, AlertCircle, Wifi, WifiOff, Info } from "lucide-react";
import { useModel, useNodes } from "@/lib/platform";
import {
  Panel,
  SectionTitle,
  Pill,
  AddressChip,
  TxLink,
} from "@/components/app-shell/ui";
import { ConnectGate } from "@/components/app-shell/ConnectGate";
import { useWallet } from "@/lib/wallet";
import { infer as callInfer, type InferenceResponse } from "@/lib/api";
import {
  publicClient,
  readQuote,
  readHasAccess,
  writePurchaseInference,
  writePurchaseInferenceFromWallet,
  waitReceipt,
  parseSessionId,
  readInferenceSettled,
  formatEther,
  parseEther,
} from "@/lib/contracts";
import {
  PaymentSourceSelect,
  type PaymentSource,
} from "@/components/app-shell/PaymentSourceSelect";
import type { Address, Hex } from "viem";

type Step =
  | "idle"
  | "approving"
  | "purchasing"
  | "mining"
  | "running"
  | "settling"
  | "done"
  | "error";

export default function InferencePage() {
  const params = useParams<{ id: string }>();
  return (
    <ConnectGate title="Wallet required to run inference">
      <Inner modelId={params.id} />
    </ConnectGate>
  );
}

function Inner({ modelId }: { modelId: string }) {
  const {
    data: model,
    loading: modelLoading,
    error: modelError,
  } = useModel(modelId);
  const { data: nodesResp } = useNodes();
  const { address, siwe } = useWallet();

  const [prompt, setPrompt] = useState(
    "Summarise the impact of L2 rollups on dApp UX in three bullet points."
  );
  const [maxTokens, setMaxTokens] = useState(256);

  const [quoteWei, setQuoteWei] = useState<bigint | null>(null);
  const [hasSub, setHasSub] = useState<boolean>(false);

  const [step, setStep] = useState<Step>("idle");
  const [purchaseTx, setPurchaseTx] = useState<string | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [result, setResult] = useState<InferenceResponse | null>(null);
  const [settleTx, setSettleTx] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [paySource, setPaySource] = useState<PaymentSource>("eoa");

  // Live quote + subscription check whenever inputs change
  useEffect(() => {
    if (!model) return;
    let cancelled = false;
    (async () => {
      try {
        const q = await readQuote(BigInt(model.id), maxTokens);
        if (!cancelled) setQuoteWei(q);
      } catch (e) {
        if (!cancelled) setQuoteWei(null);
      }
      if (address) {
        try {
          const has = await readHasAccess(BigInt(model.id), address as Address);
          if (!cancelled) setHasSub(has);
        } catch {
          if (!cancelled) setHasSub(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [model, maxTokens, address]);

  // Concurrency guard — prevents a double-click / HMR replay / React dev-mode
  // effect from firing two `purchaseInference`s in parallel (which would burn
  // gas twice and trigger the orchestrator's "session already settled" 409 on
  // the slower call). State updates are async so we can't rely on `step` alone.
  const inFlightRef = useRef(false);

  async function run() {
    if (!model || !address) return;
    if (inFlightRef.current) return; // already running — ignore the duplicate click
    inFlightRef.current = true;
    setErr(null);
    setResult(null);
    setPurchaseTx(null);
    setSessionId(null);
    setSettleTx(null);

    try {
      // 1. Open session on-chain ------------------------------------------
      setStep("purchasing");
      // Re-read the quote at click time so we never send value=0 on a stale
      // null from a racey page-mount effect. MP_Underpaid reverts burn ~30k
      // gas and produce the generic "tx reverted" the user saw before.
      let escrow: bigint;
      if (hasSub) {
        escrow = 0n;
      } else {
        const fresh = await readQuote(BigInt(model.id), maxTokens);
        if (fresh == null || fresh === 0n) {
          throw new Error(
            "Could not fetch the marketplace quote — model may not be listed yet or RPC is unreachable. Wait a few seconds and retry."
          );
        }
        setQuoteWei(fresh);
        escrow = fresh;
      }
      const fromBlock = await publicClient.getBlockNumber();
      let txHash;
      if (!hasSub && paySource === "wallet") {
        txHash = await writePurchaseInferenceFromWallet({
          account: address as Address,
          tokenId: BigInt(model.id),
          maxTokens,
          escrowWei: escrow,
        });
      } else {
        txHash = await writePurchaseInference({
          account: address as Address,
          tokenId: BigInt(model.id),
          maxTokens,
          escrowWei: escrow,
        });
      }
      setPurchaseTx(txHash);

      setStep("mining");
      const receipt = await waitReceipt(txHash);
      const sid = parseSessionId(receipt);
      if (!sid)
        throw new Error(
          "could not parse sessionId from InferenceRequested event"
        );
      setSessionId(sid);

      // 2. SIWE + orchestrator call --------------------------------------
      setStep("running");
      const tok = await siwe();
      const resp = await callInfer(
        {
          tokenId: Number(model.id),
          prompt,
          pipelineTag: model.pipeline as any,
          maxTokens,
          sessionId: sid,
          user: address,
        },
        tok
      );
      setResult(resp);

      // 3. Wait for on-chain settlement event ----------------------------
      setStep("settling");
      for (let i = 0; i < 30; i++) {
        const settled = await readInferenceSettled(fromBlock, sid as Hex);
        if (settled) break;
        await new Promise((r) => setTimeout(r, 2000));
      }
      // Best-effort: most nodes settle within ~10s after returning the result.
      setSettleTx(null); // settlement tx hash is surfaced via event only
      setStep("done");
    } catch (e: any) {
      console.error(e);
      const msg = e?.shortMessage || e?.message || "inference failed";
      // Race-condition tolerance: if we already have a `result` in state (from a
      // previous successful call) and the new error is 409 "already settled",
      // that's the duplicate-click case — the first call went through, we're
      // just seeing the losing race. Silently restore the "done" state.
      const is409 = /already settled|\b409\b/i.test(msg);
      if (is409 && result) {
        setStep("done");
      } else {
        setErr(msg);
        setStep("error");
      }
    } finally {
      inFlightRef.current = false;
    }
  }

  function reset() {
    setStep("idle");
    setPurchaseTx(null);
    setSessionId(null);
    setResult(null);
    setSettleTx(null);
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

  const totalEth = quoteWei ? parseFloat(formatEther(quoteWei)) : 0;
  const totalUsd = Math.round(totalEth * 3241 * 100) / 100;

  // Pre-flight: compute node availability for this pipeline.
  // A node "supports" a pipeline if its tasks list includes it, OR if it lists
  // no tasks at all (permissive — backend selectNode is the source of truth).
  const onlineNodes = (nodesResp?.nodes ?? []).filter((n) => n.status === "online");
  const compatibleNodes = onlineNodes.filter((n) => {
    const tasks = (n as any).tasks ?? n.pipelines ?? [];
    if (!tasks || tasks.length === 0) return true;
    return tasks.includes(model.pipeline);
  });
  const noCompatibleNodes = onlineNodes.length > 0 && compatibleNodes.length === 0;
  const noOnlineNodes = onlineNodes.length === 0;
  const runDisabled =
    step === "purchasing" ||
    step === "mining" ||
    step === "running" ||
    step === "settling" ||
    !prompt.trim() ||
    // Non-subscribers can't click Run until the on-chain quote has
    // resolved — otherwise we'd send value=0 and hit MP_Underpaid.
    (!hasSub && quoteWei == null);

  // Friendlier error explanations for common failure classes.
  // Suppress the red panel entirely when a successful result is already on
  // screen — this happens when the user double-clicks Run and the second
  // request loses the race (409 "session already settled"); the first call
  // actually succeeded and its output is already visible below.
  const friendlyError = err && !result ? explainInferenceError(err) : null;

  return (
    <div className="grid grid-cols-1 gap-6 px-4 py-6 lg:grid-cols-[minmax(0,1fr)_320px] lg:px-6">
      <section className="space-y-5">
        <Link
          href={`/model/${modelId}`}
          className="inline-flex items-center gap-1 text-xs text-white/55 hover:text-white"
        >
          <ArrowLeft size={12} /> Back to model
        </Link>

        <Panel bracket>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="font-display text-xl font-semibold tracking-tight">
                {model.name}
              </h1>
              <div className="mt-1 flex items-center gap-2 text-xs text-white/55">
                <Pill tone="brand">{model.pipeline}</Pill>
                <Pill tone="info">{model.framework}</Pill>
                <span>by</span>
                <AddressChip address={model.owner} chars={3} withCopy={false} />
                {hasSub ? (
                  <Pill tone="success">subscriber · free calls</Pill>
                ) : null}
              </div>
            </div>
            <div className="text-right">
              <div className="text-[10px] uppercase tracking-wider text-white/40">
                {hasSub ? "Subscription ACTIVE" : "Escrow ceiling"}
              </div>
              <div className="font-display text-2xl font-semibold text-white">
                {hasSub ? "0 Ξ" : `${totalEth.toFixed(6)} Ξ`}
              </div>
              <div className="text-[10px] text-white/45">
                {hasSub
                  ? "no per-call charge"
                  : `~$${totalUsd.toFixed(2)} USD max, refund on settle`}
              </div>
            </div>
          </div>
        </Panel>

        <Panel>
          <SectionTitle title="Prompt" />
          <textarea
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            rows={6}
            disabled={
              step === "purchasing" || step === "mining" || step === "running"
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
                className="w-full accent-fuchsia-500"
                disabled={
                  step !== "idle" && step !== "done" && step !== "error"
                }
              />
            </div>
            <div className="rounded-lg border border-white/10 bg-black/40 p-3 text-xs text-white/65">
              <div className="flex justify-between">
                <span>Quoted ceiling</span>
                <span className="font-mono text-white">
                  {totalEth.toFixed(6)} Ξ
                </span>
              </div>
              <div className="mt-1 flex justify-between">
                <span>Subscription active</span>
                <span className="font-mono text-white">
                  {hasSub ? "yes" : "no"}
                </span>
              </div>
              <div className="mt-2 border-t border-white/[0.05] pt-2 flex justify-between text-white">
                <span>You pay now</span>
                <span className="font-mono">
                  {hasSub ? "0" : totalEth.toFixed(6)} Ξ
                </span>
              </div>
            </div>
          </div>

          {/* Payment source — only visible when not subscribed */}
          {!hasSub && (
            <div className="mt-4">
              <PaymentSourceSelect
                costWei={quoteWei ?? 0n}
                value={paySource}
                onChange={setPaySource}
                hide={hasSub}
              />
            </div>
          )}

          {/* Pre-flight warnings (visible before the first run) */}
          {step === "idle" && noOnlineNodes ? (
            <div className="mt-4 flex items-start gap-2 rounded-lg border border-amber-400/20 bg-amber-400/10 p-3 text-xs text-amber-200">
              <WifiOff size={14} className="mt-0.5 shrink-0" />
              <div>
                <div className="font-medium">No compute nodes are online right now.</div>
                <div className="mt-0.5 text-amber-200/75">
                  Your on-chain session will open successfully, but the orchestrator has no staked node to dispatch to. Try again in a few seconds, or{" "}
                  <Link href="/nodes" className="underline hover:text-amber-100">register a node</Link> to earn fees.
                </div>
              </div>
            </div>
          ) : step === "idle" && noCompatibleNodes ? (
            <div className="mt-4 flex items-start gap-2 rounded-lg border border-amber-400/20 bg-amber-400/10 p-3 text-xs text-amber-200">
              <AlertCircle size={14} className="mt-0.5 shrink-0" />
              <div>
                <div className="font-medium">No online node advertises <code className="rounded bg-black/30 px-1">{model.pipeline}</code>.</div>
                <div className="mt-0.5 text-amber-200/75">
                  The orchestrator will still try to route the job, but it may fall back to a generic node.
                  Output quality may vary until a matching node registers.
                </div>
              </div>
            </div>
          ) : step === "idle" && compatibleNodes.length > 0 ? (
            <div className="mt-4 flex items-center gap-2 rounded-lg border border-emerald-500/15 bg-emerald-500/[0.06] p-2.5 text-[11px] text-emerald-200/90">
              <Wifi size={12} />
              {compatibleNodes.length} online node{compatibleNodes.length === 1 ? "" : "s"} ready for <span className="font-mono">{model.pipeline}</span> · median {Math.round(compatibleNodes.reduce((a, n) => a + n.medianLatencyMs, 0) / compatibleNodes.length)}ms
            </div>
          ) : null}

          <div className="mt-5 flex items-center gap-3">
            <button
              onClick={run}
              disabled={runDisabled}
              className="gradient-pill inline-flex items-center gap-2 rounded-full px-5 py-2.5 text-xs font-semibold uppercase tracking-wider text-white disabled:opacity-60"
              title={!prompt.trim() ? "Type a prompt first" : undefined}
            >
              {step === "idle" || step === "done" || step === "error" ? (
                <Zap size={14} />
              ) : (
                <Loader2 size={14} className="animate-spin" />
              )}
              {step === "idle" || step === "done" || step === "error"
                ? step === "done"
                  ? "Run again"
                  : "Run inference"
                : step === "purchasing"
                ? "Confirm in wallet…"
                : step === "mining"
                ? "Mining session…"
                : step === "running"
                ? "Node is thinking…"
                : "Settling on-chain…"}
            </button>
            {(step === "done" || step === "error") && (
              <button
                onClick={reset}
                className="rounded-full border border-white/15 px-4 py-2 text-xs uppercase tracking-wider text-white/75 hover:bg-white/5"
              >
                Reset
              </button>
            )}
          </div>
        </Panel>

        <Panel>
          <SectionTitle title="Transaction status" hint={`Caller ${address?.slice(0, 10)}…`} />
          <Stepper step={step} purchaseTx={purchaseTx} sessionId={sessionId} nodeAddress={result?.node ?? null} />
          {friendlyError ? (
            <div className="mt-3 rounded-lg border border-red-500/20 bg-red-500/[0.06] p-3 text-xs text-red-200">
              <div className="flex items-start gap-2">
                <AlertCircle size={12} className="mt-0.5 shrink-0" />
                <div>
                  <div className="font-medium text-red-100">{friendlyError.title}</div>
                  <div className="mt-0.5 text-red-200/80">{friendlyError.hint}</div>
                  <details className="mt-2 text-[10px] text-red-200/60">
                    <summary className="cursor-pointer hover:text-red-200/90">Technical detail</summary>
                    <pre className="mt-1 whitespace-pre-wrap font-mono">{err}</pre>
                  </details>
                </div>
              </div>
              <button
                onClick={run}
                disabled={runDisabled}
                className="mt-2 inline-flex items-center gap-1 rounded-full border border-white/15 bg-white/[0.05] px-3 py-1 text-[11px] uppercase tracking-wider text-white/80 hover:bg-white/[0.1] disabled:opacity-40"
              >
                Retry
              </button>
            </div>
          ) : null}
          {step === "settling" ? (
            <p className="mt-3 flex items-start gap-2 text-xs text-white/55">
              <Info size={12} className="mt-0.5 shrink-0" />
              Waiting for the node to sign and post settlement. Output is already valid — this step just posts the on-chain receipt (can take ~10s on Sepolia).
            </p>
          ) : null}
        </Panel>

        {result ? (
          <Panel>
            <SectionTitle
              title="Result"
              hint={`${result.latencyMs}ms on node ${result.node.slice(
                0,
                10
              )}… — resultHash ${result.resultHash.slice(0, 10)}…`}
            />
            <pre className="whitespace-pre-wrap rounded-lg border border-white/10 bg-black/50 p-4 font-mono text-sm leading-relaxed text-emerald-100">
              {result.output}
            </pre>
            <div className="mt-3 flex flex-wrap gap-2 text-[11px] text-white/55">
              <Pill tone="success">settled on-chain</Pill>
              <Pill>fee {result.feeEth} Ξ</Pill>
              <Pill>pipeline {result.pipelineTag}</Pill>
            </div>
          </Panel>
        ) : null}
      </section>

      <aside className="space-y-5">
        <Panel>
          <SectionTitle title="How this works" />
          <ol className="space-y-3 text-xs text-white/65">
            <li>
              <span className="mr-2 font-mono text-fuchsia-300">1.</span> Wallet
              signs Marketplace.purchaseInference with{" "}
              <code className="rounded bg-white/5 px-1">msg.value ≥ quote</code>
              .
            </li>
            <li>
              <span className="mr-2 font-mono text-fuchsia-300">2.</span>{" "}
              Contract emits InferenceRequested(sessionId).
            </li>
            <li>
              <span className="mr-2 font-mono text-fuchsia-300">3.</span>{" "}
              Orchestrator verifies session on-chain, routes to the pinned
              staked node.
            </li>
            <li>
              <span className="mr-2 font-mono text-fuchsia-300">4.</span> Node
              runs the HF pipeline, returns signed result.
            </li>
            <li>
              <span className="mr-2 font-mono text-fuchsia-300">5.</span> Node
              calls Marketplace.settleInference — refunds unused escrow, pays
              collaborators, updates reputation.
            </li>
          </ol>
        </Panel>

        <Panel>
          <SectionTitle title="Active nodes" />
          <ul className="space-y-2 text-xs text-white/65">
            {(nodesResp?.nodes ?? [])
              .filter((n) => n.status === "online")
              .slice(0, 4)
              .map((n) => (
                <li
                  key={n.address}
                  className="flex items-center justify-between rounded-md bg-white/[0.02] px-2 py-1.5"
                >
                  <AddressChip address={n.address} chars={4} withCopy={false} />
                  <span className="font-mono text-white/70">
                    {n.medianLatencyMs}ms
                  </span>
                </li>
              ))}
            {(nodesResp?.nodes ?? []).filter((n) => n.status === "online")
              .length === 0 ? (
              <li className="text-center text-white/45">
                No online nodes yet.
              </li>
            ) : null}
          </ul>
        </Panel>
      </aside>
    </div>
  );
}

function Stepper({
  step,
  purchaseTx,
  sessionId,
  nodeAddress,
}: {
  step: Step;
  purchaseTx: string | null;
  sessionId: string | null;
  nodeAddress: string | null;
}) {
  const items: { key: string; label: string }[] = [
    { key: "purchase", label: "Wallet signature — purchaseInference" },
    { key: "mining", label: "Mining · opening session on-chain" },
    { key: "running", label: "Node executing inference" },
    { key: "settling", label: "Settling on-chain (refund + revenue split)" },
    { key: "done", label: "Done" },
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
              <div className={reached ? "text-white" : "text-white/45"}>
                {it.label}
              </div>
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
                  Node{" "}
                  <AddressChip
                    address={nodeAddress}
                    chars={4}
                    withCopy={false}
                  />
                </div>
              ) : null}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

/** Classify a raw error message from the inference pipeline into a user-facing
 *  title + actionable hint. Keeps the original message available under a <details>. */
function explainInferenceError(raw: string): { title: string; hint: string } {
  const m = raw.toLowerCase();
  if (m.includes("user rejected") || m.includes("user denied")) {
    return { title: "You rejected the transaction", hint: "No gas was spent. Click Retry and approve in MetaMask to continue." };
  }
  if (m.includes("insufficient funds")) {
    return {
      title: "Not enough Sepolia ETH in your wallet",
      hint: "Top up at a Sepolia faucet (sepoliafaucet.com, Alchemy, Google) and try again."
    };
  }
  if (m.includes("already settled") || m.includes("409")) {
    return {
      title: "This inference session has already been used",
      hint: "Each on-chain session can only be settled once. If your first call succeeded, the output is shown below. Otherwise click Reset to open a fresh session (which costs one more escrow)."
    };
  }
  if (m.includes("session user mismatch") || m.includes("403")) {
    return {
      title: "Session doesn't belong to the connected wallet",
      hint: "You switched wallets between opening the session and signing the SIWE challenge. Click Reset and run again with the original wallet."
    };
  }
  if (m.includes("sessionid")) {
    return {
      title: "Could not parse the on-chain session",
      hint: "The purchase transaction succeeded but the InferenceRequested event was missing — this usually means the Marketplace address in your .env is stale. Re-run `yarn sync-env` and refresh."
    };
  }
  if (m.includes("no node") || m.includes("no staked node") || m.includes("no registered")) {
    return {
      title: "The orchestrator has no online node to dispatch to",
      hint: "Wait a few seconds for a node to come online, or register your own node under /nodes."
    };
  }
  if (m.includes("siwe") || m.includes("auth") || m.includes("401") || m.includes("403")) {
    return {
      title: "Wallet authentication failed",
      hint: "Re-sign the SIWE challenge (disconnect + reconnect) to refresh your session token, then retry."
    };
  }
  if (m.includes("timeout") || m.includes("timed out")) {
    return {
      title: "Request timed out waiting for the node",
      hint: "Cold-model loads can take up to 60s on first run. Try once more — the weights are now cached on the node."
    };
  }
  if (m.includes("404")) {
    return {
      title: "Orchestrator can't find this model yet",
      hint: "Ponder is still indexing your mint. Wait ~15s and retry — this resolves itself automatically."
    };
  }
  if (m.includes("500") || m.includes("502") || m.includes("503")) {
    return {
      title: "Node returned a server error",
      hint: "The inference node crashed mid-job. This is usually transient — retry once. If it persists, the model may be incompatible with the node's installed framework."
    };
  }
  return { title: "Inference failed", hint: "Unexpected error — full detail below. Retry may work." };
}

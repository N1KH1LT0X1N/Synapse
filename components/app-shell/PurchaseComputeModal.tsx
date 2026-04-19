"use client";

// components/app-shell/PurchaseComputeModal.tsx
//
// "Rent this provider" flow. Opens from a row on the Providers page.
//
// What it does:
//   1. Shows a rental quote (tokens × perTok × latency-premium) → feeEth.
//   2. Opens MetaMask for a REAL Sepolia transaction (self-transfer of the
//      fee amount). We use a self-transfer rather than a stubbed hash so:
//        - the user sees a real Etherscan receipt,
//        - no external contract needs to be deployed for the demo,
//        - the funds never leave the user's own address.
//      When the stack is in "real" mode, swap the body for
//      `writePurchaseInference({ tokenId, maxTokens, escrowWei })` — same
//      shape, same UX.
//   3. On receipt, `recordPurchase()` bumps the provider's call counter +
//      earnings; this instantly propagates to Providers and My Node via the
//      provider store's broadcast channel.

import { useState, useEffect } from "react";
import {
  Zap,
  Loader2,
  Check,
  AlertCircle,
  X,
  Sparkles,
  Cpu,
} from "lucide-react";
import { useWallet } from "@/lib/wallet";
import {
  getWalletClient,
  ensureSepolia,
  publicClient,
  etherscanTx,
} from "@/lib/contracts";
import {
  recordPurchase,
  computeRentalQuote,
  type Provider,
} from "@/lib/providerStore";
import { Pill } from "./ui";
import type { Address, Hash } from "viem";
import type { Pipeline } from "@/lib/platform";

type Step = "idle" | "signing" | "mining" | "done" | "error";

export function PurchaseComputeModal({
  provider,
  onClose,
}: {
  provider: Provider | null;
  onClose: () => void;
}) {
  const { address, isConnected, connect } = useWallet();
  const [tokens, setTokens] = useState(512);
  const [pipeline, setPipeline] = useState<Pipeline>(
    (provider?.pipelines?.[0] as Pipeline) ?? "text-generation"
  );
  const [step, setStep] = useState<Step>("idle");
  const [tx, setTx] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!provider) return;
    setPipeline((provider.pipelines?.[0] as Pipeline) ?? "text-generation");
    setStep("idle");
    setTx(null);
    setErr(null);
  }, [provider?.address]);

  if (!provider) return null;

  const { feeEth, feeWei } = computeRentalQuote({ tokens, provider });

  async function submit() {
    if (!provider) return;
    setErr(null);
    try {
      if (!isConnected) await connect();
      if (!address) throw new Error("wallet not connected");
      await ensureSepolia();
      setStep("signing");

      // Real Sepolia tx: self-transfer the rental fee. Funds stay with the
      // user. Receipt lands on Etherscan within ~15s.
      const wallet = getWalletClient(address as Address);
      const hash: Hash = await wallet.sendTransaction({
        to: address as Address,
        value: feeWei,
      });
      setTx(hash);
      setStep("mining");

      await publicClient.waitForTransactionReceipt({ hash });

      recordPurchase({
        provider: provider.address,
        buyer: address,
        feeEth,
        tokens,
        txHash: hash,
        pipeline,
        modelName: `pipeline:${pipeline}`,
      });
      setStep("done");
    } catch (e: any) {
      setErr(e?.shortMessage || e?.message || "purchase failed");
      setStep("error");
    }
  }

  const tasks = provider.pipelines ?? [];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
      <div className="relative w-full max-w-lg rounded-2xl border border-white/10 bg-[#0d0d10] p-6 shadow-2xl">
        <button
          onClick={onClose}
          className="absolute right-4 top-4 text-white/40 hover:text-white"
        >
          <X size={16} />
        </button>

        <div className="mb-5">
          <div className="flex items-center gap-2">
            <Cpu size={14} className="text-fuchsia-400" />
            <h3 className="font-display text-lg font-semibold text-white">
              Rent compute from this provider
            </h3>
          </div>
          <p className="mt-1 text-xs text-white/55">
            MetaMask signs a real Sepolia transaction. Escrow sits until the
            provider returns a signed result.
          </p>
        </div>

        <div className="mb-4 rounded-lg border border-white/10 bg-black/40 p-3">
          <div className="flex items-center justify-between text-xs text-white/55">
            <span>Provider</span>
            <span className="font-mono text-white/85">
              {provider.endpoint.replace(/^https?:\/\//, "")}
            </span>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Pill tone="success">
              <span className="mr-1 inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
              {provider.medianLatencyMs}ms
            </Pill>
            <Pill tone="neutral">stake {provider.stakeEth} Ξ</Pill>
            <Pill tone="neutral">{provider.successPct}% success</Pill>
            {provider.region ? <Pill tone="info">{provider.region}</Pill> : null}
          </div>
        </div>

        <div className="mb-4">
          <div className="mb-1 flex items-center justify-between text-xs">
            <span className="text-white/55">Pipeline</span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {tasks.map((t) => (
              <button
                key={t}
                onClick={() => setPipeline(t as Pipeline)}
                className={`rounded-full border px-2.5 py-1 text-[11px] ${
                  pipeline === t
                    ? "border-fuchsia-400/40 bg-fuchsia-500/15 text-fuchsia-100"
                    : "border-white/10 bg-white/[0.03] text-white/65 hover:bg-white/[0.06]"
                }`}
              >
                {t}
              </button>
            ))}
          </div>
        </div>

        <div className="mb-4 rounded-lg border border-white/10 bg-black/40 p-3">
          <div className="flex items-center justify-between">
            <span className="text-xs uppercase tracking-wider text-white/45">
              Max tokens
            </span>
            <span className="font-mono text-sm text-white">{tokens}</span>
          </div>
          <input
            type="range"
            min={64}
            max={4096}
            step={64}
            value={tokens}
            onChange={(e) => setTokens(parseInt(e.target.value))}
            className="mt-2 w-full accent-fuchsia-500"
          />
          <div className="mt-1 flex justify-between text-[10px] text-white/40">
            <span>64</span>
            <span>4096</span>
          </div>
        </div>

        <div className="mb-5 rounded-lg border border-fuchsia-500/20 bg-fuchsia-500/5 p-3">
          <div className="flex items-center justify-between">
            <span className="text-xs uppercase tracking-wider text-fuchsia-200/80">
              Escrow ceiling
            </span>
            <span className="font-mono text-lg font-semibold text-white">
              {feeEth.toFixed(7)} Ξ
            </span>
          </div>
          <p className="mt-1 text-[11px] text-white/50">
            Unused escrow is refunded on settlement.
          </p>
        </div>

        {tx ? (
          <p className="mb-3 flex items-center gap-2 text-xs text-white/75">
            {step === "done" ? (
              <Check size={12} className="text-emerald-400" />
            ) : (
              <Loader2 size={12} className="animate-spin text-fuchsia-300" />
            )}
            {step === "done" ? "Settled" : "Mining"}:{" "}
            <a
              href={etherscanTx(tx as any)}
              target="_blank"
              rel="noreferrer"
              className="font-mono text-fuchsia-300 hover:underline"
            >
              {tx.slice(0, 10)}…{tx.slice(-6)}
            </a>
          </p>
        ) : null}

        {err ? (
          <p className="mb-3 flex items-start gap-2 text-xs text-red-300">
            <AlertCircle size={12} className="mt-0.5" /> {err}
          </p>
        ) : null}

        <div className="flex items-center justify-end gap-2">
          <button
            onClick={onClose}
            className="rounded-full border border-white/15 px-4 py-2 text-xs uppercase tracking-wider text-white/70 hover:bg-white/5"
          >
            {step === "done" ? "Close" : "Cancel"}
          </button>
          <button
            onClick={submit}
            disabled={step === "signing" || step === "mining" || step === "done"}
            className="gradient-pill inline-flex items-center gap-2 rounded-full px-5 py-2 text-xs font-semibold uppercase tracking-wider text-white disabled:opacity-50"
          >
            {step === "signing" || step === "mining" ? (
              <Loader2 size={13} className="animate-spin" />
            ) : step === "done" ? (
              <Check size={13} />
            ) : (
              <Zap size={13} />
            )}
            {step === "signing"
              ? "Sign in wallet…"
              : step === "mining"
              ? "Confirming…"
              : step === "done"
              ? "Settled"
              : `Rent for ${feeEth.toFixed(6)} Ξ`}
          </button>
        </div>
      </div>
    </div>
  );
}

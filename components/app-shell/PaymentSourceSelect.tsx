"use client";

// PaymentSourceSelect — segmented control letting users choose between
// paying from their MetaMask wallet (EOA) or their on-chain UserWallet credit.
//
// Auto-disables options that can't cover the cost. Always notes that gas
// fees come from MetaMask regardless of the funding choice.

import { useEffect, useState, useCallback } from "react";
import { Wallet, CreditCard, AlertTriangle } from "lucide-react";
import { useWallet } from "@/lib/wallet";
import {
  readUserWalletBalance,
  readUserWalletRemaining,
  formatEther,
} from "@/lib/contracts";
import type { Address } from "viem";

export type PaymentSource = "eoa" | "wallet";

interface Props {
  /** The cost of the action in wei. */
  costWei: bigint;
  /** Callback when user changes the funding source. */
  onChange: (source: PaymentSource) => void;
  /** Currently selected source. */
  value: PaymentSource;
  /** Optional: hide the component when cost is 0 (subscriber sessions). */
  hide?: boolean;
}

export function PaymentSourceSelect({ costWei, onChange, value, hide }: Props) {
  const { address, balanceEth } = useWallet();
  const [walletBal, setWalletBal] = useState<bigint>(0n);
  const [dailyLeft, setDailyLeft] = useState<bigint | null>(null);

  const refresh = useCallback(async () => {
    if (!address) return;
    try {
      const [bal, rem] = await Promise.all([
        readUserWalletBalance(address as Address),
        readUserWalletRemaining(address as Address),
      ]);
      setWalletBal(bal);
      setDailyLeft(rem.daily);
    } catch {}
  }, [address]);

  useEffect(() => {
    refresh();
    const id = setInterval(refresh, 10_000);
    return () => clearInterval(id);
  }, [refresh]);

  if (hide) return null;

  const eoaEth = balanceEth ?? 0;
  const costEth = parseFloat(formatEther(costWei));
  const walletEth = parseFloat(formatEther(walletBal));

  const eoaOk = eoaEth >= costEth;
  const walletOk = walletBal >= costWei;

  // Daily limit check: if dailyLeft < costWei, wallet can't pay even if balance suffices.
  const dailyOk =
    dailyLeft === null ||
    dailyLeft ===
      BigInt(
        "0xffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff"
      ) // type(uint256).max = no limit
      ? true
      : dailyLeft >= costWei;
  const walletCanPay = walletOk && dailyOk;

  // Auto-select: if chosen source becomes infeasible, flip to the other.
  useEffect(() => {
    if (value === "wallet" && !walletCanPay && eoaOk) onChange("eoa");
    if (value === "eoa" && !eoaOk && walletCanPay) onChange("wallet");
  }, [value, walletCanPay, eoaOk, onChange]);

  const dailyRemStr =
    dailyLeft !== null &&
    dailyLeft !==
      BigInt(
        "0xffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff"
      )
      ? `(daily ${parseFloat(formatEther(dailyLeft)).toFixed(4)} Ξ left)`
      : "";

  return (
    <div className="space-y-2">
      <div className="text-[11px] font-medium uppercase tracking-wider text-white/45">
        Pay from
      </div>
      <div className="grid grid-cols-2 gap-2">
        {/* EOA option */}
        <button
          type="button"
          onClick={() => eoaOk && onChange("eoa")}
          disabled={!eoaOk}
          className={`group relative rounded-lg border px-3 py-2.5 text-left text-xs transition-all ${
            value === "eoa"
              ? "border-fuchsia-500/50 bg-fuchsia-500/10 ring-1 ring-fuchsia-500/30"
              : "border-white/10 bg-white/[0.02] hover:bg-white/[0.05]"
          } disabled:cursor-not-allowed disabled:opacity-35`}
        >
          <div className="flex items-center gap-2">
            <Wallet size={14} className="text-fuchsia-400" />
            <span className="font-medium text-white">MetaMask</span>
          </div>
          <div className="mt-1 font-mono text-[11px] text-white/55">
            {eoaEth.toFixed(4)} Ξ
          </div>
          {value === "eoa" && (
            <div className="absolute right-2 top-2 h-2 w-2 rounded-full bg-fuchsia-400" />
          )}
        </button>

        {/* Wallet option */}
        <button
          type="button"
          onClick={() => walletCanPay && onChange("wallet")}
          disabled={!walletCanPay}
          className={`group relative rounded-lg border px-3 py-2.5 text-left text-xs transition-all ${
            value === "wallet"
              ? "border-emerald-500/50 bg-emerald-500/10 ring-1 ring-emerald-500/30"
              : "border-white/10 bg-white/[0.02] hover:bg-white/[0.05]"
          } disabled:cursor-not-allowed disabled:opacity-35`}
        >
          <div className="flex items-center gap-2">
            <CreditCard size={14} className="text-emerald-400" />
            <span className="font-medium text-white">UserWallet</span>
          </div>
          <div className="mt-1 font-mono text-[11px] text-white/55">
            {walletEth.toFixed(4)} Ξ {dailyRemStr}
          </div>
          {value === "wallet" && (
            <div className="absolute right-2 top-2 h-2 w-2 rounded-full bg-emerald-400" />
          )}
        </button>
      </div>

      {/* Gas note — always visible */}
      <div className="flex items-center gap-1.5 rounded-md bg-amber-500/5 px-2.5 py-1.5 text-[10px] text-amber-300/70">
        <AlertTriangle size={10} className="shrink-0" />
        Gas fees always come from MetaMask.
      </div>
    </div>
  );
}

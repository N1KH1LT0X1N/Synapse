"use client";

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { Wallet, ShieldCheck, Sparkles } from "lucide-react";
import { useWallet } from "@/lib/wallet";
import { Panel } from "@/components/app-shell/ui";

export default function LoginPage() {
  return (
    <Suspense fallback={null}>
      <LoginInner />
    </Suspense>
  );
}

function LoginInner() {
  const { isConnected, connect } = useWallet();
  const router = useRouter();
  const sp = useSearchParams();
  const next = sp.get("next") ?? "/dashboard";
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (isConnected) router.replace(next);
  }, [isConnected, next, router]);

  async function handle(provider: string) {
    setBusy(true);
    try {
      await connect();
      router.replace(next);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-1 items-center justify-center px-4 py-10">
      <Panel bracket className="w-full max-w-md">
        <div className="mb-6 text-center">
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-gradient-to-br from-[#7b2ff7] via-[#f107a3] to-[#ff6b00]">
            <Wallet size={20} />
          </div>
          <h1 className="font-display text-2xl font-semibold tracking-tight">
            Connect to Synapse
          </h1>
          <p className="mt-1 text-sm text-white/55">
            One wallet is your account, your inventory and your billing.
          </p>
        </div>

        <div className="space-y-2">
          {[
            { name: "MetaMask", color: "from-[#f97316] to-[#ea580c]" },
            { name: "WalletConnect", color: "from-[#3b82f6] to-[#1d4ed8]" },
            { name: "Coinbase Wallet", color: "from-[#2563eb] to-[#1e3a8a]" },
          ].map((w) => (
            <button
              key={w.name}
              onClick={() => handle(w.name)}
              disabled={busy}
              className="group flex w-full items-center justify-between rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3 transition hover:border-white/20 hover:bg-white/[0.06] disabled:opacity-60"
            >
              <span className="flex items-center gap-3 text-sm text-white">
                <span
                  className={`h-7 w-7 rounded-md bg-gradient-to-br ${w.color}`}
                />
                {w.name}
              </span>
              <span className="text-xs text-white/45 group-hover:text-white">
                →
              </span>
            </button>
          ))}
        </div>

        <div className="mt-6 grid grid-cols-2 gap-3 text-xs text-white/55">
          <div className="flex items-start gap-2 rounded-lg border border-white/[0.06] bg-white/[0.02] p-3">
            <ShieldCheck size={14} className="mt-0.5 text-emerald-400" />
            <span>Permissionless. Synapse never holds your keys.</span>
          </div>
          <div className="flex items-start gap-2 rounded-lg border border-white/[0.06] bg-white/[0.02] p-3">
            <Sparkles size={14} className="mt-0.5 text-fuchsia-400" />
            <span>Pay per call or subscribe — settled on Sepolia.</span>
          </div>
        </div>

        <p className="mt-5 text-center text-[11px] text-white/40">
          Don&apos;t have a wallet? Try{" "}
          <a
            className="text-white/70 underline"
            href="https://metamask.io"
            target="_blank"
            rel="noreferrer"
          >
            MetaMask
          </a>{" "}
          or{" "}
          <Link href="/browse" className="text-white/70 underline">
            keep browsing
          </Link>
          .
        </p>
      </Panel>
    </div>
  );
}

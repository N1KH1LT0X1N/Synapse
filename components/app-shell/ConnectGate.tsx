"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Wallet } from "lucide-react";
import { useWallet } from "@/lib/wallet";

export function ConnectGate({
  children,
  title = "Wallet required",
}: {
  children: React.ReactNode;
  title?: string;
}) {
  const { isConnected, connect } = useWallet();
  const [hydrated, setHydrated] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => setHydrated(true), []);
  if (!hydrated) return null;

  if (isConnected) return <>{children}</>;

  return (
    <div className="flex flex-1 items-center justify-center px-6 py-16">
      <div className="bracket-card rounded-2xl p-10 text-center max-w-md">
        <span className="br-tr" />
        <span className="br-bl" />
        <div className="mx-auto mb-5 flex h-14 w-14 items-center justify-center rounded-full bg-gradient-to-br from-[#7b2ff7] via-[#f107a3] to-[#ff6b00]">
          <Wallet size={22} />
        </div>
        <h2 className="font-display text-xl text-white">{title}</h2>
        <p className="mt-2 text-sm text-white/60">
          Connect a wallet to access this page. We&apos;ll generate a Sepolia
          session for the demo.
        </p>
        <div className="mt-6 flex items-center justify-center gap-3">
          <button
            onClick={async () => {
              setBusy(true);
              try {
                await connect();
              } finally {
                setBusy(false);
              }
            }}
            disabled={busy}
            className="gradient-pill rounded-full px-5 py-2.5 text-xs font-semibold uppercase tracking-wider text-white disabled:opacity-60"
          >
            {busy ? "Connecting…" : "Connect Wallet"}
          </button>
          <Link
            href="/browse"
            className="rounded-full border border-white/15 px-5 py-2.5 text-xs uppercase tracking-wider text-white/80 hover:bg-white/5"
          >
            Browse anyway
          </Link>
        </div>
      </div>
    </div>
  );
}

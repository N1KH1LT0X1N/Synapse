"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import {
  Search,
  Bell,
  Settings as SettingsIcon,
  Fuel,
  ChevronDown,
} from "lucide-react";
import { useWallet, shortAddress } from "@/lib/wallet";

export function TopBar() {
  const { address, ensName, balanceEth, isConnected, connect, disconnect } =
    useWallet();
  const router = useRouter();
  const [connecting, setConnecting] = useState(false);
  const [connectError, setConnectError] = useState<string | null>(null);
  const [gas, setGas] = useState(12);
  const [eth, setEth] = useState(3241);
  const [q, setQ] = useState("");

  // small live-feel jitter on the gas + ETH chips
  useEffect(() => {
    const t = setInterval(() => {
      setGas((g) =>
        Math.max(
          4,
          Math.min(45, Math.round((g + (Math.random() - 0.5) * 2) * 10) / 10)
        )
      );
      setEth((e) =>
        Math.max(800, Math.round((e + (Math.random() - 0.5) * 6) * 100) / 100)
      );
    }, 6000);
    return () => clearInterval(t);
  }, []);

  async function handleConnect() {
    setConnectError(null);
    setConnecting(true);
    try {
      await connect();
    } catch (error: any) {
      setConnectError(error?.message || "Failed to connect wallet");
      setTimeout(() => setConnectError(null), 4000);
    } finally {
      setConnecting(false);
    }
  }

  function onSearch(e: React.FormEvent) {
    e.preventDefault();
    if (!q.trim()) return;
    router.push(`/browse?q=${encodeURIComponent(q.trim())}`);
  }

  return (
    <header className="sticky top-0 z-40 flex h-16 items-center gap-3 border-b border-white/[0.06] bg-black/70 px-4 backdrop-blur lg:px-6">
      <div className="flex items-center gap-2">
        <button className="flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.03] px-3 py-1.5 text-xs text-white/80 transition hover:bg-white/[0.06]">
          <span className="h-2 w-2 rounded-full bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.7)]" />
          Sepolia
          <ChevronDown size={12} className="text-white/50" />
        </button>
        <div className="hidden items-center gap-2 rounded-full border border-white/10 bg-white/[0.03] px-3 py-1.5 text-xs text-white/70 sm:flex">
          <Fuel size={12} className="text-white/50" />
          <span className="text-white/50">Gas</span>
          <span className="font-mono text-white">{gas} gwei</span>
        </div>
        <div className="hidden items-center gap-2 rounded-full border border-white/10 bg-white/[0.03] px-3 py-1.5 text-xs text-white/70 md:flex">
          <span className="text-white/50">ETH</span>
          <span className="font-mono text-white">${eth.toLocaleString()}</span>
        </div>
      </div>

      <form
        onSubmit={onSearch}
        className="ml-auto hidden w-[340px] items-center gap-2 rounded-full border border-white/10 bg-white/[0.03] px-3 py-1.5 md:flex"
      >
        <Search size={14} className="text-white/45" />
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search models, addresses, txs…"
          className="flex-1 bg-transparent text-xs text-white placeholder:text-white/35 focus:outline-none"
        />
        <kbd className="hidden rounded border border-white/10 bg-white/5 px-1.5 py-0.5 text-[9px] text-white/40 lg:inline">
          ⌘K
        </kbd>
      </form>

      <div className="ml-auto flex items-center gap-2 md:ml-3">
        <button className="rounded-full border border-white/10 bg-white/[0.03] p-2 text-white/65 transition hover:text-white">
          <Bell size={14} />
        </button>
        <Link
          href="/settings"
          className="rounded-full border border-white/10 bg-white/[0.03] p-2 text-white/65 transition hover:text-white"
        >
          <SettingsIcon size={14} />
        </Link>

        {isConnected ? (
          <div className="group relative">
            <button className="flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.04] py-1.5 pl-1.5 pr-3 text-xs text-white transition hover:bg-white/[0.07]">
              <span className="h-6 w-6 rounded-full bg-gradient-to-br from-[#7b2ff7] via-[#f107a3] to-[#ff6b00]" />
              <span className="hidden flex-col items-end leading-tight sm:flex">
                <span>{ensName ?? shortAddress(address, 4)}</span>
                <span className="font-mono text-[9px] text-white/50">
                  {balanceEth} ETH
                </span>
              </span>
            </button>
            <div className="invisible absolute right-0 top-full mt-2 w-56 rounded-xl border border-white/10 bg-[#0d0d10] p-2 opacity-0 shadow-2xl transition group-hover:visible group-hover:opacity-100">
              <Link
                href={`/profile/${address}`}
                className="block rounded-md px-3 py-2 text-xs text-white/80 hover:bg-white/[0.05]"
              >
                Profile
              </Link>
              <Link
                href="/dashboard"
                className="block rounded-md px-3 py-2 text-xs text-white/80 hover:bg-white/[0.05]"
              >
                Dashboard
              </Link>
              <Link
                href="/settings"
                className="block rounded-md px-3 py-2 text-xs text-white/80 hover:bg-white/[0.05]"
              >
                Settings
              </Link>
              <div className="my-1 border-t border-white/10" />
              <button
                onClick={disconnect}
                className="block w-full rounded-md px-3 py-2 text-left text-xs text-red-300 hover:bg-red-500/10"
              >
                Disconnect
              </button>
            </div>
          </div>
        ) : (
          <button
            onClick={handleConnect}
            disabled={connecting}
            className={`gradient-pill inline-flex items-center justify-center rounded-full px-4 py-2 text-xs font-semibold uppercase tracking-wider text-white shadow-[0_6px_24px_-8px_rgba(241,7,163,0.55)] transition hover:brightness-110 disabled:opacity-60 ${
              connectError ? "border-red-500/50" : ""
            }`}
          >
            {connecting
              ? "Connecting…"
              : connectError
              ? "No wallet found"
              : "Connect Wallet"}
          </button>
        )}
      </div>
    </header>
  );
}

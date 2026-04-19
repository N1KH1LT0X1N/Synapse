"use client";

import { useState } from "react";
import { Copy, Check, ExternalLink } from "lucide-react";
import { shortAddress } from "@/lib/wallet";

export function Panel({
  children,
  className = "",
  bracket = false,
}: {
  children: React.ReactNode;
  className?: string;
  bracket?: boolean;
}) {
  return (
    <div
      className={`relative rounded-2xl border border-white/[0.06] bg-[#0d0d10] p-5 ${
        bracket ? "bracket-card" : ""
      } ${className}`}
    >
      {bracket ? (
        <>
          <span className="br-tr" />
          <span className="br-bl" />
        </>
      ) : null}
      {children}
    </div>
  );
}

export function SectionTitle({
  title,
  hint,
  right,
}: {
  title: string;
  hint?: string;
  right?: React.ReactNode;
}) {
  return (
    <div className="mb-4 flex items-end justify-between gap-4">
      <div>
        <h2 className="font-display text-lg font-semibold tracking-tight text-white">
          {title}
        </h2>
        {hint ? <p className="mt-0.5 text-xs text-white/45">{hint}</p> : null}
      </div>
      {right ? <div>{right}</div> : null}
    </div>
  );
}

export function AddressChip({
  address,
  chars = 4,
  withCopy = true,
  className = "",
}: {
  address: string;
  chars?: number;
  withCopy?: boolean;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);
  function copy(e: React.MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    navigator.clipboard.writeText(address).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    });
  }
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-md border border-white/10 bg-white/[0.04] px-2 py-0.5 font-mono text-[11px] text-white/80 ${className}`}
    >
      {shortAddress(address, chars)}
      {withCopy ? (
        <button onClick={copy} className="text-white/40 hover:text-white">
          {copied ? <Check size={11} /> : <Copy size={11} />}
        </button>
      ) : null}
    </span>
  );
}

export function Pill({
  children,
  tone = "neutral",
}: {
  children: React.ReactNode;
  tone?: "neutral" | "success" | "warn" | "danger" | "info" | "brand";
}) {
  const tones: Record<string, string> = {
    neutral: "border-white/10 bg-white/[0.04] text-white/75",
    success: "border-emerald-500/20 bg-emerald-500/10 text-emerald-300",
    warn: "border-amber-400/20 bg-amber-400/10 text-amber-300",
    danger: "border-red-500/20 bg-red-500/10 text-red-300",
    info: "border-sky-500/20 bg-sky-500/10 text-sky-300",
    brand: "border-fuchsia-500/30 bg-fuchsia-500/10 text-fuchsia-200",
  };
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-medium uppercase tracking-wider ${tones[tone]}`}
    >
      {children}
    </span>
  );
}

export function StatCard({
  label,
  value,
  sub,
  accent,
}: {
  label: string;
  value: React.ReactNode;
  sub?: React.ReactNode;
  accent?: "up" | "down";
}) {
  return (
    <div className="rounded-xl border border-white/[0.06] bg-[#0d0d10] p-4">
      <div className="text-[11px] uppercase tracking-wider text-white/45">
        {label}
      </div>
      <div className="mt-1 font-display text-2xl font-semibold tracking-tight text-white">
        {value}
      </div>
      {sub ? (
        <div
          className={`mt-1 text-xs ${
            accent === "up"
              ? "text-emerald-400"
              : accent === "down"
              ? "text-red-400"
              : "text-white/50"
          }`}
        >
          {sub}
        </div>
      ) : null}
    </div>
  );
}

export function TxLink({ hash }: { hash: string }) {
  return (
    <a
      href={`https://sepolia.etherscan.io/tx/${hash}`}
      target="_blank"
      rel="noreferrer"
      className="inline-flex items-center gap-1 font-mono text-[11px] text-fuchsia-300 hover:underline"
    >
      {hash.slice(0, 10)}…{hash.slice(-6)}
      <ExternalLink size={10} />
    </a>
  );
}

export function fakeTxHash(): string {
  const chars = "0123456789abcdef";
  let out = "0x";
  for (let i = 0; i < 64; i++) out += chars[Math.floor(Math.random() * 16)];
  return out;
}

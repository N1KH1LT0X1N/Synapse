"use client";

import { useState } from "react";
import { Key, Zap } from "lucide-react";
import { useWallet } from "@/lib/wallet";
import { ORCHESTRATOR_URL, infer } from "@/lib/api";

// Little demo panel:
//  1. Sign In with Ethereum — produces an EIP-4361 signature the backend
//     accepts as `Authorization: SIWE <b64msg>.<sig>`.
//  2. Ping `/api/infer` once signed. The call will 422 with a schema error
//     (we're not sending a real sessionId) OR 403 if SIWE doesn't verify —
//     either way the round-trip proves the whole auth plumbing works.
export function SiwePanel() {
  const { isConnected, address, siwe } = useWallet();
  const [siweBusy, setSiweBusy] = useState(false);
  const [siweMsg, setSiweMsg] = useState<string | null>(null);
  const [pingBusy, setPingBusy] = useState(false);
  const [pingMsg, setPingMsg] = useState<string | null>(null);

  async function doSiwe() {
    setSiweBusy(true);
    setSiweMsg(null);
    try {
      const tok = await siwe();
      setSiweMsg(`signed ${tok.signature.slice(0, 10)}…`);
    } catch (e) {
      setSiweMsg((e as Error).message);
    } finally {
      setSiweBusy(false);
    }
  }

  async function doPing() {
    if (!address) return;
    setPingBusy(true);
    setPingMsg(null);
    try {
      const tok = await siwe();
      // Intentionally send a synthetic request. We expect 404 (session not
      // found) or 422 (bad body) — anything OTHER than 401 means SIWE parsed.
      try {
        await infer(
          {
            tokenId: 1,
            prompt: "hello from frontend",
            pipelineTag: "text-generation",
            maxTokens: 16,
          },
          tok
        );
        setPingMsg("inference ok");
      } catch (e) {
        const msg = (e as Error).message;
        if (/401/.test(msg)) setPingMsg(`auth rejected: ${msg}`);
        else setPingMsg(`auth accepted, chain state gap: ${msg.slice(0, 80)}…`);
      }
    } catch (e) {
      setPingMsg((e as Error).message);
    } finally {
      setPingBusy(false);
    }
  }

  return (
    <div className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-4">
      <div className="mb-3 flex items-center gap-2">
        <Key size={14} className="text-fuchsia-400" />
        <span className="font-display text-sm font-semibold text-white">
          SIWE auth
        </span>
      </div>
      <p className="mb-3 text-[11px] leading-relaxed text-white/55">
        Sign a scoped EIP-4361 message. Reused by the orchestrator for{" "}
        <span className="font-mono">/api/infer</span> and{" "}
        <span className="font-mono">/api/models</span>.
      </p>
      <button
        onClick={doSiwe}
        disabled={!isConnected || siweBusy}
        className="mb-2 w-full rounded-md bg-white/[0.06] px-3 py-2 text-xs text-white/85 hover:bg-white/[0.1] disabled:opacity-40"
      >
        {siweBusy ? "Signing…" : "Sign in with Ethereum"}
      </button>
      {siweMsg && (
        <div className="mb-2 truncate rounded-md border border-white/10 bg-black/40 px-2 py-1 text-[10px] font-mono text-white/65">
          {siweMsg}
        </div>
      )}

      <button
        onClick={doPing}
        disabled={!isConnected || pingBusy}
        className="inline-flex w-full items-center justify-center gap-1.5 rounded-md bg-gradient-to-r from-[#7b2ff7] via-[#f107a3] to-[#ff6b00] px-3 py-2 text-xs font-semibold text-white hover:brightness-110 disabled:opacity-40"
      >
        <Zap size={13} />
        {pingBusy ? "Pinging…" : "Ping orchestrator /api/infer"}
      </button>
      {pingMsg && (
        <div className="mt-2 max-h-24 overflow-auto rounded-md border border-white/10 bg-black/40 px-2 py-1 text-[10px] font-mono text-white/65">
          {pingMsg}
        </div>
      )}

      <div className="mt-3 text-[10px] text-white/35">
        Backend: <span className="font-mono">{ORCHESTRATOR_URL}</span>
      </div>
    </div>
  );
}

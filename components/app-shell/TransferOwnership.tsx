"use client";

// TransferOwnership — owner-only panel. Calls ModelNFT.safeTransferFrom,
// flipping ERC-721 ownership on-chain. After mined, triggers parent refresh.

import { useState } from "react";
import { ArrowRightLeft, Loader2, AlertCircle, Check, Crown } from "lucide-react";
import { isAddress, type Address } from "viem";
import { useWallet } from "@/lib/wallet";
import { writeTransferModel, waitReceipt } from "@/lib/contracts";
import { Panel, SectionTitle, Pill, TxLink } from "./ui";
import type { PlatformModel } from "@/lib/platform";

type Status =
  | { kind: "idle" }
  | { kind: "signing" }
  | { kind: "mining"; tx: string }
  | { kind: "done"; tx: string }
  | { kind: "error"; msg: string };

export function TransferOwnership({
  model,
  onTransferred,
}: {
  model: PlatformModel;
  onTransferred?: () => void;
}) {
  const { address, isConnected } = useWallet();
  const [recipient, setRecipient] = useState("");
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const [confirm, setConfirm] = useState(false);

  const isOwner =
    isConnected &&
    address &&
    address.toLowerCase() === model.owner.toLowerCase();
  if (!isOwner) return null;

  const valid = isAddress(recipient);
  const selfTransfer =
    valid && recipient.toLowerCase() === model.owner.toLowerCase();
  const busy = status.kind === "signing" || status.kind === "mining";

  async function onTransfer() {
    if (!address || !valid || selfTransfer) return;
    setStatus({ kind: "signing" });
    try {
      const hash = await writeTransferModel({
        account: address as Address,
        from: address as Address,
        to: recipient as Address,
        tokenId: BigInt(model.id),
      });
      setStatus({ kind: "mining", tx: hash });
      await waitReceipt(hash);
      setStatus({ kind: "done", tx: hash });
      setConfirm(false);
      setRecipient("");
      onTransferred?.();
    } catch (e: any) {
      setStatus({
        kind: "error",
        msg: e?.shortMessage || e?.message || "failed",
      });
    }
  }

  return (
    <Panel>
      <SectionTitle
        title="Transfer ownership"
        hint="Hand this NFT to another wallet. Irreversible."
        right={
          <Pill tone="warn">
            <Crown size={10} className="mr-1" />
            owner only
          </Pill>
        }
      />
      <div className="space-y-3 text-sm">
        <label className="block">
          <span className="mb-1 block text-[11px] uppercase tracking-wider text-white/50">
            Recipient address
          </span>
          <input
            value={recipient}
            onChange={(e) => {
              setRecipient(e.target.value.trim());
              setConfirm(false);
            }}
            placeholder="0x…"
            spellCheck={false}
            autoComplete="off"
            className="w-full rounded-lg border border-white/10 bg-black/40 px-3 py-2 font-mono text-xs text-white placeholder:text-white/30 focus:border-fuchsia-500/50 focus:outline-none"
            disabled={busy}
          />
          {recipient && !valid ? (
            <span className="mt-1 block text-[10px] text-red-300">
              not a valid EVM address
            </span>
          ) : null}
          {selfTransfer ? (
            <span className="mt-1 block text-[10px] text-amber-300">
              that's you — pick a different wallet
            </span>
          ) : null}
        </label>

        {confirm ? (
          <div className="rounded-lg border border-amber-400/30 bg-amber-400/5 p-3 text-[11px] text-amber-100">
            <div className="mb-1 font-semibold uppercase tracking-wider">
              Confirm transfer
            </div>
            You are about to hand model <span className="font-mono">#{model.id}</span>{" "}
            to{" "}
            <span className="font-mono">
              {recipient.slice(0, 8)}…{recipient.slice(-6)}
            </span>
            . You will lose owner rights permanently.
          </div>
        ) : null}

        <button
          onClick={() => (confirm ? onTransfer() : setConfirm(true))}
          disabled={!valid || selfTransfer || busy}
          className="gradient-pill inline-flex w-full items-center justify-center gap-2 rounded-full px-4 py-2 text-xs font-semibold uppercase tracking-wider text-white disabled:opacity-50"
        >
          {busy ? (
            <Loader2 size={12} className="animate-spin" />
          ) : (
            <ArrowRightLeft size={12} />
          )}
          {status.kind === "signing"
            ? "Confirm in wallet…"
            : status.kind === "mining"
            ? "Mining transfer…"
            : confirm
            ? "Yes, transfer now"
            : "Transfer ownership"}
        </button>

        {(status.kind === "mining" || status.kind === "done") && status.tx ? (
          <div className="text-[11px] text-white/65">
            tx <TxLink hash={status.tx} />
          </div>
        ) : null}
        {status.kind === "done" ? (
          <div className="flex items-center gap-1 text-[11px] text-emerald-300">
            <Check size={11} /> Ownership transferred.
          </div>
        ) : null}
        {status.kind === "error" ? (
          <div className="flex items-start gap-1 text-[11px] text-red-300">
            <AlertCircle size={11} className="mt-0.5" /> {status.msg}
          </div>
        ) : null}
      </div>
    </Panel>
  );
}

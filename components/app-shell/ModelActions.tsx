"use client";

// ModelActions — real on-chain action widgets that the model-detail page composes.
// All three call the live Marketplace contract and surface the real Etherscan tx.

import { useEffect, useState } from "react";
import { Crown, Unlock, Zap, Loader2, AlertCircle, Check } from "lucide-react";
import { useWallet } from "@/lib/wallet";
import {
  readCollaborators,
  readSubscriptionExpiry,
  writeSubscribe,
  writeSubscribeFromWallet,
  writeSetCollaborators,
  waitReceipt,
  parseEther,
  formatEther,
} from "@/lib/contracts";
import { Panel, SectionTitle, Pill, AddressChip, TxLink } from "./ui";
import { PaymentSourceSelect, type PaymentSource } from "./PaymentSourceSelect";
import { TeamSplitEditor, teamSplitIsValid, type TeamRow } from "./TeamSplitEditor";
import type { Address } from "viem";
import type { PlatformModel } from "@/lib/platform";

type Status = {
  kind: "idle" | "signing" | "mining" | "done" | "error";
  tx?: string;
  msg?: string;
};

// ---------------------------------------------------------------------------
// Subscribe panel — only rendered if subscriptionPerDayEth > 0
// ---------------------------------------------------------------------------

export function SubscribePanel({ model }: { model: PlatformModel }) {
  const { address, isConnected } = useWallet();
  const [days, setDays] = useState<number>(30);
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const [paySource, setPaySource] = useState<PaymentSource>("eoa");
  const [expiry, setExpiry] = useState<number | null>(null);

  useEffect(() => {
    if (!address) {
      setExpiry(null);
      return;
    }
    let cancelled = false;
    readSubscriptionExpiry(BigInt(model.id), address as Address)
      .then((e) => {
        if (!cancelled) setExpiry(e);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [address, model.id, status]);

  if (!model.subscriptionPerDayEth || model.subscriptionPerDayEth === 0)
    return null;

  const costEth = model.subscriptionPerDayEth * days;
  const nowSec = Math.floor(Date.now() / 1000);
  const active = expiry && expiry > nowSec;
  const daysLeft = active
    ? Math.ceil(((expiry as number) - nowSec) / 86400)
    : 0;

  async function onSubscribe() {
    if (!address) return;
    setStatus({ kind: "signing", msg: "Waiting for signature…" });
    try {
      const costWei = parseEther(costEth.toString());
      let hash;
      if (paySource === "wallet") {
        hash = await writeSubscribeFromWallet({
          account: address as Address,
          tokenId: BigInt(model.id),
          daysCount: days,
          costWei,
        });
      } else {
        hash = await writeSubscribe({
          account: address as Address,
          tokenId: BigInt(model.id),
          daysCount: days,
          costWei,
        });
      }
      setStatus({ kind: "mining", tx: hash, msg: "Mining subscription tx…" });
      await waitReceipt(hash);
      setStatus({ kind: "done", tx: hash, msg: `Subscribed for ${days} days` });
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
        title="Subscription"
        hint={
          active
            ? `Active · ${daysLeft}d remaining`
            : `${model.subscriptionPerDayEth} Ξ / day`
        }
        right={active ? <Pill tone="success">active</Pill> : null}
      />
      <div className="space-y-3 text-sm">
        <div>
          <div className="mb-1 flex items-center justify-between text-xs text-white/55">
            <span>Duration</span>
            <span className="font-mono text-white">{days} days</span>
          </div>
          <input
            type="range"
            min={1}
            max={365}
            value={days}
            onChange={(e) => setDays(parseInt(e.target.value))}
            className="w-full accent-fuchsia-500"
            disabled={status.kind === "signing" || status.kind === "mining"}
          />
        </div>
        <div className="flex items-center justify-between rounded-lg border border-white/10 bg-black/40 px-3 py-2 text-xs">
          <span className="text-white/55">Total</span>
          <span className="font-mono text-white">{costEth.toFixed(6)} Ξ</span>
        </div>
        <PaymentSourceSelect
          costWei={parseEther(costEth.toString())}
          value={paySource}
          onChange={setPaySource}
        />
        <button
          onClick={onSubscribe}
          disabled={
            !isConnected ||
            status.kind === "signing" ||
            status.kind === "mining"
          }
          className="gradient-pill inline-flex w-full items-center justify-center gap-2 rounded-full px-4 py-2 text-xs font-semibold uppercase tracking-wider text-white disabled:opacity-50"
        >
          {status.kind === "signing" || status.kind === "mining" ? (
            <Loader2 size={12} className="animate-spin" />
          ) : (
            <Zap size={12} />
          )}
          {status.kind === "signing"
            ? "Confirm in wallet…"
            : status.kind === "mining"
            ? "Mining…"
            : active
            ? `Extend by ${days} days`
            : `Subscribe (${costEth.toFixed(6)} Ξ)`}
        </button>
        {status.tx ? (
          <div className="text-[11px] text-white/65">
            tx <TxLink hash={status.tx} />
          </div>
        ) : null}
        {status.kind === "done" ? (
          <div className="flex items-center gap-1 text-[11px] text-emerald-300">
            <Check size={11} /> {status.msg}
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

// ---------------------------------------------------------------------------
// Team collaborators manager — owner only
// ---------------------------------------------------------------------------

export function TeamManager({ model }: { model: PlatformModel }) {
  const { address, isConnected } = useWallet();
  const [rows, setRows] = useState<TeamRow[]>([]);
  const [originalRows, setOriginalRows] = useState<TeamRow[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [status, setStatus] = useState<Status>({ kind: "idle" });

  const isOwner =
    isConnected &&
    address &&
    address.toLowerCase() === model.owner.toLowerCase();

  useEffect(() => {
    if (!isOwner) return;
    readCollaborators(BigInt(model.id))
      .then((c) => {
        let loaded: TeamRow[];
        if (c.addresses.length === 0) {
          loaded = [{ address: model.owner, bps: 10_000, locked: false }];
        } else {
          loaded = (c.addresses as string[]).map((a, i) => ({
            address: a,
            bps: Number(c.bps[i]),
            locked: false
          }));
        }
        setRows(loaded);
        setOriginalRows(loaded);
        setLoaded(true);
      })
      .catch(() => setLoaded(true));
  }, [isOwner, model.id, model.owner]);

  if (!isOwner) return null;

  const ok = teamSplitIsValid(rows);
  const busy = status.kind === "signing" || status.kind === "mining";
  const dirty = JSON.stringify(rows.map(stripRow)) !== JSON.stringify(originalRows.map(stripRow));

  async function save() {
    if (!address || !ok) return;
    setStatus({ kind: "signing", msg: "Waiting for signature…" });
    try {
      const hash = await writeSetCollaborators({
        account: address as Address,
        tokenId: BigInt(model.id),
        payees: rows.map((r) => r.address as Address),
        bps: rows.map((r) => r.bps)
      });
      setStatus({ kind: "mining", tx: hash, msg: "Writing splits on-chain…" });
      await waitReceipt(hash);
      setStatus({ kind: "done", tx: hash, msg: "Revenue split updated" });
      setOriginalRows(rows);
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
        title="Team ownership"
        hint="Update the on-chain revenue split. Every settled inference pays these addresses automatically."
        right={
          <Pill tone="brand">
            <Crown size={10} className="mr-1" />
            owner
          </Pill>
        }
      />
      {!loaded ? (
        <div className="flex items-center justify-center py-6 text-xs text-white/55">
          <Loader2 size={12} className="mr-1 animate-spin" /> Loading splits…
        </div>
      ) : (
        <div className="space-y-3">
          <TeamSplitEditor
            rows={rows}
            onChange={setRows}
            creatorAddress={address ?? null}
            disabled={busy}
            maxRows={10}
          />
          <div className="flex items-center gap-2">
            <button
              onClick={save}
              disabled={!ok || !dirty || busy}
              className="gradient-pill inline-flex flex-1 items-center justify-center gap-2 rounded-full px-4 py-2 text-xs font-semibold uppercase tracking-wider text-white disabled:opacity-50"
            >
              {busy ? <Loader2 size={12} className="animate-spin" /> : <Unlock size={12} />}
              {status.kind === "signing"
                ? "Confirm in wallet…"
                : status.kind === "mining"
                ? "Mining…"
                : dirty
                ? "Save on-chain split"
                : "No changes"}
            </button>
            {dirty && !busy ? (
              <button
                onClick={() => setRows(originalRows)}
                className="rounded-full border border-white/10 px-3 py-2 text-[11px] uppercase tracking-wider text-white/65 hover:bg-white/[0.05]"
              >
                Reset
              </button>
            ) : null}
          </div>
          {status.tx ? (
            <div className="text-[11px] text-white/65">
              tx <TxLink hash={status.tx} />
            </div>
          ) : null}
          {status.kind === "done" ? (
            <div className="flex items-center gap-1 text-[11px] text-emerald-300">
              <Check size={11} /> {status.msg}
            </div>
          ) : null}
          {status.kind === "error" ? (
            <div className="flex items-start gap-1 text-[11px] text-red-300">
              <AlertCircle size={11} className="mt-0.5" /> {status.msg}
            </div>
          ) : null}
        </div>
      )}
    </Panel>
  );
}

function stripRow(r: TeamRow) {
  return { address: r.address.toLowerCase(), bps: r.bps };
}

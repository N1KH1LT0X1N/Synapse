"use client";

// TeamSplitEditor — reusable, carefully-considered UI for splitting on-chain
// royalties across a team of addresses.
//
// UX goals (what the old bps-number-input got wrong):
//   1. Drag a slider, watch everyone else rebalance in real time — never
//      silently sum to 97% or 103%. Total is enforced to 100% at all times.
//   2. Lock a row so rebalancing can't touch it.
//   3. Add a teammate from your own wallet with one click (no copy-paste).
//   4. Paste clipboard address with one click from the input.
//   5. Validate the address (checksum-normalised) the moment it's entered.
//   6. Surface duplicate/invalid addresses inline — not just at submit.
//
// Data model: bps (basis points, 0..10_000). Display: percent with 2 decimals.
// Total must always equal 10_000; the component guarantees this by auto-
// redistributing any delta to the other unlocked rows (proportional to their
// current share). Edge-cases (all others locked / last row) are clamped.

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Lock,
  Unlock,
  Trash2,
  Plus,
  User,
  Clipboard,
  Check,
  AlertCircle,
  Crown
} from "lucide-react";
import { getAddress, isAddress } from "viem";
import { AddressChip } from "./ui";

export type TeamRow = {
  address: string;
  bps: number;
  locked?: boolean;
  /** Optional label. If absent the first row renders as "You (creator)". */
  label?: string;
};

export type TeamSplitEditorProps = {
  rows: TeamRow[];
  onChange: (next: TeamRow[]) => void;
  /** Connected wallet. Enables one-click "use my wallet" quick-add. */
  creatorAddress?: string | null;
  /** When true the first row's address is considered the creator and cannot be edited. */
  creatorRowLockedAddress?: boolean;
  disabled?: boolean;
  maxRows?: number;
};

const MAX_BPS = 10_000;

// ---------- helpers --------------------------------------------------------

function clampBps(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(MAX_BPS, Math.round(n)));
}

function normalizeAddress(raw: string): { ok: boolean; value: string; error?: string } {
  const trimmed = (raw || "").trim();
  if (!trimmed) return { ok: false, value: trimmed, error: "required" };
  if (!trimmed.startsWith("0x")) return { ok: false, value: trimmed, error: "must start with 0x" };
  if (trimmed.length !== 42) return { ok: false, value: trimmed, error: "must be 42 chars" };
  if (!isAddress(trimmed)) return { ok: false, value: trimmed, error: "invalid address" };
  try {
    return { ok: true, value: getAddress(trimmed) };
  } catch {
    return { ok: false, value: trimmed, error: "invalid checksum" };
  }
}

/** Apply a bps delta to row `idx`, redistributing the negative across the
 *  other unlocked rows proportionally. Returns the rebalanced list. */
function rebalance(rows: TeamRow[], idx: number, nextBps: number): TeamRow[] {
  const clamped = clampBps(nextBps);
  const cur = rows[idx];
  if (!cur) return rows;
  const delta = clamped - cur.bps;
  if (delta === 0) return rows;

  // Who absorbs the delta?
  const absorberIdxs = rows
    .map((_, i) => i)
    .filter((i) => i !== idx && !rows[i].locked);

  if (absorberIdxs.length === 0) {
    // No one to absorb — clamp nextBps so total stays 10_000.
    const sumOthers = rows.reduce((a, b, i) => (i === idx ? a : a + b.bps), 0);
    const clampedNext = MAX_BPS - sumOthers;
    return rows.map((r, i) => (i === idx ? { ...r, bps: clampBps(clampedNext) } : r));
  }

  const absorberTotal = absorberIdxs.reduce((a, i) => a + rows[i].bps, 0);
  const next = rows.map((r) => ({ ...r }));
  next[idx].bps = clamped;

  if (absorberTotal === 0) {
    // Even distribution among absorbers.
    const share = Math.floor(-delta / absorberIdxs.length);
    const remainder = -delta - share * absorberIdxs.length;
    absorberIdxs.forEach((i, k) => {
      next[i].bps = clampBps(next[i].bps + share + (k === 0 ? remainder : 0));
    });
  } else {
    // Proportional distribution.
    let distributed = 0;
    absorberIdxs.forEach((i, k) => {
      const portion =
        k === absorberIdxs.length - 1
          ? -delta - distributed // last row soaks rounding error
          : Math.round((next[i].bps / absorberTotal) * -delta);
      next[i].bps = clampBps(next[i].bps + portion);
      distributed += portion;
    });
  }

  // Final correction — if any absorber was clamped to 0 we may be off by a few bps;
  // dump the residual into the first absorber with headroom.
  const sum = next.reduce((a, b) => a + b.bps, 0);
  const residual = MAX_BPS - sum;
  if (residual !== 0) {
    for (const i of absorberIdxs) {
      const candidate = clampBps(next[i].bps + residual);
      if (candidate !== next[i].bps) {
        next[i].bps = candidate;
        break;
      }
    }
  }
  return next;
}

// ---------- component ------------------------------------------------------

export function TeamSplitEditor({
  rows,
  onChange,
  creatorAddress,
  creatorRowLockedAddress = false,
  disabled = false,
  maxRows = 10
}: TeamSplitEditorProps) {
  const total = rows.reduce((a, b) => a + b.bps, 0);
  const sumOk = total === MAX_BPS;

  // Per-row transient UI state (validation messages, paste feedback).
  const [addressErrors, setAddressErrors] = useState<Record<number, string | undefined>>({});
  const [pastedIdx, setPastedIdx] = useState<number | null>(null);

  // Recompute address errors + duplicate detection whenever rows change.
  useEffect(() => {
    const errs: Record<number, string | undefined> = {};
    const seen = new Map<string, number>();
    rows.forEach((r, i) => {
      if (creatorRowLockedAddress && i === 0) return;
      const check = normalizeAddress(r.address);
      if (!check.ok) {
        errs[i] = check.error;
      } else {
        const key = check.value.toLowerCase();
        if (seen.has(key)) errs[i] = "duplicate address";
        else seen.set(key, i);
      }
    });
    setAddressErrors(errs);
  }, [rows, creatorRowLockedAddress]);

  const setRow = useCallback(
    (idx: number, patch: Partial<TeamRow>) => {
      onChange(rows.map((r, i) => (i === idx ? { ...r, ...patch } : r)));
    },
    [rows, onChange]
  );

  const setBpsRebalance = useCallback(
    (idx: number, bps: number) => {
      onChange(rebalance(rows, idx, bps));
    },
    [rows, onChange]
  );

  const removeRow = useCallback(
    (idx: number) => {
      if (rows.length <= 1) return;
      const removed = rows[idx];
      const kept = rows.filter((_, i) => i !== idx);
      // Give the removed bps to the first unlocked kept row (or the first row).
      const absorber = kept.findIndex((r) => !r.locked);
      const targetIdx = absorber >= 0 ? absorber : 0;
      kept[targetIdx] = { ...kept[targetIdx], bps: clampBps(kept[targetIdx].bps + removed.bps) };
      onChange(kept);
    },
    [rows, onChange]
  );

  const addRow = useCallback(
    (seedAddress = "") => {
      if (rows.length >= maxRows) return;
      // Take bps from the largest unlocked row (so we don't instantly blow past 100%).
      const donorIdx = rows
        .map((r, i) => ({ r, i }))
        .filter(({ r }) => !r.locked)
        .sort((a, b) => b.r.bps - a.r.bps)[0]?.i ?? 0;
      const donor = rows[donorIdx];
      const take = Math.min(donor.bps, 500); // 5% default
      const next = rows.map((r, i) =>
        i === donorIdx ? { ...r, bps: clampBps(r.bps - take) } : r
      );
      next.push({ address: seedAddress, bps: take });
      onChange(next);
    },
    [rows, maxRows, onChange]
  );

  async function pasteInto(idx: number) {
    try {
      const text = await navigator.clipboard.readText();
      setRow(idx, { address: text.trim() });
      setPastedIdx(idx);
      setTimeout(() => setPastedIdx((v) => (v === idx ? null : v)), 1200);
    } catch {
      /* clipboard perms denied — user can still type */
    }
  }

  const percent = (bps: number) => (bps / 100).toFixed(bps % 10 === 0 ? 1 : 2);

  // Pretty segmented total bar at the top.
  const totalBarStops = useMemo(() => {
    let acc = 0;
    return rows.map((r, i) => {
      const start = (acc / MAX_BPS) * 100;
      acc += r.bps;
      const end = (acc / MAX_BPS) * 100;
      return { i, start, end, bps: r.bps };
    });
  }, [rows]);

  return (
    <div className="space-y-3">
      {/* Total bar */}
      <div>
        <div className="mb-1.5 flex items-center justify-between text-xs">
          <span className="text-white/55">Total on-chain split</span>
          <span
            className={`inline-flex items-center gap-1 font-mono ${
              sumOk ? "text-emerald-300" : "text-red-300"
            }`}
          >
            {sumOk ? <Check size={11} /> : <AlertCircle size={11} />}
            {percent(total)}% {sumOk ? "" : `(need 100%)`}
          </span>
        </div>
        <div className="flex h-2 w-full overflow-hidden rounded-full bg-white/[0.05]">
          {totalBarStops.map((s, i) => (
            <div
              key={i}
              className="h-full"
              style={{
                width: `${s.end - s.start}%`,
                background: PALETTE[i % PALETTE.length]
              }}
            />
          ))}
          {/* red tail if we're under 100% */}
          {!sumOk && total < MAX_BPS ? (
            <div
              className="h-full bg-red-500/30"
              style={{ width: `${((MAX_BPS - total) / MAX_BPS) * 100}%` }}
            />
          ) : null}
        </div>
      </div>

      {/* Rows */}
      <div className="space-y-2.5">
        {rows.map((row, i) => {
          const isCreatorRow = creatorRowLockedAddress && i === 0;
          const error = addressErrors[i];
          const addrCheck = normalizeAddress(row.address);
          const addressOk = isCreatorRow || addrCheck.ok;
          const color = PALETTE[i % PALETTE.length];
          return (
            <div
              key={i}
              className="group rounded-xl border border-white/[0.06] bg-white/[0.02] p-3 transition hover:border-white/[0.12]"
            >
              {/* Header row: color swatch, label, lock, delete */}
              <div className="mb-2 flex items-center gap-2">
                <span
                  className="inline-block h-2.5 w-2.5 rounded-sm ring-2 ring-black/40"
                  style={{ background: color }}
                />
                <span className="flex-1 text-xs text-white/80">
                  {isCreatorRow ? (
                    <span className="inline-flex items-center gap-1">
                      <Crown size={11} className="text-amber-400" /> You (creator)
                    </span>
                  ) : (
                    row.label ?? `Teammate ${i + 1}`
                  )}
                </span>
                <button
                  type="button"
                  onClick={() => setRow(i, { locked: !row.locked })}
                  disabled={disabled}
                  title={row.locked ? "Unlock — allow rebalance to adjust this row" : "Lock — keep this percentage constant during rebalance"}
                  className={`rounded-md p-1 text-xs transition ${
                    row.locked
                      ? "bg-amber-400/15 text-amber-300 hover:bg-amber-400/25"
                      : "text-white/45 hover:bg-white/10 hover:text-white/80"
                  }`}
                >
                  {row.locked ? <Lock size={12} /> : <Unlock size={12} />}
                </button>
                <button
                  type="button"
                  onClick={() => removeRow(i)}
                  disabled={disabled || rows.length <= 1 || isCreatorRow}
                  title={isCreatorRow ? "Creator row can't be removed" : "Remove this teammate"}
                  className="rounded-md p-1 text-red-300/70 hover:bg-red-500/10 hover:text-red-300 disabled:opacity-30"
                >
                  <Trash2 size={12} />
                </button>
              </div>

              {/* Address row */}
              {isCreatorRow ? (
                <div className="mb-2 flex items-center gap-2 text-xs">
                  {creatorAddress ? <AddressChip address={creatorAddress} chars={5} /> : null}
                  <span className="text-white/35">— address locked to connected wallet</span>
                </div>
              ) : (
                <div className="mb-2">
                  <div className="flex items-center gap-2">
                    <input
                      value={row.address}
                      onChange={(e) => setRow(i, { address: e.target.value })}
                      onBlur={(e) => {
                        const c = normalizeAddress(e.target.value);
                        if (c.ok && c.value !== row.address) setRow(i, { address: c.value });
                      }}
                      disabled={disabled}
                      placeholder="0x…"
                      spellCheck={false}
                      className={`flex-1 rounded-lg border bg-black/40 px-3 py-2 font-mono text-xs text-white placeholder:text-white/35 focus:outline-none ${
                        error && row.address
                          ? "border-red-500/40 focus:border-red-400/60"
                          : addressOk && row.address
                          ? "border-emerald-500/20 focus:border-emerald-400/40"
                          : "border-white/10 focus:border-fuchsia-500/40"
                      }`}
                    />
                    <button
                      type="button"
                      onClick={() => pasteInto(i)}
                      disabled={disabled}
                      title="Paste address from clipboard"
                      className="rounded-md border border-white/10 bg-white/[0.04] p-2 text-white/65 hover:bg-white/[0.08] hover:text-white"
                    >
                      {pastedIdx === i ? <Check size={12} className="text-emerald-300" /> : <Clipboard size={12} />}
                    </button>
                    {creatorAddress ? (
                      <button
                        type="button"
                        onClick={() => setRow(i, { address: creatorAddress })}
                        disabled={disabled}
                        title="Use my connected wallet address"
                        className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-white/[0.04] px-2 py-2 text-[11px] text-white/70 hover:bg-white/[0.08] hover:text-white"
                      >
                        <User size={11} /> wallet
                      </button>
                    ) : null}
                  </div>
                  {error && row.address ? (
                    <div className="mt-1 flex items-center gap-1 text-[11px] text-red-300">
                      <AlertCircle size={10} /> {error}
                    </div>
                  ) : null}
                </div>
              )}

              {/* Percentage control row */}
              <div className="flex items-center gap-3">
                <input
                  type="range"
                  min={0}
                  max={MAX_BPS}
                  step={10}
                  value={row.bps}
                  onChange={(e) => setBpsRebalance(i, parseInt(e.target.value))}
                  disabled={disabled || row.locked}
                  className="flex-1 accent-fuchsia-500 disabled:opacity-40"
                  style={{
                    // Tint the slider in the row's color.
                    accentColor: color
                  } as React.CSSProperties}
                />
                <div className="flex items-center gap-1">
                  <input
                    type="number"
                    min={0}
                    max={100}
                    step={0.1}
                    value={Number(percent(row.bps))}
                    onChange={(e) => {
                      const pct = parseFloat(e.target.value);
                      if (Number.isFinite(pct)) setBpsRebalance(i, Math.round(pct * 100));
                    }}
                    disabled={disabled || row.locked}
                    className="w-16 rounded-md border border-white/10 bg-black/40 px-2 py-1 text-right font-mono text-xs text-white focus:border-fuchsia-500/40 focus:outline-none disabled:opacity-50"
                  />
                  <span className="font-mono text-xs text-white/55">%</span>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Actions */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <button
          type="button"
          onClick={() => addRow()}
          disabled={disabled || rows.length >= maxRows}
          className="inline-flex items-center gap-1.5 rounded-md border border-white/10 bg-white/[0.04] px-3 py-1.5 text-xs text-white hover:bg-white/[0.08] disabled:opacity-40"
        >
          <Plus size={12} /> Add teammate
        </button>
        {creatorAddress && !rows.some((r) => r.address.toLowerCase() === creatorAddress.toLowerCase()) ? (
          <button
            type="button"
            onClick={() => addRow(creatorAddress)}
            disabled={disabled || rows.length >= maxRows}
            className="inline-flex items-center gap-1.5 rounded-md border border-fuchsia-500/20 bg-fuchsia-500/10 px-3 py-1.5 text-xs text-fuchsia-200 hover:bg-fuchsia-500/15"
          >
            <User size={12} /> Add my wallet
          </button>
        ) : null}
        <span className="text-[11px] text-white/40">
          {rows.length}/{maxRows} rows · Enforced on-chain at settle time
        </span>
      </div>
    </div>
  );
}

export function teamSplitIsValid(rows: TeamRow[]): boolean {
  const total = rows.reduce((a, b) => a + b.bps, 0);
  if (total !== MAX_BPS) return false;
  if (rows.some((r) => r.bps <= 0)) return false;
  const seen = new Set<string>();
  for (const r of rows) {
    const c = normalizeAddress(r.address);
    if (!c.ok) return false;
    const k = c.value.toLowerCase();
    if (seen.has(k)) return false;
    seen.add(k);
  }
  return true;
}

const PALETTE = [
  "#f107a3",
  "#7b2ff7",
  "#ff6b00",
  "#3b82f6",
  "#10b981",
  "#eab308",
  "#ec4899",
  "#06b6d4",
  "#a855f7",
  "#f97316"
];

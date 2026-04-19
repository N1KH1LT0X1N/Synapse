"use client";

import { useEffect, useState, useCallback } from "react";
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Save,
  Trash2,
  Loader2,
  Check,
  AlertCircle,
  Activity,
} from "lucide-react";
import {
  Panel,
  SectionTitle,
  AddressChip,
  Pill,
  TxLink,
} from "@/components/app-shell/ui";
import { ConnectGate } from "@/components/app-shell/ConnectGate";
import { useWallet } from "@/lib/wallet";
import { useModels } from "@/lib/platform";
import {
  readUserWalletBalance,
  readUserWalletLimits,
  readUserWalletRemaining,
  writeUserWalletDeposit,
  writeUserWalletWithdraw,
  writeSetLimits,
  waitReceipt,
  parseEther,
  formatEther,
} from "@/lib/contracts";
import type { Address } from "viem";

export default function SettingsPage() {
  return (
    <ConnectGate title="Wallet required for settings">
      <Inner />
    </ConnectGate>
  );
}

// Real UserWallet.deposit / withdraw on Sepolia. The contract lets users pre-fund
// spending so per-call inference doesn't trigger a MetaMask popup for every job.
function UserWalletPanel() {
  const { address } = useWallet();
  const [balance, setBalance] = useState<bigint>(0n);
  const [deposit, setDeposit] = useState(0.01);
  const [withdraw, setWithdraw] = useState(0.005);
  const [dStatus, setDStatus] = useState<{
    kind: string;
    tx?: string;
    msg?: string;
  }>({ kind: "idle" });
  const [wStatus, setWStatus] = useState<{
    kind: string;
    tx?: string;
    msg?: string;
  }>({ kind: "idle" });

  async function refresh() {
    if (!address) return;
    try {
      const b = await readUserWalletBalance(address as Address);
      setBalance(b);
    } catch {}
  }

  useEffect(() => {
    refresh();
    const id = setInterval(refresh, 8_000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [address]);

  async function onDeposit() {
    if (!address || deposit <= 0) return;
    setDStatus({ kind: "signing", msg: "Confirm in wallet…" });
    try {
      const hash = await writeUserWalletDeposit({
        account: address as Address,
        amountWei: parseEther(deposit.toString()),
      });
      setDStatus({ kind: "mining", tx: hash, msg: "Mining deposit…" });
      await waitReceipt(hash);
      setDStatus({ kind: "done", tx: hash, msg: "Deposited" });
      refresh();
    } catch (e: any) {
      setDStatus({
        kind: "error",
        msg: e?.shortMessage || e?.message || "failed",
      });
    }
  }

  async function onWithdraw() {
    if (!address || withdraw <= 0) return;
    setWStatus({ kind: "signing", msg: "Confirm in wallet…" });
    try {
      const hash = await writeUserWalletWithdraw({
        account: address as Address,
        amountWei: parseEther(withdraw.toString()),
      });
      setWStatus({ kind: "mining", tx: hash, msg: "Mining withdraw…" });
      await waitReceipt(hash);
      setWStatus({ kind: "done", tx: hash, msg: "Withdrawn" });
      refresh();
    } catch (e: any) {
      setWStatus({
        kind: "error",
        msg: e?.shortMessage || e?.message || "failed",
      });
    }
  }

  const balanceEth = parseFloat(formatEther(balance));
  const dBusy = dStatus.kind === "signing" || dStatus.kind === "mining";
  const wBusy = wStatus.kind === "signing" || wStatus.kind === "mining";

  return (
    <Panel>
      <SectionTitle
        title="UserWallet balance"
        hint={`On-chain credit · ${balanceEth.toFixed(6)} Ξ`}
      />
      <div className="grid grid-cols-2 gap-3">
        <div className="rounded-lg border border-white/10 bg-black/40 p-3">
          <div className="text-xs text-white/55">Deposit (ETH)</div>
          <input
            type="number"
            step="0.001"
            min={0}
            value={deposit}
            onChange={(e) => setDeposit(parseFloat(e.target.value) || 0)}
            className="mt-1 w-full bg-transparent font-mono text-white focus:outline-none"
          />
          <button
            onClick={onDeposit}
            disabled={dBusy || deposit <= 0}
            className="mt-2 inline-flex w-full items-center justify-center gap-2 rounded-md bg-white text-black px-3 py-1.5 text-xs font-semibold uppercase tracking-wider hover:bg-white/90 disabled:opacity-40"
          >
            {dBusy ? (
              <Loader2 size={11} className="animate-spin" />
            ) : (
              <ArrowDownToLine size={12} />
            )}
            {dBusy ? "Mining…" : "Deposit"}
          </button>
          {dStatus.tx ? (
            <div className="mt-1 text-[10px] text-white/55">
              <TxLink hash={dStatus.tx} />
            </div>
          ) : null}
          {dStatus.kind === "done" ? (
            <div className="mt-1 flex items-center gap-1 text-[10px] text-emerald-300">
              <Check size={10} /> {dStatus.msg}
            </div>
          ) : null}
          {dStatus.kind === "error" ? (
            <div className="mt-1 flex items-start gap-1 text-[10px] text-red-300">
              <AlertCircle size={10} className="mt-0.5" /> {dStatus.msg}
            </div>
          ) : null}
        </div>
        <div className="rounded-lg border border-white/10 bg-black/40 p-3">
          <div className="text-xs text-white/55">Withdraw (ETH)</div>
          <input
            type="number"
            step="0.001"
            min={0}
            max={balanceEth}
            value={withdraw}
            onChange={(e) => setWithdraw(parseFloat(e.target.value) || 0)}
            className="mt-1 w-full bg-transparent font-mono text-white focus:outline-none"
          />
          <button
            onClick={onWithdraw}
            disabled={wBusy || withdraw <= 0 || withdraw > balanceEth}
            className="mt-2 inline-flex w-full items-center justify-center gap-2 rounded-md border border-white/15 px-3 py-1.5 text-xs uppercase tracking-wider text-white hover:bg-white/5 disabled:opacity-40"
          >
            {wBusy ? (
              <Loader2 size={11} className="animate-spin" />
            ) : (
              <ArrowUpFromLine size={12} />
            )}
            {wBusy ? "Mining…" : "Withdraw"}
          </button>
          {wStatus.tx ? (
            <div className="mt-1 text-[10px] text-white/55">
              <TxLink hash={wStatus.tx} />
            </div>
          ) : null}
          {wStatus.kind === "done" ? (
            <div className="mt-1 flex items-center gap-1 text-[10px] text-emerald-300">
              <Check size={10} /> {wStatus.msg}
            </div>
          ) : null}
          {wStatus.kind === "error" ? (
            <div className="mt-1 flex items-start gap-1 text-[10px] text-red-300">
              <AlertCircle size={10} className="mt-0.5" /> {wStatus.msg}
            </div>
          ) : null}
        </div>
      </div>
    </Panel>
  );
}

function SpendingLimitsPanel() {
  const { address } = useWallet();
  const [dailyLimit, setDailyLimit] = useState(0.05);
  const [monthlyLimit, setMonthlyLimit] = useState(0.5);
  const [remainingDaily, setRemainingDaily] = useState<string | null>(null);
  const [remainingMonthly, setRemainingMonthly] = useState<string | null>(null);
  const [status, setStatus] = useState<{
    kind: string;
    tx?: string;
    msg?: string;
  }>({ kind: "idle" });
  const [loaded, setLoaded] = useState(false);

  const maxUint256 = BigInt(
    "0xffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff"
  );

  const refresh = useCallback(async () => {
    if (!address) return;
    try {
      const [lim, rem] = await Promise.all([
        readUserWalletLimits(address as Address),
        readUserWalletRemaining(address as Address),
      ]);
      // Only overwrite sliders on initial load so we don't clobber while user drags.
      if (!loaded) {
        setDailyLimit(parseFloat(formatEther(lim.dailyLimit)));
        setMonthlyLimit(parseFloat(formatEther(lim.monthlyLimit)));
        setLoaded(true);
      }
      setRemainingDaily(
        rem.daily === maxUint256
          ? "∞"
          : parseFloat(formatEther(rem.daily)).toFixed(4)
      );
      setRemainingMonthly(
        rem.monthly === maxUint256
          ? "∞"
          : parseFloat(formatEther(rem.monthly)).toFixed(4)
      );
    } catch {}
  }, [address, loaded, maxUint256]);

  useEffect(() => {
    refresh();
    const id = setInterval(refresh, 10_000);
    return () => clearInterval(id);
  }, [refresh]);

  async function onSave() {
    if (!address) return;
    setStatus({ kind: "signing", msg: "Confirm in wallet…" });
    try {
      const hash = await writeSetLimits({
        account: address as Address,
        dailyWei: parseEther(dailyLimit.toString()),
        monthlyWei: parseEther(monthlyLimit.toString()),
      });
      setStatus({ kind: "mining", tx: hash, msg: "Mining limits tx…" });
      await waitReceipt(hash);
      setStatus({ kind: "done", tx: hash, msg: "Limits saved on-chain" });
      refresh();
    } catch (e: any) {
      setStatus({
        kind: "error",
        msg: e?.shortMessage || e?.message || "failed",
      });
    }
  }

  const busy = status.kind === "signing" || status.kind === "mining";

  return (
    <Panel>
      <SectionTitle
        title="Spending limits"
        hint="Caps enforced by the contract"
      />

      {/* Live remaining chips */}
      <div className="mb-4 flex flex-wrap gap-2">
        <div className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/20 bg-emerald-500/5 px-3 py-1 text-xs">
          <Activity size={11} className="text-emerald-400" />
          <span className="text-white/55">Daily remaining:</span>
          <span className="font-mono text-emerald-300">
            {remainingDaily ?? "—"} Ξ
          </span>
        </div>
        <div className="inline-flex items-center gap-1.5 rounded-full border border-blue-500/20 bg-blue-500/5 px-3 py-1 text-xs">
          <Activity size={11} className="text-blue-400" />
          <span className="text-white/55">Monthly remaining:</span>
          <span className="font-mono text-blue-300">
            {remainingMonthly ?? "—"} Ξ
          </span>
        </div>
      </div>

      <Field label={`Daily limit · ${dailyLimit} Ξ (0 = unlimited)`}>
        <input
          type="range"
          min={0}
          max={1}
          step={0.005}
          value={dailyLimit}
          onChange={(e) => setDailyLimit(parseFloat(e.target.value))}
          className="w-full accent-fuchsia-500"
        />
      </Field>
      <Field label={`Monthly limit · ${monthlyLimit} Ξ (0 = unlimited)`}>
        <input
          type="range"
          min={0}
          max={5}
          step={0.01}
          value={monthlyLimit}
          onChange={(e) => setMonthlyLimit(parseFloat(e.target.value))}
          className="w-full accent-fuchsia-500"
        />
      </Field>
      <button
        onClick={onSave}
        disabled={busy}
        className="mt-3 inline-flex items-center gap-1 rounded-full bg-white text-black px-4 py-2 text-xs font-semibold uppercase tracking-wider hover:bg-white/90 disabled:opacity-40"
      >
        {busy ? (
          <Loader2 size={12} className="animate-spin" />
        ) : (
          <Save size={12} />
        )}
        {busy ? "Mining…" : "Save limits"}
      </button>
      {status.tx ? (
        <div className="mt-1 text-[10px] text-white/55">
          <TxLink hash={status.tx} />
        </div>
      ) : null}
      {status.kind === "done" ? (
        <div className="mt-1 flex items-center gap-1 text-[10px] text-emerald-300">
          <Check size={10} /> {status.msg}
        </div>
      ) : null}
      {status.kind === "error" ? (
        <div className="mt-1 flex items-start gap-1 text-[10px] text-red-300">
          <AlertCircle size={10} className="mt-0.5" /> {status.msg}
        </div>
      ) : null}
    </Panel>
  );
}

function Inner() {
  const { address, balanceEth, disconnect } = useWallet();

  const { data: modelsResp } = useModels({ limit: 16 });
  const allModels = modelsResp?.models ?? [];
  const subs = allModels
    .filter((_, i) => i % 3 === 0)
    .slice(0, 3)
    .map((m, i) => ({ model: m, daysLeft: 4 + i * 6 }));

  return (
    <div className="grid grid-cols-1 gap-6 px-4 py-6 lg:grid-cols-2 lg:px-6">
      <section className="space-y-5">
        <Panel>
          <SectionTitle title="Account" />
          <div className="flex items-center gap-3">
            <div className="h-12 w-12 rounded-full bg-gradient-to-br from-[#7b2ff7] via-[#f107a3] to-[#ff6b00]" />
            <div>
              <AddressChip address={address!} chars={6} />
              <div className="mt-1 text-xs text-white/55">
                Balance ·{" "}
                <span className="font-mono text-white">{balanceEth} Ξ</span>
              </div>
            </div>
            <button
              onClick={disconnect}
              className="ml-auto inline-flex items-center gap-1 rounded-md border border-red-500/20 bg-red-500/10 px-3 py-1.5 text-xs text-red-300 hover:bg-red-500/15"
            >
              <Trash2 size={12} /> Disconnect
            </button>
          </div>
        </Panel>

        <UserWalletPanel />

        <SpendingLimitsPanel />
      </section>

      <aside className="space-y-5">
        <Panel>
          <SectionTitle title="Active subscriptions" />
          {subs.length === 0 ? (
            <div className="text-sm text-white/55">
              No active subscriptions.
            </div>
          ) : (
            <ul className="space-y-2">
              {subs.map(({ model, daysLeft }) => (
                <li
                  key={model.id}
                  className="flex items-center justify-between rounded-lg bg-white/[0.02] px-3 py-2 text-sm"
                >
                  <div>
                    <div className="text-white">{model.name}</div>
                    <div className="text-[11px] text-white/45">
                      {model.subscriptionPerDayEth || 0.001} Ξ / day
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Pill tone={daysLeft < 7 ? "warn" : "success"}>
                      {daysLeft}d left
                    </Pill>
                    <button className="rounded-md border border-white/10 px-2 py-1 text-[11px] text-white hover:bg-white/[0.04]">
                      Renew
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel>
          <SectionTitle title="Notifications" />
          <ul className="space-y-2 text-sm text-white/75">
            {[
              "On every settled inference",
              "On withdrawal events",
              "When a subscription is renewed",
              "On security or stake changes",
            ].map((label) => (
              <li
                key={label}
                className="flex items-center justify-between rounded-md bg-white/[0.02] px-3 py-2"
              >
                <span>{label}</span>
                <input
                  type="checkbox"
                  defaultChecked
                  className="accent-fuchsia-500"
                />
              </li>
            ))}
          </ul>
        </Panel>
      </aside>
    </div>
  );
}

function Field({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <label className="mt-3 block">
      <div className="mb-1 text-xs text-white/55">{label}</div>
      {children}
    </label>
  );
}

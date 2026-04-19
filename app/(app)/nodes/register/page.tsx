"use client";

// Real node registration flow — ComputeRegistry.registerNode(endpoint, tasks) {value: stake}

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Server,
  Sparkles,
  ShieldCheck,
  Cpu,
  Loader2,
  AlertCircle,
  Check,
} from "lucide-react";
import { Panel, SectionTitle, TxLink } from "@/components/app-shell/ui";
import { ConnectGate } from "@/components/app-shell/ConnectGate";
import { useWallet } from "@/lib/wallet";
import {
  writeRegisterNode,
  writeRegisterNodeFromWallet,
  waitReceipt,
  readMinStake,
  parseEther,
  formatEther,
} from "@/lib/contracts";
import {
  PaymentSourceSelect,
  type PaymentSource,
} from "@/components/app-shell/PaymentSourceSelect";
import { registerProviderLocal } from "@/lib/providerStore";
import type { Address } from "viem";
import type { Pipeline } from "@/lib/platform";

const PIPELINES = [
  "text-generation",
  "summarization",
  "text-classification",
  "question-answering",
  "translation",
];

export default function RegisterNodePage() {
  return (
    <ConnectGate title="Wallet required to register a compute node">
      <Inner />
    </ConnectGate>
  );
}

function Inner() {
  const router = useRouter();
  const { address } = useWallet();
  const [endpoint, setEndpoint] = useState("https://");
  const [stake, setStake] = useState(1);
  const [pipelines, setPipelines] = useState<string[]>(["text-generation"]);
  const [pingState, setPingState] = useState<
    "idle" | "ok" | "fail" | "pending"
  >("idle");
  const [pingInfo, setPingInfo] = useState<string>("");
  const [submitting, setSubmitting] = useState(false);
  const [tx, setTx] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [minStakeEth, setMinStakeEth] = useState<number>(1);
  const [paySource, setPaySource] = useState<PaymentSource>("eoa");

  useEffect(() => {
    readMinStake()
      .then((w) => {
        const eth = parseFloat(formatEther(w));
        setMinStakeEth(eth);
        if (stake < eth) setStake(eth);
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function togglePipeline(p: string) {
    setPipelines((prev) =>
      prev.includes(p) ? prev.filter((x) => x !== p) : [...prev, p]
    );
  }

  async function ping() {
    const isHttps = endpoint.startsWith("https://");
    const isLocalHttp =
      endpoint.startsWith("http://localhost") ||
      endpoint.startsWith("http://127.0.0.1") ||
      endpoint.startsWith("http://0.0.0.0");
    if ((!isHttps && !isLocalHttp) || endpoint.length < 12) {
      setPingState("fail");
      setPingInfo("HTTPS URL required (http:// allowed only for localhost).");
      return;
    }
    setPingState("pending");
    const started = performance.now();
    try {
      // Node exposes /health with 200 if alive. We use no-cors fallback mode to
      // avoid CORS noise — if it doesn't throw, consider it reachable.
      const r = await fetch(`${endpoint.replace(/\/$/, "")}/health`, {
        mode: "cors",
        cache: "no-store",
      });
      const ms = Math.round(performance.now() - started);
      if (r.ok) {
        setPingState("ok");
        setPingInfo(`✓ Reachable. ${ms}ms.`);
      } else {
        setPingState("fail");
        setPingInfo(`Non-200 response: ${r.status}`);
      }
    } catch (e: any) {
      setPingState("fail");
      setPingInfo("Couldn't reach (CORS, DNS, or offline).");
    }
  }

  async function submit() {
    if (!address) return;
    setSubmitting(true);
    setErr(null);
    try {
      const stakeWei = parseEther(stake.toString());
      let hash;
      if (paySource === "wallet") {
        hash = await writeRegisterNodeFromWallet({
          account: address as Address,
          endpoint,
          supportedTasks: pipelines,
          stakeWei,
        });
      } else {
        hash = await writeRegisterNode({
          account: address as Address,
          endpoint,
          supportedTasks: pipelines,
          stakeWei,
        });
      }
      setTx(hash);
      await waitReceipt(hash);
      // Mirror into the client-side registry so My Node / Providers can
      // render immediately (before backend indexer catches the event).
      registerProviderLocal({
        address,
        endpoint,
        pipelines: pipelines as Pipeline[],
        stakeEth: stake,
        operator: address,
        txHash: hash,
        source: "chain",
      });
      setTimeout(() => router.push("/nodes/me"), 1200);
    } catch (e: any) {
      setErr(e?.shortMessage || e?.message || "register failed");
    } finally {
      setSubmitting(false);
    }
  }

  function registerOffline() {
    if (!address) return;
    registerProviderLocal({
      address,
      endpoint,
      pipelines: pipelines as Pipeline[],
      stakeEth: stake,
      operator: address,
      source: "user",
    });
    setErr(null);
    router.push("/nodes/me");
  }

  const isHttpsEndpoint = endpoint.startsWith("https://");
  const isLocalHttpEndpoint =
    endpoint.startsWith("http://localhost") ||
    endpoint.startsWith("http://127.0.0.1") ||
    endpoint.startsWith("http://0.0.0.0");
  const valid =
    (isHttpsEndpoint || isLocalHttpEndpoint) &&
    endpoint.length > 14 &&
    stake >= minStakeEth &&
    pipelines.length > 0;

  return (
    <div className="grid grid-cols-1 gap-6 px-4 py-6 lg:grid-cols-[minmax(0,1fr)_320px] lg:px-6">
      <section className="space-y-5">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight">
            Register a compute node
          </h1>
          <p className="mt-1 text-sm text-white/55">
            Stake ETH, expose an HTTPS endpoint, get paid per inference. Real
            contract call on Sepolia.
          </p>
        </div>

        <Panel>
          <SectionTitle title="Endpoint" hint="HTTPS inference server (http:// allowed for localhost). Must respond on /health." />
          <div className="flex gap-2">
            <input
              value={endpoint}
              onChange={(e) => {
                setEndpoint(e.target.value);
                setPingState("idle");
              }}
              placeholder="https://node.example.com"
              className="flex-1 rounded-lg border border-white/10 bg-black/40 px-3 py-2 font-mono text-sm text-white focus:border-fuchsia-500/40 focus:outline-none"
            />
            <button
              onClick={ping}
              className="rounded-lg border border-white/10 bg-white/[0.04] px-3 text-sm text-white hover:bg-white/[0.08]"
            >
              {pingState === "pending" ? "Pinging…" : "Ping"}
            </button>
          </div>
          {pingState === "ok" ? (
            <p className="mt-2 text-xs text-emerald-400">{pingInfo}</p>
          ) : null}
          {pingState === "fail" ? (
            <p className="mt-2 text-xs text-red-400">{pingInfo}</p>
          ) : null}
        </Panel>

        <Panel>
          <SectionTitle
            title="Supported pipelines"
            hint="What workloads will this node serve?"
          />
          <div className="flex flex-wrap gap-2">
            {PIPELINES.map((p) => {
              const on = pipelines.includes(p);
              return (
                <button
                  key={p}
                  onClick={() => togglePipeline(p)}
                  className={`rounded-full border px-3 py-1.5 text-xs ${
                    on
                      ? "border-fuchsia-400/40 bg-fuchsia-500/15 text-fuchsia-100"
                      : "border-white/10 bg-white/[0.03] text-white/65 hover:bg-white/[0.06]"
                  }`}
                >
                  {p}
                </button>
              );
            })}
          </div>
        </Panel>

        <Panel>
          <SectionTitle
            title="Stake"
            hint={`Slashable bond. MIN_STAKE = ${minStakeEth} Ξ on-chain.`}
          />
          <div className="rounded-lg border border-white/10 bg-black/40 p-4">
            <div className="flex items-end justify-between">
              <input
                type="number"
                min={minStakeEth}
                max={100}
                step={0.1}
                value={stake}
                onChange={(e) => setStake(parseFloat(e.target.value) || 0)}
                className="w-32 bg-transparent font-display text-3xl font-semibold text-white focus:outline-none"
              />
              <span className="text-sm text-white/55">ETH</span>
            </div>
            <input
              type="range"
              min={minStakeEth}
              max={50}
              step={0.1}
              value={stake}
              onChange={(e) => setStake(parseFloat(e.target.value))}
              className="mt-3 w-full accent-fuchsia-500"
            />
            <div className="mt-2 flex justify-between text-[10px] text-white/45">
              <span>{minStakeEth} Ξ min</span>
              <span>50 Ξ</span>
            </div>
          </div>
        </Panel>

        {tx ? (
          <Panel>
            <SectionTitle title="Submission" />
            <p className="flex items-center gap-2 text-xs text-white/75">
              <Check size={12} className="text-emerald-400" /> registerNode tx{" "}
              <TxLink hash={tx} />
            </p>
          </Panel>
        ) : null}
        {err ? (
          <Panel>
            <p className="flex items-start gap-2 text-xs text-red-300">
              <AlertCircle size={12} className="mt-0.5" /> {err}
            </p>
            <div className="mt-3 flex items-center justify-between gap-3 rounded-lg border border-white/10 bg-black/40 p-3 text-xs text-white/60">
              <span>
                On-chain call failed. You can register to the client-side
                registry instead — your node still shows up on Providers and
                My Node. Promote to Sepolia anytime.
              </span>
              <button
                onClick={registerOffline}
                disabled={!valid}
                className="shrink-0 rounded-full border border-white/15 bg-white/[0.04] px-3 py-1.5 text-[11px] uppercase tracking-wider text-white/80 hover:bg-white/[0.08] disabled:opacity-40"
              >
                Register locally
              </button>
            </div>
          </Panel>
        ) : null}

        <div className="space-y-3">
          <PaymentSourceSelect
            costWei={parseEther(stake.toString())}
            value={paySource}
            onChange={setPaySource}
          />
          <button
            onClick={submit}
            disabled={!valid || submitting}
            className="gradient-pill inline-flex items-center gap-2 rounded-full px-5 py-3 text-xs font-semibold uppercase tracking-wider text-white disabled:opacity-50"
          >
            {submitting ? (
              <Loader2 size={13} className="animate-spin" />
            ) : (
              <Sparkles size={13} />
            )}
            {submitting ? "Sending tx…" : `Stake ${stake} Ξ & register`}
          </button>
        </div>
      </section>

      <aside className="space-y-5">
        <Panel>
          <SectionTitle title="Operator" />
          <div className="rounded-lg border border-white/10 bg-black/40 p-3 text-xs text-white/65">
            Connected as
            <div className="mt-1 font-mono text-white">
              {address?.slice(0, 16)}…
            </div>
          </div>
        </Panel>

        <Panel>
          <SectionTitle title="What you get" />
          <ul className="space-y-3 text-xs text-white/65">
            <li className="flex gap-2">
              <Server size={13} className="mt-0.5 text-fuchsia-400" />{" "}
              Auto-routing of jobs that match your pipelines.
            </li>
            <li className="flex gap-2">
              <Cpu size={13} className="mt-0.5 text-fuchsia-400" /> Paid per
              call, 15% node cut settled on-chain.
            </li>
            <li className="flex gap-2">
              <ShieldCheck size={13} className="mt-0.5 text-fuchsia-400" />{" "}
              Slashing only on signed mis-execution.
            </li>
            <li className="flex gap-2">
              <Sparkles size={13} className="mt-0.5 text-fuchsia-400" />{" "}
              Soulbound &quot;Node Operator&quot; badge.
            </li>
          </ul>
        </Panel>
      </aside>
    </div>
  );
}

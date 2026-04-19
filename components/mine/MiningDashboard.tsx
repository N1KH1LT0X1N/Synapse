"use client";

// MiningDashboard — cross-machine pool-based proof-of-inference mining.
//
// Every share the Web Worker finds is POSTed to the orchestrator at
// /api/mine/submit. Credits are aggregated server-side (backend/.state/
// mining-pool.json) so miners on Laptop A, Laptop B and Laptop C all share the
// same challenge + leaderboard. This is the multi-laptop proof — the "Active
// miners network-wide" tile counts any address whose last share is <60s old.
//
// The hashing loop is IDENTICAL to the previous local-only version (fnv1a →
// mix32 → leading-zero check). The backend verifier in
// backend/orchestrator/routes_mining.py mirrors it 1:1. If either side is
// changed, both must be.

import { useEffect, useMemo, useRef, useState } from "react";
import {
  Pickaxe,
  Cpu,
  Pause,
  Play,
  Trophy,
  Users,
  Wifi,
  AlertCircle,
} from "lucide-react";
import {
  Panel,
  Pill,
  SectionTitle,
  AddressChip,
  StatCard,
} from "@/components/app-shell/ui";
import { useWallet } from "@/lib/wallet";
import {
  useMineChallenge,
  useMineLeaderboard,
  submitMineShare,
  usePlatformStats,
} from "@/lib/platform";

// ---------------------------------------------------------------------------
// Web Worker source — DO NOT MODIFY without mirroring in
// backend/orchestrator/routes_mining.py (mix32 / fnv1a seed / share check).
// ---------------------------------------------------------------------------

const WORKER_SRC = `
function mix32(x) {
  x = (x ^ 0xcc9e2d51) >>> 0;
  x = Math.imul(x, 0x1b873593) >>> 0;
  x = ((x << 15) | (x >>> 17)) >>> 0;
  x = Math.imul(x, 0xe6546b64) >>> 0;
  x = (x ^ (x >>> 13)) >>> 0;
  x = Math.imul(x, 0x85ebca6b) >>> 0;
  x = (x ^ (x >>> 16)) >>> 0;
  return x >>> 0;
}

function strSeed(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h = (h ^ s.charCodeAt(i)) >>> 0;
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

let running = false;
let job = null;

self.onmessage = (e) => {
  const { type } = e.data;
  if (type === 'start') {
    job = e.data.job;
    running = true;
    loop();
  } else if (type === 'stop') {
    running = false;
  }
};

function loop() {
  if (!running || !job) return;
  const seed = strSeed(job.challenge);
  const mask = (0xffffffff >>> job.difficulty);
  const target = mask;
  const tickStart = performance.now();
  let hashes = 0;
  let found = null;
  while (performance.now() - tickStart < 150) {
    const n = (Math.random() * 0xffffffff) >>> 0;
    const h = mix32(seed ^ n);
    hashes++;
    if (h <= target) {
      found = { nonce: n, hash: h };
      break;
    }
  }
  self.postMessage({ type: 'tick', hashes, found, challenge: job.challenge });
  if (found) {
    running = false;
    return;
  }
  setTimeout(loop, 0);
}
`;

function makeWorker(): Worker {
  const blob = new Blob([WORKER_SRC], { type: "application/javascript" });
  return new Worker(URL.createObjectURL(blob));
}

type Job = { challenge: string; difficulty: number };
type FoundLocal = {
  nonce: number;
  hash: number;
  challenge: string;
  ts: number;
  accepted: boolean;
  reward: number;
};

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------

export function MiningDashboard() {
  const { address } = useWallet();

  const { data: challengeData } = useMineChallenge(10_000);
  const { data: leaderData } = useMineLeaderboard(5000);
  const { data: stats } = usePlatformStats(6000);

  // Difficulty is server-advertised; keep a local override for UX feedback
  // but always submit using the server's canonical value.
  const serverDifficulty = challengeData?.difficulty ?? 18;
  const challenge = challengeData?.challenge ?? "";

  const [workerCount, setWorkerCount] = useState<number>(
    typeof navigator !== "undefined"
      ? Math.min(4, Math.max(1, navigator.hardwareConcurrency || 2))
      : 2
  );
  const [mining, setMining] = useState(false);
  const [hashrate, setHashrate] = useState(0);
  const [totalHashes, setTotalHashes] = useState(0);
  const [found, setFound] = useState<FoundLocal[]>([]);
  const [myCredits, setMyCredits] = useState<number>(0);
  const [poolError, setPoolError] = useState<string | null>(null);

  const workersRef = useRef<Worker[]>([]);
  const hashCounterRef = useRef<{ n: number; t: number; sinceSubmit: number }>({
    n: 0,
    t: performance.now(),
    sinceSubmit: 0,
  });
  const currentJobRef = useRef<Job | null>(null);
  const miningRef = useRef(false);

  // Keep miningRef in sync so async callbacks can see latest state.
  useEffect(() => {
    miningRef.current = mining;
  }, [mining]);

  // Update workers whenever challenge/difficulty changes.
  useEffect(() => {
    if (!challenge) return;
    currentJobRef.current = { challenge, difficulty: serverDifficulty };
    if (miningRef.current) {
      workersRef.current.forEach((w) =>
        w.postMessage({
          type: "start",
          job: { challenge, difficulty: serverDifficulty },
        })
      );
    }
  }, [challenge, serverDifficulty]);

  // Hydrate my credits from the leaderboard when available.
  useEffect(() => {
    if (!address || !leaderData) return;
    const me = leaderData.leaderboard.find(
      (r) => r.address.toLowerCase() === address.toLowerCase()
    );
    if (me) setMyCredits(me.credits);
  }, [leaderData, address]);

  async function handleFoundShare(
    msgFound: { nonce: number; hash: number },
    msgChallenge: string
  ) {
    const hashesInTick = hashCounterRef.current.sinceSubmit;
    hashCounterRef.current.sinceSubmit = 0;

    const rec: FoundLocal = {
      nonce: msgFound.nonce,
      hash: msgFound.hash,
      challenge: msgChallenge,
      ts: Date.now(),
      accepted: false,
      reward: 0,
    };

    // Without a connected wallet we can't credit anyone — skip submit.
    if (!address) {
      setFound((prev) => [rec, ...prev].slice(0, 50));
      return;
    }

    try {
      const res = await submitMineShare({
        address,
        challenge: msgChallenge,
        nonce: msgFound.nonce,
        difficulty: serverDifficulty,
        hashesInTick: Math.max(1, hashesInTick),
      });
      setMyCredits(res.creditBalance);
      setPoolError(null);
      setFound((prev) =>
        [{ ...rec, accepted: true, reward: res.reward }, ...prev].slice(0, 50)
      );
    } catch (e: any) {
      const status = e?.status as number | undefined;
      if (status === 409) {
        // duplicate share — silently skip
        return;
      }
      if (status === 400) {
        // invalid share (e.g. stale challenge). Log and drop; don't spam UI.
        console.warn("[mining] share rejected:", e?.message);
        return;
      }
      // Other errors → surface + keep miner running.
      setPoolError(e?.message || "pool unreachable");
      setFound((prev) => [rec, ...prev].slice(0, 50));
    }
  }

  function startMining() {
    stopMining();
    if (!challenge) return;
    // Set miningRef synchronously so the first tick message a worker posts
    // (within ~150ms) is handled with the correct "mining" state, before the
    // React effect that syncs `mining` → `miningRef` has a chance to run.
    miningRef.current = true;
    const n = Math.max(1, Math.min(8, workerCount));
    const workers: Worker[] = [];
    for (let i = 0; i < n; i++) {
      const w = makeWorker();
      w.onmessage = (e: MessageEvent) => {
        const msg = e.data as {
          type: string;
          hashes: number;
          found: { nonce: number; hash: number } | null;
          challenge: string;
        };
        if (msg.type === "tick") {
          hashCounterRef.current.n += msg.hashes;
          hashCounterRef.current.sinceSubmit += msg.hashes;
          if (msg.found) {
            handleFoundShare(msg.found, msg.challenge);
            if (currentJobRef.current && miningRef.current) {
              w.postMessage({ type: "start", job: currentJobRef.current });
            }
          }
        }
      };
      w.postMessage({
        type: "start",
        job: { challenge, difficulty: serverDifficulty },
      });
      workers.push(w);
    }
    workersRef.current = workers;
    hashCounterRef.current = {
      n: 0,
      t: performance.now(),
      sinceSubmit: 0,
    };
    setMining(true);
  }

  function stopMining() {
    // Synchronous flag flip prevents any in-flight found-share handlers from
    // re-spawning the worker loop after we've terminated it.
    miningRef.current = false;
    workersRef.current.forEach((w) => {
      try {
        w.postMessage({ type: "stop" });
        w.terminate();
      } catch {}
    });
    workersRef.current = [];
    setMining(false);
  }

  useEffect(() => {
    return () => stopMining();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Hashrate polling.
  useEffect(() => {
    if (!mining) return;
    const id = setInterval(() => {
      const now = performance.now();
      const dt = (now - hashCounterRef.current.t) / 1000;
      if (dt > 0) {
        const rate = hashCounterRef.current.n / dt;
        setHashrate(rate);
        setTotalHashes((prev) => prev + hashCounterRef.current.n);
        hashCounterRef.current.n = 0;
        hashCounterRef.current.t = now;
      }
    }, 500);
    return () => clearInterval(id);
  }, [mining]);

  const leaderboard = leaderData?.leaderboard ?? [];
  const activeMiners = leaderData?.activeMiners ?? 0;
  const totalMiners = leaderData?.totalMiners ?? 0;
  const totalShares = leaderData?.totalShares ?? 0;
  const totalCredits = leaderData?.totalCredits ?? 0;

  const source = challengeData?.source;

  return (
    <div className="grid grid-cols-1 gap-6 px-4 py-6 lg:grid-cols-[minmax(0,1fr)_320px] lg:px-6">
      <section className="space-y-6">
        <Panel bracket>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-amber-500 via-orange-500 to-red-500">
                <Pickaxe size={18} />
              </div>
              <div>
                <h1 className="font-display text-xl font-semibold tracking-tight text-white">
                  Proof-of-Inference Pool
                </h1>
                <p className="mt-0.5 text-xs text-white/55">
                  All miners share a single rotating challenge. Shares are
                  verified + credited by the orchestrator — open this page from
                  another laptop and watch the leaderboard merge.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              {source ? (
                <Pill tone={source === "ponder" ? "success" : "warn"}>
                  <Wifi size={10} className="mr-1" />
                  {source === "ponder" ? "live challenge" : "synthetic"}
                </Pill>
              ) : null}
              <Pill tone={mining ? "success" : "neutral"}>
                <span
                  className={`mr-1 inline-block h-1.5 w-1.5 rounded-full ${
                    mining ? "bg-emerald-400 animate-pulse" : "bg-white/50"
                  }`}
                />
                {mining ? "mining" : "idle"}
              </Pill>
            </div>
          </div>
        </Panel>

        <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
          <StatCard
            label="Hashrate"
            value={
              hashrate >= 1e6
                ? `${(hashrate / 1e6).toFixed(2)} MH/s`
                : `${(hashrate / 1e3).toFixed(1)} kH/s`
            }
            sub={mining ? `${workersRef.current.length} workers` : "paused"}
            accent={mining ? "up" : undefined}
          />
          <StatCard
            label="My credits"
            value={myCredits.toFixed(1)}
            sub={address ? "server-confirmed" : "connect wallet"}
            accent={address ? "up" : undefined}
          />
          <StatCard
            label="Active miners"
            value={activeMiners}
            sub={`${totalMiners} total · network-wide`}
            accent={activeMiners > 1 ? "up" : undefined}
          />
          <StatCard
            label="Pool shares"
            value={totalShares.toLocaleString()}
            sub={`${totalCredits.toFixed(1)} credits minted`}
          />
        </div>

        <Panel>
          <SectionTitle
            title="Rig controls"
            hint="Difficulty is set by the pool; tune worker count to your machine"
            right={
              <button
                onClick={mining ? stopMining : startMining}
                disabled={!challenge}
                className={`inline-flex items-center gap-2 rounded-full px-5 py-2 text-xs font-semibold uppercase tracking-wider disabled:opacity-50 ${
                  mining
                    ? "border border-white/15 text-white/80 hover:bg-white/5"
                    : "gradient-pill text-white"
                }`}
              >
                {mining ? (
                  <>
                    <Pause size={12} /> Stop
                  </>
                ) : (
                  <>
                    <Play size={12} /> Start mining
                  </>
                )}
              </button>
            }
          />
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div>
              <div className="mb-2 flex items-center justify-between text-xs">
                <span className="text-white/55">Pool difficulty (zero bits)</span>
                <span className="font-mono text-white">{serverDifficulty}</span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-white/5">
                <div
                  className="h-full bg-gradient-to-r from-amber-500 to-red-500"
                  style={{
                    width: `${Math.min(100, (serverDifficulty / 24) * 100)}%`,
                  }}
                />
              </div>
              <div className="mt-1 font-mono text-[10px] text-white/45">
                expected attempts / share ≈ 2^{serverDifficulty} ={" "}
                {(2 ** serverDifficulty).toLocaleString()}
              </div>
            </div>
            <div>
              <div className="mb-2 flex items-center justify-between text-xs">
                <span className="text-white/55">Workers</span>
                <span className="font-mono text-white">{workerCount}</span>
              </div>
              <input
                type="range"
                min={1}
                max={8}
                value={workerCount}
                onChange={(e) => setWorkerCount(parseInt(e.target.value))}
                className="w-full accent-amber-500"
                disabled={mining}
              />
              <div className="mt-1 font-mono text-[10px] text-white/45">
                browser cores available:{" "}
                {typeof navigator !== "undefined"
                  ? navigator.hardwareConcurrency ?? "?"
                  : "?"}
              </div>
            </div>
          </div>

          <div className="relative mt-4 rounded-lg border border-white/10 bg-black/40 p-3 font-mono text-[11px]">
            <div className="text-white/45">current challenge</div>
            <div className="mt-1 break-all text-fuchsia-300">
              {challenge || "…waiting for pool…"}
            </div>
            {!address ? (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center rounded-lg bg-black/65 text-[11px] text-white/80 backdrop-blur-sm">
                Connect wallet to earn credits — workers can still run for show.
              </div>
            ) : null}
          </div>

          {poolError ? (
            <div className="mt-3 flex items-center gap-2 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-[11px] text-red-200">
              <AlertCircle size={12} /> Pool: {poolError}
            </div>
          ) : null}
        </Panel>

        <Panel>
          <SectionTitle
            title="Recent shares"
            hint="Your miner's work · last 20 · ✓ accepted by pool"
          />
          {found.length === 0 ? (
            <p className="text-xs text-white/45">
              No shares yet — start mining to find your first one.
            </p>
          ) : (
            <ul className="divide-y divide-white/[0.05]">
              {found.slice(0, 20).map((f) => (
                <li
                  key={f.ts + "-" + f.nonce}
                  className="flex items-center justify-between gap-3 py-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 truncate font-mono text-white">
                      <span
                        className={`inline-block h-1.5 w-1.5 rounded-full ${
                          f.accepted ? "bg-emerald-400" : "bg-amber-400"
                        }`}
                      />
                      nonce {f.nonce.toString(16)}
                    </div>
                    <div className="truncate text-[10px] text-white/45">
                      {f.challenge}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="font-mono text-emerald-300">
                      hash {f.hash.toString(16).padStart(8, "0")}
                    </div>
                    <div className="text-[10px] text-white/45">
                      {f.accepted ? `+${f.reward} credits · ` : ""}
                      {Math.round((Date.now() - f.ts) / 1000)}s ago
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </section>

      <aside className="space-y-5">
        <Panel>
          <SectionTitle
            title="Pool leaderboard"
            hint="Aggregated across every machine"
            right={
              <span className="inline-flex items-center gap-1.5 text-[11px] text-amber-300">
                <Trophy size={12} /> {activeMiners}/{totalMiners} live
              </span>
            }
          />
          {leaderboard.length === 0 ? (
            <p className="text-xs text-white/45">
              Be the first miner in the pool.
            </p>
          ) : (
            <ol className="space-y-2">
              {leaderboard.slice(0, 10).map((row, i) => {
                const isMe =
                  address &&
                  row.address.toLowerCase() === address.toLowerCase();
                return (
                  <li
                    key={row.address}
                    className={`flex items-center gap-3 rounded-lg px-2 py-1.5 text-xs ${
                      isMe ? "bg-fuchsia-500/10" : "hover:bg-white/[0.03]"
                    }`}
                  >
                    <span className="w-4 font-mono text-white/40">
                      #{i + 1}
                    </span>
                    <span className="flex-1 min-w-0 flex items-center gap-2">
                      <AddressChip address={row.address} chars={4} withCopy={false} />
                      {row.active ? (
                        <span
                          className="h-1.5 w-1.5 rounded-full bg-emerald-400"
                          title="active (<60s)"
                        />
                      ) : null}
                      {isMe ? (
                        <span className="text-[10px] uppercase tracking-wider text-fuchsia-300">
                          you
                        </span>
                      ) : null}
                    </span>
                    <span className="text-right font-mono text-amber-300">
                      {row.credits.toFixed(1)}
                      <span className="ml-1 text-[9px] text-white/40">
                        · {row.shares}s
                      </span>
                    </span>
                  </li>
                );
              })}
            </ol>
          )}
        </Panel>

        <Panel>
          <SectionTitle title="How it works" />
          <ol className="space-y-2.5 text-xs text-white/60">
            <li>
              <span className="mr-2 font-mono text-amber-300">1.</span>
              Orchestrator rotates a challenge every ~10s from the latest
              settled inference.
            </li>
            <li>
              <span className="mr-2 font-mono text-amber-300">2.</span>
              Every miner's worker finds nonces where{" "}
              <code className="rounded bg-white/5 px-1">
                mix32(seed ^ nonce) ≤ 2^{`{32-d}`}
              </code>
              .
            </li>
            <li>
              <span className="mr-2 font-mono text-amber-300">3.</span>
              Shares POST to{" "}
              <code className="rounded bg-white/5 px-1">/api/mine/submit</code>;
              the server re-runs mix32, dedupes by (challenge|nonce|difficulty),
              and credits your wallet.
            </li>
            <li>
              <span className="mr-2 font-mono text-amber-300">4.</span>
              Run this page on 3 laptops → watch{" "}
              <span className="text-emerald-300">
                <Users size={10} className="inline" /> Active miners
              </span>{" "}
              climb.
            </li>
          </ol>
          <div className="mt-4 flex items-center gap-2 text-[10px] text-white/45">
            <Cpu size={11} /> Web Worker · {(stats?.inferences ?? 0).toLocaleString()} inferences on-chain
          </div>
        </Panel>
      </aside>
    </div>
  );
}

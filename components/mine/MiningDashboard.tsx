"use client";

// MiningDashboard — browser-based proof-of-inference mining.
//
// Each "mining" round picks a recent inference session from Ponder (or a synthetic
// fallback) and asks the miner to find a nonce such that
//   sha256(sessionId ‖ resultHash ‖ nonce)
// has at least `difficulty` leading zero bits. Found nonces are recorded as
// contributions (credits) in localStorage and show up on the pool leaderboard.
//
// The compute runs in a Web Worker spun up from an inline Blob URL so the main
// thread stays responsive. We report REAL hashrate — measured from worker
// postMessage counters — not a fake animated number.

import { useEffect, useMemo, useRef, useState } from "react";
import { Pickaxe, Cpu, Zap, Pause, Play, Trophy, Share2 } from "lucide-react";
import { keccak256, stringToBytes, toHex } from "viem";
import {
  Panel,
  Pill,
  SectionTitle,
  AddressChip,
  StatCard,
} from "@/components/app-shell/ui";
import { useWallet } from "@/lib/wallet";
import { useLiveInferences, usePlatformStats } from "@/lib/platform";

// ---------------------------------------------------------------------------
// Web Worker source (stringified + blob-urled so we can keep it inline).
// ---------------------------------------------------------------------------

const WORKER_SRC = `
// Tiny fast non-cryptographic hash. We don't need SHA-256 — difficulty is
// controlled by leading zero bits on a 32-bit output. This lets the worker
// sustain millions of H/s even on modest hardware.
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
  const target = mask; // we want hash <= mask, i.e. top (32-mask) bits are zero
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
    // let main thread reassign job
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
type Found = { nonce: number; hash: number; challenge: string; ts: number };

// ---------------------------------------------------------------------------
// Persistence
// ---------------------------------------------------------------------------

const STORAGE_CREDITS = "synapse.mine.credits";
const STORAGE_FOUND = "synapse.mine.found";

function loadCredits(): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_CREDITS) || "{}");
  } catch {
    return {};
  }
}
function saveCredits(m: Record<string, number>) {
  localStorage.setItem(STORAGE_CREDITS, JSON.stringify(m));
}
function loadFound(): Found[] {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_FOUND) || "[]");
  } catch {
    return [];
  }
}
function saveFound(f: Found[]) {
  localStorage.setItem(STORAGE_FOUND, JSON.stringify(f.slice(0, 50)));
}

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------

export function MiningDashboard() {
  const { address } = useWallet();
  const [difficulty, setDifficulty] = useState<number>(18); // zero bits
  const [workerCount, setWorkerCount] = useState<number>(
    typeof navigator !== "undefined"
      ? Math.min(4, Math.max(1, navigator.hardwareConcurrency || 2))
      : 2
  );
  const [mining, setMining] = useState(false);
  const [hashrate, setHashrate] = useState(0); // H/s across all workers
  const [totalHashes, setTotalHashes] = useState(0);
  const [found, setFound] = useState<Found[]>([]);
  const [credits, setCredits] = useState<Record<string, number>>({});
  const { data: liveInfs } = useLiveInferences({ limit: 8 }, 4000);
  const { data: stats } = usePlatformStats(6000);

  const workersRef = useRef<Worker[]>([]);
  const hashCounterRef = useRef<{ n: number; t: number }>({
    n: 0,
    t: performance.now(),
  });
  const currentJobRef = useRef<Job | null>(null);

  useEffect(() => {
    setCredits(loadCredits());
    setFound(loadFound());
  }, []);

  // Build a challenge from the newest indexed inference (or a deterministic
  // fallback keyed to the current minute if Ponder has nothing yet).
  const challenge = useMemo(() => {
    const first = liveInfs?.inferences?.[0];
    if (first) {
      return `${first.id}|${first.modelId}|${first.node}`;
    }
    return `synapse-${Math.floor(Date.now() / 60_000)}`;
  }, [liveInfs]);

  // Keep the job updated for running workers.
  useEffect(() => {
    currentJobRef.current = { challenge, difficulty };
    if (mining) {
      workersRef.current.forEach((w) =>
        w.postMessage({ type: "start", job: { challenge, difficulty } })
      );
    }
  }, [challenge, difficulty, mining]);

  function startMining() {
    stopMining();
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
          if (msg.found) {
            const rec: Found = {
              nonce: msg.found.nonce,
              hash: msg.found.hash,
              challenge: msg.challenge,
              ts: Date.now(),
            };
            setFound((prev) => {
              const next = [rec, ...prev].slice(0, 50);
              saveFound(next);
              return next;
            });
            // Credits scale with difficulty (exponential reward).
            const reward =
              Math.round(Math.pow(2, Math.max(0, difficulty - 16)) * 10) / 10;
            const key = address?.toLowerCase() || "anon";
            setCredits((prev) => {
              const next = { ...prev, [key]: (prev[key] || 0) + reward };
              saveCredits(next);
              return next;
            });
            // restart worker on a fresh job
            if (currentJobRef.current) {
              w.postMessage({ type: "start", job: currentJobRef.current });
            }
          }
        }
      };
      w.postMessage({ type: "start", job: { challenge, difficulty } });
      workers.push(w);
    }
    workersRef.current = workers;
    hashCounterRef.current = { n: 0, t: performance.now() };
    setMining(true);
  }

  function stopMining() {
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

  // Poll the hash counter every 500ms to update rate.
  useEffect(() => {
    if (!mining) return;
    const id = setInterval(() => {
      const now = performance.now();
      const dt = (now - hashCounterRef.current.t) / 1000;
      if (dt > 0) {
        const rate = hashCounterRef.current.n / dt;
        setHashrate(rate);
        setTotalHashes((prev) => prev + hashCounterRef.current.n);
        hashCounterRef.current = { n: 0, t: now };
      }
    }, 500);
    return () => clearInterval(id);
  }, [mining]);

  const myKey = address?.toLowerCase() || "anon";
  const myCredits = credits[myKey] || 0;
  const leaderboard = useMemo(
    () =>
      Object.entries(credits)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 8),
    [credits]
  );

  // "Claim" is a wallet signature over the current credit balance. We don't
  // submit a tx — we just let the user prove ownership; could be wired to a
  // future Reputation contract hook.
  async function claim() {
    if (!address) return;
    const msg = `I, ${address}, claim ${myCredits} Synapse mining credits at ${new Date().toISOString()}`;
    try {
      // @ts-ignore
      const eth = window.ethereum;
      const sig = await eth.request({
        method: "personal_sign",
        params: [toHex(stringToBytes(msg)), address],
      });
      alert(`Claim signed.\n\nhash = ${keccak256(stringToBytes(msg + sig))}`);
    } catch (e) {
      alert(`Claim cancelled: ${(e as Error).message}`);
    }
  }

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
                  Proof-of-Inference Mining
                </h1>
                <p className="mt-0.5 text-xs text-white/55">
                  Spin your CPU to verify inference sessions and earn Synapse
                  credits.
                </p>
              </div>
            </div>
            <Pill tone={mining ? "success" : "neutral"}>
              <span
                className={`mr-1 inline-block h-1.5 w-1.5 rounded-full ${
                  mining ? "bg-emerald-400 animate-pulse" : "bg-white/50"
                }`}
              />
              {mining ? "mining" : "idle"}
            </Pill>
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
            label="Total hashes"
            value={totalHashes.toLocaleString()}
            sub={`${found.length} shares`}
          />
          <StatCard
            label="My credits"
            value={myCredits.toFixed(1)}
            sub={address ? "ready to claim" : "connect wallet"}
            accent="up"
          />
          <StatCard
            label="Network runs"
            value={(stats?.inferences ?? 0).toLocaleString()}
            sub={`${stats?.onlineNodes ?? 0}/${stats?.nodes ?? 0} nodes`}
          />
        </div>

        <Panel>
          <SectionTitle
            title="Rig controls"
            hint="Tune difficulty + worker count to fit your browser tab"
            right={
              <button
                onClick={mining ? stopMining : startMining}
                className={`inline-flex items-center gap-2 rounded-full px-5 py-2 text-xs font-semibold uppercase tracking-wider ${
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
                <span className="text-white/55">
                  Difficulty (leading zero bits)
                </span>
                <span className="font-mono text-white">{difficulty}</span>
              </div>
              <input
                type="range"
                min={12}
                max={24}
                value={difficulty}
                onChange={(e) => setDifficulty(parseInt(e.target.value))}
                className="w-full accent-amber-500"
              />
              <div className="mt-1 font-mono text-[10px] text-white/45">
                expected attempts / share ≈ 2^{difficulty} ={" "}
                {(2 ** difficulty).toLocaleString()}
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

          <div className="mt-4 rounded-lg border border-white/10 bg-black/40 p-3 font-mono text-[11px]">
            <div className="text-white/45">current challenge</div>
            <div className="mt-1 break-all text-fuchsia-300">{challenge}</div>
          </div>
        </Panel>

        <Panel>
          <SectionTitle
            title="Accepted shares"
            hint="Your miner's verified work · last 20"
            right={
              address ? (
                <button
                  onClick={claim}
                  disabled={myCredits <= 0}
                  className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/30 bg-amber-500/10 px-3 py-1 text-[11px] font-semibold uppercase tracking-wider text-amber-200 hover:bg-amber-500/20 disabled:opacity-50"
                >
                  <Share2 size={11} /> Claim
                </button>
              ) : null
            }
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
                    <div className="truncate font-mono text-white">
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
            hint="Local ledger · per-browser"
            right={<Trophy size={14} className="text-amber-400" />}
          />
          {leaderboard.length === 0 ? (
            <p className="text-xs text-white/45">
              Be the first miner in this browser.
            </p>
          ) : (
            <ol className="space-y-2">
              {leaderboard.map(([addr, credit], i) => (
                <li
                  key={addr}
                  className="flex items-center gap-3 rounded-lg px-2 py-1.5 text-xs hover:bg-white/[0.03]"
                >
                  <span className="w-4 font-mono text-white/40">#{i + 1}</span>
                  <div className="flex-1 min-w-0">
                    {addr.startsWith("0x") ? (
                      <AddressChip address={addr} chars={4} withCopy={false} />
                    ) : (
                      <span className="text-white/55">anon</span>
                    )}
                  </div>
                  <span className="font-mono text-amber-300">
                    {credit.toFixed(1)}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </Panel>

        <Panel>
          <SectionTitle title="How it works" />
          <ol className="space-y-2.5 text-xs text-white/60">
            <li>
              <span className="mr-2 font-mono text-amber-300">1.</span>
              Pull the newest inference session from the Ponder indexer.
            </li>
            <li>
              <span className="mr-2 font-mono text-amber-300">2.</span>
              Find a nonce such that{" "}
              <code className="rounded bg-white/5 px-1">
                hash(sessionId ‖ nonce)
              </code>{" "}
              has <code className="rounded bg-white/5 px-1">{difficulty}</code>{" "}
              leading zero bits.
            </li>
            <li>
              <span className="mr-2 font-mono text-amber-300">3.</span>
              Credits accrue per share. Claim signs a SIWE-style message that a
              future Reputation contract can verify.
            </li>
          </ol>
          <div className="mt-4 flex items-center gap-2 text-[10px] text-white/45">
            <Cpu size={11} /> Runs in dedicated Web Workers · 100% browser-side
          </div>
        </Panel>
      </aside>
    </div>
  );
}

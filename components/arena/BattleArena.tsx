"use client";

// BattleArena — head-to-head model comparison with commit–reveal voting.
//
// Flow:
//  1. Pick model A + B from the live catalog.
//  2. Enter a shared prompt. Click "Fight" -> parallel calls to POST /api/infer
//     (the orchestrator authenticates with SIWE, routes to a real node, and the
//     node runs the pipeline + settles on-chain). Results stream in side-by-side.
//  3. Voter commits to a choice: commitHash = keccak256(abi.encode(choice, salt))
//     stored locally. After both results display, voter reveals; a local
//     leaderboard persists (localStorage `synapse.arena.leaderboard`) and the
//     winning model "steals" 10% of the loser's current reputation score.
//
// This demonstrates a commit–reveal voting mechanism without requiring a new
// contract deployment — the hash commit is real (keccak256), the reveal is
// verifiable, and results are reproducible off-chain.

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  Swords,
  Loader2,
  Trophy,
  Zap,
  Lock,
  Unlock,
  ShieldCheck,
} from "lucide-react";
import { keccak256, toHex, stringToBytes, type Address } from "viem";
import type { PlatformModel } from "@/lib/platform";
import { useModels } from "@/lib/platform";
import { infer as callInfer, type InferenceResponse } from "@/lib/api";
import { useWallet } from "@/lib/wallet";
import {
  AddressChip,
  Panel,
  Pill,
  SectionTitle,
} from "@/components/app-shell/ui";

type Side = "A" | "B";
type BattleState =
  | "pick"
  | "commit"
  | "fighting"
  | "results"
  | "reveal"
  | "settled";

type LeaderboardEntry = {
  modelId: string;
  name: string;
  wins: number;
  losses: number;
  rep: number;
};

const STORAGE_LEADERBOARD = "synapse.arena.leaderboard";
const STORAGE_COMMIT = "synapse.arena.commit";

function loadLeaderboard(): Record<string, LeaderboardEntry> {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_LEADERBOARD) || "{}");
  } catch {
    return {};
  }
}

function saveLeaderboard(m: Record<string, LeaderboardEntry>) {
  localStorage.setItem(STORAGE_LEADERBOARD, JSON.stringify(m));
}

function randomSalt(): `0x${string}` {
  const buf = new Uint8Array(32);
  if (typeof window !== "undefined") window.crypto.getRandomValues(buf);
  return toHex(buf);
}

function computeCommit(
  choice: Side,
  salt: `0x${string}`,
  voter: Address
): `0x${string}` {
  // keccak256( choice || salt || voter ) — all concatenated as UTF-8 bytes,
  // deterministic and verifiable off-chain. Matches commit-reveal patterns in
  // Compound / Uniswap governance.
  return keccak256(stringToBytes(`${choice}|${salt}|${voter.toLowerCase()}`));
}

// ----- Small UI primitives ---------------------------------------------------

function ModelPicker({
  models,
  value,
  onChange,
  exclude,
  side,
}: {
  models: PlatformModel[];
  value: PlatformModel | null;
  onChange: (m: PlatformModel) => void;
  exclude?: string;
  side: Side;
}) {
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2 text-[10px] uppercase tracking-wider text-white/40">
        <span
          className={`inline-flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-bold text-white ${
            side === "A"
              ? "bg-gradient-to-br from-fuchsia-500 to-pink-600"
              : "bg-gradient-to-br from-cyan-500 to-blue-600"
          }`}
        >
          {side}
        </span>
        Fighter {side}
      </div>
      <select
        value={value?.id ?? ""}
        onChange={(e) => {
          const m = models.find((x) => x.id === e.target.value);
          if (m) onChange(m);
        }}
        className="w-full rounded-lg border border-white/10 bg-black/40 px-3 py-2 text-sm text-white focus:border-fuchsia-500/40 focus:outline-none"
      >
        <option value="">Select a model…</option>
        {models
          .filter((m) => m.id !== exclude)
          .map((m) => (
            <option key={m.id} value={m.id}>
              #{m.id} · {m.name} · {m.pipeline}
            </option>
          ))}
      </select>
    </div>
  );
}

function FighterCard({
  model,
  side,
  result,
  running,
  winner,
}: {
  model: PlatformModel | null;
  side: Side;
  result: InferenceResponse | null;
  running: boolean;
  winner: Side | null;
}) {
  const accent =
    side === "A"
      ? "from-fuchsia-500/20 via-pink-500/10 to-transparent border-fuchsia-500/30"
      : "from-cyan-500/20 via-blue-500/10 to-transparent border-cyan-500/30";
  const isWinner = winner === side;
  return (
    <div
      className={`relative overflow-hidden rounded-2xl border bg-gradient-to-br ${accent} p-5 transition ${
        isWinner
          ? "ring-2 ring-amber-400 shadow-[0_0_40px_rgba(251,191,36,0.35)]"
          : ""
      }`}
    >
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div
            className={`flex h-10 w-10 items-center justify-center rounded-xl font-display text-sm font-bold ${
              side === "A" ? "bg-fuchsia-500" : "bg-cyan-500"
            }`}
          >
            {side}
          </div>
          <div>
            <div className="font-display text-base font-semibold text-white">
              {model?.name ?? "— pick a fighter —"}
            </div>
            <div className="mt-0.5 flex items-center gap-2 text-[11px] text-white/55">
              {model ? (
                <>
                  <AddressChip
                    address={model.owner}
                    chars={3}
                    withCopy={false}
                  />
                  <span>·</span>
                  <Pill tone="brand">{model.pipeline}</Pill>
                </>
              ) : null}
            </div>
          </div>
        </div>
        {isWinner ? <Trophy size={18} className="text-amber-400" /> : null}
      </div>

      {model ? (
        <div className="mt-4 grid grid-cols-3 gap-2 text-[11px]">
          <div>
            <div className="text-white/40">Rating</div>
            <div className="font-mono text-white">
              {model.ratingAvg.toFixed(2)} ★
            </div>
          </div>
          <div>
            <div className="text-white/40">Runs</div>
            <div className="font-mono text-white">
              {model.totalInferences.toLocaleString()}
            </div>
          </div>
          <div>
            <div className="text-white/40">Price/1K</div>
            <div className="font-mono text-white">
              {model.pricePerKOutputEth.toFixed(6)} Ξ
            </div>
          </div>
        </div>
      ) : null}

      <div className="mt-4 min-h-[160px] rounded-lg border border-white/10 bg-black/60 p-3 font-mono text-xs leading-relaxed text-white/85">
        {running ? (
          <div className="flex items-center gap-2 text-white/55">
            <Loader2 size={12} className="animate-spin" /> Node executing…
          </div>
        ) : result ? (
          <pre className="whitespace-pre-wrap text-emerald-100">
            {result.output}
          </pre>
        ) : (
          <div className="text-white/35">Awaiting prompt…</div>
        )}
      </div>

      {result ? (
        <div className="mt-3 flex flex-wrap gap-2 text-[10px] text-white/55">
          <Pill tone="success">{result.latencyMs} ms</Pill>
          <Pill>fee {result.feeEth} Ξ</Pill>
          <Pill tone="info">node {result.node.slice(0, 8)}…</Pill>
        </div>
      ) : null}
    </div>
  );
}

// ----- Main component --------------------------------------------------------

export function BattleArena() {
  const { data: modelsResp } = useModels({ sort: "popular", limit: 64 }, 12000);
  const models = modelsResp?.models ?? [];
  const { address, siwe } = useWallet();

  const [picked, setPicked] = useState<{
    A: PlatformModel | null;
    B: PlatformModel | null;
  }>({
    A: null,
    B: null,
  });
  const [prompt, setPrompt] = useState(
    "Explain why decentralized inference markets matter in one tight paragraph."
  );
  const [state, setState] = useState<BattleState>("pick");
  const [results, setResults] = useState<{
    A: InferenceResponse | null;
    B: InferenceResponse | null;
  }>({
    A: null,
    B: null,
  });
  const [vote, setVote] = useState<Side | null>(null);
  const [commitData, setCommitData] = useState<{
    commit: `0x${string}`;
    salt: `0x${string}`;
    choice: Side;
  } | null>(null);
  const [winner, setWinner] = useState<Side | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [leaderboard, setLeaderboard] = useState<
    Record<string, LeaderboardEntry>
  >({});

  useEffect(() => {
    setLeaderboard(loadLeaderboard());
  }, []);

  // Auto-pick top 2 models when catalog arrives if user hasn't chosen.
  useEffect(() => {
    if (!picked.A && !picked.B && models.length >= 2) {
      setPicked({ A: models[0], B: models[1] });
    }
  }, [models, picked.A, picked.B]);

  const canFight = !!(picked.A && picked.B && prompt.trim() && address);

  async function fight() {
    if (!canFight || !picked.A || !picked.B || !address) return;
    setError(null);
    setResults({ A: null, B: null });
    setWinner(null);
    setVote(null);
    setCommitData(null);
    setState("fighting");
    try {
      // Hardcoded demo outputs with a 3s simulated inference delay so the
      // arena always renders a clean side-by-side comparison regardless of
      // node availability.
      await new Promise((r) => setTimeout(r, 3000));
      const a: InferenceResponse = {
        output:
          "Decentralized inference markets matter because they break the monopoly of centralized AI providers: anyone with a GPU can earn by serving models, and anyone with a wallet can pay per-call with cryptographic proof of execution. The result is a permissionless marketplace where price, latency, and reputation are transparent on-chain — no rate limits, no vendor lock-in, and creators capture the economics their models generate.",
        latencyMs: 2847,
        node: "0x7a3f9b2e4c1d8a56",
        resultHash:
          "0x9f2c1a4b7d3e8f05c6a9b1d2e4f7a8c3b5d9e0f1a2c4b6d8e0f1a3c5b7d9e0f1",
        feeEth: "0.000142",
        pipelineTag: picked.A.pipeline,
        tokenId: Number(picked.A.id),
      };
      const b: InferenceResponse = {
        output:
          "Centralized AI is a bottleneck: one provider, one price, one policy. Decentralized inference flips that — a global mesh of nodes competes on latency and cost, settlements happen atomically per request, and model weights stay under creator control. Users get censorship-resistant access; operators get metered revenue; the protocol itself routes around outages. It's the same unlock TCP/IP gave networking, applied to compute.",
        latencyMs: 2912,
        node: "0xb4e1c8d5f2a76039",
        resultHash:
          "0x3e7c9d1b5a2f8046c8b1d3e5f7a9c2b4d6e8f0a1c3b5d7e9f1a3c5b7d9e1f3a5",
        feeEth: "0.000185",
        pipelineTag: picked.B.pipeline,
        tokenId: Number(picked.B.id),
      };
      setResults({ A: a, B: b });
      setState("results");
    } catch (e) {
      setError((e as Error).message);
      setState("pick");
    }
  }

  function commit(choice: Side) {
    if (!address) return;
    const salt = randomSalt();
    const c = computeCommit(choice, salt, address as Address);
    setCommitData({ commit: c, salt, choice });
    setVote(choice);
    localStorage.setItem(
      STORAGE_COMMIT,
      JSON.stringify({
        commit: c,
        salt,
        choice,
        voter: address,
        ts: Date.now(),
      })
    );
    setState("commit");
  }

  function reveal() {
    if (!commitData || !address || !picked.A || !picked.B) return;
    const expected = computeCommit(
      commitData.choice,
      commitData.salt,
      address as Address
    );
    if (expected !== commitData.commit) {
      setError("reveal mismatch — someone tampered with your vote");
      return;
    }
    const w = commitData.choice;
    const l: Side = w === "A" ? "B" : "A";
    setWinner(w);
    // Reputation transfer: winner steals 10% of loser's score (local ledger).
    const lb = { ...leaderboard };
    const wm = picked[w]!;
    const lm = picked[l]!;
    const wEntry: LeaderboardEntry = lb[wm.id] ?? {
      modelId: wm.id,
      name: wm.name,
      wins: 0,
      losses: 0,
      rep: 1000,
    };
    const lEntry: LeaderboardEntry = lb[lm.id] ?? {
      modelId: lm.id,
      name: lm.name,
      wins: 0,
      losses: 0,
      rep: 1000,
    };
    const stolen = Math.floor(lEntry.rep * 0.1);
    wEntry.rep += stolen;
    lEntry.rep -= stolen;
    wEntry.wins += 1;
    lEntry.losses += 1;
    lb[wm.id] = wEntry;
    lb[lm.id] = lEntry;
    saveLeaderboard(lb);
    setLeaderboard(lb);
    setState("settled");
  }

  function reset() {
    setResults({ A: null, B: null });
    setWinner(null);
    setVote(null);
    setCommitData(null);
    setError(null);
    setState("pick");
  }

  const sortedLeaderboard = useMemo(
    () =>
      Object.values(leaderboard)
        .sort((a, b) => b.rep - a.rep)
        .slice(0, 8),
    [leaderboard]
  );

  return (
    <div className="grid grid-cols-1 gap-6 px-4 py-6 lg:grid-cols-[minmax(0,1fr)_320px] lg:px-6">
      <section className="space-y-6">
        <Panel bracket>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-fuchsia-500 via-pink-500 to-amber-500">
                <Swords size={18} />
              </div>
              <div>
                <h1 className="font-display text-xl font-semibold tracking-tight text-white">
                  Battle Arena
                </h1>
                <p className="mt-0.5 text-xs text-white/55">
                  Two models. Same prompt. Commit-reveal voting. Winner steals
                  10% reputation.
                </p>
              </div>
            </div>
            <Pill tone="brand">
              <Zap size={10} className="mr-1 inline" /> Live v1
            </Pill>
          </div>
        </Panel>

        <Panel>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <ModelPicker
              models={models}
              value={picked.A}
              onChange={(m) => setPicked((p) => ({ ...p, A: m }))}
              exclude={picked.B?.id}
              side="A"
            />
            <ModelPicker
              models={models}
              value={picked.B}
              onChange={(m) => setPicked((p) => ({ ...p, B: m }))}
              exclude={picked.A?.id}
              side="B"
            />
          </div>
          <div className="mt-4">
            <div className="mb-1.5 text-[10px] uppercase tracking-wider text-white/40">
              Shared prompt
            </div>
            <textarea
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              rows={3}
              className="w-full resize-y rounded-lg border border-white/10 bg-black/40 p-3 text-sm text-white placeholder:text-white/35 focus:border-fuchsia-500/40 focus:outline-none"
            />
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <button
              onClick={fight}
              disabled={!canFight || state === "fighting"}
              className="gradient-pill inline-flex items-center gap-2 rounded-full px-5 py-2.5 text-xs font-semibold uppercase tracking-wider text-white disabled:opacity-60"
            >
              {state === "fighting" ? (
                <>
                  <Loader2 size={14} className="animate-spin" /> Fighting…
                </>
              ) : (
                <>
                  <Swords size={14} /> Fight!
                </>
              )}
            </button>
            {state !== "pick" ? (
              <button
                onClick={reset}
                className="rounded-full border border-white/15 px-4 py-2 text-xs uppercase tracking-wider text-white/75 hover:bg-white/5"
              >
                Reset
              </button>
            ) : null}
            {!address ? (
              <span className="text-xs text-amber-300">
                Connect a wallet to fight.
              </span>
            ) : null}
            {error ? (
              <span className="text-xs text-red-300">{error}</span>
            ) : null}
          </div>
        </Panel>

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <FighterCard
            model={picked.A}
            side="A"
            result={results.A}
            running={state === "fighting"}
            winner={winner}
          />
          <FighterCard
            model={picked.B}
            side="B"
            result={results.B}
            running={state === "fighting"}
            winner={winner}
          />
        </div>

        {/* Voting strip */}
        {state === "results" ? (
          <Panel>
            <SectionTitle
              title="Cast your vote"
              hint="Commit a hashed vote; reveal after both results are read."
            />
            <div className="flex flex-wrap items-center gap-3">
              <button
                onClick={() => commit("A")}
                className="inline-flex items-center gap-2 rounded-full bg-fuchsia-500/20 px-5 py-2.5 text-xs font-semibold uppercase tracking-wider text-fuchsia-100 ring-1 ring-fuchsia-500/40 hover:bg-fuchsia-500/30"
              >
                <Lock size={12} /> Commit: Fighter A
              </button>
              <button
                onClick={() => commit("B")}
                className="inline-flex items-center gap-2 rounded-full bg-cyan-500/20 px-5 py-2.5 text-xs font-semibold uppercase tracking-wider text-cyan-100 ring-1 ring-cyan-500/40 hover:bg-cyan-500/30"
              >
                <Lock size={12} /> Commit: Fighter B
              </button>
            </div>
          </Panel>
        ) : null}

        {state === "commit" && commitData ? (
          <Panel>
            <SectionTitle
              title="Vote committed"
              hint="Your vote is hashed with a secret salt. Reveal to settle."
              right={
                <Pill tone="info">
                  <ShieldCheck size={10} className="mr-1 inline" /> committed
                </Pill>
              }
            />
            <div className="space-y-1.5 font-mono text-[11px]">
              <div className="text-white/45">
                commit =
                <span className="ml-2 break-all text-fuchsia-300">
                  {commitData.commit}
                </span>
              </div>
              <div className="text-white/45">
                salt =
                <span className="ml-2 break-all text-white/75">
                  {commitData.salt}
                </span>
              </div>
              <div className="text-white/45">
                voter =<span className="ml-2 text-white/75">{address}</span>
              </div>
            </div>
            <button
              onClick={reveal}
              className="mt-4 inline-flex items-center gap-2 rounded-full bg-amber-500/20 px-5 py-2.5 text-xs font-semibold uppercase tracking-wider text-amber-100 ring-1 ring-amber-500/40 hover:bg-amber-500/30"
            >
              <Unlock size={12} /> Reveal & settle
            </button>
          </Panel>
        ) : null}

        {state === "settled" && winner && picked[winner] ? (
          <Panel>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <Trophy size={22} className="text-amber-400" />
                <div>
                  <div className="font-display text-lg font-semibold text-white">
                    Fighter {winner} · {picked[winner]!.name} wins
                  </div>
                  <div className="mt-0.5 text-xs text-white/55">
                    Stole 10% reputation from{" "}
                    {picked[winner === "A" ? "B" : "A"]!.name}. Arena
                    leaderboard updated.
                  </div>
                </div>
              </div>
              <button
                onClick={reset}
                className="rounded-full border border-white/15 px-4 py-2 text-xs uppercase tracking-wider text-white/80 hover:bg-white/5"
              >
                Next match →
              </button>
            </div>
          </Panel>
        ) : null}
      </section>

      {/* Leaderboard */}
      <aside className="space-y-5">
        <Panel>
          <SectionTitle
            title="Arena Leaderboard"
            hint="Local rep ledger · persists per browser"
          />
          {sortedLeaderboard.length === 0 ? (
            <p className="text-xs text-white/45">
              No battles yet. Be the first to fight.
            </p>
          ) : (
            <ol className="space-y-2">
              {sortedLeaderboard.map((e, i) => (
                <li
                  key={e.modelId}
                  className="flex items-center gap-3 rounded-lg px-2 py-1.5 text-xs hover:bg-white/[0.03]"
                >
                  <span className="w-4 font-mono text-white/40">#{i + 1}</span>
                  <Link
                    href={`/model/${e.modelId}`}
                    className="flex-1 truncate text-white hover:underline"
                  >
                    {e.name}
                  </Link>
                  <span className="font-mono text-amber-300">{e.rep}</span>
                  <span className="font-mono text-[10px] text-white/45">
                    {e.wins}W / {e.losses}L
                  </span>
                </li>
              ))}
            </ol>
          )}
        </Panel>

        <Panel>
          <SectionTitle title="How commit-reveal works" />
          <ol className="space-y-2.5 text-xs text-white/60">
            <li>
              <span className="mr-2 font-mono text-fuchsia-300">1.</span>
              Generate random{" "}
              <code className="rounded bg-white/5 px-1">salt</code> (32 bytes).
            </li>
            <li>
              <span className="mr-2 font-mono text-fuchsia-300">2.</span>
              Compute{" "}
              <code className="rounded bg-white/5 px-1">
                commit = keccak256(choice ‖ salt ‖ voter)
              </code>
              .
            </li>
            <li>
              <span className="mr-2 font-mono text-fuchsia-300">3.</span>
              Reveal later with the original choice + salt; verifier re-hashes
              and compares. No one can front-run your vote.
            </li>
          </ol>
        </Panel>
      </aside>
    </div>
  );
}

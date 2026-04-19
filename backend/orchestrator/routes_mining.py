"""Cross-machine proof-of-inference mining pool.

Any number of browsers — on any laptop — can hit `/api/mine/challenge`, find
nonces that beat the current difficulty, and submit them to `/api/mine/submit`.
The server verifies every share (cheap fnv1a→mix32 hash, ~1µs), dedupes by
`(challenge,nonce,difficulty)`, and tallies credits in a JSON ledger on disk.
The leaderboard aggregates every miner regardless of which laptop runs them,
which is the whole point of the multi-laptop story.

Design decisions:
- Hash algorithm mirrors `components/mine/MiningDashboard.tsx`'s Web Worker
  1:1. If we ever swap the browser hash we MUST change it here too.
- Challenge is rotated every ~10s from Ponder's newest InferenceRequested
  event (falls back to a minute-keyed synthetic string so miners keep working
  while the chain is idle). All miners on all machines share the same
  challenge string — means any share one laptop finds is valid for every
  other laptop's miner too (no partitioning).
- Persistence is a plain JSON file in `backend/.state/mining-pool.json`.
  Good enough for the hackathon; swap for Postgres via `DATABASE_URL` post-
  hack. We rely on a single asyncio lock to serialize writes.
- Dedupe window = 2h (prevents replay without unbounded memory growth).
- Reward curve matches the frontend's `2^(diff-16) * 10` formula so UI
  predictions equal server-side settlement — no UX whiplash.
"""

from __future__ import annotations

import asyncio
import json
import logging
import time
from pathlib import Path
from typing import Any

import anyio
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from . import ponder_client as ponder

router = APIRouter()
log = logging.getLogger("synapse.orchestrator.mining")

_STATE_DIR = Path("backend/.state")
_STATE_DIR.mkdir(parents=True, exist_ok=True)
_POOL_FILE = _STATE_DIR / "mining-pool.json"
_LOCK = asyncio.Lock()

DEFAULT_DIFFICULTY = 18  # leading zero bits in the 32-bit output


# ---------------------------------------------------------------------------
# Hash verifier (mirror of MiningDashboard.tsx Web Worker)
# ---------------------------------------------------------------------------

_U32 = 0xFFFFFFFF


def _fnv1a(s: str) -> int:
    h = 2166136261
    for ch in s.encode("utf-8"):
        h ^= ch
        h = (h * 16777619) & _U32
    return h


def _imul32(a: int, b: int) -> int:
    # JS `Math.imul` emulated: truncate each operand to 32-bit signed before
    # multiplying, then wrap to 32-bit. We stay in unsigned-land because we
    # mask with _U32 at each step — equivalent modulo 2^32.
    return (a * b) & _U32


def _mix32(x: int) -> int:
    x = (x ^ 0xCC9E2D51) & _U32
    x = _imul32(x, 0x1B873593)
    x = (((x << 15) | (x >> 17)) & _U32)
    x = _imul32(x, 0xE6546B64)
    x = (x ^ (x >> 13)) & _U32
    x = _imul32(x, 0x85EBCA6B)
    x = (x ^ (x >> 16)) & _U32
    return x


def _verify_share(challenge: str, nonce: int, difficulty: int) -> int | None:
    """Return the 32-bit hash if it meets difficulty, else None."""
    seed = _fnv1a(challenge)
    n = nonce & _U32
    h = _mix32(seed ^ n)
    difficulty = max(0, min(32, difficulty))
    # shift of 32 is UB in JS (returns 0xffffffff, not 0). Match that.
    target = _U32 if difficulty == 0 else (_U32 >> difficulty)
    return h if h <= target else None


# ---------------------------------------------------------------------------
# Persistence
# ---------------------------------------------------------------------------


class _PoolState(BaseModel):
    credits: dict[str, float] = Field(default_factory=dict)
    shares: dict[str, int] = Field(default_factory=dict)
    hashes: dict[str, int] = Field(default_factory=dict)
    last_seen: dict[str, int] = Field(default_factory=dict)
    # dedupe: "challenge|nonce|difficulty" -> unix_ts. GC'd on write.
    seen: dict[str, int] = Field(default_factory=dict)
    total_shares: int = 0
    total_credits: float = 0.0


def _load_state() -> _PoolState:
    if not _POOL_FILE.exists():
        return _PoolState()
    try:
        return _PoolState(**json.loads(_POOL_FILE.read_text(encoding="utf-8")))
    except Exception as exc:
        log.warning("pool state corrupt (%s); rebuilding fresh", exc)
        return _PoolState()


def _save_state(state: _PoolState) -> None:
    _POOL_FILE.write_text(state.model_dump_json(), encoding="utf-8")


# ---------------------------------------------------------------------------
# Challenge rotation
# ---------------------------------------------------------------------------

_challenge_cache: dict[str, Any] = {"ts": 0.0, "val": None}


async def _current_challenge() -> dict[str, Any]:
    """Rotate the challenge every ~10s from Ponder's newest settled inference.
    Fallback is deterministic per-minute so miners never stall."""
    now = time.time()
    cached = _challenge_cache["val"]
    if cached and (now - _challenge_cache["ts"]) < 10:
        return cached

    try:
        inf = await ponder.fetch_recent_inferences(limit=1)
    except Exception:
        inf = []

    if inf:
        r = inf[0]
        challenge = f"{r.get('id')}|{r.get('modelId')}|{r.get('node')}"
        source = "ponder"
    else:
        # Minute-bucket fallback — all concurrent miners share it, so a share
        # one machine finds is actually valid network-wide (no partitioning).
        challenge = f"synapse-{int(now // 60)}"
        source = "synthetic"

    val = {
        "challenge": challenge,
        "difficulty": DEFAULT_DIFFICULTY,
        "source": source,
        "issuedAt": int(now),
        "expiresAt": int(now) + 60,
        "algorithm": "mix32(fnv1a(challenge) ^ nonce) <= (0xffffffff >> difficulty)",
        "rewardFormula": "2^(difficulty-16) * 10, rounded to 0.1",
    }
    _challenge_cache["val"] = val
    _challenge_cache["ts"] = now
    return val


# ---------------------------------------------------------------------------
# Routes
# ---------------------------------------------------------------------------


class SubmitBody(BaseModel):
    address: str = Field(..., pattern=r"^0x[0-9a-fA-F]{40}$")
    challenge: str = Field(..., min_length=1, max_length=256)
    nonce: int = Field(..., ge=0, le=_U32)
    difficulty: int = Field(..., ge=12, le=28)
    hashesInTick: int = Field(default=0, ge=0, le=10_000_000)


@router.get("/mine/challenge")
async def mine_challenge() -> dict[str, Any]:
    return await _current_challenge()


@router.post("/mine/submit")
async def mine_submit(body: SubmitBody) -> dict[str, Any]:
    # 1. Verify the share (no lock needed — pure function).
    hash_val = _verify_share(body.challenge, body.nonce, body.difficulty)
    if hash_val is None:
        raise HTTPException(400, "invalid share: hash does not meet difficulty")

    dedupe_key = f"{body.challenge}|{body.nonce}|{body.difficulty}"
    addr = body.address.lower()
    # Reward: 2^(diff-16) * 10, rounded to 0.1 (mirror of Web Worker).
    reward = round((2 ** max(0, body.difficulty - 16)) * 10) / 10

    async with _LOCK:
        state = await anyio.to_thread.run_sync(_load_state)

        if dedupe_key in state.seen:
            raise HTTPException(409, "duplicate share (already credited)")

        now_ts = int(time.time())
        state.seen[dedupe_key] = now_ts

        # GC dedupe entries older than 2h.
        cutoff = now_ts - 7200
        if len(state.seen) > 2000:
            state.seen = {k: v for k, v in state.seen.items() if v >= cutoff}

        state.credits[addr] = round((state.credits.get(addr, 0.0) + reward) * 10) / 10
        state.shares[addr] = state.shares.get(addr, 0) + 1
        state.hashes[addr] = state.hashes.get(addr, 0) + body.hashesInTick
        state.last_seen[addr] = now_ts
        state.total_shares += 1
        state.total_credits = round((state.total_credits + reward) * 10) / 10

        await anyio.to_thread.run_sync(_save_state, state)

    return {
        "accepted": True,
        "hash": f"0x{hash_val:08x}",
        "reward": reward,
        "creditBalance": state.credits[addr],
        "totalShares": state.shares[addr],
        "pool": {
            "totalShares": state.total_shares,
            "totalCredits": state.total_credits,
        },
    }


@router.get("/mine/leaderboard")
async def mine_leaderboard(limit: int = 20) -> dict[str, Any]:
    state = await anyio.to_thread.run_sync(_load_state)
    now_ts = int(time.time())
    active_cutoff = now_ts - 60  # active = submitted in the last 60s

    rows = [
        {
            "address": addr,
            "credits": cred,
            "shares": state.shares.get(addr, 0),
            "hashes": state.hashes.get(addr, 0),
            "lastSeen": state.last_seen.get(addr, 0),
            "active": state.last_seen.get(addr, 0) >= active_cutoff,
        }
        for addr, cred in state.credits.items()
    ]
    rows.sort(key=lambda r: r["credits"], reverse=True)

    return {
        "leaderboard": rows[:limit],
        "totalCredits": state.total_credits,
        "totalShares": state.total_shares,
        "totalMiners": len(state.credits),
        "activeMiners": sum(1 for r in rows if r["active"]),
        "updatedAt": now_ts,
    }


@router.get("/mine/me/{address}")
async def mine_me(address: str) -> dict[str, Any]:
    if not (address.startswith("0x") and len(address) == 42):
        raise HTTPException(400, "invalid address")
    state = await anyio.to_thread.run_sync(_load_state)
    addr = address.lower()
    return {
        "address": addr,
        "credits": state.credits.get(addr, 0.0),
        "shares": state.shares.get(addr, 0),
        "hashes": state.hashes.get(addr, 0),
        "lastSeen": state.last_seen.get(addr, 0),
    }

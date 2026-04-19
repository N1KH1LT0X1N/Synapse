"""`/api/nodes/probe` — active reachability check for every registered node.

The orchestrator walks `ComputeRegistry.nodeList`, fetches each node's
advertised HTTPS endpoint, and sends a short-timeout GET to `/health`.
Result: a live map of which nodes are actually dial-able (as opposed to
"on-chain `active` flag is true but the uvicorn died 5min ago").

Cached for 20s to keep Alchemy + the nodes themselves happy when many
users hit `/nodes` simultaneously.
"""

from __future__ import annotations

import asyncio
import logging
import time
from typing import Any

import anyio
import httpx
from fastapi import APIRouter

from ..shared.chain import b2s32, compute_registry

router = APIRouter()
log = logging.getLogger("synapse.orchestrator.nodes_probe")

_CACHE_TTL = 20.0
_cache: dict[str, Any] = {"ts": 0.0, "val": None}


async def _ping(client: httpx.AsyncClient, addr: str, endpoint: str) -> dict[str, Any]:
    """GET `<endpoint>/health` with a 3s deadline and report timing."""
    base = (endpoint or "").rstrip("/")
    if not base:
        return {
            "address": addr,
            "endpoint": "",
            "reachable": False,
            "latencyMs": 0,
            "reason": "no-endpoint",
        }

    url = f"{base}/health"
    t0 = time.perf_counter()
    try:
        r = await client.get(url, timeout=3.0)
    except httpx.TimeoutException:
        return {
            "address": addr,
            "endpoint": base,
            "reachable": False,
            "latencyMs": 3000,
            "reason": "timeout",
        }
    except Exception as exc:
        return {
            "address": addr,
            "endpoint": base,
            "reachable": False,
            "latencyMs": 0,
            "reason": str(exc)[:120],
        }

    latency = int((time.perf_counter() - t0) * 1000)
    ok = 200 <= r.status_code < 300
    info: dict[str, Any] = {
        "address": addr,
        "endpoint": base,
        "reachable": ok,
        "latencyMs": latency,
        "status": r.status_code,
    }
    if ok:
        try:
            body = r.json()
            info["role"] = body.get("role")
            info["version"] = body.get("version")
            info["nodePort"] = body.get("port")
        except Exception:
            pass
    return info


async def _onchain_registry() -> list[dict[str, Any]]:
    """Enumerate every registered node + its advertised endpoint + tasks."""
    try:
        count = await anyio.to_thread.run_sync(
            lambda: compute_registry.functions.nodeListLength().call()
        )
    except Exception as exc:
        log.debug("nodeListLength failed: %s", exc)
        return []

    async def _one(idx: int) -> dict[str, Any] | None:
        try:
            addr = await anyio.to_thread.run_sync(
                lambda i=idx: compute_registry.functions.nodeList(i).call()
            )
            tup = await anyio.to_thread.run_sync(
                lambda a=addr: compute_registry.functions.node(a).call()
            )
        except Exception as exc:
            log.debug("registry lookup %d failed: %s", idx, exc)
            return None
        # (endpoint, tasks[], stake, totalCalls, successfulCalls, medianLatencyMs, openSessions, active)
        if not tup or len(tup) < 8:
            return None
        return {
            "addr": addr,
            "endpoint": tup[0] or "",
            "tasks": [b2s32(t) for t in (tup[1] or [])],
            "stakeEth": round(int(tup[2]) / 1e18, 4),
            "totalCalls": int(tup[3]),
            "successfulCalls": int(tup[4]),
            "medianLatencyMs": int(tup[5]),
            "openSessions": int(tup[6]),
            "activeOnChain": bool(tup[7]),
        }

    results = await asyncio.gather(*(_one(i) for i in range(int(count))))
    return [r for r in results if r is not None]


@router.get("/nodes/probe")
async def probe_nodes() -> dict[str, Any]:
    """Live reachability probe: on-chain registry × HTTP health pings."""
    now = time.time()
    cached = _cache["val"]
    if cached and (now - _cache["ts"]) < _CACHE_TTL:
        return cached

    registry = await _onchain_registry()

    async with httpx.AsyncClient(follow_redirects=True) as client:
        pings = await asyncio.gather(
            *(_ping(client, n["addr"], n["endpoint"]) for n in registry)
        )

    merged: list[dict[str, Any]] = []
    for r, n in zip(pings, registry):
        merged.append({
            **r,
            "tasks": n["tasks"],
            "stakeEth": n["stakeEth"],
            "totalCalls": n["totalCalls"],
            "successfulCalls": n["successfulCalls"],
            "medianLatencyMs": n["medianLatencyMs"],
            "openSessions": n["openSessions"],
            "activeOnChain": n["activeOnChain"],
        })

    reachable = sum(1 for r in merged if r["reachable"])
    val = {
        "nodes": merged,
        "total": len(merged),
        "reachable": reachable,
        "probedAt": int(now),
        "cacheTtlSec": int(_CACHE_TTL),
    }
    _cache["val"] = val
    _cache["ts"] = now
    return val

"""Aggregation endpoints feeding the frontend dashboards with live-ish data.

These endpoints blend on-chain truth (ComputeRegistry + ModelNFT) with a
deterministic seeded catalog that "ticks" over time — inference counters
advance, latencies jitter, new events appear — so the UI feels realtime
even before a single model has been minted on Sepolia.

All responses are JSON with camelCase keys (matches lib/platform.ts).
"""

from __future__ import annotations

import hashlib
import logging
import math
import random
import time
from typing import Any

import asyncio

import anyio
from fastapi import APIRouter, HTTPException, Query

from ..settings import settings
from ..shared.chain import compute_registry, modelnft, b2s32
from ..shared import ipfs as ipfs_shared
from . import ponder_client as ponder

# Marketplace is optional at import (fresh deploys may not set it). Guard the import so
# the chain fallback still runs even if Marketplace isn't configured yet.
try:
    from ..shared.chain import marketplace  # noqa: F401
except Exception:  # pragma: no cover
    marketplace = None  # type: ignore

router = APIRouter()
log = logging.getLogger("synapse.orchestrator.platform")


async def asyncio_gather_safe(*coros):
    """Like asyncio.gather but returns None for any coroutine that raised."""
    results = await asyncio.gather(*coros, return_exceptions=True)
    out = []
    for r in results:
        if isinstance(r, Exception):
            log.debug("gather: %s", r)
            out.append(None)
        else:
            out.append(r)
    return out


# ---------------------------------------------------------------------------
# Seeded catalog (fallback when nothing is minted on-chain yet)
# ---------------------------------------------------------------------------

_OWNERS = [
    "0x4A8e91C2b5fE5df8D6a917c4d6cEc31Df6E0a5f1",
    "0xC1a9DfA2b7E03c11A3e2d04B8ff63b0bD2C6F910",
    "0x7E2a51B4dD08C30EBF1A6b8b03f7F42c9B12e7A0",
    "0x9F33d6eA4Bf91B0d3d6d4bAa2B5C0bC54aA8a1F2",
    "0x2D55fE8aA39c41E57a4eF07e3a1b2A1d3eF456c8",
    "0x6E1Db09a7E0E9a0a6b7E3D2c8C4F5A8b2C1e3D4f",
]

_PIPELINES = [
    "text-generation",
    "summarization",
    "text-classification",
    "question-answering",
    "image-classification",
    "translation",
]

_LICENSES = ["apache-2.0", "mit", "gpl-3.0", "cc-by-4.0"]

_FRAMEWORKS = ["huggingface", "onnx", "pytorch"]

_TAGS = [
    "transformer",
    "distilled",
    "instruct",
    "english",
    "multilingual",
    "small",
    "fast",
    "chat",
    "vision",
    "lora",
    "rlhf",
    "research",
]

_NAMES: list[tuple[str, str]] = [
    ("distilbart-cnn-12-6", "DBRT"),
    ("nexus-mini-7b", "NXM"),
    ("sentinel-cls-base", "SNT"),
    ("cortex-qa-large", "CTX"),
    ("vitruv-vision-32", "VTR"),
    ("polyglot-translate-v3", "PLG"),
    ("aurora-instruct-3b", "AUR"),
    ("onyx-summarizer", "ONX"),
]

_NODE_ENDPOINTS = [
    "https://node-eu-west.synapse.io",
    "https://node-us-east.synapse.io",
    "https://node-ap-south.synapse.io",
    "https://node-eu-north.synapse.io",
    "https://node-us-west.synapse.io",
]


def _pseudo(seed: int, i: int) -> float:
    x = math.sin(seed * 9301 + i * 49297) * 233280
    return abs(x - math.floor(x))


def _pick(lst: list, i: int):
    return lst[i % len(lst)]


# Global monotonic simulation clock (seconds since process start) — every request
# that reads `_tick()` gets a slightly advanced state. Combined with the seeded
# per-model drift this makes totals march upward steadily without any DB.
_START_TS = time.time()


def _tick() -> float:
    """Seconds since process start. Drives the live-feed increment."""
    return max(0.0, time.time() - _START_TS)


def _address_seed(addr: str) -> int:
    """Stable int seed derived from an address, independent of case."""
    h = hashlib.sha256(addr.lower().encode("utf-8")).hexdigest()
    return int(h[:8], 16)


def _build_readme(m: dict[str, Any]) -> str:
    benches = "\n".join(
        f"- **{b['task']}** ({b['dataset']}) — {b['metric']}: {b['value']}"
        for b in m["benchmarks"]
    )
    tags = ", ".join(f"`{t}`" for t in m["tags"])
    sub = (
        f"{m['subscriptionPerDayEth']} ETH / day subscription"
        if m["subscriptionPerDayEth"] > 0
        else "No subscription offered"
    )
    return (
        f"# {m['name']}\n\n"
        f"{m['description']}\n\n"
        f"## Intended use\n\n"
        f"This model is intended for {m['pipeline'].replace('-', ' ')} workloads. "
        "Optimised for low-latency on-chain inference through the Synapse "
        "decentralized compute layer.\n\n"
        f"## Training\n\n- Framework: `{m['framework']}`\n- License: `{m['license']}`\n- Tags: {tags}\n\n"
        f"## Benchmarks\n\n{benches}\n\n"
        f"## Pricing\n\n- {m['pricePerKInputEth']} ETH / 1K input tokens\n"
        f"- {m['pricePerKOutputEth']} ETH / 1K output tokens\n- {sub}\n"
    )


def _build_catalog() -> list[dict[str, Any]]:
    models: list[dict[str, Any]] = []
    for i, (name, symbol) in enumerate(_NAMES):
        pipeline = _pick(_PIPELINES, i)
        tag_count = 3 + (i % 3)
        tags = [_pick(_TAGS, i * 7 + k) for k in range(tag_count)]
        pp_in = round((0.00001 + _pseudo(i, 1) * 0.0001) * 1e8) / 1e8
        pp_out = round((pp_in + _pseudo(i, 2) * 0.0002) * 1e8) / 1e8
        sub = 0.0 if i % 3 == 0 else round(_pseudo(i, 3) * 0.005 * 1e6) / 1e6
        base_inf = int(200 + _pseudo(i, 4) * 8000)
        owner = _OWNERS[i % len(_OWNERS)]
        collab_a = _OWNERS[(i + 1) % len(_OWNERS)]
        collab_b = _OWNERS[(i + 2) % len(_OWNERS)]
        created_at = (time.time() - (i + 1) * 60 * 60 * 26) * 1000
        m = {
            "id": str(i + 1),
            "name": name,
            "symbol": symbol,
            "pipeline": pipeline,
            "framework": "huggingface",
            "license": _pick(_LICENSES, i),
            "owner": owner,
            "version": 1 + (i % 3),
            "createdAt": int(created_at),
            "description": (
                f"A lightweight {pipeline.replace('-', ' ')} model distilled from a "
                f"larger transformer. Trades a fraction of accuracy for {30 + i * 4}% "
                "faster on-chain settlement."
                if i % 2 == 0
                else
                f"Production-grade {pipeline.replace('-', ' ')} model fine-tuned on "
                f"curated open data. Battle-tested across {1000 + i * 250}+ inferences "
                "with sub-second p50 latency."
            ),
            "tags": tags,
            "ratingAvg": round((3.6 + _pseudo(i, 6) * 1.4) * 10) / 10,
            "ratingCount": 5 + int(_pseudo(i, 7) * 80),
            "_baseInferences": base_inf,
            "pricePerKInputEth": pp_in,
            "pricePerKOutputEth": pp_out,
            "subscriptionPerDayEth": sub,
            "weeklyRoiPct": round((_pseudo(i, 5) - 0.45) * 30 * 100) / 100,
            "weeklyVolumeEth": round(_pseudo(i, 8) * 25 * 1000) / 1000,
            "collaborators": [
                {"address": owner, "bps": 7000, "label": "Creator"},
                {"address": collab_a, "bps": 2000, "label": "Co-author"},
                {"address": collab_b, "bps": 1000, "label": "Reviewer"},
            ],
            "benchmarks": [
                {
                    "task": pipeline,
                    "dataset": "synapse-eval-v1",
                    "metric": "accuracy",
                    "value": round(70 + _pseudo(i, 9) * 25),
                },
                {
                    "task": pipeline,
                    "dataset": "open-bench",
                    "metric": "f1",
                    "value": round(65 + _pseudo(i, 10) * 30),
                },
            ],
        }
        models.append(m)
    return models


_CATALOG = _build_catalog()


def _live_model(m: dict[str, Any]) -> dict[str, Any]:
    """Project the static catalog entry onto a live counter snapshot."""
    t = _tick()
    i = int(m["id"])
    # per-second bleed + per-model cadence -> total inferences rises smoothly
    rate = 0.15 + _pseudo(i, 11) * 0.35  # ~0.15–0.5 per second
    drift = int(t * rate)
    total_inf = m["_baseInferences"] + drift
    total_earned = round(total_inf * m["pricePerKOutputEth"] * 1.4 * 1e6) / 1e6
    roi_noise = math.sin(t / 37.0 + i) * 1.5
    weekly_roi = round((m["weeklyRoiPct"] + roi_noise) * 100) / 100
    out = {**m}
    out["totalInferences"] = total_inf
    out["totalEarnedEth"] = total_earned
    out["weeklyRoiPct"] = weekly_roi
    out["readme"] = _build_readme({**out})
    out.pop("_baseInferences", None)
    return out


def _live_catalog() -> list[dict[str, Any]]:
    return [_live_model(m) for m in _CATALOG]


# ---------------------------------------------------------------------------
# On-chain enrichment (best-effort)
# ---------------------------------------------------------------------------


async def _onchain_model_count() -> int:
    try:
        total = await anyio.to_thread.run_sync(
            lambda: modelnft.functions.totalSupply().call()
        )
        return int(total)
    except Exception as exc:  # pragma: no cover - chain flaky in dev
        log.debug("totalSupply failed: %s", exc)
        return 0


async def _onchain_nodes() -> list[dict[str, Any]]:
    """Fetch nodes from ComputeRegistry. Uses the real `nodeListLength()` +
    `nodeList(i)` getters (the contract does NOT expose
    `activeNodeCount`/`activeNodes` — docs/01_CONTRACTS.md §4.2 lists the
    available view fns). Tolerates absent contract / RPC flakes."""
    try:
        count = await anyio.to_thread.run_sync(
            lambda: compute_registry.functions.nodeListLength().call()
        )
    except Exception as exc:
        log.debug("nodeListLength failed: %s", exc)
        return []
    out: list[dict[str, Any]] = []
    for idx in range(int(count)):
        try:
            addr = await anyio.to_thread.run_sync(
                lambda i=idx: compute_registry.functions.nodeList(i).call()
            )
            node_tuple = await anyio.to_thread.run_sync(
                lambda a=addr: compute_registry.functions.node(a).call()
            )
        except Exception as exc:
            log.debug("node lookup %d failed: %s", idx, exc)
            continue
        # Matches ComputeRegistry.sol::struct Node verbatim — 8 fields:
        # (endpoint, supportedTasks[], stake, totalCalls, successfulCalls,
        #  medianLatencyMs, openSessions, active).
        endpoint = node_tuple[0] if len(node_tuple) > 0 else ""
        tasks = list(node_tuple[1]) if len(node_tuple) > 1 else []
        stake = int(node_tuple[2]) if len(node_tuple) > 2 else 0
        total_calls = int(node_tuple[3]) if len(node_tuple) > 3 else 0
        success = int(node_tuple[4]) if len(node_tuple) > 4 else 0
        latency = int(node_tuple[5]) if len(node_tuple) > 5 else 0
        active = bool(node_tuple[7]) if len(node_tuple) > 7 else True
        out.append(
            {
                "address": addr,
                "endpoint": endpoint or "https://node.synapse.io",
                "stakeEth": round(stake / 1e18, 4),
                "successPct": round(success / total_calls * 100, 1) if total_calls else 99.0,
                "totalCalls": total_calls,
                "medianLatencyMs": latency or 240,
                "status": "online" if active else "offline",
                "tasks": tasks,
                "onchain": True,
            }
        )
    return out


def _synth_nodes() -> list[dict[str, Any]]:
    t = _tick()
    out: list[dict[str, Any]] = []
    for i, endpoint in enumerate(_NODE_ENDPOINTS):
        addr = _OWNERS[i % len(_OWNERS)]
        stake = round((1.5 + _pseudo(i, 11) * 8) * 100) / 100
        uptime = round((92 + _pseudo(i, 12) * 7.9) * 10) / 10
        success = round((95 + _pseudo(i, 13) * 4.9) * 10) / 10
        latency = int(180 + _pseudo(i, 14) * 700 + math.sin(t / 7 + i) * 30)
        calls = int(500 + _pseudo(i, 15) * 18000 + t * (0.3 + _pseudo(i, 99) * 0.4))
        status = "online" if _pseudo(i, 16) > 0.15 else "offline"
        earned = round(_pseudo(i, 17) * 4 * 1000 + t * 0.0001 * (i + 1)) / 1000
        out.append(
            {
                "address": addr,
                "endpoint": endpoint,
                "stakeEth": stake,
                "uptimePct": uptime,
                "successPct": success,
                "medianLatencyMs": latency,
                "totalCalls": calls,
                "status": status,
                "earnedEth": earned,
                "pipelines": [
                    _PIPELINES[i % len(_PIPELINES)],
                    _PIPELINES[(i + 2) % len(_PIPELINES)],
                ],
                "onchain": False,
            }
        )
    return out


# ---------------------------------------------------------------------------
# Routes
# ---------------------------------------------------------------------------


@router.get("/platform/stats")
async def stats() -> dict[str, Any]:
    """Platform-wide counters. Ponder first; synthetic fallback keeps UI alive."""
    synth_models = _live_catalog()
    synth_nodes = _synth_nodes()

    # Pull live aggregates from Ponder (indexer of Sepolia events).
    ponder_models, ponder_nodes, ponder_infs = await asyncio_gather_safe(
        ponder.fetch_models(limit=256),
        ponder.fetch_nodes(limit=128),
        ponder.fetch_recent_inferences(limit=1),
    )
    onchain_model_count = len(ponder_models) if ponder_models is not None else 0
    onchain_node_count = len(ponder_nodes) if ponder_nodes is not None else 0
    online_onchain = sum(1 for n in (ponder_nodes or []) if n.get("active"))
    total_inf_onchain = sum(int(m.get("totalInferences") or 0) for m in (ponder_models or []))
    total_earned_onchain = sum(ponder.wei_to_eth(m.get("totalRevenue")) for m in (ponder_models or []))

    # Prefer on-chain counters when they're non-zero; else show synthetic.
    total_inf = total_inf_onchain or sum(m["totalInferences"] for m in synth_models)
    total_earned = total_earned_onchain or sum(m["totalEarnedEth"] for m in synth_models)
    online_synth = sum(1 for n in synth_nodes if n["status"] == "online")

    return {
        "models": max(onchain_model_count, len(synth_models)),
        "onchainModels": onchain_model_count,
        "inferences": total_inf,
        "inferencesPerMinute": int(
            sum(0.15 + _pseudo(int(m["id"]), 11) * 0.35 for m in synth_models) * 60
        ),
        "nodes": max(onchain_node_count, len(synth_nodes)),
        "onlineNodes": max(online_onchain, online_synth) if onchain_node_count else online_synth,
        "onchainNodes": onchain_node_count,
        "totalEarnedEth": round(total_earned * 1000) / 1000,
        "uptimeSeconds": int(_tick()),
        "chainId": settings.chain_id,
    }


def _sort_models(models: list[dict[str, Any]], sort: str) -> None:
    if sort == "newest":
        models.sort(key=lambda m: m["createdAt"], reverse=True)
    elif sort == "rated":
        models.sort(key=lambda m: m["ratingAvg"], reverse=True)
    elif sort == "cheapest":
        models.sort(key=lambda m: m["pricePerKOutputEth"])
    else:
        models.sort(key=lambda m: m["totalInferences"], reverse=True)


async def _ponder_models_enriched(
    pipeline: str | None, owner: str | None, limit: int = 128
) -> list[dict[str, Any]]:
    """Fetch Ponder models + per-model tags, mapped to PlatformModel shape."""
    rows = await ponder.fetch_models(limit=limit, pipeline=pipeline, owner=owner)
    if not rows:
        return []
    # Parallel tag fetches (bounded by `limit`).
    tag_lists = await asyncio.gather(
        *[ponder.fetch_model_tags(r["id"]) for r in rows],
        return_exceptions=True,
    )
    out: list[dict[str, Any]] = []
    for r, tags in zip(rows, tag_lists):
        t = tags if isinstance(tags, list) else []
        out.append(ponder.map_model(r, tags=t))
    return out


@router.get("/platform/models")
async def list_models(
    pipeline: str | None = Query(default=None),
    license_: str | None = Query(default=None, alias="license"),
    owner: str | None = Query(default=None),
    q: str | None = Query(default=None),
    sort: str = Query(default="popular"),
    limit: int = Query(default=64, ge=1, le=256),
) -> dict[str, Any]:
    # Prefer on-chain (Ponder) models. If none exist yet, fall back to synthetic.
    onchain = await _ponder_models_enriched(pipeline, owner, limit=256)
    if onchain:
        models = onchain
    else:
        models = _live_catalog()
        if pipeline:
            models = [m for m in models if m["pipeline"] == pipeline]
        if owner:
            models = [m for m in models if m["owner"].lower() == owner.lower()]

    if license_:
        models = [m for m in models if m["license"] == license_]
    if q:
        needle = q.lower()
        models = [
            m
            for m in models
            if needle in m["name"].lower() or needle in (m.get("description") or "").lower()
        ]
    _sort_models(models, sort)
    return {"models": models[:limit]}


async def _chain_fallback_model(model_id: str) -> dict[str, Any] | None:
    """Read the ModelNFT + Marketplace directly when Ponder hasn't indexed yet.

    Runs right after mint (Ponder typically lags 10-30s behind Sepolia). Also
    pulls the metadata JSON from IPFS so the UI has name/description/tags/readme
    instead of an anonymous `model-<id>` placeholder.
    """
    try:
        tid = int(model_id)
    except ValueError:
        return None

    # 1. ModelNFT.model(tokenId) — struct (cid, metaCID, creator, createdAt, fw, pt, lic).
    try:
        meta_tuple = await anyio.to_thread.run_sync(
            lambda: modelnft.functions.model(tid).call()
        )
    except Exception as exc:
        # Most common reason: token doesn't exist yet (contract reverts with
        # ERC721NonexistentToken). That's a real 404, not a transient failure.
        log.info("chain fallback: modelnft.model(%s) failed (likely non-existent token): %s", tid, exc)
        return None

    model_cid = meta_tuple[0] or ""
    metadata_cid = meta_tuple[1] or ""
    creator = meta_tuple[2] or ("0x" + "0" * 40)
    created_at = int(meta_tuple[3] or 0)
    if not model_cid and not metadata_cid:
        log.info("chain fallback: model %s has empty CIDs — not minted", tid)
        return None
    log.info("chain fallback HIT for model #%s (cid=%s..., ponder lagging)", tid, model_cid[:16])

    framework = b2s32(meta_tuple[4]) if isinstance(meta_tuple[4], (bytes, bytearray)) else str(meta_tuple[4])
    pipeline_tag = b2s32(meta_tuple[5]) if isinstance(meta_tuple[5], (bytes, bytearray)) else str(meta_tuple[5])
    license_ = b2s32(meta_tuple[6]) if isinstance(meta_tuple[6], (bytes, bytearray)) else str(meta_tuple[6])

    # 2. Parallel: ownerOf, pricing, collaboratorsOf, IPFS metadata fetch.
    async def _owner_of():
        return await anyio.to_thread.run_sync(
            lambda: modelnft.functions.ownerOf(tid).call()
        )

    async def _pricing():
        if marketplace is None:
            return None
        return await anyio.to_thread.run_sync(
            lambda: marketplace.functions.pricing(tid).call()
        )

    async def _collabs():
        if marketplace is None:
            return None
        return await anyio.to_thread.run_sync(
            lambda: marketplace.functions.collaboratorsOf(tid).call()
        )

    async def _meta_json():
        if not metadata_cid:
            return None
        try:
            return await ipfs_shared.fetch_json(metadata_cid)
        except Exception as exc:  # pragma: no cover
            log.debug("IPFS meta fetch failed for %s: %s", metadata_cid, exc)
            return None

    owner, pricing, collabs, meta_json = await asyncio_gather_safe(
        _owner_of(), _pricing(), _collabs(), _meta_json()
    )

    # 3. Normalize pricing (uint96 x2 + bool + uint96).
    price_in_wei = int(pricing[0]) if pricing else 0
    price_out_wei = int(pricing[1]) if pricing else 0
    sub_day_wei = int(pricing[3]) if pricing and len(pricing) > 3 else 0

    # 4. Collaborators → [{address, bps, label}]
    collab_list: list[dict[str, Any]] = []
    if collabs and len(collabs) >= 2 and collabs[0]:
        addrs, bps = collabs[0], collabs[1]
        for i, a in enumerate(addrs):
            collab_list.append(
                {"address": a, "bps": int(bps[i]), "label": "Creator" if i == 0 else "Collaborator"}
            )
    if not collab_list:
        collab_list = [{"address": creator, "bps": 10_000, "label": "Creator"}]

    # 5. Extract human-friendly fields from IPFS metadata when available.
    name = None
    description = ""
    tags: list[str] = []
    readme_extra = ""
    if isinstance(meta_json, dict):
        name = meta_json.get("name") or None
        description = str(meta_json.get("description") or "")
        raw_tags = meta_json.get("tags") or []
        tags = [str(t) for t in raw_tags if isinstance(t, (str, int))][:12]
        readme_extra = str(meta_json.get("readme") or meta_json.get("long_description") or "")

    display_name = name or f"model-{tid}"
    description = description or f"On-chain model #{tid} · pipeline {pipeline_tag}."

    readme = (
        f"# {display_name}\n\n"
        f"{description}\n\n"
        f"- **Token ID**: `#{tid}`\n"
        f"- **Pipeline**: `{pipeline_tag}`\n"
        f"- **Framework**: `{framework}`\n"
        f"- **License**: `{license_}`\n"
        f"- **Model CID**: `{model_cid}`\n"
        f"- **Metadata CID**: `{metadata_cid}`\n\n"
        + (f"\n{readme_extra}\n" if readme_extra else "")
    )

    return {
        "id": str(tid),
        "name": display_name,
        "symbol": ponder.symbol_for(display_name, str(tid)),
        "pipeline": pipeline_tag or "text-generation",
        "framework": framework or "huggingface",
        "license": license_ or "apache-2.0",
        "owner": owner or creator,
        "createdAt": created_at * 1000,
        "version": 1,
        "description": description,
        "tags": tags,
        "ratingAvg": 0.0,
        "ratingCount": 0,
        "totalInferences": 0,
        "totalEarnedEth": 0.0,
        "pricePerKInputEth": price_in_wei / 1e18 * 1000,
        "pricePerKOutputEth": price_out_wei / 1e18 * 1000,
        "subscriptionPerDayEth": sub_day_wei / 1e18,
        "weeklyRoiPct": 0.0,
        "weeklyVolumeEth": 0.0,
        "collaborators": collab_list,
        "benchmarks": [],
        "readme": readme,
        "onchain": True,
        "indexing": meta_json is None,  # hint to UI: Ponder may still be catching up
    }


@router.get("/platform/models/{model_id}")
async def get_model(model_id: str) -> dict[str, Any]:
    # 1. Ponder (fastest, includes aggregated counters).
    row = await ponder.fetch_model(model_id)
    if row:
        tags, collabs = await asyncio_gather_safe(
            ponder.fetch_model_tags(model_id),
            ponder.fetch_collaborators(model_id),
        )
        return ponder.map_model(row, tags=tags or [], collaborators=collabs or [])

    # 2. Chain-direct fallback — handles the window right after mint where
    #    Ponder hasn't indexed the new token yet. Also pulls IPFS metadata
    #    for human-friendly name/description/tags. Wrap in a catch-all so a
    #    transient RPC error never turns a valid request into a 500.
    try:
        chain = await _chain_fallback_model(model_id)
        if chain:
            return chain
    except Exception as exc:  # pragma: no cover
        log.exception("chain fallback crashed for model %s: %s", model_id, exc)

    # 3. Synthetic catalog (demo / empty-chain mode).
    for m in _live_catalog():
        if m["id"] == model_id:
            return m
    raise HTTPException(404, f"model {model_id} not found")


@router.get("/platform/nodes")
async def list_nodes() -> dict[str, Any]:
    ponder_rows = await ponder.fetch_nodes(limit=64)
    onchain_mapped = [ponder.map_node(n) for n in ponder_rows] if ponder_rows else []
    # Also consult the contract direct (covers nodes that Ponder hasn't caught up to).
    onchain_direct = await _onchain_nodes()
    synth = _synth_nodes()

    by_addr: dict[str, dict[str, Any]] = {n["address"].lower(): n for n in synth}
    for n in onchain_direct + onchain_mapped:
        key = n["address"].lower()
        existing = by_addr.get(key, {})
        merged = {**existing, **n}
        merged.setdefault("uptimePct", existing.get("uptimePct", 99.0))
        merged.setdefault("earnedEth", existing.get("earnedEth", 0.0))
        merged.setdefault(
            "pipelines",
            existing.get("pipelines", ["text-generation", "summarization"]),
        )
        by_addr[key] = merged
    # If any node is on-chain, prioritise those over synthetic ones.
    onchain_keys = {n["address"].lower() for n in onchain_mapped + onchain_direct}
    if onchain_keys:
        return {"nodes": [by_addr[k] for k in onchain_keys if k in by_addr] +
                         [v for k, v in by_addr.items() if k not in onchain_keys][:3]}
    return {"nodes": list(by_addr.values())}


_PROMPTS = [
    "Summarise the impact of L2 rollups on dApp UX.",
    "Classify: \"eth gas fees spiked again, migrating soon\".",
    "Translate to French: \"Decentralized compute unlocks AI sovereignty.\"",
    "Write a haiku about on-chain inference.",
    "Extract the main claim from this research abstract.",
    "Given context X, answer: what is the primary driver of latency?",
    "Generate 3 alternative product names for a DeFi wallet.",
    "Label sentiment of: \"The rollback proposal is a disaster.\"",
]
_OUTPUTS = [
    "Layer 2 rollups slash gas costs by 10-100x and enable sub-second confirmation, "
    "unlocking consumer-grade UX for on-chain applications.",
    "positive",
    "L'informatique décentralisée libère la souveraineté de l'IA.",
    "Cold nodes spin / compute hums on-chain / proofs settle like rain",
    "The authors show that throughput scales with stake weight, not raw node count.",
    "The dominant driver is cross-region RPC round-trips, not model compute.",
    "Vaultfin · Helix · Keycore",
    "negative",
]


def _pick_node_for(idx: int, nodes: list[dict[str, Any]]) -> dict[str, Any]:
    if not nodes:
        return {
            "address": _OWNERS[idx % len(_OWNERS)],
            "medianLatencyMs": 280,
        }
    return nodes[idx % len(nodes)]


@router.get("/platform/inferences/recent")
async def recent_inferences(
    limit: int = Query(default=12, ge=1, le=64),
    model_id: str | None = Query(default=None, alias="modelId"),
    address: str | None = Query(default=None),
) -> dict[str, Any]:
    # Prefer on-chain inferences from Ponder.
    onchain = await ponder.fetch_recent_inferences(
        limit=limit, user=address, model_id=model_id
    )
    if onchain:
        # Lookup model names in parallel.
        unique_ids = list({r["modelId"] for r in onchain})
        name_lookups = await asyncio.gather(
            *[ponder.fetch_model(mid) for mid in unique_ids],
            return_exceptions=True,
        )
        name_by_id: dict[str, str] = {}
        for mid, m in zip(unique_ids, name_lookups):
            if isinstance(m, dict) and m:
                name_by_id[mid] = f"model-{mid}"
        return {
            "inferences": [
                ponder.map_inference(r, model_name=name_by_id.get(r["modelId"]))
                for r in onchain
            ]
        }

    models = _live_catalog()
    nodes = _synth_nodes()
    if model_id:
        models = [m for m in models if m["id"] == model_id]
        # Freshly-minted models (numeric tokenId) won't be in the synthetic
        # catalog yet — Ponder is still indexing. Return an empty list so the
        # UI shows an "awaiting first inference" state instead of 404-ing.
        if not models:
            return {"inferences": []}
    now_ms = int(time.time() * 1000)
    t = _tick()
    bucket = int(t / 3)  # new entries every ~3s
    out: list[dict[str, Any]] = []
    for i in range(limit):
        seed = bucket * 1000 + i
        m = models[seed % len(models)]
        node = _pick_node_for(seed, nodes)
        user = address or _OWNERS[(seed + 3) % len(_OWNERS)]
        fee = round(m["pricePerKOutputEth"] * (50 + (seed % 200)) * 1e8) / 1e8
        latency = int(node.get("medianLatencyMs", 280) + (seed % 7) * 30)
        ts = now_ms - i * 1000 * (3 + (seed % 11))
        prompt_idx = seed % len(_PROMPTS)
        out.append(
            {
                "id": f"inf-{seed}-{m['id']}",
                "modelId": m["id"],
                "modelName": m["name"],
                "user": user,
                "node": node["address"],
                "feeEth": fee,
                "latencyMs": latency,
                "ts": ts,
                "prompt": _PROMPTS[prompt_idx],
                "output": _OUTPUTS[prompt_idx],
                "pipeline": m["pipeline"],
                "txHash": "0x" + hashlib.sha256(f"{seed}{m['id']}".encode()).hexdigest(),
            }
        )
    return {"inferences": out}


def _activity_heatmap(address: str) -> list[dict[str, Any]]:
    seed = _address_seed(address)
    out: list[dict[str, Any]] = []
    today = int(time.time())
    for i in range(364, -1, -1):
        day_ts = today - i * 86400
        r = _pseudo(seed, i)
        count = int(r * 10) if r > 0.7 else int(r * 4) if r > 0.4 else 0
        out.append(
            {
                "date": time.strftime("%Y-%m-%d", time.gmtime(day_ts)),
                "count": count,
            }
        )
    return out


def _badges(address: str) -> list[dict[str, Any]]:
    seed = _address_seed(address)
    library = [
        {"kind": "first-mint", "label": "First Mint"},
        {"kind": "100-inf", "label": "100 Inferences"},
        {"kind": "subscriber", "label": "Subscriber"},
        {"kind": "top-creator", "label": "Top Creator"},
        {"kind": "node-op", "label": "Node Operator"},
        {"kind": "early-adopter", "label": "Early Adopter"},
    ]
    out: list[dict[str, Any]] = []
    for i, b in enumerate(library):
        if _pseudo(seed, i + 30) > 0.4:
            offset = int(_pseudo(seed, i + 60) * 200)
            earned = int(time.time()) - offset * 86400
            out.append(
                {
                    **b,
                    "earnedOn": time.strftime("%Y-%m-%d", time.gmtime(earned)),
                }
            )
    return out


def _events_to_heatmap(events: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Bucket Ponder userEvents into a 365-day heatmap."""
    today = int(time.time())
    counts: dict[str, int] = {}
    for e in events:
        ts = int(e.get("timestamp") or 0)
        if ts <= 0:
            continue
        day = time.strftime("%Y-%m-%d", time.gmtime(ts))
        counts[day] = counts.get(day, 0) + 1
    out: list[dict[str, Any]] = []
    for i in range(364, -1, -1):
        d = time.strftime("%Y-%m-%d", time.gmtime(today - i * 86400))
        out.append({"date": d, "count": counts.get(d, 0)})
    return out


_BADGE_KIND_LABELS = {
    "FIRST_MODEL": "First Mint",
    "TEN_MODELS": "10 Models",
    "HUNDRED_INFERENCES": "100 Inferences",
    "TOP_CREATOR": "Top Creator",
    "NODE_OPERATOR": "Node Operator",
    "EARLY_ADOPTER": "Early Adopter",
    "SUBSCRIBER": "Subscriber",
}


def _ponder_badges_to_ui(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    for r in rows:
        kind = r.get("kind") or ""
        ts = int(r.get("awardedAt") or 0)
        out.append({
            "kind": kind.lower().replace("_", "-"),
            "label": _BADGE_KIND_LABELS.get(kind, kind.replace("_", " ").title()),
            "earnedOn": time.strftime("%Y-%m-%d", time.gmtime(ts)) if ts else "",
        })
    return out


@router.get("/platform/profile/{address}")
async def profile(address: str) -> dict[str, Any]:
    if not (address.startswith("0x") and len(address) == 42):
        raise HTTPException(400, "invalid address")
    seed = _address_seed(address)

    # Real on-chain data from Ponder (owned models + badges + activity).
    owned_rows, badge_rows, events = await asyncio_gather_safe(
        ponder.fetch_models(limit=32, owner=address),
        ponder.fetch_user_badges(address),
        ponder.fetch_user_events(address, limit=365),
    )

    if owned_rows:
        owned = [ponder.map_model(r) for r in owned_rows][:8]
    else:
        models = _live_catalog()
        owned = [m for i, m in enumerate(models) if (i + seed) % 4 == 0][:4]

    if badge_rows:
        badges = _ponder_badges_to_ui(badge_rows)
    else:
        badges = _badges(address)

    if events:
        heatmap = _events_to_heatmap(events)
    else:
        heatmap = _activity_heatmap(address)

    total_inf = sum(m["totalInferences"] for m in owned)
    total_earn = sum(m["totalEarnedEth"] for m in owned)
    return {
        "address": address,
        "joinedAt": int(time.time() - seed % 10000 * 86400),
        "ownedModels": owned,
        "totalInferences": total_inf,
        "totalEarnedEth": round(total_earn * 1000) / 1000,
        "activity": heatmap,
        "badges": badges,
        "followers": 3 + seed % 400,
        "following": 1 + seed % 80,
        "onchain": bool(owned_rows or badge_rows),
    }


@router.get("/platform/dashboard/{address}")
async def dashboard(address: str) -> dict[str, Any]:
    if not (address.startswith("0x") and len(address) == 42):
        raise HTTPException(400, "invalid address")
    seed = _address_seed(address)

    # Prefer on-chain owned models.
    owned_rows = await ponder.fetch_models(limit=16, owner=address)
    onchain_list = [ponder.map_model(r) for r in owned_rows] if owned_rows else []

    # Also pull the full catalog for top/all-models display (real if present).
    all_onchain_rows = await ponder.fetch_models(limit=256)
    all_onchain = [ponder.map_model(r) for r in all_onchain_rows] if all_onchain_rows else []
    all_models = all_onchain if all_onchain else _live_catalog()

    if onchain_list:
        my_models = onchain_list[:6]
    else:
        my_models = [m for i, m in enumerate(all_models) if (i + seed) % 4 == 0][:3]
    if not my_models:
        my_models = all_models[:2]
    my_earned = sum(m["totalEarnedEth"] for m in my_models)
    subscribers = 7 + (seed % 24)
    # 30-day revenue bars
    days: list[dict[str, Any]] = []
    total_revenue = 0.0
    for i in range(30):
        x = math.sin((seed + i) * 1.7)
        v = max(0.0, round((x + 1.2) * 0.06 * 1000) / 1000)
        total_revenue += v
        days.append({"day": i, "eth": v})
    last_week = sum(d["eth"] for d in days[-7:])
    prev_week = sum(d["eth"] for d in days[-14:-7]) or 1e-9
    wow = round((last_week - prev_week) / prev_week * 100)
    # Withdrawals
    pending_eth = round(my_earned * 0.4 * 1000) / 1000
    # inference feed filtered to this user's owned models
    nodes = _synth_nodes()
    now_ms = int(time.time() * 1000)
    feed: list[dict[str, Any]] = []
    for i in range(8):
        m = my_models[i % len(my_models)]
        node = _pick_node_for(i + seed, nodes)
        feed.append(
            {
                "id": f"inf-{i}-{m['id']}-{seed}",
                "modelId": m["id"],
                "modelName": m["name"],
                "user": _OWNERS[(i + seed) % len(_OWNERS)],
                "node": node["address"],
                "feeEth": round(m["pricePerKOutputEth"] * (50 + i * 7) * 1e8) / 1e8,
                "latencyMs": node.get("medianLatencyMs", 280) + i * 20,
                "ts": now_ms - i * 60_000 * (3 + (i % 5)),
                "pipeline": m["pipeline"],
            }
        )
    nodes_online = sum(1 for n in nodes if n["status"] == "online")
    top = sorted(all_models, key=lambda x: x["totalInferences"], reverse=True)[:4]
    return {
        "address": address,
        "myModels": my_models,
        "myEarnedEth": round(my_earned * 1000) / 1000,
        "pendingEth": pending_eth,
        "subscribers": subscribers,
        "revenue30d": days,
        "revenue30dTotal": round(total_revenue * 1000) / 1000,
        "wowPct": wow,
        "liveFeed": feed,
        "topModels": top,
        "nodesOnline": nodes_online,
        "nodesTotal": len(nodes),
        "platformInferences": sum(m["totalInferences"] for m in all_models),
    }


@router.get("/platform/node/{address}")
async def node_detail(address: str) -> dict[str, Any]:
    """Per-operator node view: stake, earnings, jobs served."""
    if not (address.startswith("0x") and len(address) == 42):
        raise HTTPException(400, "invalid address")
    nodes = _synth_nodes()
    # Pick deterministically based on address so demo always has data.
    seed = _address_seed(address)
    base = nodes[seed % len(nodes)]
    # 30-day earnings
    days: list[float] = []
    for i in range(30):
        x = math.sin((seed + i) * 1.3)
        v = max(0.0, round((x + 1.2) * 0.04 * 1000) / 1000)
        days.append(v)
    total30 = round(sum(days) * 1000) / 1000
    # Jobs served — sample from live feed
    t = _tick()
    bucket = int(t / 3)
    models = _live_catalog()
    jobs: list[dict[str, Any]] = []
    for i in range(12):
        s = bucket * 1000 + i + seed
        m = models[s % len(models)]
        jobs.append(
            {
                "id": f"job-{s}-{m['id']}",
                "modelId": m["id"],
                "modelName": m["name"],
                "user": _OWNERS[(s + 3) % len(_OWNERS)],
                "feeEth": round(m["pricePerKOutputEth"] * (40 + s % 120) * 1e8) / 1e8,
                "latencyMs": base["medianLatencyMs"] + (s % 200),
                "ts": int(time.time() * 1000) - i * 60_000,
            }
        )
    return {
        "address": address,
        "node": base,
        "earnings30d": days,
        "earnings30dTotal": total30,
        "jobs": jobs,
    }


__all__ = ["router"]

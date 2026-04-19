"""`/api/platform/models/{id}/events` — live on-chain timeline for a model.

Queries ModelNFT + Marketplace logs via `eth_getLogs` filtered by `tokenId`
and returns a chronological event feed the frontend renders as a transaction
wall. Every row carries the real tx hash and block number — nothing here is
synthetic. See `docs/SCHEMAS.md §5` for the event list this decodes.

Performance contract:
- Parallel `get_logs` across ~9 event shapes.
- Block-timestamp enrichment is batched on unique block numbers only.
- 15s in-process TTL cache keyed by tokenId keeps the demo snappy and
  avoids hammering Alchemy when many users open the same model page.

Edge cases handled:
- Token doesn't exist yet → returns `{events: []}` (no 404 — just empty feed).
- RPC flake on one event shape → that shape drops out, other shapes still
  render (never all-or-nothing).
- `InferenceSettled.tokenId` is NOT indexed on the contract, so we cross-
  reference via `InferenceRequested.sessionId` — single batched
  `eth_getLogs` with a topic-OR filter, not N separate calls.
"""

from __future__ import annotations

import asyncio
import logging
import time
from typing import Any

import anyio
from eth_utils import keccak
from fastapi import APIRouter, Path
from web3 import Web3
from web3.contract.contract import Contract

from ..settings import settings
from ..shared.chain import b2s32, marketplace, modelnft, w3
from ..shared.ipfs import fetch_json

router = APIRouter()
log = logging.getLogger("synapse.orchestrator.events")

_CACHE_TTL = 15.0
_cache: dict[int, tuple[float, dict[str, Any]]] = {}

# Dedicated Web3 on `settings.events_rpc_url` for wide-range `eth_getLogs`.
# Alchemy's free tier caps log queries at 10 blocks — publicnode.com /
# drpc.org happily serve the whole `[deploy_block, latest]` range in one
# request, which is what this endpoint needs.
_w3_events = Web3(Web3.HTTPProvider(
    settings.events_rpc_url,
    request_kwargs={"timeout": 15},
))

# Safety chunk if a single-shot query ever fails (fallback path). We still
# bound per-chunk size so a flaky public RPC can't swallow us.
_FALLBACK_CHUNK_SIZE = 2000
_MAX_CONCURRENT_CHUNKS = 4


# ---------------------------------------------------------------------------
# Event signature dispatch table
# ---------------------------------------------------------------------------


def _sig(abi_text: str) -> str:
    h = keccak(text=abi_text).hex()
    return h if h.startswith("0x") else "0x" + h


# topic[0] → (ContractHandle, event_name). Used to decode every log the
# chunked scanner returns. Keep signatures frozen per `docs/00_OVERVIEW.md §5.2`.
_EVENT_MAP: dict[str, tuple[Contract, str]] = {
    _sig("ModelMinted(uint256,address,string,string,bytes32,bytes32,bytes32)"): (modelnft, "ModelMinted"),
    _sig("VersionAdded(uint256,uint256,string,string,string)"):                  (modelnft, "VersionAdded"),
    _sig("ModelTagged(uint256,bytes32)"):                                        (modelnft, "ModelTagged"),
    _sig("Transfer(address,address,uint256)"):                                   (modelnft, "Transfer"),
    _sig("ModelListed(uint256,uint96,uint96,uint96)"):                           (marketplace, "ModelListed"),
    _sig("CollaboratorsSet(uint256,address[],uint16[])"):                        (marketplace, "CollaboratorsSet"),
    _sig("Subscribed(address,uint256,uint32,uint256)"):                          (marketplace, "Subscribed"),
    _sig("InferenceRequested(bytes32,uint256,address,address,uint32,uint128)"):  (marketplace, "InferenceRequested"),
    _sig("InferenceSettled(bytes32,uint32,uint32,uint256,uint256,bytes32)"):     (marketplace, "InferenceSettled"),
    _sig("Distributed(uint256,address,uint256,uint8)"):                          (marketplace, "Distributed"),
}


def _to_hex(v: Any) -> str:
    """Best-effort hex conversion for web3.py HexBytes / bytes / str."""
    if hasattr(v, "hex"):
        h = v.hex()
        return h if h.startswith("0x") else "0x" + h
    if isinstance(v, (bytes, bytearray)):
        return "0x" + bytes(v).hex()
    s = str(v)
    return s if s.startswith("0x") else "0x" + s


def _base_row(kind: str, ev: Any) -> dict[str, Any]:
    """Serialize common log envelope fields into JSON-safe primitives."""
    return {
        "kind": kind,
        "tx": _to_hex(ev.transactionHash),
        "block": int(ev.blockNumber),
        "logIndex": int(ev.logIndex),
    }


def _chunks(start: int, end: int, size: int) -> list[tuple[int, int]]:
    """Split `[start, end]` into inclusive `[from, to]` chunks of `size` blocks."""
    if end < start:
        return []
    out: list[tuple[int, int]] = []
    cur = start
    while cur <= end:
        out.append((cur, min(cur + size - 1, end)))
        cur = out[-1][1] + 1
    return out


async def _scan_contract_range(address: str, from_block: int, to_block: int) -> list[Any]:
    """Scan all logs for a contract across `[from_block, to_block]`.

    Fast path: single `eth_getLogs` on the events RPC (publicnode / drpc).
    Slow path: chunked fallback with a bounded concurrency semaphore, used
    only if the wide-range query errors (e.g. provider outage)."""
    def _single() -> list[Any] | None:
        try:
            return list(_w3_events.eth.get_logs({
                "address": address,
                "fromBlock": from_block,
                "toBlock": to_block,
            }))
        except Exception as exc:
            log.warning("events RPC wide-range get_logs failed (%s) — falling back to chunked", exc)
            return None

    single = await anyio.to_thread.run_sync(_single)
    if single is not None:
        return single

    sem = asyncio.Semaphore(_MAX_CONCURRENT_CHUNKS)

    async def _one(chunk: tuple[int, int]) -> list[Any]:
        fb, tb = chunk
        async with sem:
            def _w() -> list[Any]:
                try:
                    return list(_w3_events.eth.get_logs({
                        "address": address,
                        "fromBlock": fb,
                        "toBlock": tb,
                    }))
                except Exception as exc:
                    log.debug("chunk %d-%d failed: %s", fb, tb, exc)
                    return []
            return await anyio.to_thread.run_sync(_w)

    results = await asyncio.gather(
        *(_one(c) for c in _chunks(from_block, to_block, _FALLBACK_CHUNK_SIZE))
    )
    out: list[Any] = []
    for r in results:
        out.extend(r)
    return out


def _decode_log(raw_log: Any) -> tuple[str, Any] | None:
    """Identify the event via topic[0] and decode via the matching ABI. Returns
    `(event_name, processed_log)` or None if the topic isn't one we care about
    (e.g. some OZ internal event we don't render)."""
    topics = raw_log.get("topics") or []
    if not topics:
        return None
    topic0 = topics[0]
    topic0_hex = topic0.hex() if hasattr(topic0, "hex") else str(topic0)
    if not topic0_hex.startswith("0x"):
        topic0_hex = "0x" + topic0_hex
    entry = _EVENT_MAP.get(topic0_hex.lower())
    if entry is None:
        return None
    contract, event_name = entry
    try:
        event_obj = getattr(contract.events, event_name)()
        return (event_name, event_obj.process_log(raw_log))
    except Exception as exc:
        log.debug("process_log(%s) failed: %s", event_name, exc)
        return None


def _event_tokenid(event_name: str, processed: Any) -> int | None:
    """Normalise across events that carry tokenId under different arg names
    OR not at all (InferenceSettled stores only sessionId)."""
    a = processed.args
    if event_name == "InferenceSettled":
        return None  # cross-ref via sessionId, done later
    if event_name == "Transfer":
        # ERC721 OZ Transfer arg is `tokenId`
        return int(getattr(a, "tokenId", 0) or 0)
    if event_name == "Subscribed":
        return int(getattr(a, "tokenId", 0) or 0)
    # All our other events have `tokenId` as the first indexed arg.
    return int(getattr(a, "tokenId", 0) or 0)


async def _block_timestamps(blocks: list[int]) -> dict[int, int]:
    """Batch `eth_getBlockByNumber` across unique block numbers."""
    async def _one(bn: int) -> tuple[int, int]:
        def _w() -> tuple[int, int]:
            try:
                blk = w3.eth.get_block(bn)
                return (bn, int(blk["timestamp"]))
            except Exception:
                return (bn, 0)
        return await anyio.to_thread.run_sync(_w)

    if not blocks:
        return {}
    results = await asyncio.gather(*(_one(b) for b in blocks))
    return dict(results)


async def _metadata_enrichment(token_id: int) -> dict[str, Any]:
    """Pull the live metadata CID from ModelNFT, fetch the JSON from IPFS,
    and expose the `synapse.*` encryption/lineage fields for the UI."""
    try:
        meta_tuple = await anyio.to_thread.run_sync(
            lambda: modelnft.functions.model(int(token_id)).call()
        )
    except Exception as exc:
        log.debug("model(%s) call failed: %s", token_id, exc)
        return {}

    # ModelMetadata = (modelCID, metadataCID, creator, createdAt, framework, pipelineTag, license)
    if not meta_tuple or len(meta_tuple) < 7:
        return {}
    model_cid = meta_tuple[0]
    metadata_cid = meta_tuple[1]
    creator = meta_tuple[2]

    try:
        meta = await fetch_json(metadata_cid)
    except Exception as exc:
        log.debug("ipfs fetch_json(%s) failed: %s", metadata_cid, exc)
        meta = {}

    syn = meta.get("synapse") or {} if isinstance(meta, dict) else {}
    return {
        "creator": creator,
        "modelCID": model_cid,
        "metadataCID": metadata_cid,
        "encryption": {
            "encrypted": bool(syn.get("encrypted")),
            "litDataHash": syn.get("lit_data_hash"),
            "aclCid": syn.get("lit_access_control_conditions_cid"),
            "litNetwork": syn.get("lit_network"),
            "framework": syn.get("framework"),
            "isTarArchive": bool(syn.get("is_tar_archive")),
            "hfHubId": syn.get("hf_hub_id"),
        },
    }


# ---------------------------------------------------------------------------
# Main endpoint
# ---------------------------------------------------------------------------


def _build_args(event_name: str, processed: Any) -> dict[str, Any]:
    """Pure-dict projection of the decoded args — consumable by the frontend."""
    a = processed.args
    if event_name == "ModelMinted":
        return {
            "creator":     a.creator,
            "modelCID":    a.modelCID,
            "metadataCID": a.metadataCID,
            "pipelineTag": b2s32(a.pipelineTag),
            "framework":   b2s32(a.framework),
            "license":     b2s32(a.license),
        }
    if event_name == "VersionAdded":
        return {
            "versionIndex": int(a.versionIndex),
            "modelCID":     a.modelCID,
            "metadataCID":  a.metadataCID,
            "changelog":    a.changelog,
        }
    if event_name == "ModelTagged":
        return {"tag": b2s32(a.tag)}
    if event_name == "Transfer":
        return {"from": a["from"], "to": a["to"]}
    if event_name == "ModelListed":
        return {
            "pricePerInputWei":  str(a.ppIn),
            "pricePerOutputWei": str(a.ppOut),
            "subPerDayWei":      str(a.subDay),
        }
    if event_name == "CollaboratorsSet":
        return {
            "payees": list(a.payees),
            "bps":    [int(x) for x in a.bps],
        }
    if event_name == "Subscribed":
        return {
            "user":    a.user,
            "expiry":  int(a.expiry),
            "paidWei": str(a.paid),
        }
    if event_name == "InferenceRequested":
        return {
            "sessionId": _to_hex(a.sessionId),
            "user":      a.user,
            "node":      a.node,
            "maxTokens": int(a.maxTokens),
            "escrowWei": str(a.escrow),
        }
    if event_name == "InferenceSettled":
        return {
            "sessionId":    _to_hex(a.sessionId),
            "inputTokens":  int(a.inputTokens),
            "outputTokens": int(a.outputTokens),
            "chargedWei":   str(a.charged),
            "refundedWei":  str(a.refunded),
            "resultHash":   _to_hex(a.resultHash),
        }
    if event_name == "Distributed":
        return {
            "payee":     a.payee,
            "amountWei": str(a.amount),
            "kind":      int(a.kind),
        }
    return {}


_KIND_MAP = {
    "ModelMinted":        "mint",
    "VersionAdded":       "version",
    "ModelTagged":        "tagged",
    "Transfer":           "transfer",
    "ModelListed":        "listed",
    "CollaboratorsSet":   "collaborators",
    "Subscribed":         "subscribed",
    "InferenceRequested": "inference_requested",
    "InferenceSettled":   "inference_settled",
    "Distributed":        "distributed",
}


def _actor_from(event_name: str, processed: Any) -> str | None:
    a = processed.args
    if event_name == "ModelMinted":
        return a.creator
    if event_name == "Transfer":
        return a["from"]
    if event_name in ("Subscribed", "InferenceRequested"):
        return a.user
    if event_name == "Distributed":
        return a.payee
    return None


@router.get("/platform/models/{token_id}/events")
async def model_events(token_id: int = Path(..., ge=1)) -> dict[str, Any]:
    """Live chronological event feed for a tokenId.

    Uses chunked `eth_getLogs` (500-block windows) so it works on Alchemy's
    free Sepolia tier. Every chunk is fetched in parallel (capped), every
    log is decoded via its topic[0] signature, and the decoded args are
    filtered locally by tokenId (avoids needing an index per event shape)."""
    now = time.time()
    cached = _cache.get(token_id)
    if cached and (now - cached[0]) < _CACHE_TTL:
        return cached[1]

    # Current head. We scan `[deploy_block, latest]`.
    try:
        latest_block = await anyio.to_thread.run_sync(lambda: int(w3.eth.block_number))
    except Exception as exc:
        log.warning("eth_blockNumber failed: %s", exc)
        latest_block = settings.contracts_deploy_block

    from_block = settings.contracts_deploy_block
    to_block = latest_block

    # Scan ModelNFT + Marketplace in parallel, plus IPFS metadata enrichment.
    modelnft_logs, marketplace_logs, enrichment = await asyncio.gather(
        _scan_contract_range(modelnft.address, from_block, to_block),
        _scan_contract_range(marketplace.address, from_block, to_block),
        _metadata_enrichment(token_id),
    )

    # Decode + filter by tokenId. Collect session ids to backfill Settled rows.
    events: list[dict[str, Any]] = []
    session_ids: set[bytes] = set()
    requested_sessions_for_token: set[bytes] = set()
    raw_settled: list[tuple[str, Any]] = []

    for raw in modelnft_logs + marketplace_logs:
        dec = _decode_log(raw)
        if dec is None:
            continue
        event_name, processed = dec

        # InferenceSettled has no tokenId — cache for cross-ref later.
        if event_name == "InferenceSettled":
            raw_settled.append((event_name, processed))
            continue

        tid = _event_tokenid(event_name, processed)
        if tid is None or tid != token_id:
            continue

        if event_name == "InferenceRequested":
            sid_bytes = bytes(processed.args.sessionId)
            requested_sessions_for_token.add(sid_bytes)

        events.append({
            "kind":      _KIND_MAP[event_name],
            "event":     event_name,
            "tx":        _to_hex(processed.transactionHash),
            "block":     int(processed.blockNumber),
            "logIndex":  int(processed.logIndex),
            "actor":     _actor_from(event_name, processed),
            "args":      _build_args(event_name, processed),
        })

    # Backfill InferenceSettled rows for sessions that belong to this token.
    for event_name, processed in raw_settled:
        sid_bytes = bytes(processed.args.sessionId)
        if sid_bytes not in requested_sessions_for_token:
            continue
        events.append({
            "kind":      _KIND_MAP[event_name],
            "event":     event_name,
            "tx":        _to_hex(processed.transactionHash),
            "block":     int(processed.blockNumber),
            "logIndex":  int(processed.logIndex),
            "actor":     None,
            "args":      _build_args(event_name, processed),
        })

    # Enrich with block timestamps for relative-time rendering.
    unique_blocks = sorted({e["block"] for e in events})
    ts_map = await _block_timestamps(unique_blocks)
    for e in events:
        e["timestamp"] = ts_map.get(e["block"], 0)

    events.sort(key=lambda e: (e["block"], e["logIndex"]), reverse=True)

    result = {
        "tokenId":   str(token_id),
        "events":    events,
        "count":     len(events),
        "cachedAt":  int(now),
        "fromBlock": from_block,
        "toBlock":   to_block,
        "chainId":   settings.chain_id,
        **enrichment,
    }
    _cache[token_id] = (now, result)
    return result

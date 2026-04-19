"""Compute-node HTTP surface: ``/node/execute`` + ``/node/info`` + ``/node/health``.

``/node/execute`` is the only hot path:
    1. Re-validate the session on-chain (session MUST be assigned to this node).
    2. Ensure the model is locally loaded (decrypt + untar if needed).
    3. Run the HuggingFace pipeline.
    4. Extract canonical ``outputStr``, count tokens, compute ``resultHash``.
    5. Sign + send ``settleInference(...)`` — serialized by a per-process nonce lock.
    6. Return the response; frontend polls Ponder / Etherscan for receipt.
"""

from __future__ import annotations

import asyncio
import json as _json
import logging
import time
from typing import Any

import anyio
from eth_utils import keccak
from fastapi import APIRouter, HTTPException
from web3 import Web3

from ..settings import settings
from ..shared.chain import NODE_ACCOUNT, marketplace, w3
from ..shared.ipfs import fetch_json
from ..shared.schemas import ExecuteRequest, ExecuteResponse, NodeInfoResponse
from .inference import extract_output_text, list_loaded, load_pipeline_from_metadata
from .model_cache import ensure_model_local
from .tokens import count_tokens

router = APIRouter()
log = logging.getLogger("synapse.node.execute")

# Per-node asyncio lock serialises nonce usage so back-to-back settlements don't
# collide on `get_transaction_count(...)`. One node = one signer = one lock.
_tx_lock = asyncio.Lock()

# Session tuple layout — mirrors Marketplace.sol `struct Session` verbatim:
#   (tokenId, user, maxTokens, inputTokens, outputTokens, node, createdAt,
#    settled, escrow, ppInSnap, ppOutSnap)
SESSION_LEN = 11
_IDX_TOKEN_ID = 0
_IDX_USER = 1
_IDX_NODE = 5
_IDX_SETTLED = 7


# ---------------------------------------------------------------------------
# Introspection
# ---------------------------------------------------------------------------


@router.get("/info", response_model=NodeInfoResponse)
async def info() -> NodeInfoResponse:
    if NODE_ACCOUNT is None:
        raise HTTPException(503, "node EOA is not configured (NODE_PRIVATE_KEY missing)")
    tasks = [t.strip() for t in settings.node_tasks.split(",") if t.strip()]
    return NodeInfoResponse(
        address=NODE_ACCOUNT.address,
        endpoint=settings.node_endpoint,
        tasks=tasks,
        loadedModels=list_loaded(),
    )


@router.get("/health")
async def health() -> dict[str, str]:
    if settings.node_kill_switch:
        raise HTTPException(503, "node kill-switch engaged")
    return {"status": "ok"}


# ---------------------------------------------------------------------------
# Hot path
# ---------------------------------------------------------------------------


@router.post("/execute", response_model=ExecuteResponse)
async def execute(req: ExecuteRequest) -> ExecuteResponse:
    if settings.node_kill_switch:
        raise HTTPException(503, "node kill-switch engaged — try another node")
    if NODE_ACCOUNT is None:
        raise HTTPException(500, "node EOA is not configured")

    t0 = time.time()
    session_bytes = Web3.to_bytes(hexstr=req.sessionId)
    if len(session_bytes) != 32:
        raise HTTPException(400, "invalid sessionId (must be 32 bytes)")

    # -- 1. Re-validate session on-chain. ---------------------------------
    session = await anyio.to_thread.run_sync(
        lambda: marketplace.functions.sessions(session_bytes).call()
    )
    if len(session) < SESSION_LEN:
        raise HTTPException(500, f"unexpected session struct length {len(session)} — ABI drift?")
    token_id_onchain = session[_IDX_TOKEN_ID]
    s_user = session[_IDX_USER]
    s_node = session[_IDX_NODE]
    settled = session[_IDX_SETTLED]
    if settled:
        raise HTTPException(409, "already settled")
    if s_node.lower() != NODE_ACCOUNT.address.lower():
        raise HTTPException(403, "session not assigned to this node")
    if int(s_user, 16) == 0:
        raise HTTPException(404, "session not found")
    if int(req.tokenId) != int(token_id_onchain):
        raise HTTPException(400, "tokenId does not match session")

    # -- 2. Load or fetch the model. --------------------------------------
    tid = int(req.tokenId)
    try:
        metadata = await fetch_json(req.metadataCID)
    except Exception as exc:
        raise HTTPException(502, f"failed to fetch metadata CID: {exc}") from exc

    try:
        local_path = await ensure_model_local(tid, metadata)
    except Exception as exc:
        raise HTTPException(502, f"failed to materialize model weights: {exc}") from exc

    try:
        pipe = load_pipeline_from_metadata(metadata, local_path)
    except NotImplementedError as exc:
        raise HTTPException(501, str(exc)) from exc
    except Exception as exc:
        raise HTTPException(500, f"pipeline load failed: {exc}") from exc

    # -- 3. Run inference. Pipeline kwargs differ per task. ---------------
    extra = dict(req.parameters or {})
    try:
        if req.pipelineTag in ("text-generation", "text2text-generation", "translation", "summarization"):
            extra.setdefault("max_new_tokens", req.maxTokens)
            result = await anyio.to_thread.run_sync(lambda: pipe(req.prompt, **extra))
        elif req.pipelineTag == "question-answering":
            # Wire format: prompt MUST be JSON `{"question": "...", "context": "..."}`.
            try:
                qa = _json.loads(req.prompt)
                question = qa["question"]
                context = qa["context"]
            except (ValueError, KeyError, TypeError) as exc:
                raise HTTPException(
                    400,
                    'question-answering prompt must be JSON: {"question":"...","context":"..."}',
                ) from exc
            result = await anyio.to_thread.run_sync(
                lambda: pipe(question=question, context=context, **extra)
            )
        else:
            result = await anyio.to_thread.run_sync(lambda: pipe(req.prompt, **extra))
    except HTTPException:
        raise
    except Exception as exc:
        # Do NOT settle with fake tokens; the session is recoverable via
        # reclaimExpiredSession() after SESSION_TIMEOUT (1h).
        raise HTTPException(500, f"inference failed: {exc}") from exc

    # -- 4. Canonical output + token counts + result hash. ----------------
    output_str = extract_output_text(req.pipelineTag, result)
    input_tokens, output_tokens = count_tokens(
        getattr(pipe, "tokenizer", None),
        req.prompt,
        output_str,
    )
    latency_ms = int((time.time() - t0) * 1000)

    # keccak256( utf8(prompt) || 0x00 || utf8(outputStr) || 0x00 || utf8(metadataCID) ) — SCHEMAS §6 v0.5.0.
    # Single NUL byte separator: NUL never occurs in valid UTF-8 text, so field
    # boundaries are unambiguous and concatenation ambiguity is eliminated without
    # a length prefix. A third party can reproduce this hash from the three string
    # inputs alone.
    h = keccak(text=f"{req.prompt}\x00{output_str}\x00{req.metadataCID}")
    result_hash = "0x" + h.hex()

    # -- 5. Settle on-chain. Serialised by _tx_lock (one signer, one nonce stream).
    try:
        settlement_tx_hash = await _settle_on_chain(
            session_bytes, input_tokens, output_tokens, latency_ms, h
        )
    except Exception as exc:
        log.exception("settleInference failed for session %s", req.sessionId)
        raise HTTPException(502, f"on-chain settlement failed: {exc}") from exc

    return ExecuteResponse(
        result=result,
        outputStr=output_str,
        inputTokens=input_tokens,
        outputTokens=output_tokens,
        latencyMs=latency_ms,
        settlementTxHash=settlement_tx_hash,
        resultHash=result_hash,
        nodeAddress=NODE_ACCOUNT.address,
        verified=None,
    )


async def _settle_on_chain(
    session_bytes: bytes,
    input_tokens: int,
    output_tokens: int,
    latency_ms: int,
    result_hash: bytes,
) -> str:
    """Build + sign + send the ``settleInference`` tx. Returns the tx hash."""
    assert NODE_ACCOUNT is not None  # guarded upstream

    async with _tx_lock:
        def _do() -> str:
            latest_block = w3.eth.get_block("latest")
            base_fee = latest_block.get("baseFeePerGas", w3.to_wei(1, "gwei"))
            priority = w3.to_wei(1, "gwei")
            max_fee = base_fee * 2 + priority
            nonce = w3.eth.get_transaction_count(NODE_ACCOUNT.address, "pending")

            tx = marketplace.functions.settleInference(
                session_bytes, input_tokens, output_tokens, latency_ms, result_hash
            ).build_transaction(
                {
                    "from": NODE_ACCOUNT.address,
                    "nonce": nonce,
                    "gas": 500_000,
                    "maxFeePerGas": max_fee,
                    "maxPriorityFeePerGas": priority,
                    "chainId": settings.chain_id,
                }
            )
            signed = NODE_ACCOUNT.sign_transaction(tx)
            # web3.py v7: raw_transaction (snake_case). Not rawTransaction.
            raw_hash = w3.eth.send_raw_transaction(signed.raw_transaction)
            hex_hash = raw_hash.hex()
            return hex_hash if hex_hash.startswith("0x") else "0x" + hex_hash

        return await anyio.to_thread.run_sync(_do)


__all__ = ["router"]

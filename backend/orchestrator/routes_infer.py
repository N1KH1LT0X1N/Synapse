"""``/api/infer`` — validates session on-chain, forwards to the right node, returns settled response.

Rate-limited per IP (``INFER_RATE_PER_MIN``). Not idempotent — the frontend only
calls once per ``sessionId``; retries return 409 because the node already
settled. That's correct behaviour.
"""

from __future__ import annotations

import logging

import anyio
import httpx
from fastapi import APIRouter, Depends, HTTPException
from web3 import Web3

from ..shared.chain import b2s32, compute_registry, marketplace, modelnft
from ..shared.schemas import InferenceRequest, InferenceResponse
from .deps import rate_limit_infer

router = APIRouter()
log = logging.getLogger("synapse.orchestrator.infer")

# Session tuple layout — matches `struct Session` in Marketplace.sol verbatim
# (11 fields, in source order). Keep this in sync if the struct ever changes.
#   (tokenId, user, maxTokens, inputTokens, outputTokens, node, createdAt,
#    settled, escrow, ppInSnap, ppOutSnap)
SESSION_LEN = 11
_IDX_TOKEN_ID = 0
_IDX_USER = 1
_IDX_NODE = 5
_IDX_SETTLED = 7


@router.post("/infer", response_model=InferenceResponse)
async def infer(
    req: InferenceRequest,
    _rl: None = Depends(rate_limit_infer),
) -> InferenceResponse:
    session_bytes = Web3.to_bytes(hexstr=req.sessionId)
    if len(session_bytes) != 32:
        raise HTTPException(400, "invalid sessionId (must be 32 bytes)")

    # ---- 1. Validate session on-chain -----------------------------------
    session = await anyio.to_thread.run_sync(
        lambda: marketplace.functions.sessions(session_bytes).call()
    )
    if len(session) < SESSION_LEN:
        raise HTTPException(
            500, f"unexpected session tuple length {len(session)} — ABI drift?"
        )

    token_id = session[_IDX_TOKEN_ID]
    s_user = session[_IDX_USER]
    s_node = session[_IDX_NODE]
    settled = session[_IDX_SETTLED]

    # web3.py returns addresses as checksum-cased hex; compare numerically.
    if int(s_user, 16) == 0:
        raise HTTPException(404, "session not found")
    if s_user.lower() != req.user.lower():
        raise HTTPException(403, "session user mismatch")
    if settled:
        raise HTTPException(409, "session already settled")
    if int(req.tokenId) != int(token_id):
        raise HTTPException(400, "tokenId does not match session")

    # ---- 2. Look up the node's HTTP endpoint ----------------------------
    # Node tuple (01_CONTRACTS.md §4.2):
    #   (endpoint, supportedTasks, stake, totalCalls, successfulCalls, medianLatencyMs, active)
    node_data = await anyio.to_thread.run_sync(
        lambda: compute_registry.functions.node(s_node).call()
    )
    node_endpoint = node_data[0]
    if not node_endpoint:
        raise HTTPException(502, f"node {s_node} has no registered endpoint")

    # ---- 3. Fetch model metadata for pipelineTag ------------------------
    model_tuple = await anyio.to_thread.run_sync(
        lambda: modelnft.functions.model(int(req.tokenId)).call()
    )
    # ModelMetadata (01_CONTRACTS.md §4.1):
    #   (modelCID, metadataCID, creator, createdAt, framework, pipelineTag, license)
    metadata_cid = model_tuple[1]
    pipeline_tag_raw = model_tuple[5]
    pipeline_tag = b2s32(pipeline_tag_raw) if isinstance(pipeline_tag_raw, (bytes, bytearray)) else str(pipeline_tag_raw)

    # ---- 4. Forward to node ---------------------------------------------
    payload = {
        "sessionId": req.sessionId,
        "tokenId": req.tokenId,
        "prompt": req.prompt,
        "maxTokens": req.maxTokens,
        "metadataCID": metadata_cid,
        "pipelineTag": pipeline_tag,
        "parameters": req.parameters,
    }
    url = f"{node_endpoint.rstrip('/')}/node/execute"
    async with httpx.AsyncClient(timeout=180.0) as client:
        try:
            resp = await client.post(url, json=payload)
        except httpx.RequestError as exc:
            raise HTTPException(502, f"node {s_node} unreachable: {exc}") from exc

    if resp.status_code != 200:
        raise HTTPException(
            status_code=502,
            detail=f"node {s_node} returned {resp.status_code}: {resp.text[:300]}",
        )

    body = resp.json()
    body.setdefault("nodeAddress", s_node)
    body.setdefault("verified", None)
    return InferenceResponse(**body)


__all__ = ["router"]

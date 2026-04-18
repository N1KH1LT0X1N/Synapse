"""Model upload / version / download endpoints.

Wire contract: ``docs/SCHEMAS.md §3.1 / §3.2 / §3.4``. Do not reorder fields or
rename keys without bumping ``SCHEMA_VERSION`` and pinging the team.
"""

from __future__ import annotations

import json
import logging
from typing import Any

from fastapi import APIRouter, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import StreamingResponse

from ..settings import settings
from ..shared.chain import marketplace, modelnft
from ..shared.ipfs import fetch_cid, fetch_json, pin_file, pin_json
from ..shared.lit_client import LitSidecarError, decrypt, encrypt_for_token
from ..shared.schemas import UploadResponse, VersionResponse
from .deps import require_siwe, require_siwe_full

router = APIRouter()
log = logging.getLogger("synapse.orchestrator.models")


# ---------------------------------------------------------------------------
# Canonical metadata validation (SCHEMAS §1.Validation)
# ---------------------------------------------------------------------------

_ALLOWED_PIPELINE_TAGS = {
    "text-classification",
    "summarization",
    "text-generation",
    "question-answering",
    "translation",
    "feature-extraction",
    "token-classification",
    "text2text-generation",
    "fill-mask",
}
_ALLOWED_FRAMEWORKS = {"huggingface", "onnx", "pytorch"}


def _validate_metadata(meta: dict[str, Any]) -> None:
    """Raise ``HTTPException(400)`` if the user-supplied metadata breaks SCHEMAS §1."""
    for key in ("name", "version", "pipeline_tag", "license"):
        if not meta.get(key):
            raise HTTPException(400, f"metadata missing required field: {key}")
    if meta["pipeline_tag"] not in _ALLOWED_PIPELINE_TAGS:
        raise HTTPException(400, f"unknown pipeline_tag: {meta['pipeline_tag']!r}")

    syn = meta.get("synapse", {}) or {}
    framework = syn.get("framework") or meta.get("framework") or "huggingface"
    if framework not in _ALLOWED_FRAMEWORKS:
        raise HTTPException(400, f"unknown synapse.framework: {framework!r}")
    if framework in {"onnx", "pytorch"}:
        raise HTTPException(
            501, "framework not supported yet — upload as huggingface"
        )

    tags = meta.get("tags") or []
    if len(tags) > 10:
        raise HTTPException(400, "tags length must be <= 10")
    import re

    tag_re = re.compile(r"^[a-z0-9-]{1,31}$")
    for t in tags:
        if not isinstance(t, str) or not tag_re.match(t):
            raise HTTPException(400, f"invalid tag: {t!r} (regex [a-z0-9-]{{1,31}})")


async def _predict_next_token_id() -> int:
    """``totalSupply() + 1`` — the id the next ``mintModel`` call will hand back.

    Correct iff ``ModelNFT.mintModel`` assigns ``tokenId = _nextTokenId++`` with
    ``_nextTokenId`` initialized to 1 (or equivalently, ``++_nextTokenId`` with init 0).
    See ``docs/02_BACKEND.md §9.1`` — verify with a Hardhat test before locking.
    """
    # web3.py `.call()` is synchronous; wrap in a thread to avoid blocking the loop.
    import anyio

    total = await anyio.to_thread.run_sync(
        lambda: modelnft.functions.totalSupply().call()
    )
    return int(total) + 1


def _normalize_synapse_fields(meta: dict[str, Any]) -> dict[str, Any]:
    """Ensure ``meta["synapse"]`` exists with the canonical defaults set."""
    syn = meta.setdefault("synapse", {})
    syn.setdefault("framework", meta.get("framework", "huggingface"))
    syn.setdefault("lit_network", "datil-dev")
    return syn


# ---------------------------------------------------------------------------
# POST /api/models/upload
# ---------------------------------------------------------------------------


@router.post("/models/upload", response_model=UploadResponse)
async def upload_model(  # noqa: PLR0913 - multipart form has many fields by design
    file: UploadFile = File(...),
    metadata_json: str = Form(...),
    creator: str = Form(...),
    marketplace_address: str = Form(...),
    modelnft_address: str = Form(...),
    is_tar_archive: bool = Form(False),
    encrypt: bool = Form(True),
) -> UploadResponse:
    """Upload a model blob + metadata, optionally encrypt via Lit, return CIDs.

    See ``docs/02_BACKEND.md §9`` for the full flow. The caller then triggers
    ``ModelNFT.mintModel(modelCID, metadataCID, ...)`` from the user's wallet.
    """
    try:
        meta: dict[str, Any] = json.loads(metadata_json)
    except json.JSONDecodeError as exc:
        raise HTTPException(400, f"metadata_json is not valid JSON: {exc}") from exc
    if not isinstance(meta, dict):
        raise HTTPException(400, "metadata_json must be a JSON object")
    _validate_metadata(meta)

    syn = _normalize_synapse_fields(meta)

    raw = await file.read()
    is_hf_only = (
        (not encrypt)
        and bool(syn.get("hf_hub_id"))
        and len(raw) == 0
    )

    predicted_token_id = await _predict_next_token_id()
    syn["lit_token_id"] = str(predicted_token_id)

    # --- HF-only fast path: no weights blob, no encryption. --------------
    if is_hf_only:
        syn["encrypted"] = False
        # ModelNFT rejects empty `modelCID`; pin a small placeholder so every model
        # has a non-empty blob on IPFS (useful for audit + monitoring too).
        placeholder = (
            "# Synapse placeholder — weights load from hf_hub_id\n"
            "# See synapse.hf_hub_id in the sibling metadata JSON.\n"
        ).encode("utf-8")
        model_cid = await pin_file(
            placeholder, file.filename or "placeholder.txt", name="placeholder"
        )
        syn["model_cid"] = model_cid
        metadata_cid = await pin_json(meta, f"model-card-{predicted_token_id}")
        return UploadResponse(
            modelCID=model_cid,
            metadataCID=metadata_cid,
            predictedTokenId=str(predicted_token_id),
            encrypted=False,
            litDataHash=None,
            litAccessControlConditionsCid=None,
        )

    # --- Standard path: weights blob required. ---------------------------
    if len(raw) == 0:
        raise HTTPException(400, "empty file; either upload weights or set encrypt=false + hf_hub_id")
    if len(raw) > 100 * 1024 * 1024:
        raise HTTPException(413, "file exceeds 100MB free-tier limit")

    syn["is_tar_archive"] = bool(is_tar_archive)

    lit_data_hash: str | None = None
    lit_acl_cid: str | None = None
    ciphertext_bytes: bytes

    if encrypt and not settings.lit_kill_switch:
        try:
            enc = await encrypt_for_token(
                raw,
                marketplace_address=marketplace_address,
                modelnft_address=modelnft_address,
                token_id=predicted_token_id,
            )
            # Lit's ciphertext is base64 text. Keep as UTF-8 bytes on IPFS; the
            # sidecar reverses the encoding on /decrypt.
            ciphertext_bytes = enc["ciphertext"].encode("utf-8")
            lit_data_hash = enc["dataToEncryptHash"]
            # Sidecar returns the ACL under `evmContractConditions` (Lit v7 custom-contract-call
            # shape, see docs/SCHEMAS.md §7). Pin the JSON wrapper exactly so anyone reading
            # `lit_access_control_conditions_cid` from IPFS can reverse it 1:1.
            lit_acl_cid = await pin_json(
                {"evmContractConditions": enc["evmContractConditions"]},
                f"acl-token-{predicted_token_id}",
            )
            syn["encrypted"] = True
            syn["lit_data_hash"] = lit_data_hash
            syn["lit_access_control_conditions_cid"] = lit_acl_cid
        except LitSidecarError as exc:
            # Kill-switch path: Lit unreachable → plaintext fallback + UI banner.
            log.warning("lit encryption failed; plaintext fallback: %s", exc)
            ciphertext_bytes = raw
            syn["encrypted"] = False
    else:
        ciphertext_bytes = raw
        syn["encrypted"] = False

    suffix = ".tar" if is_tar_archive else ""
    if syn["encrypted"]:
        suffix += ".enc"
    model_filename = (file.filename or "model") + suffix
    model_cid = await pin_file(ciphertext_bytes, model_filename, name=model_filename)
    syn["model_cid"] = model_cid
    metadata_cid = await pin_json(meta, f"model-card-{predicted_token_id}")

    return UploadResponse(
        modelCID=model_cid,
        metadataCID=metadata_cid,
        predictedTokenId=str(predicted_token_id),
        encrypted=syn["encrypted"],
        litDataHash=lit_data_hash,
        litAccessControlConditionsCid=lit_acl_cid,
    )


# ---------------------------------------------------------------------------
# POST /api/models/{tokenId}/version  (SIWE-gated, owner-only)
# ---------------------------------------------------------------------------


@router.post("/models/{token_id}/version", response_model=VersionResponse)
async def create_new_version(  # noqa: PLR0913
    token_id: int,
    request: Request,
    file: UploadFile = File(...),
    metadata_json: str = Form(...),
    changelog: str = Form(...),
    is_tar_archive: bool = Form(False),
    encrypt: bool = Form(True),
) -> VersionResponse:
    """Owner-signed version bump. Frontend submits ``ModelNFT.addVersion(...)`` after.

    SIWE transport (SCHEMAS §3.2 + §4 — v0.5.0):
        Authorization: SIWE <base64(message)>.<signature>
    Action field MUST be ``update version for model <token_id>``.
    """
    signer = require_siwe(request)

    import anyio
    owner = await anyio.to_thread.run_sync(
        lambda: modelnft.functions.ownerOf(token_id).call()
    )
    if signer.lower() != owner.lower():
        raise HTTPException(403, f"SIWE signer {signer} is not current owner {owner}")

    try:
        meta: dict[str, Any] = json.loads(metadata_json)
    except json.JSONDecodeError as exc:
        raise HTTPException(400, f"metadata_json is not valid JSON: {exc}") from exc
    if not isinstance(meta, dict):
        raise HTTPException(400, "metadata_json must be a JSON object")
    _validate_metadata(meta)
    syn = _normalize_synapse_fields(meta)

    raw = await file.read()
    if len(raw) > 100 * 1024 * 1024:
        raise HTTPException(413, "file exceeds 100MB free-tier limit")
    if len(raw) == 0:
        raise HTTPException(400, "version file cannot be empty")

    syn["is_tar_archive"] = bool(is_tar_archive)
    syn["version_of"] = int(token_id)
    syn["changelog"] = changelog
    syn["lit_token_id"] = str(token_id)

    lit_data_hash: str | None = None
    ciphertext_bytes: bytes

    if encrypt and not settings.lit_kill_switch:
        try:
            enc = await encrypt_for_token(
                raw,
                marketplace_address=settings.marketplace_address,
                modelnft_address=settings.model_nft_address,
                token_id=int(token_id),
            )
            ciphertext_bytes = enc["ciphertext"].encode("utf-8")
            lit_data_hash = enc["dataToEncryptHash"]
            syn["encrypted"] = True
            syn["lit_data_hash"] = lit_data_hash
            syn["lit_access_control_conditions_cid"] = await pin_json(
                {"evmContractConditions": enc["evmContractConditions"]},
                f"acl-token-{token_id}-v",
            )
        except LitSidecarError as exc:
            log.warning("lit encrypt failed on version bump; plaintext fallback: %s", exc)
            ciphertext_bytes = raw
            syn["encrypted"] = False
    else:
        ciphertext_bytes = raw
        syn["encrypted"] = False

    suffix = ".tar" if is_tar_archive else ""
    if syn["encrypted"]:
        suffix += ".enc"
    model_filename = f"v-{token_id}-{file.filename or 'model'}{suffix}"
    model_cid = await pin_file(ciphertext_bytes, model_filename, name=model_filename)
    syn["model_cid"] = model_cid
    metadata_cid = await pin_json(meta, f"v-meta-{token_id}")

    # versionIndexHint: server's best guess. On-chain result (from VersionAdded event)
    # is authoritative. We leave as 0 at hackathon scope — Ponder / frontend read
    # the true index from the event.
    return VersionResponse(
        modelCID=model_cid,
        metadataCID=metadata_cid,
        tokenId=str(token_id),
        versionIndexHint=0,
        encrypted=syn["encrypted"],
        litDataHash=lit_data_hash,
    )


# ---------------------------------------------------------------------------
# GET /api/models/{tokenId}/download  (SIWE-gated)
# ---------------------------------------------------------------------------


@router.get("/models/{token_id}/download")
async def download(token_id: int, request: Request) -> StreamingResponse:
    """Stream (decrypted) weights to the SIWE-authenticated owner/subscriber.

    SIWE transport (SCHEMAS §3.4 — v0.5.0):
        Authorization: SIWE <base64(message)>.<signature>

    ACL mirrors Lit's ``hasAccess OR isActiveNode``, but this route only honours
    ``hasAccess`` — nodes have a separate internal path for warming weights
    (``model_cache.ensure_model_local`` → sidecar with empty user_* fields).
    """
    siwe = require_siwe_full(request)
    user = siwe.signer

    import anyio
    allowed = await anyio.to_thread.run_sync(
        lambda: marketplace.functions.hasAccess(int(token_id), user).call()
    )
    if not allowed:
        raise HTTPException(403, "not entitled; buy inference or subscribe first")

    meta_tuple = await anyio.to_thread.run_sync(
        lambda: modelnft.functions.model(int(token_id)).call()
    )
    # ModelMetadata tuple (01_CONTRACTS.md §4.1):
    #   (modelCID, metadataCID, creator, createdAt, framework, pipelineTag, license)
    meta_cid = meta_tuple[1]
    meta = await fetch_json(meta_cid)
    syn: dict[str, Any] = meta.get("synapse", {}) or {}
    model_cid = syn.get("model_cid")
    if not model_cid:
        raise HTTPException(404, "model has no weights blob (hf_hub_id only?)")

    raw = await fetch_cid(model_cid)

    if syn.get("encrypted") and not settings.lit_kill_switch:
        acl_cid = syn.get("lit_access_control_conditions_cid")
        if not acl_cid:
            raise HTTPException(500, "encrypted model missing lit_access_control_conditions_cid")
        acl_obj = await fetch_json(acl_cid)
        # Pinned ACL JSON shape (see upload_model above): {"evmContractConditions": [...]}.
        # Tolerate legacy {"accessControlConditions": ...} blobs from pre-v0.5.0 metadata
        # so older models pinned before the fix can still decrypt.
        evm_acl = acl_obj.get("evmContractConditions") or acl_obj.get("accessControlConditions") or []
        raw = await decrypt(
            raw,
            syn["lit_data_hash"],
            evm_acl,
            user_address=user,
            user_signature=siwe.signature,
            user_message=siwe.message,
        )

    is_tar = bool(syn.get("is_tar_archive"))
    fname = f"model-{token_id}.tar" if is_tar else f"model-{token_id}.bin"
    mime = "application/x-tar" if is_tar else "application/octet-stream"

    def chunker():
        CHUNK = 1 << 20  # 1 MiB
        for i in range(0, len(raw), CHUNK):
            yield raw[i : i + CHUNK]

    return StreamingResponse(
        chunker(),
        media_type=mime,
        headers={"Content-Disposition": f'attachment; filename="{fname}"'},
    )


__all__ = ["router"]

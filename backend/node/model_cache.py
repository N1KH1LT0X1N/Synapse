"""Local weight cache for compute nodes.

Public models (those with ``synapse.hf_hub_id`` + ``encrypted=false``) load
directly from HuggingFace Hub — no IPFS round-trip. Encrypted / private models
are fetched from IPFS, decrypted via the Lit sidecar, untarred (if multi-file)
into ``<HF_HUB_CACHE>/synapse-models/<tokenId>-<modelCID>/``, then handed to
``pipeline(model=<dir>)``.

Per-tokenId asyncio lock prevents two concurrent requests from downloading +
decrypting the same model twice.
"""

from __future__ import annotations

import asyncio
import io
import logging
import tarfile
from pathlib import Path
from typing import Any

from ..settings import settings
from ..shared.ipfs import fetch_cid, fetch_json
from ..shared.lit_client import decrypt

log = logging.getLogger("synapse.node.cache")


CACHE_ROOT = Path(settings.hf_hub_cache).expanduser() / "synapse-models"
CACHE_ROOT.mkdir(parents=True, exist_ok=True)

_LOCKS: dict[int, asyncio.Lock] = {}


def _lock_for(token_id: int) -> asyncio.Lock:
    lock = _LOCKS.get(token_id)
    if lock is None:
        lock = asyncio.Lock()
        _LOCKS[token_id] = lock
    return lock


async def ensure_model_local(token_id: int, metadata: dict[str, Any]) -> str:
    """Return a value safe to pass to ``pipeline(model=...)``.

    Resolution order:
    1. ``synapse.hf_hub_id`` + ``encrypted=false`` → return the Hub ID string.
       ``pipeline()`` will download via the HF cache on first call.
    2. Otherwise → fetch ``synapse.model_cid`` from IPFS, decrypt if needed,
       untar if multi-file, return the local directory path as ``str``.
    """
    async with _lock_for(token_id):
        syn = metadata.get("synapse", {}) or {}
        encrypted = bool(syn.get("encrypted"))
        is_tar = bool(syn.get("is_tar_archive"))
        hf_id = syn.get("hf_hub_id")

        # -- Fast path: public HF-Hub models (all seed demo models). -------
        if not encrypted and hf_id:
            return hf_id

        model_cid = syn.get("model_cid")
        if not model_cid:
            raise ValueError(f"token {token_id} metadata missing synapse.model_cid")

        dest = CACHE_ROOT / f"{token_id}-{model_cid}"
        if dest.exists() and any(dest.iterdir()):
            return str(dest)
        dest.mkdir(parents=True, exist_ok=True)

        log.info("fetching model token_id=%s cid=%s", token_id, model_cid)
        raw = await fetch_cid(model_cid)

        if encrypted and not settings.lit_kill_switch:
            acl_cid = syn.get("lit_access_control_conditions_cid")
            if not acl_cid:
                raise ValueError(
                    f"token {token_id} metadata missing synapse.lit_access_control_conditions_cid"
                )
            acl_obj = await fetch_json(acl_cid)
            # Pinned shape per docs/SCHEMAS.md §7 (v0.5.0): {"evmContractConditions": [...]}.
            # Backward-compat: tolerate legacy `accessControlConditions` blobs from older mints.
            acl = (
                acl_obj.get("evmContractConditions")
                or acl_obj.get("accessControlConditions")
                or []
            )
            # Nodes authenticate as themselves — sidecar signs with LIT_OPERATOR_PRIVATE_KEY
            # when user_* fields are empty (03_INFRA.md §6).
            body = await decrypt(
                raw,
                syn["lit_data_hash"],
                acl,
                user_address="",
                user_signature="",
                user_message="",
            )
        else:
            body = raw

        if is_tar:
            # Python 3.12 introduced a safe default extraction filter; prefer
            # `filter="data"` which blocks absolute paths + links.
            with tarfile.open(fileobj=io.BytesIO(body), mode="r:*") as tar:
                try:
                    tar.extractall(path=dest, filter="data")
                except TypeError:  # Python < 3.12
                    tar.extractall(path=dest)  # noqa: S202 - filter unsupported
        else:
            # Single-file artifact — name it from `synapse.single_file_name` or default to
            # model.bin. For non-standard artifacts the uploader should tar with a sibling
            # config.json. UI help text should mention this.
            name = syn.get("single_file_name") or "model.bin"
            (dest / name).write_bytes(body)

        return str(dest)


def preload_seed_models() -> None:
    """Warm the HF Hub cache at node startup.

    Non-fatal on failure — a transient HF outage shouldn't block boot. We log
    and continue; the first real request will re-download.
    """
    from transformers import pipeline  # deferred import (cold path)

    seeds = [
        ("text-classification", "distilbert-base-uncased-finetuned-sst-2-english"),
        ("summarization", "sshleifer/distilbart-cnn-12-6"),
        ("text-generation", "sshleifer/tiny-gpt2"),
    ]
    log.info("preloading %d seed models...", len(seeds))
    for task, model_id in seeds:
        try:
            pipeline(task, model=model_id)
            log.info("preloaded %s (%s)", model_id, task)
        except Exception as exc:  # pragma: no cover - network-dependent
            log.warning("non-fatal preload failure for %s: %s", model_id, exc)


__all__ = ["CACHE_ROOT", "ensure_model_local", "preload_seed_models"]

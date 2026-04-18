"""Pinata v3 uploads + multi-gateway fetches.

Pinata v3 response shape (verified against docs):
    { "data": { "id": "...", "cid": "bafy...", "size": 1234, "mime_type": "...",
                "number_of_files": 1, "is_duplicate": false, "user_id": "...",
                "group_id": null, "name": "...", "created_at": "2026-..." } }

Only ``data.cid`` is consumed by downstream code. The ``network`` form field is
**required** by v3 (``public`` for the hackathon).

Fetches honour ``IPFS_GATEWAY_URLS`` (CSV): first entry is primary; subsequent
entries are tried on 5xx / timeout. 4xx propagates immediately — no point
retrying a 404 at another gateway if the CID is genuinely bogus (they all see
the same DHT).
"""

from __future__ import annotations

import asyncio
import base64
import hashlib
import json
import logging
import os
from pathlib import Path
from typing import Any, Iterable

import httpx

from ..settings import settings

log = logging.getLogger("synapse.ipfs")


# ---------------------------------------------------------------------------
# Dev mock IPFS (no Pinata JWT required)
# ---------------------------------------------------------------------------


def _mock_mode() -> bool:
    """True when pins/fetches should bypass Pinata and hit local disk.

    Triggers:
      - ``settings.dev_mock_ipfs`` explicitly true, OR
      - ``PINATA_JWT`` not set / still the placeholder ``REPLACE_ME``.
    """
    if settings.dev_mock_ipfs:
        return True
    jwt = (settings.pinata_jwt or "").strip()
    return jwt in {"", "REPLACE_ME"}


def _mock_dir() -> Path:
    p = Path(settings.dev_mock_ipfs_dir).expanduser().resolve()
    p.mkdir(parents=True, exist_ok=True)
    return p


def _mock_cid(body: bytes) -> str:
    """Deterministic bafk-looking CID for ``body`` (not a real multihash).

    Real CIDv1 is ``base32(cid-prefix || multihash(body))``. We don't need
    interop with the live DHT — nodes resolve these off the same on-disk dir —
    so a sha256-derived base32 is plenty. Prefix is ``bafkmock`` so it's
    visually distinct from real pins in logs.
    """
    digest = hashlib.sha256(body).digest()
    tail = base64.b32encode(digest).decode("ascii").rstrip("=").lower()
    return f"bafkmock{tail}"


async def _mock_pin(body: bytes) -> str:
    cid = _mock_cid(body)
    path = _mock_dir() / cid
    if not path.exists():
        # atomic-ish: write to tmp + rename
        tmp = path.with_suffix(".part")
        tmp.write_bytes(body)
        os.replace(tmp, path)
    log.info("mock-ipfs pin cid=%s size=%d", cid, len(body))
    return cid


def _mock_fetch(cid: str) -> bytes | None:
    path = _mock_dir() / cid
    if path.exists():
        return path.read_bytes()
    return None

# ---------------------------------------------------------------------------
# Uploads (Pinata v3)
# ---------------------------------------------------------------------------


class PinataError(RuntimeError):
    """Raised when Pinata returns a non-2xx we don't know how to recover from."""


def _pinata_headers() -> dict[str, str]:
    if not settings.pinata_jwt:
        raise PinataError(
            "PINATA_JWT is not set; cannot pin content. "
            "Copy backend/.env.example → backend/.env and paste your JWT."
        )
    return {"Authorization": f"Bearer {settings.pinata_jwt}"}


async def pin_file(
    file_bytes: bytes,
    filename: str,
    name: str | None = None,
    *,
    keyvalues: dict[str, str] | None = None,
) -> str:
    """Upload bytes to Pinata v3 and return the CID.

    Retries on HTTP 429 with exponential backoff (1s / 2s / 4s — max 3 tries).
    413 (too large) and other non-retryable errors raise ``PinataError`` with a
    human-friendly message.

    When dev mock IPFS mode is active (see ``_mock_mode``), skip Pinata
    entirely and store bytes under ``settings.dev_mock_ipfs_dir`` keyed by a
    deterministic fake CID. ``fetch_cid`` will resolve mock CIDs in the same
    directory so the round-trip still works.
    """
    if _mock_mode():
        return await _mock_pin(file_bytes)

    headers = _pinata_headers()
    attempt_delays = (1.0, 2.0, 4.0)

    async with httpx.AsyncClient(timeout=300.0) as client:
        last_exc: Exception | None = None
        for attempt, delay in enumerate(attempt_delays, start=1):
            try:
                form_data: dict[str, str] = {"network": "public", "name": name or filename}
                if keyvalues:
                    # Pinata v3 accepts keyvalues as a JSON string form field.
                    form_data["keyvalues"] = json.dumps(keyvalues)
                resp = await client.post(
                    settings.pinata_upload_url,
                    headers=headers,
                    files={"file": (filename, file_bytes)},
                    data=form_data,
                )
            except httpx.RequestError as exc:
                last_exc = exc
                log.warning("pinata attempt %d network error: %s", attempt, exc)
                if attempt == len(attempt_delays):
                    raise PinataError(f"pinata network error after {attempt} tries: {exc}") from exc
                await asyncio.sleep(delay)
                continue

            if resp.status_code == 429:
                log.warning("pinata rate-limited on attempt %d; sleeping %ss", attempt, delay)
                if attempt == len(attempt_delays):
                    resp.raise_for_status()
                await asyncio.sleep(delay)
                continue
            if resp.status_code == 413:
                raise PinataError(
                    "file exceeds Pinata free-tier 100MB limit; "
                    "tar + compress or upgrade the plan"
                )
            if resp.status_code >= 400:
                raise PinataError(
                    f"pinata {resp.status_code}: {resp.text[:500]!r}"
                )

            body = resp.json()
            try:
                return body["data"]["cid"]
            except (KeyError, TypeError) as exc:  # pragma: no cover - defensive
                raise PinataError(
                    f"unexpected pinata response shape: {body!r}"
                ) from exc

        # Loop exited without returning (shouldn't happen, but keep the type checker happy).
        raise PinataError(f"pinata upload exhausted retries: {last_exc!r}")


async def pin_json(obj: dict[str, Any], name: str) -> str:
    """Convenience: pretty-print a dict and pin it as ``<name>.json``."""
    blob = json.dumps(obj, indent=2, sort_keys=False).encode("utf-8")
    return await pin_file(blob, f"{name}.json", name)


# ---------------------------------------------------------------------------
# Fetches (multi-gateway fallback)
# ---------------------------------------------------------------------------


def _gateways() -> list[str]:
    """Parse ``settings.ipfs_gateway_urls`` into normalized gateway prefixes."""
    gws: list[str] = []
    for raw in settings.ipfs_gateway_urls.split(","):
        s = raw.strip()
        if not s:
            continue
        if not s.endswith("/"):
            s = s + "/"
        gws.append(s)
    if not gws:
        raise RuntimeError("no IPFS gateways configured; set IPFS_GATEWAY_URLS")
    return gws


async def _try_gateway(client: httpx.AsyncClient, url: str) -> tuple[bytes | None, Exception | None]:
    """Return (bytes, None) on success, (None, exc) on retryable failure, raises on 4xx."""
    try:
        resp = await client.get(url)
    except httpx.RequestError as exc:
        return None, exc

    if resp.status_code >= 500:
        return None, httpx.HTTPStatusError(
            f"{resp.status_code} at {url}", request=resp.request, response=resp
        )
    resp.raise_for_status()  # 4xx → propagates
    return resp.content, None


async def fetch_cid(cid: str, *, gateways: Iterable[str] | None = None) -> bytes:
    """Fetch raw bytes for ``cid`` using the configured gateway list.

    Falls back to the next gateway on network error / 5xx. 4xx is propagated
    immediately because all gateways read the same DHT — a 404 is a 404
    everywhere.

    Mock CIDs (prefix ``bafkmock``) or mock-mode active → resolve from the
    local dev IPFS directory first; only fall back to real gateways if the
    blob isn't on disk (which shouldn't happen in a single-machine dev setup).
    """
    if not cid:
        raise ValueError("cid is empty")
    if cid.startswith("bafkmock") or _mock_mode():
        blob = _mock_fetch(cid)
        if blob is not None:
            return blob
        # Mock miss. Fall through to live gateways (may 404, but that's fine —
        # will surface a clear error upstream).
        log.warning("mock CID %s not found in %s; falling back to gateways", cid, settings.dev_mock_ipfs_dir)

    last_exc: Exception | None = None
    gws = list(gateways) if gateways is not None else _gateways()
    async with httpx.AsyncClient(timeout=60.0, follow_redirects=True) as client:
        for gw in gws:
            data, exc = await _try_gateway(client, f"{gw}{cid}")
            if data is not None:
                return data
            last_exc = exc
            log.warning("gateway %s failed for %s: %s", gw, cid, exc)
    raise RuntimeError(f"all IPFS gateways failed for {cid}: {last_exc}")


async def fetch_json(cid: str) -> dict[str, Any]:
    """Fetch + decode a JSON object pinned under ``cid``."""
    return json.loads((await fetch_cid(cid)).decode("utf-8"))


__all__ = [
    "PinataError",
    "fetch_cid",
    "fetch_json",
    "pin_file",
    "pin_json",
]

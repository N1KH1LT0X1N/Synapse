"""Shared dependencies used across orchestrator routes.

Minimal by design — we avoid turning the backend into a DI framework. Put
cross-route helpers here (SIWE header extraction, rate limiter). Business logic
stays in the routes themselves.
"""

from __future__ import annotations

import asyncio
import base64
import binascii
import time
from collections import defaultdict, deque
from typing import Deque, NamedTuple

from fastapi import HTTPException, Request

from ..settings import settings
from ..shared.siwe import SiweVerificationError, verify_siwe


# ---------------------------------------------------------------------------
# SIWE extractor
# ---------------------------------------------------------------------------


class SiweAuth(NamedTuple):
    """Result of parsing + verifying the canonical SIWE auth header.

    ``message`` and ``signature`` are returned alongside ``signer`` so callers
    that need to relay them downstream (e.g. ``download`` → Lit sidecar) don't
    have to re-parse the header.
    """

    signer: str
    message: str
    signature: str


def _parse_siwe_header(auth_header: str) -> tuple[str, str]:
    """Decode the canonical ``Authorization: SIWE <base64(message)>.<signature>``
    header into ``(message, signature)``.

    Per docs/SCHEMAS.md §3.2 + §3.4 (v0.5.0):
      - Single header, scheme is the literal ``SIWE`` (NOT ``Bearer``).
      - Body is ``<base64(message)>.<signature>`` — standard base64 (not url-safe);
        ``.`` is the literal separator. ``<signature>`` is a 0x-prefixed hex secp256k1.
    Raises ``HTTPException(401)`` on any parse failure so callers always see a single
    auth-failure code.
    """
    if not auth_header.startswith("SIWE "):
        raise HTTPException(
            401,
            "missing or malformed Authorization header (want 'Authorization: SIWE <base64(message)>.<signature>')",
        )
    body = auth_header[len("SIWE ") :].strip()
    # rsplit so a ``.`` inside the base64 alphabet (it can't, but defensive) doesn't
    # split the wrong way.
    if "." not in body:
        raise HTTPException(401, "SIWE auth header missing '.' separator")
    msg_b64, _, signature = body.rpartition(".")
    if not msg_b64 or not signature:
        raise HTTPException(401, "SIWE auth header has empty message or signature")
    if not signature.startswith("0x"):
        raise HTTPException(401, "SIWE signature must be 0x-prefixed hex")
    try:
        message = base64.b64decode(msg_b64, validate=True).decode("utf-8")
    except (binascii.Error, UnicodeDecodeError) as exc:
        raise HTTPException(401, f"SIWE message base64 decode failed: {exc}") from exc
    return message, signature


def require_siwe_full(request: Request) -> SiweAuth:
    """Parse + verify the SIWE header. Returns ``(signer, message, signature)``.

    Use this when you need to forward the SIWE assertion downstream (e.g. to the
    Lit sidecar's ``/decrypt``). For routes that only need the signer, use
    :func:`require_siwe`.
    """
    message, signature = _parse_siwe_header(request.headers.get("Authorization", ""))
    try:
        signer = verify_siwe(message, signature)
    except SiweVerificationError as exc:
        raise HTTPException(401, f"invalid SIWE: {exc}") from exc
    return SiweAuth(signer=signer, message=message, signature=signature)


def require_siwe(request: Request) -> str:
    """Parse + verify the canonical SIWE auth header. Returns checksummed signer.

    Transport (SCHEMAS §3.2 + §3.4 + §4 — v0.5.0):
        Authorization: SIWE <base64(message)>.<signature>

    Raises HTTP 401 on any failure.
    """
    return require_siwe_full(request).signer


# ---------------------------------------------------------------------------
# Simple in-memory rate limiter (per IP, sliding window)
# ---------------------------------------------------------------------------


class _SlidingWindow:
    """Per-key sliding-window rate limiter. Thread/async-safe with asyncio.Lock."""

    def __init__(self, per_min: int) -> None:
        self.per_min = per_min
        self._buckets: dict[str, Deque[float]] = defaultdict(deque)
        self._lock = asyncio.Lock()

    async def check(self, key: str) -> None:
        if self.per_min <= 0:
            return  # disabled
        now = time.monotonic()
        window_start = now - 60.0
        async with self._lock:
            bucket = self._buckets[key]
            while bucket and bucket[0] < window_start:
                bucket.popleft()
            if len(bucket) >= self.per_min:
                retry = int(60 - (now - bucket[0])) or 1
                raise HTTPException(
                    status_code=429,
                    detail=f"rate limit {self.per_min}/min; retry in ~{retry}s",
                    headers={"Retry-After": str(retry)},
                )
            bucket.append(now)


_infer_limiter = _SlidingWindow(settings.infer_rate_per_min)


async def rate_limit_infer(request: Request) -> None:
    """Rate limit ``/api/infer`` by client IP."""
    client_host = request.client.host if request.client else "unknown"
    await _infer_limiter.check(client_host)


__all__ = ["rate_limit_infer", "require_siwe"]

"""Shared dependencies used across orchestrator routes.

Minimal by design — we avoid turning the backend into a DI framework. Put
cross-route helpers here (SIWE header extraction, rate limiter). Business logic
stays in the routes themselves.
"""

from __future__ import annotations

import asyncio
import time
from collections import defaultdict, deque
from typing import Deque

from fastapi import HTTPException, Request

from ..settings import settings
from ..shared.siwe import SiweVerificationError, verify_siwe


# ---------------------------------------------------------------------------
# SIWE extractor
# ---------------------------------------------------------------------------


def require_siwe(request: Request) -> str:
    """Parse + verify the canonical SIWE header pair.

    Transport (SCHEMAS §3.4 + §4):
        Authorization: Bearer <EIP-4361 message>
        X-Siwe-Signature: 0x<signature>

    Returns the checksummed signer address. Raises HTTP 401 on any failure.
    """
    auth = request.headers.get("Authorization", "")
    sig = request.headers.get("X-Siwe-Signature", "")
    if not auth.startswith("Bearer ") or not sig.startswith("0x"):
        raise HTTPException(401, "missing SIWE Authorization / X-Siwe-Signature headers")
    message = auth[len("Bearer ") :].strip()
    try:
        return verify_siwe(message, sig)
    except SiweVerificationError as exc:
        raise HTTPException(401, f"invalid SIWE: {exc}") from exc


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

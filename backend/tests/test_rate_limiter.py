"""Sliding-window rate limiter tests."""

from __future__ import annotations

import pytest
from fastapi import HTTPException

from backend.orchestrator.deps import _SlidingWindow


@pytest.mark.asyncio
async def test_rate_limiter_allows_under_cap() -> None:
    lim = _SlidingWindow(per_min=5)
    for _ in range(5):
        await lim.check("ip-1")


@pytest.mark.asyncio
async def test_rate_limiter_429_over_cap() -> None:
    lim = _SlidingWindow(per_min=3)
    for _ in range(3):
        await lim.check("ip-1")
    with pytest.raises(HTTPException) as exc:
        await lim.check("ip-1")
    assert exc.value.status_code == 429
    assert "Retry-After" in exc.value.headers


@pytest.mark.asyncio
async def test_rate_limiter_isolates_keys() -> None:
    lim = _SlidingWindow(per_min=2)
    await lim.check("ip-1")
    await lim.check("ip-1")
    # Different IP still has full budget.
    await lim.check("ip-2")
    await lim.check("ip-2")


@pytest.mark.asyncio
async def test_rate_limiter_disabled_when_cap_zero() -> None:
    lim = _SlidingWindow(per_min=0)
    for _ in range(100):
        await lim.check("ip-1")  # must never raise

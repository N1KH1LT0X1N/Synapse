"""Unit tests for Pinata upload + multi-gateway fetch.

Uses ``respx`` to mock HTTP so we never hit the real internet. Live Pinata
tests live in ``test_pinata.py`` under the ``live_pinata`` marker.
"""

from __future__ import annotations

import httpx
import pytest
import respx

from backend.settings import settings
from backend.shared.ipfs import PinataError, fetch_cid, pin_file


@pytest.mark.asyncio
async def test_pin_file_happy_path(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(settings, "pinata_jwt", "fake-jwt-for-tests")
    url = settings.pinata_upload_url
    with respx.mock(assert_all_called=True) as mock:
        mock.post(url).respond(
            json={"data": {"cid": "bafy-fake-cid", "size": 5}}, status_code=200
        )
        cid = await pin_file(b"hello", "hello.txt")
    assert cid == "bafy-fake-cid"


@pytest.mark.asyncio
async def test_pin_file_retries_on_429(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(settings, "pinata_jwt", "fake-jwt-for-tests")
    # Monkeypatch asyncio.sleep so the test finishes fast.
    import asyncio

    async def _no_sleep(_: float) -> None:
        return None

    monkeypatch.setattr(asyncio, "sleep", _no_sleep)

    url = settings.pinata_upload_url
    with respx.mock(assert_all_called=True) as mock:
        route = mock.post(url)
        route.side_effect = [
            httpx.Response(429, json={}),
            httpx.Response(429, json={}),
            httpx.Response(200, json={"data": {"cid": "bafy-after-retry"}}),
        ]
        cid = await pin_file(b"x", "x.bin")
    assert cid == "bafy-after-retry"


@pytest.mark.asyncio
async def test_pin_file_raises_on_413(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(settings, "pinata_jwt", "fake-jwt-for-tests")
    with respx.mock(assert_all_called=True) as mock:
        mock.post(settings.pinata_upload_url).respond(413, json={})
        with pytest.raises(PinataError, match="100MB"):
            await pin_file(b"x", "x.bin")


@pytest.mark.asyncio
async def test_pin_file_requires_jwt(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(settings, "pinata_jwt", "")
    with pytest.raises(PinataError, match="PINATA_JWT"):
        await pin_file(b"x", "x.bin")


@pytest.mark.asyncio
async def test_fetch_cid_falls_back_to_next_gateway() -> None:
    """Primary gateway 502s; fallback returns 200 — verifies the fallback loop."""
    primary = "https://primary.invalid/ipfs/"
    secondary = "https://secondary.invalid/ipfs/"
    cid = "bafy-test"
    with respx.mock(assert_all_called=True) as mock:
        mock.get(primary + cid).respond(502, text="boom")
        mock.get(secondary + cid).respond(200, content=b"pong")
        data = await fetch_cid(cid, gateways=[primary, secondary])
    assert data == b"pong"


@pytest.mark.asyncio
async def test_fetch_cid_raises_when_all_gateways_fail() -> None:
    with respx.mock(assert_all_called=True) as mock:
        mock.get("https://a.invalid/ipfs/bafy-x").respond(502)
        mock.get("https://b.invalid/ipfs/bafy-x").respond(503)
        with pytest.raises(RuntimeError, match="all IPFS gateways failed"):
            await fetch_cid(
                "bafy-x",
                gateways=["https://a.invalid/ipfs/", "https://b.invalid/ipfs/"],
            )


@pytest.mark.asyncio
async def test_fetch_cid_propagates_4xx_immediately() -> None:
    """404 at gateway 1 should NOT try gateway 2 — same DHT, same answer."""
    with respx.mock(assert_all_called=True) as mock:
        mock.get("https://a.invalid/ipfs/bafy-404").respond(404)
        # If the second gateway were called, respx would fail the test because
        # we don't register it.
        with pytest.raises(httpx.HTTPStatusError):
            await fetch_cid(
                "bafy-404",
                gateways=["https://a.invalid/ipfs/", "https://b.invalid/ipfs/"],
            )

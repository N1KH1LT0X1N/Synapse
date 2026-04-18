"""Live Pinata round-trip — opt-in.

Set ``PINATA_JWT`` in your env and pass ``-m live_pinata`` to run. CI should
only run this on a scheduled job, not on every PR, to avoid rate-limit burn.
"""

from __future__ import annotations

import os

import pytest

from backend.shared.ipfs import fetch_cid, pin_file


pytestmark = pytest.mark.live_pinata


@pytest.mark.skipif(
    not os.getenv("PINATA_JWT"),
    reason="live test requires PINATA_JWT env var",
)
@pytest.mark.asyncio
async def test_pinata_roundtrip() -> None:
    payload = b"hello synapse " + os.urandom(8)
    cid = await pin_file(payload, "synapse-roundtrip.txt")
    # Pinata returns whatever CID scheme IPFS chose at upload time:
    # - bafy...  : CIDv1 dag-pb (multi-file / directories)
    # - bafk...  : CIDv1 raw (single-block binaries, the common hackathon case)
    # - Qm...    : CIDv0 base58 (legacy)
    assert cid.startswith(("bafy", "bafk", "bafr", "Qm")), f"unexpected CID scheme: {cid!r}"

    data = await fetch_cid(cid)
    assert data == payload

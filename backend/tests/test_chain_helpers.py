"""Low-level tests for ``backend.shared.chain`` utilities that don't touch RPC."""

from __future__ import annotations

import pytest

from backend.shared.chain import b2s32, s2b32


def test_s2b32_roundtrip_ascii() -> None:
    b = s2b32("summarization")
    assert len(b) == 32
    assert b2s32(b) == "summarization"


def test_s2b32_roundtrip_empty_string() -> None:
    b = s2b32("")
    assert b == b"\x00" * 32
    assert b2s32(b) == ""


def test_s2b32_rejects_over_32_bytes() -> None:
    with pytest.raises(ValueError, match="too long"):
        s2b32("x" * 33)


def test_b2s32_accepts_hex_string() -> None:
    b = s2b32("apache-2.0")
    hexstr = "0x" + b.hex()
    assert b2s32(hexstr) == "apache-2.0"

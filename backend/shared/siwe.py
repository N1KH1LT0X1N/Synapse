"""SIWE (EIP-4361) verification for SIWE-gated endpoints.

Canonical format: ``docs/SCHEMAS.md §4``. Domain is ``synapse.hackathon`` —
NOT ``localhost:3000`` and NOT ``window.location.host``. Domain is the Synapse
application identity; swapping it to the dev-server URL is a classic bug that
works in dev and fails at deploy time when the browser host changes.

Replay protection: a one-shot in-memory LRU of nonces. First successful verify
with a given nonce consumes it; subsequent verifies with the same nonce raise.
For multi-replica deploys, swap to Redis — the interface below is minimal on
purpose.
"""

from __future__ import annotations

import logging
import threading
from collections import OrderedDict
from datetime import datetime, timezone

from eth_utils import to_checksum_address
from siwe import SiweMessage

from ..settings import settings

log = logging.getLogger("synapse.siwe")


# ---------------------------------------------------------------------------
# Nonce LRU
# ---------------------------------------------------------------------------

_NONCE_CAP = 10_000
_NONCE_LRU: "OrderedDict[str, float]" = OrderedDict()
_NONCE_LOCK = threading.Lock()


def _remember_nonce(nonce: str) -> None:
    """Consume a SIWE nonce exactly once. Raises ``ValueError`` on replay.

    Case-sensitive comparison (SCHEMAS §4 mandates lowercase-hex nonces)."""
    now = datetime.now(timezone.utc).timestamp()
    with _NONCE_LOCK:
        if nonce in _NONCE_LRU:
            raise ValueError(f"SIWE nonce reused: {nonce}")
        _NONCE_LRU[nonce] = now
        while len(_NONCE_LRU) > _NONCE_CAP:
            _NONCE_LRU.popitem(last=False)


def _reset_nonce_cache() -> None:
    """Test hook — clears the nonce LRU. Never call from production code."""
    with _NONCE_LOCK:
        _NONCE_LRU.clear()


# ---------------------------------------------------------------------------
# Public verify API
# ---------------------------------------------------------------------------


class SiweVerificationError(ValueError):
    """Raised when any aspect of SIWE verification fails."""


def verify_siwe(message: str, signature: str) -> str:
    """Verify an EIP-4361 message + signature pair.

    Returns the checksummed signer address on success, raises
    ``SiweVerificationError`` otherwise. Enforces:

    - Domain == ``settings.siwe_domain`` (default ``synapse.hackathon``)
    - Expiration Time still in the future
    - Nonce unused in this process
    - Issued At within ``settings.siwe_max_age_seconds`` (belt-and-braces
      beyond the library's own expiration check).
    """
    if not message or not signature:
        raise SiweVerificationError("missing SIWE message or signature")
    if not signature.startswith("0x"):
        raise SiweVerificationError("signature must be 0x-prefixed hex")

    try:
        msg = SiweMessage.from_message(message)
    except Exception as exc:  # pragma: no cover - library re-raises its own types
        raise SiweVerificationError(f"malformed SIWE message: {exc}") from exc

    # siwe-py ≥4.x: verify() validates signature + time-bounds + domain + nonce.
    try:
        msg.verify(signature, domain=settings.siwe_domain, nonce=msg.nonce)
    except Exception as exc:
        raise SiweVerificationError(f"SIWE verify failed: {exc}") from exc

    # Belt-and-braces expiration check in case of lib drift.
    now = datetime.now(timezone.utc)
    if msg.expiration_time:
        exp = _coerce_dt(msg.expiration_time)
        if exp < now:
            raise SiweVerificationError("SIWE message expired")
    if msg.issued_at:
        issued = _coerce_dt(msg.issued_at)
        age = (now - issued).total_seconds()
        if age > settings.siwe_max_age_seconds:
            raise SiweVerificationError(
                f"SIWE message too old ({age:.0f}s > {settings.siwe_max_age_seconds}s)"
            )

    # One-shot nonce enforcement — raise SiweVerificationError on replay so callers
    # only ever have to catch one exception type.
    try:
        _remember_nonce(msg.nonce)
    except ValueError as exc:
        raise SiweVerificationError(str(exc)) from exc

    return to_checksum_address(msg.address)


def _coerce_dt(value: datetime | str) -> datetime:
    if isinstance(value, datetime):
        return value if value.tzinfo else value.replace(tzinfo=timezone.utc)
    # siwe-py sometimes hands back strings — normalize to aware UTC.
    s = str(value).replace("Z", "+00:00")
    dt = datetime.fromisoformat(s)
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


__all__ = ["SiweVerificationError", "verify_siwe"]

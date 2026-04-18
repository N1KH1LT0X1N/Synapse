"""End-to-end SIWE roundtrip tests.

We build a real EIP-4361 message, sign it with a deterministic local key, and
run it through :func:`verify_siwe`. This exercises:
    - domain enforcement (``settings.siwe_expected_domain``)
    - expiration check
    - nonce LRU (replay prevention)
    - signer address recovery + checksum normalization
    - fail-loud when SIWE_EXPECTED_DOMAIN is unset (v0.5.0)
"""

from __future__ import annotations

import secrets
from datetime import datetime, timedelta, timezone

import pytest
from eth_account import Account
from eth_account.messages import encode_defunct
from eth_utils import to_checksum_address

from backend.settings import settings
from backend.shared.siwe import SiweVerificationError, verify_siwe

# Tests assume SIWE_EXPECTED_DOMAIN is configured. The empty default in
# settings.py is the production-safety net; tests force a known value so the
# message we build below matches what verify() expects.
_TEST_DOMAIN = "localhost:3000"


@pytest.fixture(autouse=True)
def _siwe_domain_set(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(settings, "siwe_expected_domain", _TEST_DOMAIN)


def _siwe_message(
    address: str,
    *,
    nonce: str,
    action: str = "download model 42",
    issued_at: datetime | None = None,
    expiration_delta: timedelta = timedelta(minutes=5),
) -> str:
    issued_at = issued_at or datetime.now(timezone.utc)
    expiration = issued_at + expiration_delta
    # siwe-py is strict about the exact field order + blank line placement.
    # URI scheme must match the domain's scheme (http for localhost in dev).
    return (
        f"{settings.siwe_expected_domain} wants you to sign in with your Ethereum account:\n"
        f"{address}\n"
        "\n"
        f"Authorize Synapse action: {action}\n"
        "\n"
        f"URI: http://{settings.siwe_expected_domain}\n"
        "Version: 1\n"
        f"Chain ID: {settings.chain_id}\n"
        f"Nonce: {nonce}\n"
        f"Issued At: {issued_at.strftime('%Y-%m-%dT%H:%M:%S.000Z')}\n"
        f"Expiration Time: {expiration.strftime('%Y-%m-%dT%H:%M:%S.000Z')}"
    )


def _sign(message: str, privkey: bytes) -> tuple[str, str]:
    acct = Account.from_key(privkey)
    signed = acct.sign_message(encode_defunct(text=message))
    return acct.address, "0x" + signed.signature.hex().lstrip("0x")


def _fresh_nonce() -> str:
    return secrets.token_hex(8).lower()


def test_verify_siwe_happy_path() -> None:
    privkey = b"\x11" * 32
    nonce = _fresh_nonce()
    expected_addr = Account.from_key(privkey).address
    message = _siwe_message(expected_addr, nonce=nonce)
    _, sig = _sign(message, privkey)

    recovered = verify_siwe(message, sig)
    assert recovered == to_checksum_address(expected_addr)


def test_verify_siwe_rejects_replay() -> None:
    privkey = b"\x22" * 32
    nonce = _fresh_nonce()
    addr = Account.from_key(privkey).address
    message = _siwe_message(addr, nonce=nonce)
    _, sig = _sign(message, privkey)

    verify_siwe(message, sig)
    with pytest.raises(SiweVerificationError, match="nonce"):
        verify_siwe(message, sig)


def test_verify_siwe_rejects_wrong_domain() -> None:
    privkey = b"\x33" * 32
    addr = Account.from_key(privkey).address
    nonce = _fresh_nonce()
    # Substitute a bogus domain in the message body.
    message = _siwe_message(addr, nonce=nonce).replace(
        settings.siwe_expected_domain, "evil.example"
    )
    # Re-sign the tampered message (attacker controls the key).
    _, sig = _sign(message, privkey)

    with pytest.raises(SiweVerificationError):
        verify_siwe(message, sig)


def test_verify_siwe_fails_loud_when_expected_domain_unset(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """v0.5.0: missing SIWE_EXPECTED_DOMAIN must raise rather than silently pass.

    The fail-loud check is the FIRST validation in `verify_siwe`, so any
    well-formed-looking message + signature pair is enough to trigger it.
    """
    monkeypatch.setattr(settings, "siwe_expected_domain", "")
    with pytest.raises(SiweVerificationError, match="SIWE_EXPECTED_DOMAIN"):
        verify_siwe("placeholder message", "0x" + "00" * 65)


def test_verify_siwe_rejects_expired_message() -> None:
    privkey = b"\x44" * 32
    addr = Account.from_key(privkey).address
    nonce = _fresh_nonce()
    # Issued an hour in the past with 5min expiry → expired.
    old = datetime.now(timezone.utc) - timedelta(hours=1)
    message = _siwe_message(addr, nonce=nonce, issued_at=old)
    _, sig = _sign(message, privkey)

    with pytest.raises(SiweVerificationError):
        verify_siwe(message, sig)


def test_verify_siwe_rejects_tampered_signature() -> None:
    privkey = b"\x55" * 32
    addr = Account.from_key(privkey).address
    message = _siwe_message(addr, nonce=_fresh_nonce())
    _, sig = _sign(message, privkey)
    # Flip a byte near the middle of `r` so signature recovery produces either an
    # invalid point or a different address — either path must raise.
    idx = 2 + 20  # skip "0x" + 10 bytes into r
    flipped = hex((int(sig[idx:idx + 2], 16) ^ 0xFF))[2:].rjust(2, "0")
    bad_sig = sig[:idx] + flipped + sig[idx + 2:]

    with pytest.raises(SiweVerificationError):
        verify_siwe(message, bad_sig)


def test_verify_siwe_requires_0x_signature() -> None:
    with pytest.raises(SiweVerificationError):
        verify_siwe("msg", "not-hex")

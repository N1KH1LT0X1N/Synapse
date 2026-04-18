"""web3.py bindings — contract handles + node EOA + startup verification.

The ABI files in ``backend/abis/*.json`` are placeholders shipped for local
imports; production ABIs are written there by ``scripts/sync-env.ts`` after
every Hardhat deploy. The files we ship define at least every function this
backend invokes so the chain wrapper compiles before Person A's deploy.

NOTE: Sepolia has been Proof-of-Stake since 2023 — ``ExtraDataToPOAMiddleware``
(formerly ``geth_poa_middleware``) is NOT required here. Do not inject it. It
is only needed for Geth dev / PoA chains (Polygon, BSC).
"""

from __future__ import annotations

import binascii
import json
import logging
from functools import cache
from pathlib import Path
from typing import Any

from eth_account import Account
from eth_account.signers.local import LocalAccount
from web3 import Web3
from web3.contract import Contract

from ..settings import settings

log = logging.getLogger("synapse.chain")

_ABI_DIR = Path(__file__).resolve().parents[1] / "abis"


def _web3() -> Web3:
    """Build the HTTP provider. Lazy so tests that don't hit chain don't blow up."""
    rpc = settings.alchemy_sepolia_rpc
    if not rpc:
        # Allow import-time without an RPC; any call that actually needs chain
        # will raise when it tries to use ``w3``.
        log.warning("ALCHEMY_SEPOLIA_RPC is empty — chain calls will fail until set")
        return Web3(Web3.HTTPProvider("http://invalid.local"))
    return Web3(Web3.HTTPProvider(rpc, request_kwargs={"timeout": 30}))


w3: Web3 = _web3()


@cache
def _abi(name: str) -> list[dict[str, Any]]:
    """Load a single ABI by filename stem (e.g. ``"ModelNFT"``).

    ABIs live in ``backend/abis/`` — either Hardhat-style ``{..., "abi": [...]}``
    files or bare ABI arrays. Both shapes are supported."""
    path = _ABI_DIR / f"{name}.json"
    if not path.exists():
        raise FileNotFoundError(
            f"ABI not found: {path}. "
            "Run `yarn sync-env` to copy Hardhat artifacts into backend/abis/."
        )
    data = json.loads(path.read_text(encoding="utf-8"))
    if isinstance(data, dict) and "abi" in data:
        return data["abi"]
    if isinstance(data, list):
        return data
    raise ValueError(f"{path} has unknown ABI shape: {type(data).__name__}")


def _contract(address: str, abi_name: str) -> Contract:
    """Build a web3.py Contract handle — tolerates empty address for import-time tests."""
    checksum = Web3.to_checksum_address(address) if address else "0x" + "0" * 40
    return w3.eth.contract(address=checksum, abi=_abi(abi_name))


# Public contract handles (importable anywhere).
modelnft: Contract = _contract(settings.model_nft_address, "ModelNFT")
marketplace: Contract = _contract(settings.marketplace_address, "Marketplace")
user_wallet: Contract = _contract(settings.user_wallet_address, "UserWallet")
compute_registry: Contract = _contract(settings.compute_registry_address, "ComputeRegistry")
reputation: Contract = _contract(settings.reputation_address, "Reputation")
badge_sbt: Contract = _contract(settings.badge_sbt_address, "BadgeSBT")

# Node EOA — only populated when ROLE=node. Loaded lazily so import doesn't fail for
# the orchestrator or for tests that set no private key.
NODE_ACCOUNT: LocalAccount | None = None
_pk_raw = (settings.node_private_key or "").strip()
# Reject obvious placeholders from .env.example so a node boot surfaces a helpful
# error at startup instead of a confusing `non-hexadecimal number` from eth-account.
_PLACEHOLDER_TOKENS = ("REPLACE_ME", "REPLACE-ME", "PASTE", "YOUR_")
if settings.role == "node" and _pk_raw:
    if any(tok in _pk_raw.upper() for tok in _PLACEHOLDER_TOKENS):
        log.warning(
            "NODE_PRIVATE_KEY looks like a placeholder (%r); treating as unset. "
            "Set a real 0x-prefixed 32-byte hex key before registering the node.",
            _pk_raw,
        )
    else:
        try:
            NODE_ACCOUNT = Account.from_key(_pk_raw)
        except (ValueError, binascii.Error) as exc:
            log.error(
                "NODE_PRIVATE_KEY is not a valid hex key (%s). Node will start but "
                "every /node/execute call will 500 until you fix it.",
                exc,
            )


def bootstrap_chain() -> None:
    """Validate RPC connectivity + that every referenced contract has bytecode.

    Called from ``main.py`` lifespan. Fails fast so the operator sees
    misconfiguration at boot rather than at first request.
    """
    if not settings.alchemy_sepolia_rpc:
        raise RuntimeError(
            "ALCHEMY_SEPOLIA_RPC is empty; cannot bootstrap chain. "
            "Set it in backend/.env (or backend/.env.nodeN) before launching."
        )

    try:
        chain_id = w3.eth.chain_id
        latest = w3.eth.block_number
    except Exception as exc:  # pragma: no cover - exercised in live deploys
        raise RuntimeError(f"failed to reach RPC {settings.alchemy_sepolia_rpc!r}: {exc}") from exc

    if chain_id != settings.chain_id:
        raise RuntimeError(
            f"RPC chain_id={chain_id} != settings.chain_id={settings.chain_id}; "
            "you are pointed at the wrong network"
        )
    log.info("chain connected: chainId=%s block=%s", chain_id, latest)

    contracts = [
        ("ModelNFT", modelnft),
        ("Marketplace", marketplace),
        ("UserWallet", user_wallet),
        ("ComputeRegistry", compute_registry),
        ("Reputation", reputation),
        ("BadgeSBT", badge_sbt),
    ]
    for name, c in contracts:
        addr = c.address
        if int(addr, 16) == 0:
            raise RuntimeError(
                f"{name} address is 0x0 — run `yarn sync-env` after Hardhat deploy"
            )
        code = w3.eth.get_code(addr)
        if not code or code == b"\x00":
            raise RuntimeError(f"{name} at {addr} has no bytecode (not deployed?)")
    log.info("chain bootstrap ok: %d contracts verified", len(contracts))

    if settings.role == "node":
        if NODE_ACCOUNT is None:
            raise RuntimeError("ROLE=node but NODE_PRIVATE_KEY is not set")
        bal = w3.eth.get_balance(NODE_ACCOUNT.address)
        log.info("node EOA %s balance=%s wei", NODE_ACCOUNT.address, bal)


# ---------------------------------------------------------------------------
# bytes32 helpers (canonical per SCHEMAS §5)
# ---------------------------------------------------------------------------


def s2b32(s: str) -> bytes:
    """``str`` → 32-byte right-padded UTF-8 bytes. Short enums only (<= 32 bytes)."""
    data = s.encode("utf-8")
    if len(data) > 32:
        raise ValueError(f"string too long for bytes32: {s!r}")
    return data.ljust(32, b"\x00")


def b2s32(b: bytes | str) -> str:
    """Inverse of :func:`s2b32`. Accepts raw bytes or a 0x-prefixed hex string."""
    if isinstance(b, str):
        b = Web3.to_bytes(hexstr=b)
    return b.rstrip(b"\x00").decode("utf-8")


__all__ = [
    "NODE_ACCOUNT",
    "badge_sbt",
    "b2s32",
    "bootstrap_chain",
    "compute_registry",
    "marketplace",
    "modelnft",
    "reputation",
    "s2b32",
    "user_wallet",
    "w3",
]

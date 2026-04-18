"""HTTP client for the Node.js Lit sidecar (owned by Person C, `services/lit-agent/`).

The sidecar exposes two endpoints:

- ``POST /encrypt``  → encrypts a blob with a per-tokenId ACL.
- ``POST /decrypt``  → decrypts on behalf of a SIWE-authenticated user OR an
  active compute node (ACL's ``or`` branch).

Kill-switch (``LIT_KILL_SWITCH=1``): when set, both sidecar and backend skip the
Lit round-trip. Weights are pinned/consumed in plaintext and ``encrypted=false``
is injected into the metadata. See ``docs/SCHEMAS.md §12``.
"""

from __future__ import annotations

import base64
import logging
from typing import Any

import httpx

from ..settings import settings

log = logging.getLogger("synapse.lit")


class LitSidecarError(RuntimeError):
    """Raised when the Lit sidecar returns a non-2xx or is unreachable."""


async def encrypt_for_token(
    data: bytes,
    *,
    marketplace_address: str,
    modelnft_address: str,
    token_id: int,
) -> dict[str, Any]:
    """Encrypt ``data`` with a PER-TOKEN ACL.

    The ACL is ``Marketplace.hasAccess(tokenId, :user) OR ComputeRegistry.isActiveNode(:user)``
    (SCHEMAS §7). ``token_id`` MUST be the id that ``ModelNFT.mintModel(...)``
    will produce (``totalSupply() + 1`` in our contract). If the mint loses the
    race, the frontend re-uploads with a fresh prediction.

    Returns ``{ciphertext: str, dataToEncryptHash: str, evmContractConditions: list}``.
    ``ciphertext`` is a base64-encoded string — the backend pins it as UTF-8 bytes,
    and the sidecar reverses the encoding on ``/decrypt``. The ACL key is
    ``evmContractConditions`` (Lit v7 custom-contract-call shape, see
    docs/SCHEMAS.md §7 + docs/03_INFRA.md §6.2) — NOT ``accessControlConditions``
    (which is reserved for Lit's ``standardContractType`` ERC-20/ERC-721 checks).
    """
    payload = {
        "dataB64": base64.b64encode(data).decode("ascii"),
        "marketplaceAddress": marketplace_address,
        "modelNFTAddress": modelnft_address,
        "computeRegistryAddress": settings.compute_registry_address,
        "tokenId": str(token_id),       # stringified; Lit node ABI param is uint256
    }
    async with httpx.AsyncClient(timeout=120.0) as client:
        try:
            resp = await client.post(f"{settings.lit_sidecar}/encrypt", json=payload)
        except httpx.RequestError as exc:
            raise LitSidecarError(
                f"lit sidecar unreachable at {settings.lit_sidecar}/encrypt: {exc}"
            ) from exc
    if resp.status_code != 200:
        raise LitSidecarError(f"lit /encrypt {resp.status_code}: {resp.text[:500]}")
    return resp.json()


async def decrypt(
    ciphertext_bytes: bytes,
    data_hash: str,
    evm_contract_conditions: list[dict[str, Any]],
    *,
    user_address: str,
    user_signature: str,
    user_message: str,
) -> bytes:
    """Decrypt on behalf of ``user_address``.

    ``user_signature`` + ``user_message`` together form a valid SIWE assertion
    which the sidecar presents to the Lit network as ``authSig``. Pass empty
    strings for all three user fields to authenticate as a compute node
    (sidecar falls back to LIT_OPERATOR_PRIVATE_KEY signing — see
    ``03_INFRA.md §6`` and ``services/lit-agent/src/server.ts``).

    ``evm_contract_conditions`` is the Lit v7 ACL list as pinned to IPFS at
    upload time (the array — not wrapped in a key). The sidecar reads it under
    the wire-key ``evmContractConditions``.
    """
    payload = {
        "ciphertextB64": base64.b64encode(ciphertext_bytes).decode("ascii"),
        "dataToEncryptHash": data_hash,
        "evmContractConditions": evm_contract_conditions,
        "userAddress": user_address,
        "userSignature": user_signature,
        "userMessage": user_message,
    }
    async with httpx.AsyncClient(timeout=120.0) as client:
        try:
            resp = await client.post(f"{settings.lit_sidecar}/decrypt", json=payload)
        except httpx.RequestError as exc:
            raise LitSidecarError(
                f"lit sidecar unreachable at {settings.lit_sidecar}/decrypt: {exc}"
            ) from exc
    if resp.status_code != 200:
        raise LitSidecarError(f"lit /decrypt {resp.status_code}: {resp.text[:500]}")
    body = resp.json()
    try:
        return base64.b64decode(body["plaintextB64"])
    except (KeyError, ValueError) as exc:
        raise LitSidecarError(f"lit /decrypt malformed body: {body!r}") from exc


__all__ = ["LitSidecarError", "decrypt", "encrypt_for_token"]

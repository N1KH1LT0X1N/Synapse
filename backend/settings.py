"""Pydantic-settings object — single source of truth for env-var-driven config.

Reads ``.env`` (orchestrator) or the file passed via ``uvicorn --env-file`` (nodes).
Env var names are case-insensitive. Every field that can break the demo when unset
is marked required (no default); sane defaults elsewhere.

Key invariants:
- ``role`` is one of ``"orchestrator" | "node"``; ``main.py`` routes the app accordingly.
- Node-only fields (``node_private_key``, ``node_endpoint``) may be ``None`` for the
  orchestrator but are asserted in ``shared/chain.py`` when ``role == "node"``.
- ``ipfs_gateway_urls`` is a CSV — the first entry is primary, the rest are
  fallbacks tried on 5xx / timeout (see ``shared/ipfs.py``).
"""

from __future__ import annotations

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Env-backed configuration. See ``docs/SCHEMAS.md §10`` for the env matrix."""

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",  # allow unknown vars in .env (e.g. deployer key for other tools)
        # pydantic v2 treats "model_*" as a reserved namespace. Our on-chain fields
        # (``model_nft_address``) are unrelated to ML — silence the spurious warning.
        protected_namespaces=("settings_",),
    )

    # --- common ---
    role: str = Field(default="orchestrator", description='"orchestrator" | "node"')
    port: int = 8000
    frontend_url: str = "http://localhost:3000"
    # Optional: advertised via /health.version. Bumped when SCHEMA_VERSION changes.
    version: str = "0.5.0"

    # --- chain ---
    alchemy_sepolia_rpc: str = ""
    chain_id: int = 11155111
    model_nft_address: str = ""
    marketplace_address: str = ""
    user_wallet_address: str = ""
    compute_registry_address: str = ""
    reputation_address: str = ""
    badge_sbt_address: str = ""
    # Earliest deployment block across our contracts. Used as `fromBlock` for
    # `eth_getLogs` in the model timeline endpoint — narrows the RPC scan so
    # the provider doesn't reject wide-range queries. Mirrors
    # `packages/ponder/.env::PONDER_START_BLOCK`. Default matches our current
    # Sepolia deploy; override in backend/.env if you redeploy.
    contracts_deploy_block: int = 10686153
    # Wide-range `eth_getLogs` RPC. Alchemy's free tier caps `eth_getLogs` at
    # 10 blocks, which is useless for the model timeline. publicnode.com
    # (ConsenSys) and drpc.org accept queries from the contracts' deploy
    # block to `latest` in a single request. We use a separate HTTP endpoint
    # here so Alchemy stays in charge of writes / non-logs reads where its
    # reliability matters more than range.
    events_rpc_url: str = "https://ethereum-sepolia-rpc.publicnode.com"

    # --- ipfs ---
    pinata_jwt: str = ""
    # Comma-separated fallback gateway list (SCHEMAS.md §10 `IPFS_GATEWAY_URLS`).
    # First entry is primary; subsequent are tried on 5xx / timeout.
    # Note: `cloudflare-ipfs.com` was sunset in 2024 and is intentionally NOT listed.
    # `dweb.link` is operated by Protocol Labs and mirrors `ipfs.io`. If you have a
    # dedicated Pinata gateway, prepend it in your .env for faster + more reliable reads.
    ipfs_gateway_urls: str = (
        "https://gateway.pinata.cloud/ipfs/,"
        "https://dweb.link/ipfs/,"
        "https://ipfs.io/ipfs/"
    )
    # Pinata v3 upload endpoint. Overridable only for unit tests (respx mocks).
    pinata_upload_url: str = "https://uploads.pinata.cloud/v3/files"

    # Dev convenience: when true OR when PINATA_JWT is the placeholder
    # ``REPLACE_ME``, pin_file / pin_json / fetch_cid bypass Pinata entirely and
    # stash content under ``<dev_mock_ipfs_dir>/<bafk-like-cid>``. Lets you seed
    # models + mint end-to-end without a Pinata account.
    dev_mock_ipfs: bool = False
    dev_mock_ipfs_dir: str = "./.ipfs-mock"

    # --- lit sidecar ---
    lit_sidecar: str = "http://localhost:7777"
    # Mirrors services/lit-agent/.env LIT_KILL_SWITCH. When truthy, backend treats
    # every model as plaintext and skips the encrypt/decrypt round-trip entirely.
    lit_kill_switch: bool = False

    # --- node-only (optional for orchestrator) ---
    node_private_key: str | None = None
    node_endpoint: str | None = None
    node_tasks: str = (
        "text-classification,summarization,text-generation,question-answering"
    )
    # Kill-switch: when true, the node returns 503 for /node/execute (SCHEMAS.md §12).
    node_kill_switch: bool = False

    # --- HF cache ---
    # OS-agnostic default. Linux CI: /tmp works. Windows dev: use TEMP.
    hf_hub_cache: str = "./.hf-cache"

    # --- auth ---
    # SIWE domain MUST equal the frontend's `window.location.host` at signing time
    # (e.g. "localhost:3000" in dev, "synapse.vercel.app" in demo). No default — if
    # this isn't set the backend should refuse to verify, not silently use a stale
    # placeholder that will mismatch every signed message. See docs/SCHEMAS.md §4 + §10.
    siwe_expected_domain: str = ""
    # Max SIWE message age before we refuse it even if the library would accept.
    # Libraries enforce Expiration Time; this is a belt-and-braces cap.
    siwe_max_age_seconds: int = 300

    # --- rate limits ---
    # Simple token-bucket on /api/infer; prevents a judge hammering the demo.
    infer_rate_per_min: int = 30


settings = Settings()


__all__ = ["Settings", "settings"]

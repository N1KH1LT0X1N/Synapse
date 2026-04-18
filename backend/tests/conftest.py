"""Pytest fixtures shared across backend tests.

We intentionally set *every* required environment variable to a harmless
placeholder BEFORE ``backend.settings`` is first imported, so a developer can
``pytest`` a clean checkout without a populated ``.env`` and the non-chain
tests still pass.

Live tests are gated on explicit env presence (e.g. ``PINATA_JWT``) and marked
so CI can deselect them with ``-m "not live_pinata"``.
"""

from __future__ import annotations

import os
import sys
from pathlib import Path

# ---------------------------------------------------------------------------
# Ensure `import backend.xxx` works when running `pytest` from anywhere.
# pyproject.toml already adds the repo root to pythonpath; this is a belt.
# ---------------------------------------------------------------------------
_REPO_ROOT = Path(__file__).resolve().parents[2]
if str(_REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(_REPO_ROOT))

# ---------------------------------------------------------------------------
# Placeholder env so pydantic-settings doesn't complain during import.
# (No real RPC or JWT involved.)
# ---------------------------------------------------------------------------
os.environ.setdefault("ROLE", "orchestrator")
os.environ.setdefault("ALCHEMY_SEPOLIA_RPC", "")
os.environ.setdefault("PINATA_JWT", "")
os.environ.setdefault("MODEL_NFT_ADDRESS", "0x" + "1" * 40)
os.environ.setdefault("MARKETPLACE_ADDRESS", "0x" + "2" * 40)
os.environ.setdefault("USER_WALLET_ADDRESS", "0x" + "3" * 40)
os.environ.setdefault("COMPUTE_REGISTRY_ADDRESS", "0x" + "4" * 40)
os.environ.setdefault("REPUTATION_ADDRESS", "0x" + "5" * 40)
os.environ.setdefault("BADGE_SBT_ADDRESS", "0x" + "6" * 40)
os.environ.setdefault("HF_HUB_CACHE", str(_REPO_ROOT / ".hf-cache-test"))

import pytest


@pytest.fixture(autouse=True)
def _reset_siwe_nonce_cache():
    """Reset the SIWE nonce LRU between tests so replay tests are deterministic."""
    try:
        from backend.shared.siwe import _reset_nonce_cache
    except Exception:
        return
    _reset_nonce_cache()
    yield
    _reset_nonce_cache()

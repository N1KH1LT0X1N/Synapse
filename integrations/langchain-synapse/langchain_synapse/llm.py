"""SynapseLLM — a LangChain ``LLM`` that routes prompts through the Synapse
orchestrator's ``POST /api/infer`` endpoint.

Kept intentionally tiny: one HTTP call, no streaming, no retries. If you need
fancier behaviour, wrap this with LangChain's stock ``Runnable`` helpers.
"""

from __future__ import annotations

import os
import secrets
from typing import Any, Mapping

import requests
from langchain_core.callbacks import CallbackManagerForLLMRun
from langchain_core.language_models.llms import LLM
from pydantic import Field


DEFAULT_BASE_URL = os.environ.get("SYNAPSE_API_URL", "http://localhost:8000")


def _random_bytes32() -> str:
    """Generate a demo-only sessionId. Real sessions come from on-chain ``openSession``."""
    return "0x" + secrets.token_hex(32)


class SynapseLLM(LLM):
    """LangChain LLM backed by a Synapse orchestrator.

    Parameters
    ----------
    token_id:
        ERC-721 model token id on the Synapse Marketplace (stringified uint256).
    user:
        EVM address (``0x...``) of the caller. Must own a funded session for
        ``token_id`` unless you are running the orchestrator in demo/mock mode.
    session_id:
        ``bytes32`` session id from ``Marketplace.openSession``. For demos, pass
        ``None`` and a random one will be generated (the orchestrator will reject
        it unless it's in mock mode — this is fine for smoke tests).
    base_url:
        Orchestrator base URL. Defaults to ``$SYNAPSE_API_URL`` or localhost:8000.
    max_tokens / parameters:
        Forwarded verbatim to ``/api/infer``.
    """

    token_id: str
    user: str
    session_id: str | None = None
    base_url: str = Field(default_factory=lambda: DEFAULT_BASE_URL)
    max_tokens: int = 128
    parameters: dict[str, Any] | None = None
    timeout: float = 120.0

    @property
    def _llm_type(self) -> str:
        return "synapse"

    @property
    def _identifying_params(self) -> Mapping[str, Any]:
        return {
            "token_id": self.token_id,
            "base_url": self.base_url,
            "max_tokens": self.max_tokens,
        }

    def _call(
        self,
        prompt: str,
        stop: list[str] | None = None,
        run_manager: CallbackManagerForLLMRun | None = None,
        **kwargs: Any,
    ) -> str:
        body = {
            "tokenId": str(self.token_id),
            "prompt": prompt,
            "maxTokens": int(kwargs.get("max_tokens", self.max_tokens)),
            "sessionId": self.session_id or _random_bytes32(),
            "user": self.user,
            "parameters": kwargs.get("parameters", self.parameters),
        }
        url = f"{self.base_url.rstrip('/')}/api/infer"
        resp = requests.post(url, json=body, timeout=self.timeout)
        if resp.status_code >= 400:
            raise RuntimeError(
                f"Synapse /api/infer failed ({resp.status_code}): {resp.text[:400]}"
            )
        data = resp.json()
        text = data.get("outputStr", "")
        if stop:
            for s in stop:
                i = text.find(s)
                if i != -1:
                    text = text[:i]
                    break
        return text


__all__ = ["SynapseLLM"]

"""Pydantic request/response models — the wire contract between backend and frontend.

Canonical source: ``docs/SCHEMAS.md §3`` (payloads) + ``docs/02_BACKEND.md §8``.

All uint256 fields are STRINGIFIED on the wire (JSON cannot serialize
arbitrary-precision ints without loss). ``tokenId`` and ``predictedTokenId`` are
stringified here to match ``docs/SCHEMAS.md §3`` and the BigInt serialization
rule in ``SCHEMAS.md §11``.

Regex patterns are tight so FastAPI returns 422 on malformed wallet / session /
token inputs instead of surfacing cryptic errors later in the pipeline.
"""

from __future__ import annotations

from typing import Any

from pydantic import BaseModel, ConfigDict, Field

# ---------------------------------------------------------------------------
# Regex library (keep in sync with SCHEMAS.md)
# ---------------------------------------------------------------------------
UINT256_RE = r"^[0-9]+$"
ADDRESS_RE = r"^0x[0-9a-fA-F]{40}$"
BYTES32_RE = r"^0x[0-9a-fA-F]{64}$"
CID_RE = r"^[A-Za-z0-9]+$"  # loose but prevents scheme prefixes like `ipfs://`
PIPELINE_RE = (
    r"^(text-classification|summarization|text-generation|"
    r"question-answering|translation|feature-extraction|"
    r"token-classification|text2text-generation|fill-mask)$"
)

# ---------------------------------------------------------------------------
# Orchestrator responses
# ---------------------------------------------------------------------------


class UploadResponse(BaseModel):
    """Shape of ``POST /api/models/upload`` response (SCHEMAS §3.1)."""

    modelCID: str
    metadataCID: str
    predictedTokenId: str                          # stringified uint256; mint MUST land on this id
    encrypted: bool
    litDataHash: str | None = None                 # 0x-prefixed; present iff encrypted
    litAccessControlConditionsCid: str | None = None  # plain CID (no ipfs:// prefix)


class VersionResponse(BaseModel):
    """Shape of ``POST /api/models/{tokenId}/version`` response (SCHEMAS §3.2)."""

    modelCID: str
    metadataCID: str
    tokenId: str                                   # echoed for confirmation
    versionIndexHint: int                          # server-side guess; on-chain is authoritative
    encrypted: bool
    litDataHash: str | None = None


class InferenceRequest(BaseModel):
    """Body of ``POST /api/infer`` (SCHEMAS §3.3)."""

    tokenId: str = Field(..., pattern=UINT256_RE)
    prompt: str
    maxTokens: int = Field(..., ge=1, le=4096)
    sessionId: str = Field(..., pattern=BYTES32_RE)
    user: str = Field(..., pattern=ADDRESS_RE)
    parameters: dict[str, Any] | None = None       # pipeline-specific kwargs (temperature, top_p, ...)


class InferenceResponse(BaseModel):
    """Shape of ``POST /api/infer`` response (SCHEMAS §3.3).

    ``result`` preserves the full pipeline response for rich UI display
    (confidence scores, multiple hypotheses). ``outputStr`` is the canonical
    string used for token counting and ``resultHash``. Frontend verifies
    ``extract_client_side(pipelineTag, result) === outputStr`` as a tamper check.
    """

    # Allow arbitrary JSON-serializable content without pydantic complaining.
    model_config = ConfigDict(arbitrary_types_allowed=True)

    result: Any                                    # full pipeline output (task-shaped)
    outputStr: str                                 # canonical text (== extract_output_text(tag, result))
    inputTokens: int
    outputTokens: int
    latencyMs: int
    settlementTxHash: str                          # 0x-prefixed
    resultHash: str                                # 0x-prefixed keccak256(prompt || outputStr || metadataCID)
    nodeAddress: str                               # 0x-prefixed; which node served this
    verified: None = None                          # reserved for ORA OAO stretch; always null for hackathon


# ---------------------------------------------------------------------------
# Node endpoints
# ---------------------------------------------------------------------------


class ExecuteRequest(BaseModel):
    """Body of internal ``POST /node/execute`` — orchestrator → node."""

    sessionId: str = Field(..., pattern=BYTES32_RE)
    tokenId: str = Field(..., pattern=UINT256_RE)
    prompt: str
    maxTokens: int = Field(..., ge=1, le=4096)
    metadataCID: str
    pipelineTag: str = Field(..., pattern=PIPELINE_RE)
    parameters: dict[str, Any] | None = None       # forwarded from orchestrator


class ExecuteResponse(InferenceResponse):
    """Same shape as ``InferenceResponse`` — declared separately for FastAPI docs clarity."""


# ---------------------------------------------------------------------------
# Health
# ---------------------------------------------------------------------------


class HealthResponse(BaseModel):
    status: str
    role: str
    port: int
    version: str


class ApiHealthResponse(BaseModel):
    """Shape of ``GET /api/health`` (SCHEMAS §5.4 one-liner)."""

    status: str
    version: str


class NodeInfoResponse(BaseModel):
    address: str
    endpoint: str | None
    tasks: list[str]
    loadedModels: list[str]


__all__ = [
    "ApiHealthResponse",
    "ExecuteRequest",
    "ExecuteResponse",
    "HealthResponse",
    "InferenceRequest",
    "InferenceResponse",
    "NodeInfoResponse",
    "UploadResponse",
    "VersionResponse",
    # Regex (exported for tests)
    "ADDRESS_RE",
    "BYTES32_RE",
    "PIPELINE_RE",
    "UINT256_RE",
]

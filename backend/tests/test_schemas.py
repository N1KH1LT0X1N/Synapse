"""Schema-level regression tests.

These guard against the canonical field-name drift that would desync backend
from frontend/indexer. Every failure here means someone needs to re-read
``docs/SCHEMAS.md`` before merging.
"""

from __future__ import annotations

import json

import pytest
from pydantic import ValidationError

from backend.shared.schemas import (
    ExecuteRequest,
    InferenceRequest,
    InferenceResponse,
    UploadResponse,
    VersionResponse,
)

VALID_ADDR = "0x" + "a" * 40
VALID_BYTES32 = "0x" + "b" * 64


def test_upload_response_canonical_field_names() -> None:
    """UploadResponse MUST expose exactly these keys — SCHEMAS §3.1."""
    resp = UploadResponse(
        modelCID="bafy-weights",
        metadataCID="bafy-meta",
        predictedTokenId="42",
        encrypted=True,
        litDataHash="0xdead",
        litAccessControlConditionsCid="bafy-acl",
    )
    # Serialized JSON must preserve the canonical keys byte-for-byte.
    assert set(resp.model_dump().keys()) == {
        "modelCID",
        "metadataCID",
        "predictedTokenId",
        "encrypted",
        "litDataHash",
        "litAccessControlConditionsCid",
    }
    # `predictedTokenId` is STRINGIFIED — no BigInts on the wire.
    assert isinstance(resp.predictedTokenId, str)


def test_version_response_tokenid_stringified() -> None:
    v = VersionResponse(
        modelCID="bafy", metadataCID="bafy-meta", tokenId="42",
        versionIndexHint=0, encrypted=False, litDataHash=None,
    )
    assert isinstance(v.tokenId, str)
    assert json.loads(v.model_dump_json())["tokenId"] == "42"


def test_inference_request_rejects_non_hex_session() -> None:
    with pytest.raises(ValidationError):
        InferenceRequest(
            tokenId="1",
            prompt="hi",
            maxTokens=10,
            sessionId="notahex",
            user=VALID_ADDR,
        )


def test_inference_request_rejects_negative_max_tokens() -> None:
    with pytest.raises(ValidationError):
        InferenceRequest(
            tokenId="1", prompt="hi", maxTokens=0,
            sessionId=VALID_BYTES32, user=VALID_ADDR,
        )


def test_inference_request_accepts_parameters() -> None:
    req = InferenceRequest(
        tokenId="1", prompt="hi", maxTokens=64,
        sessionId=VALID_BYTES32, user=VALID_ADDR,
        parameters={"temperature": 0.7, "top_p": 0.9},
    )
    assert req.parameters == {"temperature": 0.7, "top_p": 0.9}


def test_inference_response_verified_must_be_null() -> None:
    """`verified` is reserved for ORA OAO stretch; hackathon always emits null."""
    r = InferenceResponse(
        result="ok",
        outputStr="ok",
        inputTokens=1,
        outputTokens=1,
        latencyMs=10,
        settlementTxHash="0xdeadbeef",
        resultHash="0xcafe",
        nodeAddress=VALID_ADDR,
    )
    assert r.verified is None
    # Also: serializes to literal null.
    assert json.loads(r.model_dump_json())["verified"] is None


def test_execute_request_enforces_pipeline_enum() -> None:
    with pytest.raises(ValidationError):
        ExecuteRequest(
            sessionId=VALID_BYTES32, tokenId="1", prompt="hi", maxTokens=10,
            metadataCID="bafy", pipelineTag="not-a-real-task",
        )

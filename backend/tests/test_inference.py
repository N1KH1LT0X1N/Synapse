"""Live HuggingFace smoke test + dispatcher unit tests.

The live test is gated on the ``live_hf`` marker — it downloads DistilBERT
SST-2 on first run (~270MB) and takes a minute. CI should run it occasionally
on a warm cache machine; local dev skips it by default with
``pytest -m "not live_hf"``.
"""

from __future__ import annotations

import os
from pathlib import Path

import pytest

from backend.node.inference import (
    _reset_pipeline_cache,
    extract_output_text,
    load_pipeline_from_metadata,
)
from backend.node.tokens import count_tokens


def _distilbert_meta() -> dict:
    return {
        "name": "distilbert-sst2",
        "version": "1.0.0",
        "pipeline_tag": "text-classification",
        "license": "apache-2.0",
        "synapse": {
            "framework": "huggingface",
            "hf_hub_id": "distilbert-base-uncased-finetuned-sst-2-english",
        },
    }


def test_load_pipeline_rejects_onnx_framework() -> None:
    _reset_pipeline_cache()
    meta = {"framework": "onnx", "pipeline_tag": "text-classification", "synapse": {"framework": "onnx"}}
    with pytest.raises(NotImplementedError, match="ONNX"):
        load_pipeline_from_metadata(meta, "")


def test_load_pipeline_rejects_pytorch_framework() -> None:
    _reset_pipeline_cache()
    meta = {"framework": "pytorch", "pipeline_tag": "text-classification", "synapse": {"framework": "pytorch"}}
    with pytest.raises(NotImplementedError, match="torch.hub"):
        load_pipeline_from_metadata(meta, "")


def test_load_pipeline_rejects_unknown_framework() -> None:
    _reset_pipeline_cache()
    meta = {"framework": "madeupfw", "pipeline_tag": "text-classification", "synapse": {"framework": "madeupfw"}}
    with pytest.raises(ValueError, match="unsupported framework"):
        load_pipeline_from_metadata(meta, "")


def test_load_pipeline_requires_hf_id_or_local_path() -> None:
    _reset_pipeline_cache()
    meta = {"pipeline_tag": "text-classification", "synapse": {"framework": "huggingface"}}
    with pytest.raises(ValueError, match="no local path"):
        load_pipeline_from_metadata(meta, "")


@pytest.mark.live_hf
@pytest.mark.skipif(
    os.getenv("SYNAPSE_RUN_LIVE_HF") != "1",
    reason="live HF download (~270MB) — set SYNAPSE_RUN_LIVE_HF=1 to run",
)
def test_distilbert_runs_end_to_end() -> None:
    _reset_pipeline_cache()
    pipe = load_pipeline_from_metadata(_distilbert_meta(), "/nonexistent")
    out = pipe("the hackathon is going well")
    assert out[0]["label"] in ("POSITIVE", "NEGATIVE")

    canonical = extract_output_text("text-classification", out)
    assert canonical in ("POSITIVE", "NEGATIVE")

    # Token counts are NEVER zero on nonempty input/output.
    inp, outp = count_tokens(pipe.tokenizer, "the hackathon is going well", canonical)
    assert inp > 0 and outp > 0

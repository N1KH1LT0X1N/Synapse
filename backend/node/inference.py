"""Framework dispatcher + canonical output extractor.

Only HuggingFace is implemented as a real runtime. ONNX + PyTorch stubs raise
``NotImplementedError`` with an actionable message so we can *honestly* claim
"architecture supports multiple frameworks" in the pitch without shipping dead
code paths. See ``docs/02_BACKEND.md §22.1`` for the ONNX re-enable path.

``extract_output_text`` is the ONLY canonical extractor. The canonical string
it returns is fed into BOTH:
    - the tokenizer for output-token counting, AND
    - ``keccak256(prompt || outputStr || metadataCID)`` for ``resultHash``.
``str(pipeline_output)`` is banned — it returns Python ``repr`` and inflates
token counts on non-text-generation pipelines.
"""

from __future__ import annotations

import logging
import os
from typing import Any

log = logging.getLogger("synapse.inference")

# Lazy `transformers.pipeline` import so `tests/test_schemas.py` doesn't pay the
# 2-second import cost for a module that doesn't touch HF at all.
_PIPE_CACHE: dict[str, Any] = {}


def _hf_pipeline():
    from transformers import pipeline as hf_pipeline  # noqa: WPS433

    return hf_pipeline


def load_pipeline_from_metadata(meta: dict[str, Any], local_path: str) -> Any:
    """Materialise (and cache) a HuggingFace pipeline for ``meta``.

    ``local_path`` is the decrypted / untarred weights directory OR ``""`` /
    nonexistent when the pipeline should load from ``synapse.hf_hub_id`` instead.
    """
    framework = (meta.get("synapse", {}) or {}).get("framework") or meta.get("framework", "huggingface")
    task = meta.get("pipeline_tag") or (meta.get("synapse", {}) or {}).get("pipeline_tag")
    if not task:
        raise ValueError("metadata missing pipeline_tag")

    synapse = meta.get("synapse", {}) or {}
    cache_key = f"{framework}:{task}:{synapse.get('model_cid') or synapse.get('hf_hub_id') or local_path or 'unknown'}"
    cached = _PIPE_CACHE.get(cache_key)
    if cached is not None:
        return cached

    if framework == "huggingface":
        hf_id = synapse.get("hf_hub_id")
        # Priority: (1) local decrypted directory, (2) hf_hub_id for public models.
        if local_path and os.path.isdir(local_path):
            model_ref: str = local_path
        elif hf_id:
            model_ref = hf_id
        else:
            raise ValueError(
                f"huggingface pipeline for task {task!r} has no local path and "
                "no hf_hub_id in metadata.synapse"
            )
        pipe = _hf_pipeline()(task, model=model_ref)
        _PIPE_CACHE[cache_key] = pipe
        return pipe

    if framework == "onnx":
        raise NotImplementedError(
            "ONNX runtime support is scaffolded but not enabled at hackathon scope. "
            "Re-upload the model with framework='huggingface'. "
            "See docs/02_BACKEND.md §23.1 for the re-enable path."
        )
    if framework == "pytorch":
        raise NotImplementedError(
            "torch.hub support is scaffolded but not enabled at hackathon scope. "
            "Re-upload the model with framework='huggingface'."
        )
    raise ValueError(f"unsupported framework: {framework!r}")


def extract_output_text(pipeline_tag: str, result: Any) -> str:
    """Canonical string-extractor from a HuggingFace pipeline result.

    See ``docs/SCHEMAS.md §6`` — this must agree byte-for-byte with the frontend's
    ``extract_client_side`` mirror or the ``resultHash`` tamper check fires a
    false positive.
    """
    try:
        if pipeline_tag == "text-generation":
            # [{"generated_text": "<prompt><completion>"}] — keep full text; frontend
            # renders only the completion visually but hashes the full string.
            return result[0]["generated_text"]
        if pipeline_tag in ("text2text-generation", "translation", "summarization"):
            item = result[0]
            return (
                item.get("summary_text")
                or item.get("translation_text")
                or item.get("generated_text")
                or ""
            )
        if pipeline_tag == "text-classification":
            return result[0]["label"]
        if pipeline_tag == "token-classification":
            return " ".join(x.get("word", "") for x in result)
        if pipeline_tag == "question-answering":
            if isinstance(result, dict):
                return result.get("answer", "")
            return result[0].get("answer", "") if result else ""
        if pipeline_tag == "fill-mask":
            return result[0]["token_str"]
        if pipeline_tag == "feature-extraction":
            # Very high-dimensional tensor — hash the shape instead of the values.
            rows = len(result) if hasattr(result, "__len__") else 0
            cols = len(result[0]) if rows and hasattr(result[0], "__len__") else 0
            return f"feature-extraction[shape={rows}x{cols}]"
        # Fallback: stringify the first "interesting" scalar best-effort.
        if isinstance(result, list) and result and isinstance(result[0], dict):
            first = result[0]
            return str(next(iter(first.values())))
        return str(result)
    except (KeyError, IndexError, TypeError) as exc:
        log.warning(
            "extract_output_text fallback for pipeline_tag=%s: %s", pipeline_tag, exc
        )
        return str(result)


def list_loaded() -> list[str]:
    """Return the cache keys of every pipeline currently resident in memory."""
    return list(_PIPE_CACHE.keys())


def _reset_pipeline_cache() -> None:
    """Test hook — evicts every cached pipeline. Never call from production code."""
    _PIPE_CACHE.clear()


__all__ = [
    "extract_output_text",
    "list_loaded",
    "load_pipeline_from_metadata",
]

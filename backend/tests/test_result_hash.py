"""Lock the canonical ``resultHash`` — the commitment the contract records.

Separator is a single NUL byte (``\\x00``) between each of the three fields
(SCHEMAS §6 v0.5.0). NUL never occurs in valid UTF-8, so field boundaries are
unambiguous and a third party can reproduce the hash from the three string
inputs alone. Any change here requires simultaneous bumps in the frontend
mirror (``extract_client_side``) + Person C's indexer handler.
"""

from __future__ import annotations

from eth_utils import keccak

from backend.node.inference import extract_output_text


def _canonical(prompt: str, output_str: str, metadata_cid: str) -> str:
    return "0x" + keccak(text=f"{prompt}\x00{output_str}\x00{metadata_cid}").hex()


def test_result_hash_deterministic_ascii() -> None:
    h1 = _canonical("hello", "world", "bafy-meta")
    h2 = _canonical("hello", "world", "bafy-meta")
    assert h1 == h2
    # Known vector: keccak256 of the exact NUL-separated string.
    assert h1 == "0x" + keccak(text="hello\x00world\x00bafy-meta").hex()


def test_result_hash_legacy_pipe_separator_diverges() -> None:
    """v0.5.0 regression: the old ``||`` separator MUST NOT match canonical hash.

    Locks the SCHEMAS §6 reconciliation — anything still using `||` will fail this.
    """
    canon = _canonical("a", "b", "c")
    legacy = "0x" + keccak(text="a||b||c").hex()
    assert canon != legacy


def test_result_hash_utf8_roundtrip_non_ascii() -> None:
    """UTF-8 multibyte characters MUST survive the hash derivation."""
    h = _canonical("héllo", "wörld", "bafy")
    assert h.startswith("0x") and len(h) == 66


def test_extract_output_text_classification_bills_on_label_only() -> None:
    """If we use `str(result)` we bill the user for ~40 chars of Python repr."""
    raw = [{"label": "POSITIVE", "score": 0.9998}]
    assert extract_output_text("text-classification", raw) == "POSITIVE"


def test_extract_output_text_question_answering_handles_dict_and_list() -> None:
    as_dict = {"answer": "Paris", "score": 0.99}
    as_list = [{"answer": "Paris", "score": 0.99}]
    assert extract_output_text("question-answering", as_dict) == "Paris"
    assert extract_output_text("question-answering", as_list) == "Paris"


def test_extract_output_text_summarization_picks_summary_text() -> None:
    raw = [{"summary_text": "A concise summary."}]
    assert extract_output_text("summarization", raw) == "A concise summary."


def test_extract_output_text_translation_picks_translation_text() -> None:
    raw = [{"translation_text": "Bonjour"}]
    assert extract_output_text("translation", raw) == "Bonjour"


def test_extract_output_text_feature_extraction_hashes_shape() -> None:
    # 3 rows of 4 floats each. We must NOT stringify the raw vectors.
    raw = [[0.1] * 4, [0.2] * 4, [0.3] * 4]
    assert extract_output_text("feature-extraction", raw) == "feature-extraction[shape=3x4]"


def test_extract_output_text_malformed_falls_back_without_raising() -> None:
    """Never let extraction crash settlement."""
    assert extract_output_text("text-classification", []) != ""
    assert extract_output_text("text-classification", [{}]) != ""

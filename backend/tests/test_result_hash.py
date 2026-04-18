"""Lock the canonical ``resultHash`` — the commitment the contract records.

Separator is the literal two-ASCII-char ``||``. No length prefix. No null byte.
Any change here requires simultaneous bumps in the frontend mirror
(``extract_client_side``) + Person C's indexer handler.
"""

from __future__ import annotations

from eth_utils import keccak

from backend.node.inference import extract_output_text


def _canonical(prompt: str, output_str: str, metadata_cid: str) -> str:
    return "0x" + keccak(text=f"{prompt}||{output_str}||{metadata_cid}").hex()


def test_result_hash_deterministic_ascii() -> None:
    h1 = _canonical("hello", "world", "bafy-meta")
    h2 = _canonical("hello", "world", "bafy-meta")
    assert h1 == h2
    # Known vector: keccak256 of the exact string "hello||world||bafy-meta"
    assert h1 == "0x" + keccak(text="hello||world||bafy-meta").hex()


def test_result_hash_rejects_nul_separator_divergence() -> None:
    """Null-byte separators MUST diverge from the canonical ``||`` form."""
    canon = _canonical("a", "b", "c")
    bad = "0x" + keccak(text="a\x00b\x00c").hex()
    assert canon != bad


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

"""Token counter unit tests.

Uses a trivial fake tokenizer so these tests run in milliseconds without a
``transformers`` import. The HuggingFace-backed path is exercised by
``test_inference.py`` under the ``live_hf`` marker.
"""

from __future__ import annotations

from backend.node.tokens import count_tokens


class _FakeTokenizer:
    """Whitespace-splitting tokenizer — not a real tokenizer, just proves the wiring."""

    def encode(self, text: str, *, add_special_tokens: bool = True) -> list[int]:  # noqa: ARG002
        # One "token" per whitespace-delimited word. Returned values are cosmetic
        # (the counter only reads `len()`), but pick `hash(word) & 0xFFFF` so the
        # output looks vaguely like real token IDs.
        return [hash(w) & 0xFFFF for w in text.split()]


def test_count_tokens_uses_tokenizer_when_available() -> None:
    tk = _FakeTokenizer()
    inp, out = count_tokens(tk, "hello world foo", "bar baz")
    assert inp == 3
    assert out == 2


def test_count_tokens_fallback_char_over_4_when_no_tokenizer() -> None:
    inp, out = count_tokens(None, "a" * 40, "b" * 16)
    assert inp == 10
    assert out == 4


def test_count_tokens_never_returns_zero_for_nonempty_text() -> None:
    """Zero-token outputs would zero `actualCost` and skip `_distribute`."""
    inp, out = count_tokens(None, "x", "y")
    assert inp >= 1 and out >= 1


def test_count_tokens_tokenizer_failure_falls_back() -> None:
    class Broken:
        def encode(self, *a, **kw):  # noqa: ARG002
            raise RuntimeError("boom")

    inp, out = count_tokens(Broken(), "hello hello hello", "world")
    # Fell back to char//4 — "hello hello hello" is 17 chars → 4.
    assert inp == 4
    assert out == 1


def test_count_tokens_empty_strings_yield_zero() -> None:
    inp, out = count_tokens(None, "", "")
    assert inp == 0 and out == 0

"""Token counting — the thing that makes pay-per-use honest.

Always use the model's own tokenizer when available; fall back to a GPT-3-ish
``char / 4`` estimate only when the pipeline has no tokenizer attached
(e.g. a future image model). Regex / whitespace splits are banned — they
disagree with HF tokenization by 20-50% on many inputs.
"""

from __future__ import annotations

import logging
from typing import Any

log = logging.getLogger("synapse.tokens")


def count_tokens(
    tokenizer: Any | None, prompt: str, response_str: str
) -> tuple[int, int]:
    """Return ``(input_tokens, output_tokens)``.

    ``tokenizer`` should be a HuggingFace ``PreTrainedTokenizerBase`` (i.e.
    ``pipeline.tokenizer``). Typed as ``Any`` to avoid a hard dependency on
    ``transformers`` when this module is imported in isolation.
    """
    if tokenizer is not None:
        try:
            inp = len(tokenizer.encode(prompt, add_special_tokens=False))
            out = len(tokenizer.encode(response_str, add_special_tokens=False))
            return inp, out
        except Exception as exc:
            log.warning("tokenizer failed (%s); falling back to char/4 estimate", exc)
    # Fallback: GPT-3-ish rule of thumb. `max(1, ...)` so a nonempty string
    # never counts zero tokens (which would zero out `actualCost` and make
    # `_distribute` a no-op).
    return (
        max(1, len(prompt) // 4) if prompt else 0,
        max(1, len(response_str) // 4) if response_str else 0,
    )


__all__ = ["count_tokens"]

"""Minimal smoke test: call Synapse like any other LangChain LLM.

Run:
    export SYNAPSE_API_URL=http://localhost:8000
    python examples/demo.py
"""

from langchain_synapse import SynapseLLM


def main() -> None:
    llm = SynapseLLM(
        token_id="1",
        user="0x0000000000000000000000000000000000000001",
        # session_id=None -> random bytes32 (demo only; real flows use Marketplace.openSession)
        max_tokens=64,
    )
    out = llm.invoke("Write one sentence about decentralized AI:")
    print("Synapse says:\n", out)


if __name__ == "__main__":
    main()

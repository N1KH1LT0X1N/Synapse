"""LangChain integration for Synapse decentralized inference.

Expose a single LLM class so users can drop Synapse into any LangChain chain:

    from langchain_synapse import SynapseLLM
    llm = SynapseLLM(token_id="1", user="0x...", session_id="0x" + "ab"*32)
    print(llm.invoke("Hello"))
"""

from .llm import SynapseLLM

__all__ = ["SynapseLLM"]
__version__ = "0.1.0"

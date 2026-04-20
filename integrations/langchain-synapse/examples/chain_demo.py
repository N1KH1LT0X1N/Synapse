"""LCEL demo — prompt template piped into SynapseLLM piped into an output parser.

Run:
    python examples/chain_demo.py
"""

from langchain_core.output_parsers import StrOutputParser
from langchain_core.prompts import ChatPromptTemplate

from langchain_synapse import SynapseLLM


prompt = ChatPromptTemplate.from_messages(
    [
        ("system", "You are a terse assistant. Answer in one short sentence."),
        ("human", "{question}"),
    ]
)

llm = SynapseLLM(
    token_id="1",
    user="0x0000000000000000000000000000000000000001",
    max_tokens=64,
)

chain = prompt | llm | StrOutputParser()


if __name__ == "__main__":
    print(chain.invoke({"question": "What is Synapse in one line?"}))

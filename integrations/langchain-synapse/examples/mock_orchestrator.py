"""Zero-dependency stand-in for the Synapse orchestrator.

Use this for live demos when you don't want to spin up chain / IPFS / Lit.
It speaks the exact same `/api/infer` shape as `backend/main.py`, so the
LangChain integration works unmodified.

Run:
    uvicorn examples.mock_orchestrator:app --port 8000
"""

from __future__ import annotations

import hashlib
import time

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

app = FastAPI(title="Synapse Mock Orchestrator")

# Open CORS — this is a demo stub; never do this on a real orchestrator.
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


class InferenceRequest(BaseModel):
    tokenId: str
    prompt: str
    maxTokens: int
    sessionId: str
    user: str
    parameters: dict | None = None


@app.get("/health")
async def health():
    return {"status": "ok", "role": "mock-orchestrator", "port": 8000, "version": "mock"}


@app.get("/api/health")
async def api_health():
    return {"status": "ok", "version": "mock"}


@app.post("/api/infer")
async def infer(req: InferenceRequest):
    # Deterministic canned response — swap this for a real LLM call if you want.
    output = (
        f"[mock synapse:{req.tokenId}] Decentralized AI lets anyone publish "
        f"a model, stake compute, and earn per inference. (you asked: "
        f"{req.prompt[:60]!r})"
    )[: max(req.maxTokens * 6, 32)]

    digest = hashlib.sha256((req.prompt + output).encode()).hexdigest()
    return {
        "result": [{"generated_text": output}],
        "outputStr": output,
        "inputTokens": max(1, len(req.prompt.split())),
        "outputTokens": max(1, len(output.split())),
        "latencyMs": 42,
        "settlementTxHash": "0x" + digest,
        "resultHash": "0x" + digest,
        "nodeAddress": "0x000000000000000000000000000000000000dEaD",
        "verified": None,
    }

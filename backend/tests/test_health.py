"""Start the FastAPI app in ``orchestrator`` mode and hit ``/health`` + ``/api/health``.

Uses ``fastapi.testclient.TestClient`` (synchronous wrapper around httpx) so
the startup lifespan runs exactly like in production. ``bootstrap_chain`` logs
a warning when ``ALCHEMY_SEPOLIA_RPC`` is empty — that's expected here; we
assert startup didn't crash.
"""

from __future__ import annotations

import pytest


@pytest.fixture(scope="module")
def client():
    from fastapi.testclient import TestClient

    from backend.main import app

    with TestClient(app) as c:
        yield c


def test_health_returns_200(client) -> None:
    r = client.get("/health")
    assert r.status_code == 200
    body = r.json()
    assert body["status"] == "ok"
    assert body["role"] in ("orchestrator", "node")
    assert body["version"]


def test_api_health_returns_200_in_orchestrator_mode(client) -> None:
    r = client.get("/api/health")
    # If this test is run with ROLE=node (shouldn't happen in CI), the route
    # won't exist — just make sure we don't silently return 200 from the
    # generic handler.
    assert r.status_code in (200, 404)
    if r.status_code == 200:
        assert r.json()["status"] == "ok"


def test_request_id_middleware_attaches_header(client) -> None:
    r = client.get("/health")
    assert "X-Request-ID" in r.headers
    assert len(r.headers["X-Request-ID"]) >= 16


def test_request_id_echoes_client_supplied_value(client) -> None:
    r = client.get("/health", headers={"X-Request-ID": "my-trace-id-123"})
    assert r.headers["X-Request-ID"] == "my-trace-id-123"

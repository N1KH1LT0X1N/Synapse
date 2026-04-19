"""FastAPI entrypoint — loads as orchestrator or node based on ``ROLE``.

Launch:

    # orchestrator
    ROLE=orchestrator PORT=8000 uvicorn backend.main:app --reload --port 8000

    # node 1
    uvicorn backend.main:app --port 3001 --env-file backend/.env.node1

    # node 2
    uvicorn backend.main:app --port 3002 --env-file backend/.env.node2
"""

from __future__ import annotations

import logging
import uuid
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from .settings import settings
from .shared.chain import bootstrap_chain
from .shared.schemas import ApiHealthResponse, HealthResponse

log = logging.getLogger("synapse.main")
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(name)s: %(message)s",
)


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Startup / shutdown hooks.

    Startup:
      - Validate chain connectivity + deployed contracts.
      - Preload HF seed models when running as a node (so first inference < 2s).

    Shutdown:
      - No-ops for now; hooks for future graceful-shutdown / `deregister()` logic.
    """
    if settings.alchemy_sepolia_rpc:
        try:
            bootstrap_chain()
        except Exception as exc:
            # Don't crash the app in dev/test when addresses aren't wired yet;
            # just log loudly so the operator knows the chain layer is broken.
            log.error("chain bootstrap failed: %s", exc)
    else:
        log.warning("ALCHEMY_SEPOLIA_RPC not set; chain calls will fail")

    if settings.role == "node":
        # Preload in a background thread so the HTTP server can start accepting
        # requests while HF weights download on first boot (~1.4GB). First
        # inference requests will lazy-load if preload hasn't finished yet.
        import threading

        def _bg_preload() -> None:
            try:
                from .node.model_cache import preload_seed_models

                preload_seed_models()
            except Exception as exc:  # pragma: no cover - best-effort warmup
                log.warning("seed preload failed: %s", exc)

        threading.Thread(target=_bg_preload, name="seed-preload", daemon=True).start()

    yield
    # (No shutdown hooks needed at hackathon scope.)


app = FastAPI(
    title=f"Synapse {settings.role}",
    version=settings.version,
    lifespan=lifespan,
)


# ---------------------------------------------------------------------------
# Middleware: CORS (explicit origins, never `*` + credentials) + request IDs
# ---------------------------------------------------------------------------

app.add_middleware(
    CORSMiddleware,
    allow_origins=[settings.frontend_url],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["X-Request-ID"],
)


@app.middleware("http")
async def request_id_middleware(request: Request, call_next):
    """Attach a per-request UUID so logs/errors are traceable end-to-end."""
    rid = request.headers.get("x-request-id") or uuid.uuid4().hex
    response = await call_next(request)
    response.headers["X-Request-ID"] = rid
    return response


# ---------------------------------------------------------------------------
# Route wiring
# ---------------------------------------------------------------------------


if settings.role == "orchestrator":
    from .orchestrator import (
        routes_events,
        routes_infer,
        routes_mining,
        routes_models,
        routes_nodes,
        routes_platform,
    )

    app.include_router(routes_models.router, prefix="/api")
    app.include_router(routes_infer.router, prefix="/api")
    app.include_router(routes_platform.router, prefix="/api")
    # Live on-chain timeline (/api/platform/models/{id}/events).
    app.include_router(routes_events.router, prefix="/api")
    # Cross-machine mining pool (/api/mine/*).
    app.include_router(routes_mining.router, prefix="/api")
    # Active node reachability probes (/api/nodes/probe).
    app.include_router(routes_nodes.router, prefix="/api")

    @app.get("/api/health", response_model=ApiHealthResponse, tags=["health"])
    async def api_health() -> ApiHealthResponse:
        """Orchestrator-specific health per SCHEMAS §5.4."""
        return ApiHealthResponse(status="ok", version=settings.version)

elif settings.role == "node":
    from .node import routes_node

    app.include_router(routes_node.router, prefix="/node")

else:
    raise ValueError(f"invalid ROLE: {settings.role!r} (want 'orchestrator' or 'node')")


@app.get("/health", response_model=HealthResponse, tags=["health"])
async def health() -> HealthResponse:
    """Common root health: returns role+port so ops tooling knows who it hit."""
    return HealthResponse(
        status="ok",
        role=settings.role,
        port=settings.port,
        version=settings.version,
    )


# ---------------------------------------------------------------------------
# Generic JSON error handler: never leak raw tracebacks to the client.
# ---------------------------------------------------------------------------


@app.exception_handler(Exception)
async def unhandled_exception(request: Request, exc: Exception) -> JSONResponse:
    log.exception("unhandled error on %s %s", request.method, request.url.path)
    return JSONResponse(
        status_code=500,
        content={"detail": "internal server error", "type": type(exc).__name__},
    )


__all__ = ["app"]

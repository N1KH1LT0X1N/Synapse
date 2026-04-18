# syntax=docker/dockerfile:1.7

# Single image — ROLE env var decides behaviour at runtime.
FROM python:3.11-slim AS base

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    PIP_NO_CACHE_DIR=1 \
    HF_HUB_CACHE=/var/cache/huggingface

# System deps: build tools for secp256k1 (web3.py / eth-account), tar for model cache.
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      curl git build-essential libssl-dev libffi-dev libsecp256k1-dev ca-certificates \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Install Python deps first so Docker can cache this layer.
COPY backend/requirements.txt /app/requirements.txt
RUN pip install --upgrade pip \
 && pip install -r requirements.txt

# Copy the full backend package (docs/ deliberately excluded).
COPY backend /app/backend

# Default port — override with -e PORT=3001 for nodes.
ENV ROLE=orchestrator PORT=8000

# Healthcheck hits /health (works for both roles).
HEALTHCHECK --interval=15s --timeout=5s --start-period=30s --retries=3 \
    CMD curl --fail --silent "http://localhost:${PORT}/health" || exit 1

EXPOSE 8000 3001 3002

# Note: uvicorn is invoked via a shell so ${PORT} expansion works.
CMD ["sh", "-c", "uvicorn backend.main:app --host 0.0.0.0 --port ${PORT}"]

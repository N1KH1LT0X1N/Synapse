"""Async GraphQL client for the Ponder indexer.

Ponder exposes an auto-generated GraphQL API at PONDER_URL (default
http://localhost:42069). We query it for live on-chain state (models, nodes,
inferences, badges, activity) and fall back gracefully when the indexer is
unavailable — so the orchestrator still responds with synthetic data in dev.
"""

from __future__ import annotations

import logging
import os
from typing import Any

import httpx

log = logging.getLogger("synapse.orchestrator.ponder")

PONDER_URL = os.environ.get("PONDER_URL") or "http://localhost:42069"
_TIMEOUT = httpx.Timeout(3.0, connect=1.5)

# A single shared client avoids re-opening sockets on every aggregation call.
_client: httpx.AsyncClient | None = None


def _get_client() -> httpx.AsyncClient:
    global _client
    if _client is None:
        _client = httpx.AsyncClient(timeout=_TIMEOUT)
    return _client


async def gql(query: str, variables: dict[str, Any] | None = None) -> dict[str, Any] | None:
    """POST a GraphQL query. Returns `data` dict or None on any failure."""
    try:
        r = await _get_client().post(
            PONDER_URL,
            json={"query": query, "variables": variables or {}},
        )
        if r.status_code != 200:
            log.debug("ponder %s status=%d", PONDER_URL, r.status_code)
            return None
        body = r.json()
        if body.get("errors"):
            log.debug("ponder errors: %s", body["errors"])
            return None
        return body.get("data")
    except Exception as exc:  # pragma: no cover — dev flake
        log.debug("ponder fetch failed: %s", exc)
        return None


_MODEL_FIELDS = """
id owner creator pipelineTag framework license modelCID metadataCID
createdAt versionCount totalInferences totalRevenue ratingSum ratingCount
averageRatingX100 pricePerInputToken pricePerOutputToken
subscriptionPricePerDay listed
""".strip()


async def fetch_models(
    limit: int = 64,
    pipeline: str | None = None,
    owner: str | None = None,
    order_by: str = "totalInferences",
    order_dir: str = "desc",
) -> list[dict[str, Any]]:
    where_parts: list[str] = []
    if pipeline:
        where_parts.append(f'pipelineTag: "{pipeline}"')
    if owner:
        where_parts.append(f'owner: "{owner.lower()}"')
    where = f", where: {{ {', '.join(where_parts)} }}" if where_parts else ""
    query = f"""
    query {{
      models(limit: {int(limit)}, orderBy: "{order_by}", orderDirection: "{order_dir}"{where}) {{
        items {{ {_MODEL_FIELDS} }}
      }}
    }}
    """
    data = await gql(query)
    if not data:
        return []
    return data.get("models", {}).get("items") or []


async def fetch_model(model_id: str) -> dict[str, Any] | None:
    query = f"""
    query Model($id: BigInt!) {{
      model(id: $id) {{ {_MODEL_FIELDS} }}
    }}
    """
    data = await gql(query, {"id": str(model_id)})
    if not data:
        return None
    return data.get("model")


async def fetch_model_tags(model_id: str) -> list[str]:
    query = """
    query Tags($id: BigInt!) {
      modelTags(where: { modelId: $id }, limit: 20) {
        items { tagName }
      }
    }
    """
    data = await gql(query, {"id": str(model_id)})
    if not data:
        return []
    return [t["tagName"] for t in data.get("modelTags", {}).get("items", [])]


async def fetch_collaborators(model_id: str) -> list[dict[str, Any]]:
    query = """
    query Collabs($id: BigInt!) {
      collaborators(where: { modelId: $id }, limit: 16) {
        items { address bps }
      }
    }
    """
    data = await gql(query, {"id": str(model_id)})
    if not data:
        return []
    return data.get("collaborators", {}).get("items") or []


async def fetch_nodes(limit: int = 32) -> list[dict[str, Any]]:
    query = f"""
    query {{
      computeNodes(limit: {int(limit)}, orderBy: "totalCalls", orderDirection: "desc") {{
        items {{ address endpoint stake totalCalls successfulCalls medianLatencyMs active registeredAt }}
      }}
    }}
    """
    data = await gql(query)
    if not data:
        return []
    return data.get("computeNodes", {}).get("items") or []


async def fetch_recent_inferences(
    limit: int = 24,
    user: str | None = None,
    model_id: str | None = None,
) -> list[dict[str, Any]]:
    where_parts: list[str] = []
    if user:
        where_parts.append(f'user: "{user.lower()}"')
    if model_id:
        where_parts.append(f'modelId: "{model_id}"')
    where = f", where: {{ {', '.join(where_parts)} }}" if where_parts else ""
    query = f"""
    query {{
      inferences(limit: {int(limit)}, orderBy: "requestedAt", orderDirection: "desc"{where}) {{
        items {{
          sessionId modelId user node escrow maxTokens inputTokens outputTokens
          charged refunded resultHash requestedAt settledAt status
        }}
      }}
    }}
    """
    data = await gql(query)
    if not data:
        return []
    return data.get("inferences", {}).get("items") or []


async def fetch_user_badges(user: str) -> list[dict[str, Any]]:
    query = """
    query Badges($u: String!) {
      badges(where: { user: $u }, orderBy: "awardedAt", orderDirection: "desc", limit: 64) {
        items { id user kind awardedAt }
      }
    }
    """
    data = await gql(query, {"u": user.lower()})
    if not data:
        return []
    return data.get("badges", {}).get("items") or []


async def fetch_user_events(user: str, limit: int = 365) -> list[dict[str, Any]]:
    query = f"""
    query Events($u: String!) {{
      userEvents(where: {{ user: $u }}, orderBy: "timestamp", orderDirection: "desc", limit: {int(limit)}) {{
        items {{ id user kind modelId meta timestamp }}
      }}
    }}
    """
    data = await gql(query, {"u": user.lower()})
    if not data:
        return []
    return data.get("userEvents", {}).get("items") or []


# ---------------------------------------------------------------------------
# Unit converters
# ---------------------------------------------------------------------------

_WEI = 10 ** 18


def wei_to_eth(wei: str | int | None) -> float:
    if wei is None:
        return 0.0
    try:
        return int(wei) / _WEI
    except Exception:
        return 0.0


def wei_per_token_to_eth_per_k(wei: str | int | None) -> float:
    return wei_to_eth(wei) * 1000


def symbol_for(name: str, model_id: str) -> str:
    letters = "".join(c for c in name if c.isalpha()).upper()
    prefix = letters[:3] or "MDL"
    if len(letters) >= 3:
        return prefix
    return prefix + model_id[-2:]


def map_model(m: dict[str, Any], tags: list[str] | None = None,
              collaborators: list[dict[str, Any]] | None = None,
              fallback_name: str | None = None) -> dict[str, Any]:
    """Convert a Ponder `model` entity + enrichments to the PlatformModel shape."""
    name = fallback_name or f"model-{m['id']}"
    rating_count = int(m.get("ratingCount") or 0)
    rating_avg = (int(m.get("averageRatingX100") or 0) / 100.0) if rating_count else 0.0
    return {
        "id": str(m["id"]),
        "name": name,
        "symbol": symbol_for(name, str(m["id"])),
        "pipeline": m.get("pipelineTag") or "text-generation",
        "framework": m.get("framework") or "huggingface",
        "license": m.get("license") or "apache-2.0",
        "owner": m.get("owner") or m.get("creator") or "0x" + "0" * 40,
        "createdAt": int(m.get("createdAt") or 0) * 1000,
        "version": max(1, int(m.get("versionCount") or 1)),
        "description": (
            f"On-chain model #{m['id']} · pipeline {m.get('pipelineTag')}. "
            f"Model CID {str(m.get('modelCID') or '')[:12]}…"
        ),
        "tags": tags or [],
        "ratingAvg": rating_avg,
        "ratingCount": rating_count,
        "totalInferences": int(m.get("totalInferences") or 0),
        "totalEarnedEth": wei_to_eth(m.get("totalRevenue")),
        "pricePerKInputEth": wei_per_token_to_eth_per_k(m.get("pricePerInputToken")),
        "pricePerKOutputEth": wei_per_token_to_eth_per_k(m.get("pricePerOutputToken")),
        "subscriptionPerDayEth": wei_to_eth(m.get("subscriptionPricePerDay")),
        "weeklyRoiPct": 0.0,
        "weeklyVolumeEth": 0.0,
        "collaborators": [
            {"address": c["address"], "bps": c["bps"], "label": "Collaborator"}
            for c in (collaborators or [])
        ] or [{"address": m.get("creator"), "bps": 10000, "label": "Creator"}],
        "benchmarks": [],
        "readme": (
            f"# {name}\n\nOn-chain model **#{m['id']}**.\n\n"
            f"- Pipeline: `{m.get('pipelineTag')}`\n- Framework: `{m.get('framework')}`\n"
            f"- License: `{m.get('license')}`\n- Model CID: `{m.get('modelCID')}`\n"
            f"- Metadata CID: `{m.get('metadataCID')}`\n"
        ),
        "onchain": True,
    }


def map_node(n: dict[str, Any]) -> dict[str, Any]:
    total_calls = int(n.get("totalCalls") or 0)
    success = int(n.get("successfulCalls") or 0)
    return {
        "address": n["address"],
        "endpoint": n.get("endpoint") or "",
        "stakeEth": wei_to_eth(n.get("stake")),
        "successPct": round(success / total_calls * 100, 1) if total_calls else 100.0,
        "medianLatencyMs": int(n.get("medianLatencyMs") or 0),
        "totalCalls": total_calls,
        "status": "online" if n.get("active") else "offline",
        "onchain": True,
        "uptimePct": 99.0,
        "earnedEth": 0.0,
        "pipelines": [],
        "tasks": [],
    }


def map_inference(i: dict[str, Any], model_name: str | None = None) -> dict[str, Any]:
    requested = int(i.get("requestedAt") or 0)
    settled = int(i.get("settledAt") or 0) if i.get("settledAt") else 0
    latency_ms = (settled - requested) * 1000 if settled else 0
    return {
        "id": i["sessionId"],
        "modelId": str(i["modelId"]),
        "modelName": model_name,
        "user": i["user"],
        "node": i["node"],
        "feeEth": wei_to_eth(i.get("charged")),
        "latencyMs": max(0, latency_ms),
        "ts": requested * 1000,
        "prompt": None,
        "output": None,
        "pipeline": None,
        "txHash": None,
        "status": i.get("status"),
    }


__all__ = [
    "PONDER_URL",
    "gql",
    "fetch_models",
    "fetch_model",
    "fetch_model_tags",
    "fetch_collaborators",
    "fetch_nodes",
    "fetch_recent_inferences",
    "fetch_user_badges",
    "fetch_user_events",
    "map_model",
    "map_node",
    "map_inference",
    "wei_to_eth",
]

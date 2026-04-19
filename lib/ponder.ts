// lib/ponder.ts — typed GraphQL client for the Ponder indexer.
//
// Ponder (>=0.9) auto-generates a GraphQL API from ponder.schema.ts. This module
// provides a thin fetch wrapper + strongly-typed queries + mapper functions that
// convert Ponder entities into the PlatformModel / PlatformNode / PlatformInference
// shapes the rest of the app already consumes (lib/platform.ts).
//
// The client is isomorphic: safe to call from browser, server components, or the
// Next.js API layer. It never throws on network failure — callers receive
// `null`/empty arrays and can gracefully fall back to synthetic data.

import type {
  PlatformModel,
  PlatformNode,
  PlatformInference,
  Pipeline,
  License,
  Framework,
} from "./platform";

export const PONDER_URL =
  (typeof process !== "undefined" && process.env.NEXT_PUBLIC_PONDER_URL) ||
  "http://localhost:42069";

// ---------------------------------------------------------------------------
// Raw Ponder entity shapes (subset of ponder.schema.ts)
// ---------------------------------------------------------------------------

export type PonderModel = {
  id: string; // bigint as string
  owner: string;
  creator: string;
  pipelineTag: string;
  framework: string;
  license: string;
  modelCID: string;
  metadataCID: string;
  createdAt: string;
  versionCount: number;
  totalInferences: string;
  totalRevenue: string;
  ratingSum: string;
  ratingCount: number;
  averageRatingX100: number;
  pricePerInputToken: string | null;
  pricePerOutputToken: string | null;
  subscriptionPricePerDay: string | null;
  listed: boolean;
};

export type PonderNode = {
  address: string;
  endpoint: string;
  stake: string;
  totalCalls: string;
  successfulCalls: string;
  medianLatencyMs: number;
  active: boolean;
  registeredAt: string;
};

export type PonderInference = {
  sessionId: string;
  modelId: string;
  user: string;
  node: string;
  escrow: string;
  maxTokens: number;
  inputTokens: number | null;
  outputTokens: number | null;
  charged: string | null;
  refunded: string | null;
  resultHash: string | null;
  requestedAt: string;
  settledAt: string | null;
  status: "pending" | "settled" | "reclaimed";
};

export type PonderBadge = {
  id: string;
  user: string;
  kind: string;
  awardedAt: string;
};

export type PonderUserEvent = {
  id: string;
  user: string;
  kind: string;
  modelId: string | null;
  meta: string | null;
  timestamp: string;
};

export type PonderVersion = {
  id: string;
  modelId: string;
  versionIndex: number;
  modelCID: string;
  metadataCID: string;
  changelog: string;
  timestamp: string;
};

// Ponder GraphQL returns connection-style results: { items: [...], pageInfo, totalCount }
type Connection<T> = { items: T[]; totalCount?: number };

type GqlResponse<T> = { data?: T; errors?: { message: string }[] };

// ---------------------------------------------------------------------------
// Low-level fetch
// ---------------------------------------------------------------------------

export async function gql<T>(
  query: string,
  variables: Record<string, unknown> = {},
  opts: { cache?: RequestCache; signal?: AbortSignal } = {}
): Promise<T | null> {
  try {
    const r = await fetch(PONDER_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query, variables }),
      cache: opts.cache ?? "no-store",
      signal: opts.signal,
    });
    if (!r.ok) return null;
    const body = (await r.json()) as GqlResponse<T>;
    if (body.errors?.length) {
      // eslint-disable-next-line no-console
      console.warn(
        "[ponder] graphql errors:",
        body.errors.map((e) => e.message).join("; ")
      );
      return null;
    }
    return body.data ?? null;
  } catch (e) {
    // eslint-disable-next-line no-console
    console.debug("[ponder] fetch failed:", (e as Error).message);
    return null;
  }
}

// ---------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------

const MODEL_FIELDS = `
  id owner creator pipelineTag framework license modelCID metadataCID
  createdAt versionCount totalInferences totalRevenue ratingSum ratingCount
  averageRatingX100 pricePerInputToken pricePerOutputToken
  subscriptionPricePerDay listed
`;

export async function queryModels(
  opts: {
    limit?: number;
    pipelineTag?: string;
    creator?: string;
    owner?: string;
    orderBy?: "createdAt" | "totalInferences" | "averageRatingX100";
    orderDirection?: "asc" | "desc";
  } = {}
): Promise<PonderModel[]> {
  const {
    limit = 64,
    pipelineTag,
    creator,
    owner,
    orderBy = "totalInferences",
    orderDirection = "desc",
  } = opts;
  const where: string[] = [];
  if (pipelineTag) where.push(`pipelineTag: "${pipelineTag}"`);
  if (creator) where.push(`creator: "${creator.toLowerCase()}"`);
  if (owner) where.push(`owner: "${owner.toLowerCase()}"`);
  const whereClause = where.length ? `where: { ${where.join(", ")} }` : "";
  const q = `
    query Models {
      models(limit: ${limit}, orderBy: "${orderBy}", orderDirection: "${orderDirection}"${
    whereClause ? ", " + whereClause : ""
  }) {
        items { ${MODEL_FIELDS} }
      }
    }
  `;
  const data = await gql<{ models: Connection<PonderModel> }>(q);
  return data?.models.items ?? [];
}

export async function queryModel(
  id: string | number | bigint
): Promise<PonderModel | null> {
  const q = `
    query Model($id: BigInt!) {
      model(id: $id) { ${MODEL_FIELDS} }
    }
  `;
  const data = await gql<{ model: PonderModel | null }>(q, { id: String(id) });
  return data?.model ?? null;
}

export async function queryModelTags(
  modelId: string | number
): Promise<string[]> {
  const q = `
    query Tags($id: BigInt!) {
      modelTags(where: { modelId: $id }, limit: 20) {
        items { tagName }
      }
    }
  `;
  const data = await gql<{ modelTags: Connection<{ tagName: string }> }>(q, {
    id: String(modelId),
  });
  return data?.modelTags.items.map((t) => t.tagName) ?? [];
}

export async function queryModelVersions(
  modelId: string | number
): Promise<PonderVersion[]> {
  const q = `
    query Versions($id: BigInt!) {
      versions(where: { modelId: $id }, orderBy: "versionIndex", orderDirection: "asc", limit: 64) {
        items { id modelId versionIndex modelCID metadataCID changelog timestamp }
      }
    }
  `;
  const data = await gql<{ versions: Connection<PonderVersion> }>(q, {
    id: String(modelId),
  });
  return data?.versions.items ?? [];
}

export async function queryCollaborators(
  modelId: string | number
): Promise<{ address: string; bps: number }[]> {
  const q = `
    query Collabs($id: BigInt!) {
      collaborators(where: { modelId: $id }, limit: 16) {
        items { address bps }
      }
    }
  `;
  const data = await gql<{
    collaborators: Connection<{ address: string; bps: number }>;
  }>(q, { id: String(modelId) });
  return data?.collaborators.items ?? [];
}

export async function queryNodes(
  opts: { limit?: number; active?: boolean } = {}
): Promise<PonderNode[]> {
  const { limit = 32, active } = opts;
  const where = active === undefined ? "" : `where: { active: ${active} }, `;
  const q = `
    query Nodes {
      computeNodes(${where}orderBy: "totalCalls", orderDirection: "desc", limit: ${limit}) {
        items { address endpoint stake totalCalls successfulCalls medianLatencyMs active registeredAt }
      }
    }
  `;
  const data = await gql<{ computeNodes: Connection<PonderNode> }>(q);
  return data?.computeNodes.items ?? [];
}

export async function queryRecentInferences(
  opts: { limit?: number; user?: string; modelId?: string } = {}
): Promise<PonderInference[]> {
  const { limit = 32, user, modelId } = opts;
  const where: string[] = [];
  if (user) where.push(`user: "${user.toLowerCase()}"`);
  if (modelId) where.push(`modelId: "${modelId}"`);
  const whereClause = where.length ? `where: { ${where.join(", ")} }, ` : "";
  const q = `
    query Infs {
      inferences(${whereClause}orderBy: "requestedAt", orderDirection: "desc", limit: ${limit}) {
        items {
          sessionId modelId user node escrow maxTokens inputTokens outputTokens
          charged refunded resultHash requestedAt settledAt status
        }
      }
    }
  `;
  const data = await gql<{ inferences: Connection<PonderInference> }>(q);
  return data?.inferences.items ?? [];
}

export async function queryUserBadges(user: string): Promise<PonderBadge[]> {
  const q = `
    query Badges($u: String!) {
      badges(where: { user: $u }, orderBy: "awardedAt", orderDirection: "desc", limit: 64) {
        items { id user kind awardedAt }
      }
    }
  `;
  const data = await gql<{ badges: Connection<PonderBadge> }>(q, {
    u: user.toLowerCase(),
  });
  return data?.badges.items ?? [];
}

export async function queryUserActivity(
  user: string,
  limit = 128
): Promise<PonderUserEvent[]> {
  const q = `
    query Events($u: String!) {
      userEvents(where: { user: $u }, orderBy: "timestamp", orderDirection: "desc", limit: ${limit}) {
        items { id user kind modelId meta timestamp }
      }
    }
  `;
  const data = await gql<{ userEvents: Connection<PonderUserEvent> }>(q, {
    u: user.toLowerCase(),
  });
  return data?.userEvents.items ?? [];
}

export async function queryPlatformTotals(): Promise<{
  models: number;
  nodes: number;
  inferences: number;
}> {
  const q = `
    query Totals {
      models(limit: 1) { totalCount }
      computeNodes(limit: 1) { totalCount }
      inferences(limit: 1) { totalCount }
    }
  `;
  const data = await gql<{
    models: { totalCount?: number };
    computeNodes: { totalCount?: number };
    inferences: { totalCount?: number };
  }>(q);
  return {
    models: data?.models.totalCount ?? 0,
    nodes: data?.computeNodes.totalCount ?? 0,
    inferences: data?.inferences.totalCount ?? 0,
  };
}

// ---------------------------------------------------------------------------
// Mapping helpers — Ponder entity → frontend-shaped object
// ---------------------------------------------------------------------------

const WEI_PER_ETH = 1e18;

function weiToEth(wei: string | null | undefined): number {
  if (!wei) return 0;
  try {
    // safe for values small enough (marketplace prices)
    return Number(BigInt(wei)) / WEI_PER_ETH;
  } catch {
    return 0;
  }
}

// Per-token price * 1000 so the UI's `pricePerKInputEth` label lines up.
function weiPerTokenToEthPerK(wei: string | null | undefined): number {
  return weiToEth(wei) * 1000;
}

function symbolFor(name: string, id: string): string {
  const up = name.replace(/[^a-zA-Z]/g, "").toUpperCase();
  return (up.slice(0, 3) || "MDL") + (up.length >= 3 ? "" : id.slice(-2));
}

export function ponderModelToPlatform(
  m: PonderModel,
  extras: {
    tags?: string[];
    collaborators?: { address: string; bps: number; label?: string }[];
    name?: string;
    description?: string;
  } = {}
): PlatformModel {
  const name = extras.name ?? `model-${m.id}`;
  const pricePerKInput = weiPerTokenToEthPerK(m.pricePerInputToken);
  const pricePerKOutput = weiPerTokenToEthPerK(m.pricePerOutputToken);
  const subscriptionPerDay = weiToEth(m.subscriptionPricePerDay);
  const totalInferences = Number(m.totalInferences || "0");
  const totalEarnedEth = weiToEth(m.totalRevenue);
  const ratingCount = m.ratingCount ?? 0;
  const ratingAvg = ratingCount > 0 ? (m.averageRatingX100 ?? 0) / 100 : 0;

  return {
    id: m.id,
    name,
    symbol: symbolFor(name, m.id),
    pipeline: (m.pipelineTag || "text-generation") as Pipeline,
    framework: (m.framework || "huggingface") as Framework,
    license: (m.license || "apache-2.0") as License,
    owner: m.owner,
    createdAt: Number(m.createdAt || "0") * 1000,
    version: Math.max(1, m.versionCount || 1),
    description:
      extras.description ??
      `On-chain model #${m.id} · pipeline ${
        m.pipelineTag
      }. Model CID ${m.modelCID.slice(0, 12)}…`,
    tags: extras.tags ?? [],
    ratingAvg,
    ratingCount,
    totalInferences,
    totalEarnedEth,
    pricePerKInputEth: pricePerKInput,
    pricePerKOutputEth: pricePerKOutput,
    subscriptionPerDayEth: subscriptionPerDay,
    weeklyRoiPct: 0,
    weeklyVolumeEth: 0,
    collaborators: extras.collaborators ?? [
      { address: m.creator, bps: 10000, label: "Creator" },
    ],
    benchmarks: [],
    readme:
      `# ${name}\n\nOn-chain model **#${m.id}**.\n\n` +
      `- Pipeline: \`${m.pipelineTag}\`\n- Framework: \`${m.framework}\`\n- License: \`${m.license}\`\n` +
      `- Model CID: \`${m.modelCID}\`\n- Metadata CID: \`${m.metadataCID}\`\n`,
  };
}

export function ponderNodeToPlatform(n: PonderNode): PlatformNode {
  const totalCalls = Number(n.totalCalls || "0");
  const success = Number(n.successfulCalls || "0");
  return {
    address: n.address,
    endpoint: n.endpoint,
    stakeEth: weiToEth(n.stake),
    successPct: totalCalls
      ? Math.round((success / totalCalls) * 1000) / 10
      : 100,
    medianLatencyMs: n.medianLatencyMs || 0,
    totalCalls,
    status: n.active ? "online" : "offline",
    onchain: true,
    uptimePct: 99.0,
    earnedEth: 0,
    pipelines: [],
    tasks: [],
  };
}

export function ponderInferenceToPlatform(
  i: PonderInference,
  modelName?: string
): PlatformInference {
  const charged = weiToEth(i.charged);
  return {
    id: i.sessionId,
    modelId: i.modelId,
    modelName,
    user: i.user,
    node: i.node,
    feeEth: charged,
    latencyMs:
      i.settledAt && i.requestedAt
        ? Math.max(0, (Number(i.settledAt) - Number(i.requestedAt)) * 1000)
        : 0,
    ts: Number(i.requestedAt || "0") * 1000,
    prompt: undefined,
    output: undefined,
    txHash: undefined,
  };
}

// Convenience: fetch a single model enriched with tags + collaborators.
export async function fetchEnrichedModel(
  id: string | number
): Promise<PlatformModel | null> {
  const [m, tags, collabs] = await Promise.all([
    queryModel(id),
    queryModelTags(id),
    queryCollaborators(id),
  ]);
  if (!m) return null;
  return ponderModelToPlatform(m, {
    tags,
    collaborators: collabs.map((c) => ({ address: c.address, bps: c.bps })),
  });
}

// Convenience: fetch N most-popular models as PlatformModel[].
export async function fetchTopModels(limit = 24): Promise<PlatformModel[]> {
  const rows = await queryModels({ limit });
  if (rows.length === 0) return [];
  // Tags for every model in parallel (bounded).
  const tagSets = await Promise.all(rows.map((r) => queryModelTags(r.id)));
  return rows.map((r, i) => ponderModelToPlatform(r, { tags: tagSets[i] }));
}

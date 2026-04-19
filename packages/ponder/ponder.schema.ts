// -----------------------------------------------------------------------------
// Ponder schema — canonical entities consumed by the frontend.
// Source of truth: docs/03_INFRA.md §3 + docs/00_OVERVIEW.md §5.2 events.
// Every indexed column here backs a GraphQL filter the UI needs.
// -----------------------------------------------------------------------------
import { onchainTable, index, primaryKey } from "ponder";

// ---------- Models ----------
export const model = onchainTable(
  "model",
  (t) => ({
    id: t.bigint().primaryKey(),
    owner: t.hex().notNull(),
    creator: t.hex().notNull(),
    pipelineTag: t.text().notNull(),
    framework: t.text().notNull(),
    license: t.text().notNull(),
    modelCID: t.text().notNull(),
    metadataCID: t.text().notNull(),
    createdAt: t.bigint().notNull(),
    versionCount: t.integer().notNull().default(1),
    totalInferences: t.bigint().notNull().default(0n),
    totalRevenue: t.bigint().notNull().default(0n),
    ratingSum: t.bigint().notNull().default(0n),
    ratingCount: t.integer().notNull().default(0),
    // Pre-computed average * 100 (so 4.5 stars → 450). Updated in ModelRated handler.
    // Frontend filters by this directly; avoids client-side division + BigInt headache.
    averageRatingX100: t.integer().notNull().default(0),
    pricePerInputToken: t.bigint().default(0n),
    pricePerOutputToken: t.bigint().default(0n),
    subscriptionPricePerDay: t.bigint().default(0n),
    listed: t.boolean().default(false),
  }),
  (t) => ({
    idxPipeline: index().on(t.pipelineTag),
    idxCreator: index().on(t.creator),
    idxOwner: index().on(t.owner),
    idxInferences: index().on(t.totalInferences),
  })
);

// ---------- Tags (many-to-many with models) ----------
export const tag = onchainTable("tag", (t) => ({
  name: t.text().primaryKey(),
  modelCount: t.integer().notNull().default(0),
}));

export const modelTag = onchainTable(
  "modelTag",
  (t) => ({
    modelId: t.bigint().notNull(),
    tagName: t.text().notNull(),
  }),
  (t) => ({ pk: primaryKey({ columns: [t.modelId, t.tagName] }) })
);

// ---------- Versions ----------
export const version = onchainTable(
  "version",
  (t) => ({
    id: t.text().primaryKey(), // `${modelId}-${index}`
    modelId: t.bigint().notNull(),
    versionIndex: t.integer().notNull(),
    modelCID: t.text().notNull(),
    metadataCID: t.text().notNull(),
    changelog: t.text().notNull(),
    timestamp: t.bigint().notNull(),
  }),
  (t) => ({ idxModel: index().on(t.modelId) })
);

// ---------- Collaborators ----------
export const collaborator = onchainTable(
  "collaborator",
  (t) => ({
    id: t.text().primaryKey(), // `${modelId}-${address}`
    modelId: t.bigint().notNull(),
    address: t.hex().notNull(),
    bps: t.integer().notNull(),
  }),
  (t) => ({
    idxModel: index().on(t.modelId),
    idxAddress: index().on(t.address),
  })
);

// ---------- Inferences ----------
// `escrow` is the ceiling held at request time (uint128 wei). For subscriber
// sessions it's 0. We store it so the UI can render "held in escrow: X ETH"
// on pending rows and compute exact charged + refunded on settled rows.
export const inference = onchainTable(
  "inference",
  (t) => ({
    sessionId: t.hex().primaryKey(),
    modelId: t.bigint().notNull(),
    user: t.hex().notNull(),
    node: t.hex().notNull(),
    escrow: t.bigint().notNull().default(0n),
    maxTokens: t.integer().notNull().default(0),
    inputTokens: t.integer(),
    outputTokens: t.integer(),
    charged: t.bigint(),
    refunded: t.bigint(),
    resultHash: t.hex(),
    requestedAt: t.bigint().notNull(),
    settledAt: t.bigint(),
    // "pending" | "settled" | "reclaimed"
    status: t.text().notNull().default("pending"),
  }),
  (t) => ({
    idxUser: index().on(t.user),
    idxModel: index().on(t.modelId),
    idxNode: index().on(t.node),
  })
);

// ---------- Subscriptions ----------
export const subscription = onchainTable(
  "subscription",
  (t) => ({
    id: t.text().primaryKey(), // `${modelId}-${user}`
    modelId: t.bigint().notNull(),
    user: t.hex().notNull(),
    expiry: t.bigint().notNull(),
    renewedAt: t.bigint().notNull(),
    totalPaid: t.bigint().notNull().default(0n),
  }),
  (t) => ({
    idxUser: index().on(t.user),
    idxExpiry: index().on(t.expiry),
  })
);

// ---------- Ratings ----------
export const rating = onchainTable(
  "rating",
  (t) => ({
    id: t.text().primaryKey(), // `${modelId}-${user}`
    modelId: t.bigint().notNull(),
    user: t.hex().notNull(),
    score: t.integer().notNull(),
    ratedAt: t.bigint().notNull(),
  }),
  (t) => ({ idxModel: index().on(t.modelId) })
);

// ---------- Compute Nodes ----------
export const computeNode = onchainTable("computeNode", (t) => ({
  address: t.hex().primaryKey(),
  endpoint: t.text().notNull(),
  stake: t.bigint().notNull(),
  totalCalls: t.bigint().notNull().default(0n),
  successfulCalls: t.bigint().notNull().default(0n),
  // Short-window EWMA (alpha=0.1). See SCHEMAS.md §2.6 + handlers in src/index.ts.
  medianLatencyMs: t.integer().notNull().default(0),
  active: t.boolean().notNull().default(true),
  registeredAt: t.bigint().notNull(),
}));

// ---------- Activity (for Kaggle-style contribution graph) ----------
// Closed enum for `kind` — keep in sync with handlers. Frontend uses this for colour coding.
//   MINT        — creator minted a model
//   VERSION     — creator pushed a new version
//   INFERENCE   — user paid for inference (on InferenceRequested)
//   SUBSCRIBE   — user subscribed to a model
//   RATE        — user rated a model
//   BADGE       — user received a BadgeSBT
//   RECLAIM     — user reclaimed an expired session
//   EARNED      — user received a payout from _distribute (creator, collab, node, treasury)
export const userEvent = onchainTable(
  "userEvent",
  (t) => ({
    id: t.text().primaryKey(), // `${txHash}-${logIndex}`
    user: t.hex().notNull(),
    kind: t.text().notNull(),
    modelId: t.bigint(),
    meta: t.text(), // JSON-encoded extra info, e.g. {"score": 5}
    timestamp: t.bigint().notNull(),
  }),
  (t) => ({
    idxUserTs: index().on(t.user, t.timestamp),
    idxKindTs: index().on(t.kind, t.timestamp),
  })
);

// ---------- Badges ----------
export const badge = onchainTable(
  "badge",
  (t) => ({
    id: t.bigint().primaryKey(), // SBT token id (NOT a model NFT tokenId — see 01_CONTRACTS §4.4)
    user: t.hex().notNull(),
    kind: t.text().notNull(), // "FIRST_MODEL" | "TEN_MODELS" | ...
    awardedAt: t.bigint().notNull(),
  }),
  (t) => ({ idxUser: index().on(t.user) })
);

// ---------- UserWallet (SCHEMA 0.3.0) ----------

export const walletSpend = onchainTable(
  "walletSpend",
  (t) => ({
    id: t.text().primaryKey(), // `${txHash}-${logIndex}`
    user: t.hex().notNull(),
    target: t.hex().notNull(),
    amount: t.bigint().notNull(),
    selector: t.text().notNull(), // 4-byte selector hex, e.g. "0x12345678"
    newBalance: t.bigint().notNull(),
    timestamp: t.bigint().notNull(),
  }),
  (t) => ({
    idxUser: index().on(t.user),
    idxTarget: index().on(t.target),
  })
);

export const walletDeposit = onchainTable(
  "walletDeposit",
  (t) => ({
    id: t.text().primaryKey(), // `${txHash}-${logIndex}`
    user: t.hex().notNull(),
    amount: t.bigint().notNull(),
    newBalance: t.bigint().notNull(),
    timestamp: t.bigint().notNull(),
  }),
  (t) => ({ idxUser: index().on(t.user) })
);

export const walletWithdraw = onchainTable(
  "walletWithdraw",
  (t) => ({
    id: t.text().primaryKey(), // `${txHash}-${logIndex}`
    user: t.hex().notNull(),
    amount: t.bigint().notNull(),
    newBalance: t.bigint().notNull(),
    timestamp: t.bigint().notNull(),
  }),
  (t) => ({ idxUser: index().on(t.user) })
);

export const walletLimits = onchainTable("walletLimits", (t) => ({
  id: t.hex().primaryKey(), // user address (upserted)
  dailyLimit: t.bigint().notNull(),
  monthlyLimit: t.bigint().notNull(),
  updatedAt: t.bigint().notNull(),
}));

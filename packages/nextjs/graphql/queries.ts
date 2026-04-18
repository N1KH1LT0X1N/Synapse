// -----------------------------------------------------------------------------
// Canonical GraphQL queries against the Ponder indexer.
//
// Written by Person C (owner of @se-2/ponder). Consumed by Person D's Next.js
// pages. If Person D needs a query that isn't here, open a PR against both
// this file AND packages/ponder/src/index.ts — never hand-roll query strings
// in page components.
//
// Variable-type rules (critical — matches 04_FRONTEND.md §13.11):
//   - `t.bigint()` fields → pass as **string** variables. JSON.stringify can't
//     serialize JS BigInt. Example: `{ id: tokenId.toString() }`.
//   - `t.integer()` fields → pass as JS `number`.
//   - `t.hex()` fields → pass as lowercased `0x...` strings. Ponder
//     normalises addresses lowercase internally; do NOT send checksum case.
// -----------------------------------------------------------------------------

// =============================================================================
// BROWSE — the main marketplace grid
// =============================================================================
// Filters supported by the UI:
//   - pipelineTag, framework, license     — exact string
//   - minAvgRatingX100, minRatingCount    — integer lower bounds
//   - orderBy                              — one of "totalInferences" |
//                                            "averageRatingX100" | "createdAt"
//                                            | "totalRevenue"
//   - orderDirection                       — "desc" | "asc"
// Pagination: cursor-based via `after` (Ponder's pageInfo.endCursor).
// =============================================================================
export const BROWSE_MODELS = /* GraphQL */ `
  query BrowseModels(
    $pipelineTag: String
    $framework: String
    $license: String
    $minAvgRatingX100: Int
    $minRatingCount: Int
    $orderBy: String = "totalInferences"
    $orderDirection: String = "desc"
    $limit: Int = 24
    $after: String
  ) {
    models(
      where: {
        pipelineTag: $pipelineTag
        framework: $framework
        license: $license
        listed: true
        averageRatingX100_gte: $minAvgRatingX100
        ratingCount_gte: $minRatingCount
      }
      orderBy: $orderBy
      orderDirection: $orderDirection
      limit: $limit
      after: $after
    ) {
      items {
        id
        owner
        creator
        pipelineTag
        framework
        license
        modelCID
        metadataCID
        createdAt
        versionCount
        totalInferences
        totalRevenue
        ratingSum
        ratingCount
        averageRatingX100
        pricePerInputToken
        pricePerOutputToken
        subscriptionPricePerDay
      }
      pageInfo {
        endCursor
        hasNextPage
      }
    }
  }
`;

// Tag filtering is a separate query because tags are many-to-many. The
// frontend usually intersects this set with BROWSE_MODELS client-side.
export const MODELS_BY_TAG = /* GraphQL */ `
  query ModelsByTag($tagName: String!, $limit: Int = 24, $after: String) {
    modelTags(where: { tagName: $tagName }, limit: $limit, after: $after) {
      items {
        modelId
      }
      pageInfo {
        endCursor
        hasNextPage
      }
    }
  }
`;

// =============================================================================
// MODEL DETAIL — single page with versions, ratings, collaborators, tags
// =============================================================================
export const MODEL_DETAIL = /* GraphQL */ `
  query ModelDetail($id: BigInt!) {
    model(id: $id) {
      id
      owner
      creator
      pipelineTag
      framework
      license
      modelCID
      metadataCID
      createdAt
      versionCount
      totalInferences
      totalRevenue
      ratingSum
      ratingCount
      averageRatingX100
      pricePerInputToken
      pricePerOutputToken
      subscriptionPricePerDay
      listed
    }
    versions(
      where: { modelId: $id }
      orderBy: "versionIndex"
      orderDirection: "asc"
    ) {
      items {
        versionIndex
        modelCID
        metadataCID
        changelog
        timestamp
      }
    }
    ratings(
      where: { modelId: $id }
      orderBy: "ratedAt"
      orderDirection: "desc"
      limit: 20
    ) {
      items {
        user
        score
        ratedAt
      }
    }
    collaborators(where: { modelId: $id }) {
      items {
        address
        bps
      }
    }
    modelTags(where: { modelId: $id }) {
      items {
        tagName
      }
    }
  }
`;

// =============================================================================
// USER ACTIVITY — Kaggle-style contribution graph
// =============================================================================
// Returns up to 1000 events in [$from, $to] for a single user. Frontend
// buckets by day client-side for the heatmap. 1000 is ~3 events/day for a
// whole year — enough for hackathon scope.
// =============================================================================
export const USER_ACTIVITY = /* GraphQL */ `
  query UserActivity($user: String!, $from: BigInt!, $to: BigInt!) {
    userEvents(
      where: { user: $user, timestamp_gte: $from, timestamp_lte: $to }
      orderBy: "timestamp"
      orderDirection: "asc"
      limit: 1000
    ) {
      items {
        kind
        modelId
        meta
        timestamp
      }
    }
  }
`;

// =============================================================================
// USER PROFILE — owned models + earned badges
// =============================================================================
export const USER_PROFILE = /* GraphQL */ `
  query UserProfile($user: String!) {
    models(where: { creator: $user }) {
      items {
        id
        pipelineTag
        framework
        totalInferences
        ratingSum
        ratingCount
        averageRatingX100
      }
    }
    badges(
      where: { user: $user }
      orderBy: "awardedAt"
      orderDirection: "desc"
    ) {
      items {
        id
        kind
        awardedAt
      }
    }
  }
`;

// =============================================================================
// NODE LEADERBOARD — reputation sort
// =============================================================================
// NOTE: filters out the lit-operator node (endpoint === "lit-operator") at
// the UI layer — see 03_INFRA.md §6.3. GraphQL doesn't support "exclude
// this value" natively, so we over-fetch limit=20 and drop client-side.
// =============================================================================
export const NODE_LEADERBOARD = /* GraphQL */ `
  query NodeLeaderboard {
    computeNodes(
      where: { active: true }
      orderBy: "successfulCalls"
      orderDirection: "desc"
      limit: 20
    ) {
      items {
        address
        endpoint
        stake
        totalCalls
        successfulCalls
        medianLatencyMs
        registeredAt
      }
    }
  }
`;

// =============================================================================
// TAG CLOUD — popular tags, sorted by model count
// =============================================================================
export const TAG_CLOUD = /* GraphQL */ `
  query TagCloud {
    tags(orderBy: "modelCount", orderDirection: "desc", limit: 40) {
      items {
        name
        modelCount
      }
    }
  }
`;

// =============================================================================
// COMPARE MODELS — side-by-side for a small N (usually 2-4)
// =============================================================================
export const COMPARE_MODELS = /* GraphQL */ `
  query CompareModels($ids: [BigInt!]!) {
    models(where: { id_in: $ids }) {
      items {
        id
        pipelineTag
        framework
        license
        ratingSum
        ratingCount
        averageRatingX100
        totalInferences
        pricePerInputToken
        pricePerOutputToken
        subscriptionPricePerDay
        metadataCID
      }
    }
  }
`;

// =============================================================================
// RECENT INFERENCES — user's own call history (incl. pending + reclaimed)
// =============================================================================
// Used by the "My activity" drawer on the dashboard. Status filter intentionally
// omitted so the UI can show pending rows in the "in-flight" tab.
// =============================================================================
export const USER_INFERENCES = /* GraphQL */ `
  query UserInferences($user: String!, $limit: Int = 50) {
    inferences(
      where: { user: $user }
      orderBy: "requestedAt"
      orderDirection: "desc"
      limit: $limit
    ) {
      items {
        sessionId
        modelId
        node
        escrow
        maxTokens
        inputTokens
        outputTokens
        charged
        refunded
        resultHash
        requestedAt
        settledAt
        status
      }
    }
  }
`;

// =============================================================================
// USER SUBSCRIPTIONS — active & expired
// =============================================================================
export const USER_SUBSCRIPTIONS = /* GraphQL */ `
  query UserSubscriptions($user: String!) {
    subscriptions(
      where: { user: $user }
      orderBy: "expiry"
      orderDirection: "desc"
      limit: 100
    ) {
      items {
        id
        modelId
        expiry
        renewedAt
        totalPaid
      }
    }
  }
`;

// -----------------------------------------------------------------------------
// Ponder event handlers.
// One handler per event in docs/00_OVERVIEW.md §5.2. Every user-affecting
// state change also inserts into `userEvent` for the contribution graph.
//
// Import notes:
//   - `ponder:registry` is the virtual module exposing `ponder.on(...)`.
//   - `ponder:schema` re-exports every table defined in ponder.schema.ts.
// -----------------------------------------------------------------------------
import { ponder } from "ponder:registry";
import {
  model,
  tag,
  modelTag,
  version,
  collaborator,
  inference,
  subscription,
  rating,
  computeNode,
  userEvent,
  badge,
  walletSpend,
  walletDeposit,
  walletWithdraw,
  walletLimits,
} from "ponder:schema";

import { b32str, ue, ZERO_BYTES32, badgeKindName } from "./utils";

// =========================================================================
// ModelNFT
// =========================================================================

ponder.on("ModelNFT:ModelMinted", async ({ event, context }) => {
  // License was added to ModelMinted in review round 2 — see docs/00_OVERVIEW.md §5.2.
  const {
    tokenId,
    creator,
    modelCID,
    metadataCID,
    pipelineTag,
    framework,
    license,
  } = event.args;

  await context.db
    .insert(model)
    .values({
      id: tokenId,
      owner: creator,
      creator,
      pipelineTag: b32str(pipelineTag),
      framework: b32str(framework),
      // e.g. "MIT", "apache-2.0", "bigscience-openrail-m"
      license: b32str(license),
      modelCID,
      metadataCID,
      createdAt: event.block.timestamp,
      versionCount: 1,
    })
    .onConflictDoNothing();

  await context.db
    .insert(userEvent)
    .values({
      id: ue(event.transaction.hash, event.log.logIndex),
      user: creator,
      kind: "MINT",
      modelId: tokenId,
      timestamp: event.block.timestamp,
    })
    .onConflictDoNothing();
});

ponder.on("ModelNFT:VersionAdded", async ({ event, context }) => {
  // `metadataCID` was added to VersionAdded in review round 2 so the UI can
  // surface per-version model cards (different changelogs, different
  // hf_hub_ids per version).
  const { tokenId, versionIndex, modelCID, metadataCID, changelog } =
    event.args;

  await context.db
    .insert(version)
    .values({
      id: `${tokenId}-${versionIndex}`,
      modelId: tokenId,
      versionIndex: Number(versionIndex),
      modelCID,
      metadataCID,
      changelog,
      timestamp: event.block.timestamp,
    })
    .onConflictDoNothing();

  // Keep `model.modelCID` and `model.metadataCID` pointing at the LATEST version.
  // Earlier versions are always reachable via the `version` table.
  await context.db.update(model, { id: tokenId }).set((m) => ({
    versionCount: m.versionCount + 1,
    modelCID,
    metadataCID,
  }));

  await context.db
    .insert(userEvent)
    .values({
      id: ue(event.transaction.hash, event.log.logIndex),
      // VersionAdded is owner-only; tx.from is the owner at the time of push.
      user: event.transaction.from as `0x${string}`,
      kind: "VERSION",
      modelId: tokenId,
      timestamp: event.block.timestamp,
    })
    .onConflictDoNothing();
});

ponder.on("ModelNFT:ModelTagged", async ({ event, context }) => {
  const name = b32str(event.args.tag);

  // Upsert the tag counter.
  const existing = await context.db.find(tag, { name });
  if (existing) {
    await context.db
      .update(tag, { name })
      .set((t) => ({ modelCount: t.modelCount + 1 }));
  } else {
    await context.db
      .insert(tag)
      .values({ name, modelCount: 1 })
      .onConflictDoNothing();
  }

  await context.db
    .insert(modelTag)
    .values({ modelId: event.args.tokenId, tagName: name })
    .onConflictDoNothing();
});

// Keep `owner` current. The mint path is handled by ModelMinted above, so we
// skip Transfer from address(0). Burn is also skipped because we never burn
// ModelNFTs (no burn function exists on the contract).
ponder.on("ModelNFT:Transfer", async ({ event, context }) => {
  const { from, to, tokenId } = event.args;
  if (from === "0x0000000000000000000000000000000000000000") return;
  if (to === "0x0000000000000000000000000000000000000000") return;
  await context.db.update(model, { id: tokenId }).set({ owner: to });
});

// =========================================================================
// Marketplace
// =========================================================================

ponder.on("Marketplace:ModelListed", async ({ event, context }) => {
  const { tokenId, ppIn, ppOut, subDay } = event.args;
  // Unlist convention (00_OVERVIEW.md §5.2): Marketplace re-emits
  // ModelListed(tokenId, 0, 0, 0) on unlist. All-zero prices ⇒ listed=false.
  // Listing with literal zero prices is disallowed on-chain, so this is an
  // unambiguous signal.
  const isListed = ppIn > 0n || ppOut > 0n || subDay > 0n;

  await context.db.update(model, { id: tokenId }).set({
    pricePerInputToken: ppIn,
    pricePerOutputToken: ppOut,
    subscriptionPricePerDay: subDay,
    listed: isListed,
  });
});

ponder.on("Marketplace:CollaboratorsSet", async ({ event, context }) => {
  const { tokenId, payees, bps } = event.args;
  // Replace-all semantics: upsert new rows; stale rows for addresses no longer
  // in the set are not auto-deleted. Since MAX_COLLABORATORS=10 and the
  // contract only fires this event when the owner calls `setCollaborators`,
  // the stale rows are harmless at hackathon scope. Frontend filters by the
  // event rather than the table if it needs strict current state.
  for (let i = 0; i < payees.length; i++) {
    await context.db
      .insert(collaborator)
      .values({
        id: `${tokenId}-${payees[i]!.toLowerCase()}`,
        modelId: tokenId,
        address: payees[i]!,
        bps: bps[i]!,
      })
      .onConflictDoUpdate({ bps: bps[i]! });
  }
});

// Track payouts per payee so frontend can render "earnings" on profile pages.
// Distributed fires once per payee per settlement (and per subscribe()).
ponder.on("Marketplace:Distributed", async ({ event, context }) => {
  // kind: 0=protocol, 1=node, 2=creator/collab (see 00_OVERVIEW.md §5.2)
  const { tokenId, payee, amount, kind } = event.args;
  await context.db
    .insert(userEvent)
    .values({
      id: ue(event.transaction.hash, event.log.logIndex),
      user: payee,
      kind: "EARNED",
      modelId: tokenId,
      meta: JSON.stringify({ amount: amount.toString(), kind: Number(kind) }),
      timestamp: event.block.timestamp,
    })
    .onConflictDoNothing();
});

ponder.on("Marketplace:Subscribed", async ({ event, context }) => {
  const { user, tokenId, expiry, paid } = event.args;
  const id = `${tokenId}-${user.toLowerCase()}`;

  await context.db
    .insert(subscription)
    .values({
      id,
      modelId: tokenId,
      user,
      expiry: BigInt(expiry),
      renewedAt: event.block.timestamp,
      totalPaid: paid,
    })
    .onConflictDoUpdate((s) => ({
      expiry: BigInt(expiry),
      renewedAt: event.block.timestamp,
      totalPaid: s.totalPaid + paid,
    }));

  await context.db
    .insert(userEvent)
    .values({
      id: ue(event.transaction.hash, event.log.logIndex),
      user,
      kind: "SUBSCRIBE",
      modelId: tokenId,
      timestamp: event.block.timestamp,
      meta: JSON.stringify({
        expiry: expiry.toString(),
        paid: paid.toString(),
      }),
    })
    .onConflictDoNothing();
});

ponder.on("Marketplace:InferenceRequested", async ({ event, context }) => {
  const { sessionId, tokenId, user, node, maxTokens, escrow } = event.args;

  await context.db
    .insert(inference)
    .values({
      sessionId,
      modelId: tokenId,
      user,
      node,
      escrow,
      maxTokens: Number(maxTokens),
      requestedAt: event.block.timestamp,
      status: "pending",
      charged: 0n,
      refunded: 0n,
    })
    .onConflictDoNothing();

  await context.db
    .insert(userEvent)
    .values({
      id: ue(event.transaction.hash, event.log.logIndex),
      user,
      kind: "INFERENCE",
      modelId: tokenId,
      timestamp: event.block.timestamp,
    })
    .onConflictDoNothing();
});

ponder.on("Marketplace:InferenceSettled", async ({ event, context }) => {
  const {
    sessionId,
    inputTokens,
    outputTokens,
    charged,
    refunded,
    resultHash,
  } = event.args;

  const inf = await context.db.find(inference, { sessionId });
  // Stale event (shouldn't happen; InferenceRequested is always emitted first).
  if (!inf) return;

  // Discriminator: `reclaimExpiredSession` always emits `resultHash == bytes32(0)`,
  // whereas `settleInference` always embeds a real keccak256. Checking resultHash is
  // correct even when the reclaimed session had escrow=0 (subscriber case) and both
  // `charged` and `refunded` are zero. See 01_CONTRACTS.md §4.6.
  const isReclaim = resultHash === ZERO_BYTES32;
  const status = isReclaim ? "reclaimed" : "settled";

  await context.db.update(inference, { sessionId }).set({
    inputTokens: Number(inputTokens),
    outputTokens: Number(outputTokens),
    charged,
    refunded,
    resultHash,
    settledAt: event.block.timestamp,
    status,
  });

  if (!isReclaim) {
    await context.db.update(model, { id: inf.modelId }).set((m) => ({
      totalInferences: m.totalInferences + 1n,
      totalRevenue: m.totalRevenue + charged,
    }));
  } else {
    // Credit-back event on the user's contribution graph — useful for demo
    // when showing "session timed out, funds refunded".
    await context.db
      .insert(userEvent)
      .values({
        id: ue(event.transaction.hash, event.log.logIndex),
        user: inf.user,
        kind: "RECLAIM",
        modelId: inf.modelId,
        timestamp: event.block.timestamp,
      })
      .onConflictDoNothing();
  }
});

// =========================================================================
// Reputation
// =========================================================================

ponder.on("Reputation:ModelRated", async ({ event, context }) => {
  const { tokenId, user, score } = event.args;

  await context.db
    .insert(rating)
    .values({
      id: `${tokenId}-${user.toLowerCase()}`,
      modelId: tokenId,
      user,
      score: Number(score),
      ratedAt: event.block.timestamp,
    })
    .onConflictDoUpdate({
      score: Number(score),
      ratedAt: event.block.timestamp,
    });

  await context.db.update(model, { id: tokenId }).set((m) => {
    const newSum = m.ratingSum + BigInt(score);
    const newCount = m.ratingCount + 1;
    return {
      ratingSum: newSum,
      ratingCount: newCount,
      averageRatingX100: Math.floor(Number((newSum * 100n) / BigInt(newCount))),
    };
  });

  await context.db
    .insert(userEvent)
    .values({
      id: ue(event.transaction.hash, event.log.logIndex),
      user,
      kind: "RATE",
      modelId: tokenId,
      meta: JSON.stringify({ score: Number(score) }),
      timestamp: event.block.timestamp,
    })
    .onConflictDoNothing();
});

// =========================================================================
// ComputeRegistry
// =========================================================================

ponder.on("ComputeRegistry:NodeRegistered", async ({ event, context }) => {
  const { node, endpoint, stake } = event.args;
  // Note: `tasks` is also in the event args but we don't store it — the
  // on-chain `nodesByTask[tag]` array is the only selector the UI needs, and
  // it's queryable via a contract read when the profile page wants the task
  // list for a single node. Keeps the indexer schema lean.

  await context.db
    .insert(computeNode)
    .values({
      address: node,
      endpoint,
      stake,
      registeredAt: event.block.timestamp,
    })
    .onConflictDoUpdate({
      endpoint,
      stake,
      active: true,
    });
});

ponder.on("ComputeRegistry:NodeDeregistered", async ({ event, context }) => {
  await context.db
    .update(computeNode, { address: event.args.node })
    .set({ active: false, stake: 0n });
});

ponder.on("ComputeRegistry:CallRecorded", async ({ event, context }) => {
  const { node, success, latencyMs } = event.args;
  await context.db.update(computeNode, { address: node }).set((n) => ({
    totalCalls: n.totalCalls + 1n,
    successfulCalls: n.successfulCalls + (success ? 1n : 0n),
    // First-sample seed: when prev == 0, adopt the observed latency directly
    // (otherwise a brand-new node shows `latency / 10` until ~50 calls
    // converge). See SCHEMAS.md §2.6 — this formula is the canonical one.
    medianLatencyMs:
      n.medianLatencyMs === 0
        ? Number(latencyMs)
        : Math.floor((n.medianLatencyMs * 9 + Number(latencyMs)) / 10),
  }));
});

// =========================================================================
// BadgeSBT
// =========================================================================

ponder.on("BadgeSBT:BadgeAwarded", async ({ event, context }) => {
  // `tokenId` here is the SBT token id, NOT a model NFT tokenId.
  // See 01_CONTRACTS.md §4.4 clarifying note.
  const { user, kind, tokenId } = event.args;

  await context.db
    .insert(badge)
    .values({
      id: tokenId,
      user,
      kind: badgeKindName(kind),
      awardedAt: event.block.timestamp,
    })
    .onConflictDoNothing();

  await context.db
    .insert(userEvent)
    .values({
      id: ue(event.transaction.hash, event.log.logIndex),
      user,
      kind: "BADGE",
      timestamp: event.block.timestamp,
      meta: JSON.stringify({ badgeKind: badgeKindName(kind) }),
    })
    .onConflictDoNothing();
});

// =========================================================================
// UserWallet (SCHEMA 0.3.0)
// =========================================================================

ponder.on("UserWallet:WalletSpend", async ({ event, context }) => {
  const { user, target, amount, selector, newBalance } = event.args;

  await context.db
    .insert(walletSpend)
    .values({
      id: ue(event.transaction.hash, event.log.logIndex),
      user,
      target,
      amount,
      selector,
      newBalance,
      timestamp: event.block.timestamp,
    })
    .onConflictDoNothing();

  await context.db
    .insert(userEvent)
    .values({
      id: `ws-${ue(event.transaction.hash, event.log.logIndex)}`,
      user,
      kind: "WALLET_SPEND",
      timestamp: event.block.timestamp,
      meta: JSON.stringify({ target, amount: amount.toString(), selector }),
    })
    .onConflictDoNothing();
});

ponder.on("UserWallet:LimitsSet", async ({ event, context }) => {
  const { user, dailyLimit, monthlyLimit } = event.args;

  await context.db
    .insert(walletLimits)
    .values({
      id: user,
      dailyLimit,
      monthlyLimit,
      updatedAt: event.block.timestamp,
    })
    .onConflictDoUpdate({
      dailyLimit,
      monthlyLimit,
      updatedAt: event.block.timestamp,
    });
});

ponder.on("UserWallet:Deposited", async ({ event, context }) => {
  const { user, amount, newBalance } = event.args;

  await context.db
    .insert(walletDeposit)
    .values({
      id: ue(event.transaction.hash, event.log.logIndex),
      user,
      amount,
      newBalance,
      timestamp: event.block.timestamp,
    })
    .onConflictDoNothing();

  await context.db
    .insert(userEvent)
    .values({
      id: `wd-${ue(event.transaction.hash, event.log.logIndex)}`,
      user,
      kind: "WALLET_DEPOSIT",
      timestamp: event.block.timestamp,
      meta: JSON.stringify({ amount: amount.toString() }),
    })
    .onConflictDoNothing();
});

ponder.on("UserWallet:Withdrew", async ({ event, context }) => {
  const { user, amount, newBalance } = event.args;

  await context.db
    .insert(walletWithdraw)
    .values({
      id: ue(event.transaction.hash, event.log.logIndex),
      user,
      amount,
      newBalance,
      timestamp: event.block.timestamp,
    })
    .onConflictDoNothing();

  await context.db
    .insert(userEvent)
    .values({
      id: `ww-${ue(event.transaction.hash, event.log.logIndex)}`,
      user,
      kind: "WALLET_WITHDRAW",
      timestamp: event.block.timestamp,
      meta: JSON.stringify({ amount: amount.toString() }),
    })
    .onConflictDoNothing();
});

ponder.on("UserWallet:Credited", async ({ event, context }) => {
  const { user, amount } = event.args;

  await context.db
    .insert(userEvent)
    .values({
      id: `wc-${ue(event.transaction.hash, event.log.logIndex)}`,
      user,
      kind: "WALLET_CREDITED",
      timestamp: event.block.timestamp,
      meta: JSON.stringify({ amount: amount.toString() }),
    })
    .onConflictDoNothing();
});

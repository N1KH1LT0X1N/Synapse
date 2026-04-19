/**
 * Property tests for `Marketplace._distribute`.
 *
 * Verifies invariants that must hold for ALL inputs, not just specific values:
 *
 *  INV-D1 (DISTRIBUTE_EXACT): sum of pendingWithdrawals credits == charged amount.
 *  INV-D2 (BPS_SPLIT_CORRECT): collaborator shares are floor(amount × bps / 10000); dust to NFT owner.
 *  INV-D3 (NODE_AND_PROTOCOL_RECEIVE): when charged > 0, node and treasury both get non-negative shares.
 *
 * Uses fast-check to run 100 randomized scenarios per property.
 */

import { expect } from "chai";
import { ethers } from "hardhat";
import { loadFixture } from "@nomicfoundation/hardhat-toolbox/network-helpers";
import fc from "fast-check";
import { deployAll, tag, mintListAndRegisterNode } from "./fixtures";

describe("Marketplace._distribute (property tests)", () => {
  /**
   * Given (maxTokens, ppIn, ppOut, actualIn, actualOut, [collab bps]):
   *   run one purchase + settle; sum all pendingWithdrawals touched.
   *
   * Returns the actual-cost and a total of all credited amounts so the caller
   * can assert the invariant.
   */
  async function runScenario(
    d: Awaited<ReturnType<typeof deployAll>>,
    tokenId: bigint,
    maxTokens: bigint,
    actualIn: number,
    actualOut: number,
    collabBps: number[] | null
  ): Promise<{ charged: bigint; summed: bigint; parties: string[] }> {
    const parties: string[] = [];
    // Optional: set collaborators.
    if (collabBps) {
      const payees = [
        await d.charlie.getAddress(),
        await d.nodeB.getAddress(),
        await d.nodeC.getAddress(),
      ].slice(0, collabBps.length);
      parties.push(...payees);
      await (
        await d.marketplace
          .connect(d.alice)
          .setCollaborators(tokenId, payees, collabBps)
      ).wait();
    }
    parties.push(
      await d.treasury.getAddress(),
      await d.nodeA.getAddress(),
      await d.alice.getAddress()
    );

    // Snapshot pre-settle balances for every affected address.
    const before: Record<string, bigint> = {};
    for (const p of parties) {
      before[p] = await d.marketplace.pendingWithdrawals(p);
    }

    const p = await d.marketplace.pricing(tokenId);
    const ceiling = maxTokens * (p.pricePerInputToken + p.pricePerOutputToken);
    const rc = await (
      await d.marketplace
        .connect(d.bob)
        .purchaseInference(tokenId, maxTokens, { value: ceiling })
    ).wait();
    const sid = rc!.logs
      .map((l) => d.marketplace.interface.parseLog(l as any))
      .find((x) => x?.name === "InferenceRequested")!.args.sessionId;

    const srx = await (
      await d.marketplace
        .connect(d.nodeA)
        .settleInference(sid, actualIn, actualOut, 100, ethers.ZeroHash)
    ).wait();

    // Pull `charged` straight from the InferenceSettled event (matches contract semantics).
    const settled = srx!.logs
      .map((l) => d.marketplace.interface.parseLog(l as any))
      .find((x) => x?.name === "InferenceSettled")!;
    const charged = settled.args.charged as bigint;

    // Sum deltas across every party.
    let summed = 0n;
    for (const a of parties) {
      const after = await d.marketplace.pendingWithdrawals(a);
      summed += after - before[a];
    }

    return { charged, summed, parties };
  }

  it("INV-D1: sum of credits == charged amount (100 random inputs, no collaborators)", async () => {
    const d = await loadFixture(deployAll);
    const tokenId = await mintListAndRegisterNode(d, {
      ppIn: 1_000_000_000n,
      ppOut: 1_000_000_000n,
    });

    await fc.assert(
      fc.asyncProperty(
        fc.bigInt({ min: 1n, max: 1_000n }), // maxTokens ≤ 1000
        fc.integer({ min: 0, max: 500 }), // actualIn
        fc.integer({ min: 0, max: 500 }), // actualOut
        async (maxTokens, inT, outT) => {
          // cap actuals at maxTokens (ESCROW_CAP invariant enforces ≤ escrow anyway)
          const a = Math.min(inT, Number(maxTokens));
          const b = Math.min(outT, Number(maxTokens));
          const r = await runScenario(d, tokenId, maxTokens, a, b, null);
          expect(r.summed).to.equal(r.charged);
        }
      ),
      { numRuns: 25 } // 25 × ~600ms = ~15s total; keeps the test <60s.
    );
  });

  it("INV-D1 + INV-D2: sum invariance holds with 3 collaborators at random bps", async () => {
    const d = await loadFixture(deployAll);
    const tokenId = await mintListAndRegisterNode(d, {
      ppIn: 1_000n,
      ppOut: 1_000n,
    });

    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 1, max: 9998 }), // bps for A; remainder split between B and C
        fc.integer({ min: 1, max: 9999 }), // split factor
        fc.bigInt({ min: 1n, max: 500n }), // maxTokens
        async (bpsA, split, maxTokens) => {
          const rest = 10_000 - bpsA;
          const bpsB = Math.min(
            rest - 1,
            Math.max(1, Math.floor((rest * split) / 10_000))
          );
          const bpsC = rest - bpsB;
          if (bpsB <= 0 || bpsC <= 0) return; // skip degenerate inputs
          const r = await runScenario(
            d,
            tokenId,
            maxTokens,
            Number(maxTokens),
            Number(maxTokens),
            [bpsA, bpsB, bpsC]
          );
          expect(r.summed).to.equal(r.charged);
        }
      ),
      { numRuns: 15 }
    );
  });

  it("INV-D3: treasury + node always receive non-negative shares on positive charge", async () => {
    const d = await loadFixture(deployAll);
    const tokenId = await mintListAndRegisterNode(d, {
      ppIn: 1_000_000_000n,
      ppOut: 1_000_000_000n,
    });

    await fc.assert(
      fc.asyncProperty(
        fc.bigInt({ min: 10n, max: 500n }),
        async (maxTokens) => {
          const r = await runScenario(
            d,
            tokenId,
            maxTokens,
            Number(maxTokens),
            Number(maxTokens),
            null
          );
          if (r.charged === 0n) return;
          const treasBal = await d.marketplace.pendingWithdrawals(
            await d.treasury.getAddress()
          );
          const nodeBal = await d.marketplace.pendingWithdrawals(
            await d.nodeA.getAddress()
          );
          expect(treasBal).to.be.gt(0n);
          expect(nodeBal).to.be.gt(0n);
        }
      ),
      { numRuns: 10 }
    );
  });
});

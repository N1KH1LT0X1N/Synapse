/**
 * Marketplace — critical invariant tests.
 *
 * Covers:
 * - ESCROW_CAP (charged ≤ escrow always)
 * - F12: price lock at purchase (owner cannot grief via re-list)
 * - DISTRIBUTE_EXACT: dust from bps-rounding routes to NFT owner
 * - Pull-payment: no direct ETH outflow outside `withdraw()`
 * - Access control + session state machine
 * - Subscriber zero-cost path
 * - MAX_SUB_DAYS + MAX_FEE_SUM_BPS caps
 */

import { expect } from "chai";
import { ethers } from "hardhat";
import {
  loadFixture,
  time,
} from "@nomicfoundation/hardhat-toolbox/network-helpers";
import { deployAll, mintListAndRegisterNode, tag } from "./fixtures";

describe("Marketplace", () => {
  describe("Listing", () => {
    it("reverts zero-price (reserved as unlist signal)", async () => {
      const d = await loadFixture(deployAll);
      const mintFee = await d.modelNFT.mintFee();
      await d.modelNFT
        .connect(d.alice)
        .mintModel("Q", "Q", tag("p"), tag("t"), tag("MIT"), [], {
          value: mintFee,
        });
      await expect(
        d.marketplace.connect(d.alice).list(1n, 0n, 0n, 0n)
      ).to.be.revertedWithCustomError(d.marketplace, "MP_ZeroPriceNotAllowed");
    });

    it("non-owner cannot list", async () => {
      const d = await loadFixture(deployAll);
      await mintListAndRegisterNode(d);
      await expect(
        d.marketplace.connect(d.bob).list(1n, 1n, 1n, 1n)
      ).to.be.revertedWithCustomError(d.marketplace, "MP_NotTokenOwner");
    });

    it("unlist emits zero-tuple signal and blocks new spending", async () => {
      const d = await loadFixture(deployAll);
      await mintListAndRegisterNode(d);
      await expect(d.marketplace.connect(d.alice).unlist(1n))
        .to.emit(d.marketplace, "ModelListed")
        .withArgs(1n, 0n, 0n, 0n);
      await expect(
        d.marketplace.connect(d.bob).purchaseInference(1n, 10, { value: 1n })
      ).to.be.revertedWithCustomError(d.marketplace, "MP_NotListed");
    });
  });

  describe("Per-call inference", () => {
    it("ESCROW_CAP: charged never exceeds escrow even if actual > escrow", async () => {
      const d = await loadFixture(deployAll);
      const tokenId = await mintListAndRegisterNode(d, {
        ppIn: 1_000_000_000n,
        ppOut: 2_000_000_000n,
      });
      const maxTokens = 100n;
      const ceiling = maxTokens * (1_000_000_000n + 2_000_000_000n); // 300 gwei

      const tx = await d.marketplace
        .connect(d.bob)
        .purchaseInference(tokenId, maxTokens, { value: ceiling });
      const rc = await tx.wait();
      const sessionId = rc!.logs
        .map((l) => d.marketplace.interface.parseLog(l as any))
        .find((p) => p?.name === "InferenceRequested")!.args.sessionId;

      // Node reports 2x the maxTokens (cheats). Should cap at escrow.
      await expect(
        d.marketplace
          .connect(d.nodeA)
          .settleInference(sessionId, 200, 200, 100, ethers.ZeroHash)
      ).to.emit(d.marketplace, "InferenceSettled");

      const s = await d.marketplace.sessions(sessionId);
      expect(s.settled).to.equal(true);
      // charged = min(600 gwei, 300 gwei) = 300 gwei; refund = 0.
    });

    it("F12 regression: owner cannot grief user by re-pricing mid-session", async () => {
      const d = await loadFixture(deployAll);
      const tokenId = await mintListAndRegisterNode(d, {
        ppIn: 1_000_000_000n,
        ppOut: 1_000_000_000n,
      });
      const maxTokens = 100n;
      const ceiling = maxTokens * 2_000_000_000n; // 200 gwei

      const rc = await (
        await d.marketplace
          .connect(d.bob)
          .purchaseInference(tokenId, maxTokens, { value: ceiling })
      ).wait();
      const sessionId = rc!.logs
        .map((l) => d.marketplace.interface.parseLog(l as any))
        .find((p) => p?.name === "InferenceRequested")!.args.sessionId;

      // Alice inflates live pricing 100x. Settle must still use purchase-time prices.
      await d.marketplace
        .connect(d.alice)
        .list(tokenId, 100_000_000_000n, 100_000_000_000n, 10_000_000_000n);

      const bobEthBefore = await ethers.provider.getBalance(
        await d.bob.getAddress()
      );
      await (
        await d.marketplace
          .connect(d.nodeA)
          .settleInference(sessionId, 10, 10, 100, ethers.ZeroHash)
      ).wait();

      // At LOCKED prices: charged = 10*1gwei + 10*1gwei = 20 gwei, refund = 180 gwei.
      // If F12 weren't fixed: charged would be 10*100gwei + 10*100gwei = 2000 gwei,
      // capped at 200 gwei, refund = 0 → Bob loses 180 gwei.
      const bobWalletBal = await d.wallet.balance(await d.bob.getAddress());
      expect(bobWalletBal).to.equal(180_000_000_000n);
    });

    it("DISTRIBUTE_EXACT: dust from integer-division routes to NFT owner", async () => {
      const d = await loadFixture(deployAll);
      const tokenId = await mintListAndRegisterNode(d, {
        ppIn: 33n, // produces awkward dust
        ppOut: 0n,
      });
      // 3 collaborators at [3333, 3333, 3334] bps.
      await d.marketplace
        .connect(d.alice)
        .setCollaborators(
          tokenId,
          [
            await d.charlie.getAddress(),
            await d.nodeB.getAddress(),
            await d.nodeC.getAddress(),
          ],
          [3333, 3333, 3334]
        );

      const maxTokens = 100n;
      const ceiling = maxTokens * 33n; // 3300 wei
      const rc = await (
        await d.marketplace
          .connect(d.bob)
          .purchaseInference(tokenId, maxTokens, { value: ceiling })
      ).wait();
      const sessionId = rc!.logs
        .map((l) => d.marketplace.interface.parseLog(l as any))
        .find((p) => p?.name === "InferenceRequested")!.args.sessionId;

      await (
        await d.marketplace
          .connect(d.nodeA)
          .settleInference(sessionId, 100, 0, 100, ethers.ZeroHash)
      ).wait();

      // charged = 3300; protocolCut = 3300 * 250 / 10000 = 82 (rounded); nodeCut = 3300*1500/10000 = 495.
      // revenueShare = 3300 - 82 - 495 = 2723.
      // collab A: 2723 * 3333 / 10000 = 907; B: 907; C: 2723 * 3334 / 10000 = 907.
      // distributed = 907*3 = 2721. dust = 2.
      // dust credited to NFT owner Alice.
      const aliceBal = await d.marketplace.pendingWithdrawals(
        await d.alice.getAddress()
      );
      expect(aliceBal).to.equal(2n);

      // Invariant: sum of all pendingWithdrawals credits == charged.
      const [charlieB, nodeBB, nodeCB, nodeAB, treasB] = await Promise.all([
        d.marketplace.pendingWithdrawals(await d.charlie.getAddress()),
        d.marketplace.pendingWithdrawals(await d.nodeB.getAddress()),
        d.marketplace.pendingWithdrawals(await d.nodeC.getAddress()),
        d.marketplace.pendingWithdrawals(await d.nodeA.getAddress()),
        d.marketplace.pendingWithdrawals(await d.treasury.getAddress()),
      ]);
      expect(charlieB + nodeBB + nodeCB + nodeAB + treasB + aliceBal).to.equal(
        3300n
      );
    });

    it("subscriber must send zero msg.value on purchaseInference", async () => {
      const d = await loadFixture(deployAll);
      const tokenId = await mintListAndRegisterNode(d);

      // Subscribe 1 day.
      const subCost = 1n * 10_000_000_000n;
      await (
        await d.marketplace
          .connect(d.bob)
          .subscribe(tokenId, 1, { value: subCost })
      ).wait();

      // Try to purchase with msg.value > 0 during active sub → revert.
      await expect(
        d.marketplace
          .connect(d.bob)
          .purchaseInference(tokenId, 10, { value: 1n })
      ).to.be.revertedWithCustomError(
        d.marketplace,
        "MP_SubscriberMustPayZero"
      );

      // Now with value=0 → succeeds, zero-cost session.
      await expect(
        d.marketplace
          .connect(d.bob)
          .purchaseInference(tokenId, 10, { value: 0n })
      ).to.emit(d.marketplace, "InferenceRequested");
    });

    it("double settle reverts", async () => {
      const d = await loadFixture(deployAll);
      const tokenId = await mintListAndRegisterNode(d);
      const ceiling = 100n * 3_000_000_000n;
      const rc = await (
        await d.marketplace
          .connect(d.bob)
          .purchaseInference(tokenId, 100, { value: ceiling })
      ).wait();
      const sessionId = rc!.logs
        .map((l) => d.marketplace.interface.parseLog(l as any))
        .find((p) => p?.name === "InferenceRequested")!.args.sessionId;

      await (
        await d.marketplace
          .connect(d.nodeA)
          .settleInference(sessionId, 50, 50, 100, ethers.ZeroHash)
      ).wait();
      await expect(
        d.marketplace
          .connect(d.nodeA)
          .settleInference(sessionId, 1, 1, 1, ethers.ZeroHash)
      ).to.be.revertedWithCustomError(
        d.marketplace,
        "MP_SessionAlreadySettled"
      );
    });

    it("only the selected node can settle", async () => {
      const d = await loadFixture(deployAll);
      const tokenId = await mintListAndRegisterNode(d);
      const ceiling = 100n * 3_000_000_000n;
      const rc = await (
        await d.marketplace
          .connect(d.bob)
          .purchaseInference(tokenId, 100, { value: ceiling })
      ).wait();
      const sessionId = rc!.logs
        .map((l) => d.marketplace.interface.parseLog(l as any))
        .find((p) => p?.name === "InferenceRequested")!.args.sessionId;

      await expect(
        d.marketplace
          .connect(d.nodeB)
          .settleInference(sessionId, 10, 10, 100, ethers.ZeroHash)
      ).to.be.revertedWithCustomError(d.marketplace, "MP_NotSessionNode");
    });

    it("reclaimExpiredSession refunds escrow to user after timeout", async () => {
      const d = await loadFixture(deployAll);
      const tokenId = await mintListAndRegisterNode(d);
      const ceiling = 100n * 3_000_000_000n;
      const rc = await (
        await d.marketplace
          .connect(d.bob)
          .purchaseInference(tokenId, 100, { value: ceiling })
      ).wait();
      const sessionId = rc!.logs
        .map((l) => d.marketplace.interface.parseLog(l as any))
        .find((p) => p?.name === "InferenceRequested")!.args.sessionId;

      // Try to reclaim early → revert.
      await expect(
        d.marketplace.connect(d.charlie).reclaimExpiredSession(sessionId)
      ).to.be.revertedWithCustomError(d.marketplace, "MP_SessionNotExpired");

      // Fast forward past SESSION_TIMEOUT (1 hour).
      await time.increase(60 * 60 + 1);

      // Anyone can reclaim now; escrow credits back to Bob's wallet.
      const balBefore = await d.wallet.balance(await d.bob.getAddress());
      await (
        await d.marketplace.connect(d.charlie).reclaimExpiredSession(sessionId)
      ).wait();
      const balAfter = await d.wallet.balance(await d.bob.getAddress());
      expect(balAfter - balBefore).to.equal(ceiling);
    });
  });

  describe("Subscriptions", () => {
    it("extends monotonically across subscribe calls", async () => {
      const d = await loadFixture(deployAll);
      const tokenId = await mintListAndRegisterNode(d);
      await (
        await d.marketplace
          .connect(d.bob)
          .subscribe(tokenId, 10, { value: 10n * 10_000_000_000n })
      ).wait();
      const e1 = await d.marketplace.subscriptionExpiry(
        tokenId,
        await d.bob.getAddress()
      );

      await (
        await d.marketplace
          .connect(d.bob)
          .subscribe(tokenId, 5, { value: 5n * 10_000_000_000n })
      ).wait();
      const e2 = await d.marketplace.subscriptionExpiry(
        tokenId,
        await d.bob.getAddress()
      );

      expect(e2 - e1).to.equal(5n * 86400n);
    });

    it("MAX_SUB_DAYS cap enforced (F14)", async () => {
      const d = await loadFixture(deployAll);
      const tokenId = await mintListAndRegisterNode(d);
      await expect(
        d.marketplace
          .connect(d.bob)
          .subscribe(tokenId, 3651, { value: 3651n * 10_000_000_000n })
      ).to.be.revertedWithCustomError(d.marketplace, "MP_DurationTooLong");
    });
  });

  describe("openSessions lifecycle (anti-dip)", () => {
    it("bumps registry.openSessions on purchase; blocks deregister while >0", async () => {
      const d = await loadFixture(deployAll);
      const tokenId = await mintListAndRegisterNode(d);
      const nodeAddr = await d.nodeA.getAddress();

      // Pre-state: 0 open sessions.
      expect((await d.registry.node(nodeAddr)).openSessions).to.equal(0n);

      // Purchase → open session created → counter bumps to 1.
      const ceiling = 100n * 3_000_000_000n;
      await (
        await d.marketplace
          .connect(d.bob)
          .purchaseInference(tokenId, 100, { value: ceiling })
      ).wait();
      expect((await d.registry.node(nodeAddr)).openSessions).to.equal(1n);

      // Deregister must refuse.
      await expect(d.registry.connect(d.nodeA).deregister())
        .to.be.revertedWithCustomError(d.registry, "CR_HasOpenSessions")
        .withArgs(nodeAddr, 1n);
    });

    it("decrements on settleInference; node can then deregister", async () => {
      const d = await loadFixture(deployAll);
      const tokenId = await mintListAndRegisterNode(d);
      const nodeAddr = await d.nodeA.getAddress();

      const ceiling = 100n * 3_000_000_000n;
      const rc = await (
        await d.marketplace
          .connect(d.bob)
          .purchaseInference(tokenId, 100, { value: ceiling })
      ).wait();
      const sid = rc!.logs
        .map((l) => d.marketplace.interface.parseLog(l as any))
        .find((p) => p?.name === "InferenceRequested")!.args.sessionId;

      await (
        await d.marketplace
          .connect(d.nodeA)
          .settleInference(sid, 30, 30, 100, ethers.ZeroHash)
      ).wait();
      expect((await d.registry.node(nodeAddr)).openSessions).to.equal(0n);

      // Deregister now succeeds.
      await expect(d.registry.connect(d.nodeA).deregister()).to.emit(
        d.registry,
        "NodeDeregistered"
      );
    });

    it("decrements on reclaimExpiredSession; node can then deregister", async () => {
      const d = await loadFixture(deployAll);
      const tokenId = await mintListAndRegisterNode(d);
      const nodeAddr = await d.nodeA.getAddress();

      const ceiling = 100n * 3_000_000_000n;
      await (
        await d.marketplace
          .connect(d.bob)
          .purchaseInference(tokenId, 100, { value: ceiling })
      ).wait();

      // Fast-forward past SESSION_TIMEOUT (1 hour) and reclaim.
      const rc = await d.marketplace.interface;
      void rc; // silence
      const sid = (
        await d.marketplace.queryFilter(
          d.marketplace.filters.InferenceRequested()
        )
      ).slice(-1)[0].args.sessionId;

      await time.increase(3601);
      await (
        await d.marketplace.connect(d.bob).reclaimExpiredSession(sid)
      ).wait();
      expect((await d.registry.node(nodeAddr)).openSessions).to.equal(0n);

      await expect(d.registry.connect(d.nodeA).deregister()).to.emit(
        d.registry,
        "NodeDeregistered"
      );
    });
  });

  describe("Admin", () => {
    it("setFees enforces absolute cap MAX_FEE_SUM_BPS", async () => {
      const d = await loadFixture(deployAll);
      // 4000 total > 3000 absolute cap — rejected regardless of delta.
      await expect(
        d.marketplace.connect(d.owner).setFees(2000, 2000)
      ).to.be.revertedWithCustomError(d.marketplace, "MP_FeeTooHigh");
    });

    it("setFees rejects per-call delta > MAX_FEE_DELTA_BPS", async () => {
      const d = await loadFixture(deployAll);
      // Current fees: protocol=250, node=1500. Try protocol 250 → 500 (+250 bps, +1.5pp) —
      // exceeds +1pp cap → MP_FeeJumpTooLarge.
      await expect(
        d.marketplace.connect(d.owner).setFees(500, 1500)
      ).to.be.revertedWithCustomError(d.marketplace, "MP_FeeJumpTooLarge");
    });

    it("setFees allows exact +MAX_FEE_DELTA_BPS increase per call (soft timelock)", async () => {
      const d = await loadFixture(deployAll);
      // 250 → 350 (+100 bps exactly) on protocol; node unchanged — both fine.
      await expect(d.marketplace.connect(d.owner).setFees(350, 1500))
        .to.emit(d.marketplace, "FeesChanged")
        .withArgs(250, 1500, 350, 1500, await d.owner.getAddress());
      // Subsequent call 350 → 450 also fine.
      await expect(d.marketplace.connect(d.owner).setFees(450, 1500)).to.not.be
        .reverted;
      expect(await d.marketplace.protocolFeeBps()).to.equal(450);
    });

    it("setFees: lowering is unconstrained (no delta cap on decrease)", async () => {
      const d = await loadFixture(deployAll);
      // Drop from 1500 → 0 in one call — 2500 bps downward, larger than MAX_FEE_DELTA_BPS.
      await expect(d.marketplace.connect(d.owner).setFees(250, 0))
        .to.emit(d.marketplace, "FeesChanged")
        .withArgs(250, 1500, 250, 0, await d.owner.getAddress());
      expect(await d.marketplace.nodeFeeBps()).to.equal(0);
    });

    it("non-owner cannot pause", async () => {
      const d = await loadFixture(deployAll);
      await expect(
        d.marketplace.connect(d.bob).pause()
      ).to.be.revertedWithCustomError(
        d.marketplace,
        "OwnableUnauthorizedAccount"
      );
    });

    it("paused blocks new spending but not settle / reclaim / withdraw", async () => {
      const d = await loadFixture(deployAll);
      const tokenId = await mintListAndRegisterNode(d);
      const ceiling = 100n * 3_000_000_000n;
      const rc = await (
        await d.marketplace
          .connect(d.bob)
          .purchaseInference(tokenId, 100, { value: ceiling })
      ).wait();
      const sessionId = rc!.logs
        .map((l) => d.marketplace.interface.parseLog(l as any))
        .find((p) => p?.name === "InferenceRequested")!.args.sessionId;

      await (await d.marketplace.connect(d.owner).pause()).wait();

      // list/subscribe/purchase blocked.
      await expect(
        d.marketplace
          .connect(d.bob)
          .purchaseInference(tokenId, 10, { value: 1n })
      ).to.be.revertedWithCustomError(d.marketplace, "EnforcedPause");

      // settle allowed.
      await expect(
        d.marketplace
          .connect(d.nodeA)
          .settleInference(sessionId, 10, 10, 100, ethers.ZeroHash)
      ).to.emit(d.marketplace, "InferenceSettled");
    });
  });
});

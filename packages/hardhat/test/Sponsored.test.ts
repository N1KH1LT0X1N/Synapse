/**
 * Sponsored.test.ts — end-to-end flows for UserWallet.pay() → *For() variants.
 *
 * Each test proves the full relay: Bob deposits into UserWallet, encodes a
 * `*For(bob, ...)` call, pays via `wallet.pay(target, cost, data)`, and asserts
 * that the target contract attributes the action to Bob (not msg.sender/wallet).
 *
 * Also asserts that direct EOA calls to `*For` variants revert with
 * the appropriate `*_NotUserWallet` error.
 */

import { expect } from "chai";
import { ethers } from "hardhat";
import { loadFixture } from "@nomicfoundation/hardhat-toolbox/network-helpers";
import { deployAll, mintListAndRegisterNode, tag } from "./fixtures";

describe("Sponsored flows (UserWallet.pay → *For)", () => {
  // -----------------------------------------------------------------------
  // Marketplace.subscribeFor
  // -----------------------------------------------------------------------

  describe("subscribeFor", () => {
    it("Bob deposits → pay(marketplace, cost, subscribeFor) → sub recorded to Bob", async () => {
      const d = await loadFixture(deployAll);
      const tokenId = await mintListAndRegisterNode(d);
      const bob = await d.bob.getAddress();
      const mpAddr = await d.marketplace.getAddress();

      // Bob deposits into wallet.
      const depositAmt = ethers.parseEther("1");
      await (
        await d.wallet.connect(d.bob).deposit({ value: depositAmt })
      ).wait();

      // 10 gwei/day × 30 days = 300 gwei.
      const days = 30;
      const subCost = BigInt(days) * 10_000_000_000n;

      const data = d.marketplace.interface.encodeFunctionData("subscribeFor", [
        bob,
        tokenId,
        days,
      ]);

      // Expect Subscribed(user=bob, tokenId, expiry, paid=subCost).
      await expect(d.wallet.connect(d.bob).pay(mpAddr, subCost, data))
        .to.emit(d.marketplace, "Subscribed")
        .withArgs(bob, tokenId, () => true, subCost); // expiry is dynamic

      // Verify subscription is for Bob.
      expect(await d.marketplace.hasActiveSubscription(tokenId, bob)).to.equal(
        true
      );

      // Wallet balance debited.
      expect(await d.wallet.balance(bob)).to.equal(depositAmt - subCost);
    });

    it("direct EOA call to subscribeFor reverts with MP_NotUserWallet", async () => {
      const d = await loadFixture(deployAll);
      const tokenId = await mintListAndRegisterNode(d);
      const bob = await d.bob.getAddress();

      await expect(
        d.marketplace
          .connect(d.bob)
          .subscribeFor(bob, tokenId, 1, { value: 10_000_000_000n })
      ).to.be.revertedWithCustomError(d.marketplace, "MP_NotUserWallet");
    });
  });

  // -----------------------------------------------------------------------
  // Marketplace.purchaseInferenceFor
  // -----------------------------------------------------------------------

  describe("purchaseInferenceFor", () => {
    it("Bob deposits → pay(marketplace, ceiling, purchaseInferenceFor) → session for Bob; settle refunds to Bob", async () => {
      const d = await loadFixture(deployAll);
      const tokenId = await mintListAndRegisterNode(d, {
        ppIn: 1_000_000_000n,
        ppOut: 2_000_000_000n,
      });
      const bob = await d.bob.getAddress();
      const mpAddr = await d.marketplace.getAddress();

      // Deposit.
      const depositAmt = ethers.parseEther("1");
      await (
        await d.wallet.connect(d.bob).deposit({ value: depositAmt })
      ).wait();

      const maxTokens = 100;
      const ceiling = BigInt(maxTokens) * (1_000_000_000n + 2_000_000_000n); // 300 gwei

      const data = d.marketplace.interface.encodeFunctionData(
        "purchaseInferenceFor",
        [bob, tokenId, maxTokens]
      );

      // pay() should emit InferenceRequested with user=bob.
      const tx = await d.wallet.connect(d.bob).pay(mpAddr, ceiling, data);
      const rc = await tx.wait();

      // Parse sessionId from InferenceRequested event.
      const reqEvent = rc!.logs
        .map((l: any) => d.marketplace.interface.parseLog(l))
        .find((p: any) => p?.name === "InferenceRequested");
      expect(reqEvent).to.not.be.undefined;
      expect(reqEvent!.args.user).to.equal(bob);
      expect(reqEvent!.args.escrow).to.equal(ceiling);

      const sessionId = reqEvent!.args.sessionId;

      // Balance debited by ceiling.
      const balAfterPay = await d.wallet.balance(bob);
      expect(balAfterPay).to.equal(depositAmt - ceiling);

      // Node settles with half the tokens → refund goes BACK to Bob's wallet via credit().
      await (
        await d.marketplace
          .connect(d.nodeA)
          .settleInference(sessionId, 50, 50, 100, ethers.ZeroHash)
      ).wait();

      // actual cost = 50 * 1gwei + 50 * 2gwei = 150 gwei. refund = 300 - 150 = 150 gwei.
      const refund = 150_000_000_000n;
      const balAfterSettle = await d.wallet.balance(bob);
      expect(balAfterSettle).to.equal(balAfterPay + refund);
    });

    it("direct EOA call to purchaseInferenceFor reverts with MP_NotUserWallet", async () => {
      const d = await loadFixture(deployAll);
      const tokenId = await mintListAndRegisterNode(d);
      const bob = await d.bob.getAddress();

      await expect(
        d.marketplace
          .connect(d.bob)
          .purchaseInferenceFor(bob, tokenId, 10, { value: 30_000_000_000n })
      ).to.be.revertedWithCustomError(d.marketplace, "MP_NotUserWallet");
    });
  });

  // -----------------------------------------------------------------------
  // ModelNFT.mintModelFor
  // -----------------------------------------------------------------------

  describe("mintModelFor", () => {
    it("Bob deposits → pay(modelNFT, mintFee, mintModelFor) → NFT owned by Bob, badge hook fires for Bob", async () => {
      const d = await loadFixture(deployAll);
      const bob = await d.bob.getAddress();
      const nftAddr = await d.modelNFT.getAddress();

      const mintFee = await d.modelNFT.mintFee();
      const depositAmt = mintFee * 2n; // extra room
      await (
        await d.wallet.connect(d.bob).deposit({ value: depositAmt })
      ).wait();

      const data = d.modelNFT.interface.encodeFunctionData("mintModelFor", [
        bob,
        "QmBobModel",
        "QmBobMeta",
        tag("pytorch"),
        tag("text-generation"),
        tag("MIT"),
        [tag("nlp")],
      ]);

      // pay() should emit ModelMinted with creator=bob.
      const tx = await d.wallet.connect(d.bob).pay(nftAddr, mintFee, data);
      const rc = await tx.wait();

      // Parse ModelMinted event.
      const mintEvent = rc!.logs
        .map((l: any) => d.modelNFT.interface.parseLog(l))
        .find((p: any) => p?.name === "ModelMinted");
      expect(mintEvent).to.not.be.undefined;
      expect(mintEvent!.args.creator).to.equal(bob);
      const tokenId = mintEvent!.args.tokenId;

      // NFT owner is Bob.
      expect(await d.modelNFT.ownerOf(tokenId)).to.equal(bob);

      // Wallet balance debited by mintFee.
      expect(await d.wallet.balance(bob)).to.equal(depositAmt - mintFee);
    });

    it("direct EOA call to mintModelFor reverts with ModelNFT_NotUserWallet", async () => {
      const d = await loadFixture(deployAll);
      const bob = await d.bob.getAddress();
      const mintFee = await d.modelNFT.mintFee();

      await expect(
        d.modelNFT
          .connect(d.bob)
          .mintModelFor(
            bob,
            "QmX",
            "QmY",
            tag("pytorch"),
            tag("text-generation"),
            tag("MIT"),
            [],
            { value: mintFee }
          )
      ).to.be.revertedWithCustomError(d.modelNFT, "ModelNFT_NotUserWallet");
    });
  });

  // -----------------------------------------------------------------------
  // ComputeRegistry.registerNodeFor
  // -----------------------------------------------------------------------

  describe("registerNodeFor", () => {
    it("Bob deposits → pay(registry, minStake, registerNodeFor) → node registered as Bob", async () => {
      const d = await loadFixture(deployAll);
      const bob = await d.bob.getAddress();
      const regAddr = await d.registry.getAddress();

      const minStake = await d.registry.MIN_STAKE();
      const depositAmt = minStake * 2n;
      await (
        await d.wallet.connect(d.bob).deposit({ value: depositAmt })
      ).wait();

      const tasks = [tag("text-generation")];
      const data = d.registry.interface.encodeFunctionData("registerNodeFor", [
        bob,
        "https://bob-node.example",
        tasks,
      ]);

      // pay() should emit NodeRegistered with node=bob.
      await expect(d.wallet.connect(d.bob).pay(regAddr, minStake, data))
        .to.emit(d.registry, "NodeRegistered")
        .withArgs(bob, "https://bob-node.example", tasks, minStake);

      // Node is active and stake attributed to Bob.
      const info = await d.registry.node(bob);
      expect(info.active).to.equal(true);
      expect(info.stake).to.equal(minStake);

      // Wallet balance debited.
      expect(await d.wallet.balance(bob)).to.equal(depositAmt - minStake);
    });

    it("direct EOA call to registerNodeFor reverts with CR_NotUserWallet", async () => {
      const d = await loadFixture(deployAll);
      const bob = await d.bob.getAddress();
      const minStake = await d.registry.MIN_STAKE();

      await expect(
        d.registry
          .connect(d.bob)
          .registerNodeFor(
            bob,
            "https://bad.example",
            [tag("text-generation")],
            { value: minStake }
          )
      ).to.be.revertedWithCustomError(d.registry, "CR_NotUserWallet");
    });
  });
});

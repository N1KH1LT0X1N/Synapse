import { expect } from "chai";
import { ethers } from "hardhat";
import { loadFixture } from "@nomicfoundation/hardhat-toolbox/network-helpers";
import { deployAll, mintListAndRegisterNode } from "./fixtures";

describe("Reputation", () => {
  async function purchaseAndSettle(
    d: Awaited<ReturnType<typeof deployAll>>,
    tokenId: bigint,
    user = d.bob
  ) {
    const ceiling = 100n * 3_000_000_000n;
    const rc = await (
      await d.marketplace
        .connect(user)
        .purchaseInference(tokenId, 100, { value: ceiling })
    ).wait();
    const sid = rc!.logs
      .map((l) => d.marketplace.interface.parseLog(l as any))
      .find((p) => p?.name === "InferenceRequested")!.args.sessionId;
    await (
      await d.marketplace
        .connect(d.nodeA)
        .settleInference(sid, 10, 10, 100, ethers.ZeroHash)
    ).wait();
  }

  it("cannot rate without first using the model", async () => {
    const d = await loadFixture(deployAll);
    const tokenId = await mintListAndRegisterNode(d);
    await expect(
      d.reputation.connect(d.bob).rateModel(tokenId, 5)
    ).to.be.revertedWithCustomError(d.reputation, "Rep_NotUsed");
  });

  it("can rate after using; cannot rate twice", async () => {
    const d = await loadFixture(deployAll);
    const tokenId = await mintListAndRegisterNode(d);
    await purchaseAndSettle(d, tokenId);

    await (await d.reputation.connect(d.bob).rateModel(tokenId, 5)).wait();
    expect(await d.reputation.totalRatings(tokenId)).to.equal(1n);
    expect(await d.reputation.averageRating(tokenId)).to.equal(500n); // 5.00 × 100

    await expect(
      d.reputation.connect(d.bob).rateModel(tokenId, 3)
    ).to.be.revertedWithCustomError(d.reputation, "Rep_AlreadyRated");
  });

  it("score out of range reverts", async () => {
    const d = await loadFixture(deployAll);
    const tokenId = await mintListAndRegisterNode(d);
    await purchaseAndSettle(d, tokenId);
    await expect(
      d.reputation.connect(d.bob).rateModel(tokenId, 0)
    ).to.be.revertedWithCustomError(d.reputation, "Rep_ScoreOutOfRange");
    await expect(
      d.reputation.connect(d.bob).rateModel(tokenId, 6)
    ).to.be.revertedWithCustomError(d.reputation, "Rep_ScoreOutOfRange");
  });

  it("usageCount increments on every inference", async () => {
    const d = await loadFixture(deployAll);
    const tokenId = await mintListAndRegisterNode(d);
    await purchaseAndSettle(d, tokenId);
    await purchaseAndSettle(d, tokenId);
    await purchaseAndSettle(d, tokenId);
    expect(await d.reputation.usageCount(tokenId)).to.equal(3n);
  });

  it("onInferenceServed is onlyMarketplace", async () => {
    const d = await loadFixture(deployAll);
    await expect(
      d.reputation
        .connect(d.bob)
        .onInferenceServed(1n, await d.bob.getAddress())
    ).to.be.revertedWithCustomError(d.reputation, "Rep_OnlyMarketplace");
  });
});

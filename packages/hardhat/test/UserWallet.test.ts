import { expect } from "chai";
import { ethers } from "hardhat";
import { loadFixture, time } from "@nomicfoundation/hardhat-toolbox/network-helpers";
import { deployAll, mintListAndRegisterNode } from "./fixtures";

describe("UserWallet", () => {
  it("deposit + withdraw roundtrip", async () => {
    const d = await loadFixture(deployAll);
    const bob = await d.bob.getAddress();
    await (await d.wallet.connect(d.bob).deposit({ value: 1_000_000n })).wait();
    expect(await d.wallet.balance(bob)).to.equal(1_000_000n);
    await (await d.wallet.connect(d.bob).withdraw(400_000n)).wait();
    expect(await d.wallet.balance(bob)).to.equal(600_000n);
  });

  it("withdraw more than balance reverts", async () => {
    const d = await loadFixture(deployAll);
    await (await d.wallet.connect(d.bob).deposit({ value: 100n })).wait();
    await expect(
      d.wallet.connect(d.bob).withdraw(200n)
    ).to.be.revertedWithCustomError(d.wallet, "UW_InsufficientBalance");
  });

  it("zero-deposit reverts", async () => {
    const d = await loadFixture(deployAll);
    await expect(d.wallet.connect(d.bob).deposit({ value: 0n })).to.be.revertedWithCustomError(
      d.wallet,
      "UW_ZeroAmount"
    );
  });

  it("credit is onlyMarketplace", async () => {
    const d = await loadFixture(deployAll);
    await expect(
      d.wallet.connect(d.bob).credit(await d.alice.getAddress(), 1n, { value: 1n })
    ).to.be.revertedWithCustomError(d.wallet, "UW_OnlyMarketplace");
  });

  it("daily limit enforced; rolls over after DAY_SEC", async () => {
    const d = await loadFixture(deployAll);
    const tokenId = await mintListAndRegisterNode(d, {
      ppIn: 100n,
      ppOut: 0n,
    });

    // Bob sets daily limit = 500 wei.
    await (await d.wallet.connect(d.bob).setLimits(500n, 0n)).wait();

    // Two purchases of ceiling = 300 wei each = 600 wei total > 500 → 2nd must revert.
    await (
      await d.marketplace
        .connect(d.bob)
        .purchaseInference(tokenId, 3, { value: 300n })
    ).wait();
    await expect(
      d.marketplace.connect(d.bob).purchaseInference(tokenId, 3, { value: 300n })
    ).to.be.revertedWithCustomError(d.wallet, "UW_DailyLimitExceeded");

    // After 1 day + 1s, window resets; same purchase now succeeds.
    await time.increase(24 * 60 * 60 + 1);
    await expect(
      d.marketplace.connect(d.bob).purchaseInference(tokenId, 3, { value: 300n })
    ).to.emit(d.marketplace, "InferenceRequested");
  });

  it("setLimits(0, 0) skips window tracking (limit cheese acknowledged)", async () => {
    const d = await loadFixture(deployAll);
    const tokenId = await mintListAndRegisterNode(d, {
      ppIn: 1n,
      ppOut: 0n,
    });
    await (await d.wallet.connect(d.bob).setLimits(0n, 0n)).wait();
    // No limit → remainingDaily returns max uint256.
    const remaining = await d.wallet.remainingDaily(await d.bob.getAddress());
    expect(remaining).to.equal(ethers.MaxUint256);

    // purchase doesn't touch usage fields (intentional; remainingDaily stays max).
    await (
      await d.marketplace.connect(d.bob).purchaseInference(tokenId, 100, { value: 100n })
    ).wait();
    expect(await d.wallet.remainingDaily(await d.bob.getAddress())).to.equal(ethers.MaxUint256);
  });
});

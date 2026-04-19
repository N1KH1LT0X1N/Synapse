import { expect } from "chai";
import { ethers } from "hardhat";
import {
  loadFixture,
  time,
} from "@nomicfoundation/hardhat-toolbox/network-helpers";
import { deployAll, mintListAndRegisterNode, tag } from "./fixtures";

describe("UserWallet", () => {
  // -----------------------------------------------------------------------
  // Existing core tests (deposit / withdraw / credit / limits)
  // -----------------------------------------------------------------------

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
    await expect(
      d.wallet.connect(d.bob).deposit({ value: 0n })
    ).to.be.revertedWithCustomError(d.wallet, "UW_ZeroAmount");
  });

  it("credit is onlyMarketplace", async () => {
    const d = await loadFixture(deployAll);
    await expect(
      d.wallet
        .connect(d.bob)
        .credit(await d.alice.getAddress(), 1n, { value: 1n })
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
      d.marketplace
        .connect(d.bob)
        .purchaseInference(tokenId, 3, { value: 300n })
    ).to.be.revertedWithCustomError(d.wallet, "UW_DailyLimitExceeded");

    // After 1 day + 1s, window resets; same purchase now succeeds.
    await time.increase(24 * 60 * 60 + 1);
    await expect(
      d.marketplace
        .connect(d.bob)
        .purchaseInference(tokenId, 3, { value: 300n })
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
      await d.marketplace
        .connect(d.bob)
        .purchaseInference(tokenId, 100, { value: 100n })
    ).wait();
    expect(await d.wallet.remainingDaily(await d.bob.getAddress())).to.equal(
      ethers.MaxUint256
    );
  });

  // -----------------------------------------------------------------------
  // pay() path — SCHEMA 0.3.0
  // -----------------------------------------------------------------------

  describe("pay()", () => {
    it("success: debits balance, emits WalletSpend, forwards ETH to target", async () => {
      const d = await loadFixture(deployAll);
      const tokenId = await mintListAndRegisterNode(d);
      const bob = await d.bob.getAddress();
      const mpAddr = await d.marketplace.getAddress();

      // Bob deposits 1 ETH into wallet.
      const depositAmt = ethers.parseEther("1");
      await (
        await d.wallet.connect(d.bob).deposit({ value: depositAmt })
      ).wait();
      expect(await d.wallet.balance(bob)).to.equal(depositAmt);

      // Encode subscribeFor(bob, tokenId, 1 day).
      const subCost = 1n * 10_000_000_000n; // 10 gwei per day (default fixture)
      const data = d.marketplace.interface.encodeFunctionData("subscribeFor", [
        bob,
        tokenId,
        1, // 1 day
      ]);

      // pay() should succeed and emit WalletSpend.
      await expect(d.wallet.connect(d.bob).pay(mpAddr, subCost, data))
        .to.emit(d.wallet, "WalletSpend")
        .withArgs(
          bob,
          mpAddr,
          subCost,
          d.marketplace.interface.getFunction("subscribeFor")!.selector,
          depositAmt - subCost
        );

      // Balance debited.
      expect(await d.wallet.balance(bob)).to.equal(depositAmt - subCost);
    });

    it("reverts when target is not authorised", async () => {
      const d = await loadFixture(deployAll);
      const bob = await d.bob.getAddress();
      const randomAddr = await d.charlie.getAddress();

      await (await d.wallet.connect(d.bob).deposit({ value: 1000n })).wait();

      await expect(
        d.wallet.connect(d.bob).pay(randomAddr, 100n, "0x12345678")
      ).to.be.revertedWithCustomError(d.wallet, "UW_TargetNotAuthorised");
    });

    it("reverts on zero amount", async () => {
      const d = await loadFixture(deployAll);
      const mpAddr = await d.marketplace.getAddress();

      await (await d.wallet.connect(d.bob).deposit({ value: 1000n })).wait();

      await expect(
        d.wallet.connect(d.bob).pay(mpAddr, 0n, "0x12345678")
      ).to.be.revertedWithCustomError(d.wallet, "UW_ZeroAmount");
    });

    it("reverts on insufficient balance", async () => {
      const d = await loadFixture(deployAll);
      const mpAddr = await d.marketplace.getAddress();

      await (await d.wallet.connect(d.bob).deposit({ value: 100n })).wait();

      await expect(
        d.wallet.connect(d.bob).pay(mpAddr, 200n, "0x12345678")
      ).to.be.revertedWithCustomError(d.wallet, "UW_InsufficientBalance");
    });

    it("bubbles up target reverts via UW_CallFailed", async () => {
      const d = await loadFixture(deployAll);
      const mpAddr = await d.marketplace.getAddress();

      // Deposit enough.
      await (
        await d.wallet.connect(d.bob).deposit({ value: ethers.parseEther("1") })
      ).wait();

      // Call subscribeFor with a non-listed token → should revert MP_NotListed inside target,
      // which surfaces as UW_CallFailed on the wallet side.
      const badData = d.marketplace.interface.encodeFunctionData(
        "subscribeFor",
        [
          await d.bob.getAddress(),
          999n, // non-existent token
          1,
        ]
      );

      await expect(
        d.wallet.connect(d.bob).pay(mpAddr, 1000n, badData)
      ).to.be.revertedWithCustomError(d.wallet, "UW_CallFailed");
    });

    it("daily limit enforced on pay() path + window rollover", async () => {
      const d = await loadFixture(deployAll);
      const tokenId = await mintListAndRegisterNode(d, {
        ppIn: 100n,
        ppOut: 0n,
      });
      const bob = await d.bob.getAddress();
      const mpAddr = await d.marketplace.getAddress();

      // Bob deposits plenty and sets daily limit = 500 wei.
      await (await d.wallet.connect(d.bob).deposit({ value: 100_000n })).wait();
      await (await d.wallet.connect(d.bob).setLimits(500n, 0n)).wait();

      // First pay of 300 wei → succeeds.
      const data1 = d.marketplace.interface.encodeFunctionData(
        "purchaseInferenceFor",
        [
          bob,
          tokenId,
          3, // 3 tokens × 100 wei ppIn = 300 ceiling
        ]
      );
      await (await d.wallet.connect(d.bob).pay(mpAddr, 300n, data1)).wait();

      // Second pay of 300 wei → total 600 > 500 daily limit → reverts.
      const data2 = d.marketplace.interface.encodeFunctionData(
        "purchaseInferenceFor",
        [bob, tokenId, 3]
      );
      await expect(
        d.wallet.connect(d.bob).pay(mpAddr, 300n, data2)
      ).to.be.revertedWithCustomError(d.wallet, "UW_DailyLimitExceeded");

      // After 1 day + 1s, window resets; same pay now succeeds.
      await time.increase(24 * 60 * 60 + 1);
      await expect(d.wallet.connect(d.bob).pay(mpAddr, 300n, data2)).to.not.be
        .reverted;
    });
  });

  // -----------------------------------------------------------------------
  // setSponsoredTarget
  // -----------------------------------------------------------------------

  describe("setSponsoredTarget", () => {
    it("onlyOwner: non-owner call reverts", async () => {
      const d = await loadFixture(deployAll);
      await expect(
        d.wallet
          .connect(d.bob)
          .setSponsoredTarget(await d.charlie.getAddress(), true)
      ).to.be.revertedWithCustomError(d.wallet, "OwnableUnauthorizedAccount");
    });

    it("emits SponsoredTargetSet on add and remove", async () => {
      const d = await loadFixture(deployAll);
      const target = await d.charlie.getAddress();

      await expect(d.wallet.connect(d.owner).setSponsoredTarget(target, true))
        .to.emit(d.wallet, "SponsoredTargetSet")
        .withArgs(target, true);

      await expect(d.wallet.connect(d.owner).setSponsoredTarget(target, false))
        .to.emit(d.wallet, "SponsoredTargetSet")
        .withArgs(target, false);
    });

    it("reverts on address(0)", async () => {
      const d = await loadFixture(deployAll);
      await expect(
        d.wallet.connect(d.owner).setSponsoredTarget(ethers.ZeroAddress, true)
      ).to.be.revertedWithCustomError(d.wallet, "UW_ZeroAddress");
    });
  });

  // -----------------------------------------------------------------------
  // setLimits event
  // -----------------------------------------------------------------------

  it("setLimits emits LimitsSet with correct args", async () => {
    const d = await loadFixture(deployAll);
    const bob = await d.bob.getAddress();

    await expect(d.wallet.connect(d.bob).setLimits(1000n, 50_000n))
      .to.emit(d.wallet, "LimitsSet")
      .withArgs(bob, 1000n, 50_000n);
  });
});

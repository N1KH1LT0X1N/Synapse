import { expect } from "chai";
import { ethers } from "hardhat";
import { loadFixture } from "@nomicfoundation/hardhat-toolbox/network-helpers";
import { deployAll, tag } from "./fixtures";

describe("ModelNFT", () => {
  it("mintModel credits treasury + refunds overpayment to caller", async () => {
    const d = await loadFixture(deployAll);
    const fee = await d.modelNFT.mintFee();
    const overpay = 1_000_000n;

    await (
      await d.modelNFT
        .connect(d.alice)
        .mintModel("Q", "Qm", tag("pytorch"), tag("text"), tag("MIT"), [], {
          value: fee + overpay,
        })
    ).wait();

    const treasuryAddr = await d.treasury.getAddress();
    const aliceAddr = await d.alice.getAddress();
    expect(await d.modelNFT.pendingWithdrawals(treasuryAddr)).to.equal(fee);
    expect(await d.modelNFT.pendingWithdrawals(aliceAddr)).to.equal(overpay);
  });

  it("mintModel rejects below-fee payment", async () => {
    const d = await loadFixture(deployAll);
    const fee = await d.modelNFT.mintFee();
    await expect(
      d.modelNFT
        .connect(d.alice)
        .mintModel("Q", "Qm", tag("pytorch"), tag("text"), tag("MIT"), [], {
          value: fee - 1n,
        })
    ).to.be.revertedWithCustomError(d.modelNFT, "ModelNFT_InsufficientMintFee");
  });

  it("mintModel rejects empty CID", async () => {
    const d = await loadFixture(deployAll);
    const fee = await d.modelNFT.mintFee();
    await expect(
      d.modelNFT
        .connect(d.alice)
        .mintModel("", "Qm", tag("pytorch"), tag("text"), tag("MIT"), [], {
          value: fee,
        })
    ).to.be.revertedWithCustomError(d.modelNFT, "ModelNFT_EmptyCID");
  });

  it("addVersion is owner-only and updates latestMetadataCID", async () => {
    const d = await loadFixture(deployAll);
    const fee = await d.modelNFT.mintFee();
    await (
      await d.modelNFT
        .connect(d.alice)
        .mintModel("Q1", "M1", tag("p"), tag("t"), tag("MIT"), [], {
          value: fee,
        })
    ).wait();

    await expect(
      d.modelNFT.connect(d.bob).addVersion(1n, "Q2", "M2", "fixed bug")
    ).to.be.revertedWithCustomError(d.modelNFT, "ModelNFT_NotTokenOwner");

    await (
      await d.modelNFT.connect(d.alice).addVersion(1n, "Q2", "M2", "v2")
    ).wait();
    expect(await d.modelNFT.latestMetadataCID(1n)).to.equal("M2");
    expect((await d.modelNFT.versions(1n)).length).to.equal(1);
    expect(await d.modelNFT.tokenURI(1n)).to.equal("ipfs://M2");
  });

  it("MAX_TAGS enforced", async () => {
    const d = await loadFixture(deployAll);
    const fee = await d.modelNFT.mintFee();
    const tooMany = Array.from({ length: 11 }, (_, i) => tag(`t${i}`));
    await expect(
      d.modelNFT
        .connect(d.alice)
        .mintModel("Q", "Qm", tag("p"), tag("t"), tag("MIT"), tooMany, {
          value: fee,
        })
    ).to.be.revertedWithCustomError(d.modelNFT, "ModelNFT_TooManyTags");
  });

  it("withdraw() is the only ETH outflow path (pull-payment)", async () => {
    const d = await loadFixture(deployAll);
    const fee = await d.modelNFT.mintFee();
    const overpay = 500n;
    await (
      await d.modelNFT
        .connect(d.alice)
        .mintModel("Q", "Qm", tag("p"), tag("t"), tag("MIT"), [], {
          value: fee + overpay,
        })
    ).wait();
    const aliceAddr = await d.alice.getAddress();

    const balBefore = await ethers.provider.getBalance(aliceAddr);
    const tx = await d.modelNFT.connect(d.alice).withdraw();
    const rc = await tx.wait();
    const gas = rc!.gasUsed * rc!.gasPrice;
    const balAfter = await ethers.provider.getBalance(aliceAddr);
    expect(balAfter - balBefore).to.equal(overpay - gas);
    expect(await d.modelNFT.pendingWithdrawals(aliceAddr)).to.equal(0n);
  });
});

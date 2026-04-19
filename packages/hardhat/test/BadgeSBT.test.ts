import { expect } from "chai";
import { ethers } from "hardhat";
import { loadFixture } from "@nomicfoundation/hardhat-toolbox/network-helpers";
import { deployAll, tag } from "./fixtures";

describe("BadgeSBT", () => {
  async function mint(n: number, d: Awaited<ReturnType<typeof deployAll>>) {
    const fee = await d.modelNFT.mintFee();
    for (let i = 0; i < n; i++) {
      await d.modelNFT
        .connect(d.alice)
        .mintModel(
          `Q${i}`,
          `Qm${i}`,
          tag("pytorch"),
          tag("text"),
          tag("MIT"),
          [],
          {
            value: fee,
          }
        );
    }
  }

  it("awards FIRST_MODEL on first mint", async () => {
    const d = await loadFixture(deployAll);
    await mint(1, d);
    expect(await d.badges.has(await d.alice.getAddress(), 0)).to.equal(true);
    // token id 1 of the SBT (independent counter from ModelNFT's).
    expect(await d.badges.balanceOf(await d.alice.getAddress())).to.equal(1n);
  });

  it("awards TEN_MODELS at the 10th mint", async () => {
    const d = await loadFixture(deployAll);
    await mint(10, d);
    const alice = await d.alice.getAddress();
    expect(await d.badges.has(alice, 0)).to.equal(true); // FIRST
    expect(await d.badges.has(alice, 1)).to.equal(true); // TEN
    expect(await d.badges.balanceOf(alice)).to.equal(2n);
  });

  it("is soulbound: transferFrom reverts with SBT_NonTransferable", async () => {
    const d = await loadFixture(deployAll);
    await mint(1, d);
    const alice = await d.alice.getAddress();
    const bob = await d.bob.getAddress();
    // First badge has id 1 within BadgeSBT (its own nonce starting at 1).
    await expect(
      d.badges.connect(d.alice).transferFrom(alice, bob, 1n)
    ).to.be.revertedWithCustomError(d.badges, "SBT_NonTransferable");
  });

  it("IERC5192.locked returns true for all badges", async () => {
    const d = await loadFixture(deployAll);
    await mint(1, d);
    expect(await d.badges.locked(1n)).to.equal(true);
  });

  it("creatorModelCount increments only for creator, not for buyer", async () => {
    const d = await loadFixture(deployAll);
    await mint(1, d);
    const alice = await d.alice.getAddress();
    const bob = await d.bob.getAddress();
    expect(await d.badges.creatorModelCount(alice)).to.equal(1n);

    // Transfer the model NFT to Bob; Alice's creator count stays, Bob's is 0.
    await (
      await d.modelNFT.connect(d.alice).transferFrom(alice, bob, 1n)
    ).wait();
    expect(await d.badges.creatorModelCount(alice)).to.equal(1n);
    expect(await d.badges.creatorModelCount(bob)).to.equal(0n);
  });

  it("idempotent: re-minting doesn't double-award", async () => {
    const d = await loadFixture(deployAll);
    await mint(1, d);
    // Alice still has FIRST_MODEL. Mint a 2nd — FIRST shouldn't re-award.
    const beforeSbtBal = await d.badges.balanceOf(await d.alice.getAddress());
    await mint(1, d);
    const after = await d.badges.balanceOf(await d.alice.getAddress());
    expect(after).to.equal(beforeSbtBal); // still 1 badge
  });

  it("checkAndAward reverts SBT_Unauthorized for arbitrary callers", async () => {
    const d = await loadFixture(deployAll);
    await mint(1, d);
    await expect(
      d.badges.connect(d.bob).checkAndAward(await d.alice.getAddress(), 1n)
    ).to.be.revertedWithCustomError(d.badges, "SBT_Unauthorized");
  });
});

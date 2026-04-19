import { expect } from "chai";
import { ethers } from "hardhat";
import { loadFixture } from "@nomicfoundation/hardhat-toolbox/network-helpers";
import { deployAll, tag } from "./fixtures";

describe("ComputeRegistry", () => {
  it("registerNode seeds medianLatencyMs (A1b fix)", async () => {
    const d = await loadFixture(deployAll);
    const minStake = await d.registry.MIN_STAKE();
    await (
      await d.registry
        .connect(d.nodeA)
        .registerNode("https://a", [tag("text")], { value: minStake })
    ).wait();
    const n = await d.registry.node(await d.nodeA.getAddress());
    expect(n.medianLatencyMs).to.equal(2000n); // DEFAULT_MEDIAN_LATENCY_MS
    expect(n.active).to.equal(true);
  });

  it("below MIN_STAKE reverts", async () => {
    const d = await loadFixture(deployAll);
    await expect(
      d.registry.connect(d.nodeA).registerNode("x", [tag("t")], { value: 1n })
    ).to.be.revertedWithCustomError(d.registry, "CR_BelowMinStake");
  });

  it("deregister refunds full stake", async () => {
    const d = await loadFixture(deployAll);
    const minStake = await d.registry.MIN_STAKE();
    const addr = await d.nodeA.getAddress();
    await (
      await d.registry
        .connect(d.nodeA)
        .registerNode("https://a", [tag("t")], { value: minStake })
    ).wait();
    const balBefore = await ethers.provider.getBalance(addr);
    const tx = await d.registry.connect(d.nodeA).deregister();
    const rc = await tx.wait();
    const gasCost = rc!.gasUsed * rc!.gasPrice;
    const balAfter = await ethers.provider.getBalance(addr);
    expect(balAfter - balBefore).to.equal(minStake - gasCost);
  });

  it("cannot re-register after deregister (one-shot policy)", async () => {
    const d = await loadFixture(deployAll);
    const minStake = await d.registry.MIN_STAKE();
    await (
      await d.registry
        .connect(d.nodeA)
        .registerNode("https://a", [tag("t")], { value: minStake })
    ).wait();
    await (await d.registry.connect(d.nodeA).deregister()).wait();
    await expect(
      d.registry
        .connect(d.nodeA)
        .registerNode("https://a2", [tag("t")], { value: minStake })
    ).to.be.revertedWithCustomError(d.registry, "CR_AlreadyRegistered");
  });

  it("selectNode reverts when no nodes serve the tag", async () => {
    const d = await loadFixture(deployAll);
    await expect(
      d.registry.selectNode(tag("nonexistent"))
    ).to.be.revertedWithCustomError(d.registry, "CR_NoNodeAvailable");
  });

  it("selectNode returns a registered node", async () => {
    const d = await loadFixture(deployAll);
    const minStake = await d.registry.MIN_STAKE();
    const t = tag("text");
    await (
      await d.registry
        .connect(d.nodeA)
        .registerNode("https://a", [t], { value: minStake })
    ).wait();
    await (
      await d.registry
        .connect(d.nodeB)
        .registerNode("https://b", [t], { value: minStake })
    ).wait();
    const picked = await d.registry.selectNode(t);
    expect([await d.nodeA.getAddress(), await d.nodeB.getAddress()]).to.include(
      picked
    );
  });

  it("recordCall is onlyMarketplace", async () => {
    const d = await loadFixture(deployAll);
    const minStake = await d.registry.MIN_STAKE();
    await (
      await d.registry
        .connect(d.nodeA)
        .registerNode("https://a", [tag("t")], { value: minStake })
    ).wait();
    await expect(
      d.registry
        .connect(d.bob)
        .recordCall(await d.nodeA.getAddress(), true, 500)
    ).to.be.revertedWithCustomError(d.registry, "CR_OnlyMarketplace");
  });

  it("bumpOpenSessions is onlyMarketplace", async () => {
    const d = await loadFixture(deployAll);
    const minStake = await d.registry.MIN_STAKE();
    await (
      await d.registry
        .connect(d.nodeA)
        .registerNode("https://a", [tag("t")], { value: minStake })
    ).wait();
    await expect(
      d.registry
        .connect(d.bob)
        .bumpOpenSessions(await d.nodeA.getAddress(), true)
    ).to.be.revertedWithCustomError(d.registry, "CR_OnlyMarketplace");
  });

  it("bumpOpenSessions underflow reverts (defensive)", async () => {
    // Impersonate the wired marketplace account so we can exercise the raw bump path
    // without going through Marketplace.purchaseInference.
    const d = await loadFixture(deployAll);
    const minStake = await d.registry.MIN_STAKE();
    const nodeAddr = await d.nodeA.getAddress();
    await (
      await d.registry
        .connect(d.nodeA)
        .registerNode("https://a", [tag("t")], { value: minStake })
    ).wait();

    // Pretend to be the marketplace: impersonate + fund.
    const mpAddr = await d.marketplace.getAddress();
    await ethers.provider.send("hardhat_impersonateAccount", [mpAddr]);
    await ethers.provider.send("hardhat_setBalance", [
      mpAddr,
      "0x3635c9adc5dea00000",
    ]);
    const mpSigner = await ethers.getSigner(mpAddr);

    await expect(
      d.registry.connect(mpSigner).bumpOpenSessions(nodeAddr, false)
    ).to.be.revertedWithCustomError(d.registry, "CR_OpenSessionUnderflow");

    await ethers.provider.send("hardhat_stopImpersonatingAccount", [mpAddr]);
  });
});

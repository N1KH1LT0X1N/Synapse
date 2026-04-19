/**
 * Shared deployment fixtures for Synapse unit tests.
 *
 * `deployAll()` deploys the full 6-contract stack in the documented order and
 * wires all `setMarketplace` / `setBadgeSBT` pointers. Use with `loadFixture`
 * so each test gets a fresh deployment via snapshot revert (fast).
 */

import { ethers } from "hardhat";
import {
  ModelNFT,
  ComputeRegistry,
  Reputation,
  UserWallet,
  BadgeSBT,
  Marketplace,
} from "../typechain-types";

// Small string → bytes32 helper for the framework / pipelineTag / license fields.
export function tag(s: string): string {
  return ethers.encodeBytes32String(s);
}

export interface Deployed {
  modelNFT: ModelNFT;
  registry: ComputeRegistry;
  reputation: Reputation;
  wallet: UserWallet;
  badges: BadgeSBT;
  marketplace: Marketplace;
  owner: import("ethers").Signer;
  treasury: import("ethers").Signer;
  alice: import("ethers").Signer;
  bob: import("ethers").Signer;
  charlie: import("ethers").Signer;
  nodeA: import("ethers").Signer;
  nodeB: import("ethers").Signer;
  nodeC: import("ethers").Signer;
}

export async function deployAll(): Promise<Deployed> {
  const [owner, treasury, alice, bob, charlie, nodeA, nodeB, nodeC] =
    await ethers.getSigners();

  // Using `ethers.deployContract` gives us typechain-typed handles after a cast.
  const treasuryAddr = await treasury.getAddress();

  // 1. ModelNFT (no circular deps yet).
  const modelNFT = (await ethers.deployContract("ModelNFT", [
    treasuryAddr,
  ])) as unknown as ModelNFT;
  await modelNFT.waitForDeployment();

  // 2. ComputeRegistry, 3. Reputation, 4. UserWallet (independent).
  const [registry, reputation, wallet] = await Promise.all([
    ethers.deployContract(
      "ComputeRegistry"
    ) as Promise<unknown> as Promise<ComputeRegistry>,
    ethers.deployContract(
      "Reputation"
    ) as Promise<unknown> as Promise<Reputation>,
    ethers.deployContract(
      "UserWallet"
    ) as Promise<unknown> as Promise<UserWallet>,
  ]);
  await Promise.all([
    registry.waitForDeployment(),
    reputation.waitForDeployment(),
    wallet.waitForDeployment(),
  ]);

  // 5. BadgeSBT (needs ModelNFT + Reputation).
  const badges = (await ethers.deployContract("BadgeSBT", [
    await modelNFT.getAddress(),
    await reputation.getAddress(),
  ])) as unknown as BadgeSBT;
  await badges.waitForDeployment();

  // 6. Marketplace (needs everything).
  const marketplace = (await ethers.deployContract("Marketplace", [
    await modelNFT.getAddress(),
    await registry.getAddress(),
    await reputation.getAddress(),
    await badges.getAddress(),
    await wallet.getAddress(),
    treasuryAddr,
  ])) as unknown as Marketplace;
  await marketplace.waitForDeployment();

  // 7. Wiring.
  const mpAddr = await marketplace.getAddress();
  await (await modelNFT.setBadgeSBT(await badges.getAddress())).wait();
  await (await registry.setMarketplace(mpAddr)).wait();
  await (await reputation.setMarketplace(mpAddr)).wait();
  await (await wallet.setMarketplace(mpAddr)).wait();
  await (await badges.setMarketplace(mpAddr)).wait();

  // 7b. SCHEMA 0.3.0 — wire UserWallet into ModelNFT + ComputeRegistry for
  //     the `pay()` relay path, and allow-list both targets on UserWallet.
  //     Marketplace is auto-allow-listed by `setMarketplace` above.
  const walletAddr = await wallet.getAddress();
  await (await modelNFT.setUserWallet(walletAddr)).wait();
  await (await registry.setUserWallet(walletAddr)).wait();
  await (
    await wallet.setSponsoredTarget(await modelNFT.getAddress(), true)
  ).wait();
  await (
    await wallet.setSponsoredTarget(await registry.getAddress(), true)
  ).wait();

  return {
    modelNFT,
    registry,
    reputation,
    wallet,
    badges,
    marketplace,
    owner,
    treasury,
    alice,
    bob,
    charlie,
    nodeA,
    nodeB,
    nodeC,
  };
}

/**
 * Helper: Alice mints a text-generation model, sets `ppIn` / `ppOut` / `subDay` prices
 * via Marketplace.list, and registers node A for the pipelineTag. Returns the tokenId.
 * Prices default to (1 gwei, 2 gwei, 10 gwei) so 100 tokens costs 300 gwei and a
 * 1-day sub costs 10 gwei — all trivially fund-able from signer's 10 000 ETH balance.
 */
export async function mintListAndRegisterNode(
  d: Deployed,
  opts?: {
    ppIn?: bigint;
    ppOut?: bigint;
    subDay?: bigint;
    pipelineTag?: string;
  }
): Promise<bigint> {
  const ppIn = opts?.ppIn ?? 1_000_000_000n; // 1 gwei
  const ppOut = opts?.ppOut ?? 2_000_000_000n; // 2 gwei
  const subDay = opts?.subDay ?? 10_000_000_000n; // 10 gwei
  const pipelineTag = opts?.pipelineTag ?? tag("text-generation");

  const mintFee = await d.modelNFT.mintFee();
  const tx = await d.modelNFT
    .connect(d.alice)
    .mintModel(
      "QmModel",
      "QmMeta",
      tag("pytorch"),
      pipelineTag,
      tag("MIT"),
      [tag("nlp")],
      { value: mintFee }
    );
  const rc = await tx.wait();
  // tokenId = 1 for the first mint in a fresh fixture.
  const tokenId = 1n;

  await (
    await d.marketplace.connect(d.alice).list(tokenId, ppIn, ppOut, subDay)
  ).wait();

  // Register node A for this pipelineTag.
  const minStake = await d.registry.MIN_STAKE();
  await (
    await d.registry
      .connect(d.nodeA)
      .registerNode("https://nodeA.example", [pipelineTag], { value: minStake })
  ).wait();

  return tokenId;
}

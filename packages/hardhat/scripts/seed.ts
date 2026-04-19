/**
 * Seed the local deployment with demo data:
 *  - 3 models minted by signer[2] (alice)
 *  - All 3 listed on Marketplace with varied pricing
 *  - 2 compute nodes registered (signer[5], signer[6])
 *  - EARLY_ADOPTER badge granted to signer[2], [3], [4]
 *
 * Invoked via `npm run seed:local` after `npm run deploy:local`.
 */

import { ethers, deployments, getNamedAccounts } from "hardhat";

function tag(s: string): string {
  return ethers.encodeBytes32String(s);
}

async function main() {
  const signers = await ethers.getSigners();
  const [deployer, _treasury, alice, bob, charlie, nodeA, nodeB] = signers;

  const modelNFT = await ethers.getContract<any>("ModelNFT", deployer);
  const marketplace = await ethers.getContract<any>("Marketplace", deployer);
  const registry = await ethers.getContract<any>("ComputeRegistry", deployer);
  const badges = await ethers.getContract<any>("BadgeSBT", deployer);

  console.log("Seeding demo data…");

  // 1. Mint 3 models under Alice.
  const mintFee = await modelNFT.mintFee();
  const models = [
    {
      modelCID: "QmModelTextGen",
      metaCID: "QmMetaTextGen",
      pipeline: "text-generation",
      tags: ["nlp", "gpt-style"],
    },
    {
      modelCID: "QmModelImgClf",
      metaCID: "QmMetaImgClf",
      pipeline: "image-classification",
      tags: ["vision", "cnn"],
    },
    {
      modelCID: "QmModelSpeech",
      metaCID: "QmMetaSpeech",
      pipeline: "automatic-speech-recognition",
      tags: ["audio"],
    },
  ];
  for (let i = 0; i < models.length; i++) {
    const m = models[i];
    const tx = await modelNFT
      .connect(alice)
      .mintModel(
        m.modelCID,
        m.metaCID,
        tag("pytorch"),
        tag(m.pipeline),
        tag("Apache-2.0"),
        m.tags.map(tag),
        { value: mintFee }
      );
    await tx.wait();
    console.log(`  model ${i + 1} minted`);
  }

  // 2. List all 3 with varied pricing.
  const pricings = [
    { ppIn: 1_000_000_000n, ppOut: 2_000_000_000n, subDay: 10_000_000_000n }, // text-gen
    { ppIn: 500_000_000n, ppOut: 500_000_000n, subDay: 5_000_000_000n }, // img-clf
    { ppIn: 3_000_000_000n, ppOut: 1_000_000_000n, subDay: 0n }, // speech (no sub)
  ];
  for (let i = 0; i < pricings.length; i++) {
    const p = pricings[i];
    await (
      await marketplace
        .connect(alice)
        .list(BigInt(i + 1), p.ppIn, p.ppOut, p.subDay)
    ).wait();
    console.log(`  model ${i + 1} listed`);
  }

  // 3. Register 2 nodes.
  const minStake = await registry.MIN_STAKE();
  await (
    await registry
      .connect(nodeA)
      .registerNode(
        "https://node-a.synapse.demo",
        [tag("text-generation"), tag("image-classification")],
        { value: minStake }
      )
  ).wait();
  console.log(`  nodeA registered (${await nodeA.getAddress()})`);

  await (
    await registry
      .connect(nodeB)
      .registerNode(
        "https://node-b.synapse.demo",
        [tag("text-generation"), tag("automatic-speech-recognition")],
        { value: minStake * 2n }
      )
  ).wait();
  console.log(`  nodeB registered (${await nodeB.getAddress()})`);

  // 4. Grant EARLY_ADOPTER to first few demo wallets.
  for (const s of [alice, bob, charlie]) {
    await (
      await badges.connect(deployer).awardEarlyAdopter(await s.getAddress())
    ).wait();
  }
  console.log("  3 EARLY_ADOPTER badges granted");

  console.log("Seed complete.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

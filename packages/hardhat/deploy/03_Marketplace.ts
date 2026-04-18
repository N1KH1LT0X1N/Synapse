/**
 * Deploy Marketplace — the hub. Takes addresses of all 5 other contracts plus treasury.
 * This closes the dependency tree; wiring step (04) then activates cross-contract calls.
 */

import { HardhatRuntimeEnvironment } from "hardhat/types";
import { DeployFunction } from "hardhat-deploy/types";

const deploy: DeployFunction = async function (hre: HardhatRuntimeEnvironment) {
  const { deployments, getNamedAccounts } = hre;
  const { deploy, get, log } = deployments;
  const { deployer, treasury } = await getNamedAccounts();

  const [modelNFT, registry, reputation, badges, wallet] = await Promise.all([
    get("ModelNFT"),
    get("ComputeRegistry"),
    get("Reputation"),
    get("BadgeSBT"),
    get("UserWallet"),
  ]);

  const res = await deploy("Marketplace", {
    from: deployer,
    args: [
      modelNFT.address,
      registry.address,
      reputation.address,
      badges.address,
      wallet.address,
      treasury,
    ],
    log: true,
    waitConfirmations: hre.network.name === "hardhat" ? 0 : 2,
  });

  if (res.newlyDeployed) log(`  ↳ Marketplace @ ${res.address}`);
};

deploy.id = "Marketplace";
deploy.tags = ["Marketplace", "synapse"];
deploy.dependencies = ["ModelNFT", "Peripherals", "BadgeSBT"];

export default deploy;

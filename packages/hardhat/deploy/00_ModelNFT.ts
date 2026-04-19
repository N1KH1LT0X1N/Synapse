/**
 * Deploy ModelNFT first — it has the fewest deps (only needs `treasury`).
 * Downstream: BadgeSBT (constructor param), Marketplace (constructor param).
 */

import { HardhatRuntimeEnvironment } from "hardhat/types";
import { DeployFunction } from "hardhat-deploy/types";

const deploy: DeployFunction = async function (hre: HardhatRuntimeEnvironment) {
  const { deployments, getNamedAccounts } = hre;
  const { deploy, log } = deployments;
  const { deployer, treasury } = await getNamedAccounts();

  const res = await deploy("ModelNFT", {
    from: deployer,
    args: [treasury],
    log: true,
    waitConfirmations: hre.network.name === "hardhat" ? 0 : 2,
  });

  if (res.newlyDeployed)
    log(`  ↳ ModelNFT @ ${res.address} treasury=${treasury}`);
};

deploy.id = "ModelNFT";
deploy.tags = ["ModelNFT", "synapse"];

export default deploy;

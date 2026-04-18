/**
 * Deploy BadgeSBT — requires ModelNFT and Reputation addresses (both immutable).
 */

import { HardhatRuntimeEnvironment } from "hardhat/types";
import { DeployFunction } from "hardhat-deploy/types";

const deploy: DeployFunction = async function (hre: HardhatRuntimeEnvironment) {
  const { deployments, getNamedAccounts } = hre;
  const { deploy, get, log } = deployments;
  const { deployer } = await getNamedAccounts();

  const modelNFT = await get("ModelNFT");
  const reputation = await get("Reputation");

  const res = await deploy("BadgeSBT", {
    from: deployer,
    args: [modelNFT.address, reputation.address],
    log: true,
    waitConfirmations: hre.network.name === "hardhat" ? 0 : 2,
  });

  if (res.newlyDeployed) log(`  ↳ BadgeSBT @ ${res.address}`);
};

deploy.id = "BadgeSBT";
deploy.tags = ["BadgeSBT", "synapse"];
deploy.dependencies = ["ModelNFT", "Peripherals"];

export default deploy;

/**
 * Deploy the 3 stateless peripherals in one shot:
 *  - ComputeRegistry (staking + node selection)
 *  - Reputation (ratings + usage counters)
 *  - UserWallet (credit-only overpayment buffer + spend limits)
 *
 * None take constructor args. Each will be wired to Marketplace in the final step.
 */

import { HardhatRuntimeEnvironment } from "hardhat/types";
import { DeployFunction } from "hardhat-deploy/types";

const deploy: DeployFunction = async function (hre: HardhatRuntimeEnvironment) {
  const { deployments, getNamedAccounts } = hre;
  const { deploy, log } = deployments;
  const { deployer } = await getNamedAccounts();

  const opts = {
    from: deployer,
    log: true,
    waitConfirmations: hre.network.name === "hardhat" ? 0 : 2,
  };

  // Sequential (not Promise.all) — hardhat-deploy's deploy() shares a nonce on the
  // deployer signer; parallel calls collide with NONCE_EXPIRED on automining chains.
  const reg = await deploy("ComputeRegistry", opts);
  const rep = await deploy("Reputation", opts);
  const wal = await deploy("UserWallet", opts);

  if (reg.newlyDeployed) log(`  ↳ ComputeRegistry @ ${reg.address}`);
  if (rep.newlyDeployed) log(`  ↳ Reputation @ ${rep.address}`);
  if (wal.newlyDeployed) log(`  ↳ UserWallet @ ${wal.address}`);
};

deploy.id = "Peripherals";
deploy.tags = ["Peripherals", "synapse"];
deploy.dependencies = ["ModelNFT"];

export default deploy;

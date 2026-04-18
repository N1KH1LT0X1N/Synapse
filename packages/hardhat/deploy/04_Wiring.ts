/**
 * Wire the 4 peripherals to Marketplace, and BadgeSBT to ModelNFT.
 *
 * These calls are idempotent-ish: re-running the deploy script after a wiring
 * change reads current state and only writes if it differs. (Required for
 * hardhat-deploy's `--reset` + re-run flow.)
 */

import { HardhatRuntimeEnvironment } from "hardhat/types";
import { DeployFunction } from "hardhat-deploy/types";

const deploy: DeployFunction = async function (hre: HardhatRuntimeEnvironment) {
  const { deployments, getNamedAccounts, ethers } = hre;
  const { get, log } = deployments;
  const { deployer } = await getNamedAccounts();
  const signer = await ethers.getSigner(deployer);

  const mp = await get("Marketplace");
  const mpAddr = mp.address;

  // Helper — only write if current value differs.
  async function wireIfNeeded(
    contractName: string,
    currentGetter: string,
    setter: string,
    targetAddr: string
  ) {
    const dep = await get(contractName);
    const c = new ethers.Contract(dep.address, dep.abi, signer);
    const current: string = await c[currentGetter]();
    if (current.toLowerCase() === targetAddr.toLowerCase()) {
      log(`  · ${contractName}.${currentGetter} already = ${targetAddr}`);
      return;
    }
    log(`  → ${contractName}.${setter}(${targetAddr})`);
    const tx = await c[setter](targetAddr);
    await tx.wait(hre.network.name === "hardhat" ? 0 : 2);
  }

  // Each peripheral points to Marketplace.
  await wireIfNeeded("ComputeRegistry", "marketplace", "setMarketplace", mpAddr);
  await wireIfNeeded("Reputation", "marketplace", "setMarketplace", mpAddr);
  await wireIfNeeded("UserWallet", "marketplace", "setMarketplace", mpAddr);
  await wireIfNeeded("BadgeSBT", "marketplace", "setMarketplace", mpAddr);

  // ModelNFT points to BadgeSBT.
  const badges = await get("BadgeSBT");
  await wireIfNeeded("ModelNFT", "badges", "setBadgeSBT", badges.address);

  log("  ✓ wiring complete");
};

deploy.id = "Wiring";
deploy.tags = ["Wiring", "synapse"];
deploy.dependencies = ["ModelNFT", "Peripherals", "BadgeSBT", "Marketplace"];
deploy.runAtTheEnd = true;

export default deploy;

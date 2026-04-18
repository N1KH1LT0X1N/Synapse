/**
 * Etherscan-compatible verification helper. Reads deployment addresses from
 * hardhat-deploy's artifacts and submits each contract for verification.
 *
 * Run after deploy on a network with a block explorer:
 *   ETHERSCAN_API_KEY=... npx hardhat run scripts/verify.ts --network mantleSepolia
 *
 * Mantle Sepolia uses a different explorer; pass `--network <name>` with the
 * appropriate etherscan config in hardhat.config.ts (not yet configured here).
 */

import { deployments, getNamedAccounts, run, network } from "hardhat";

type Target = {
  name: string;
  argsFor: (treasury: string, refs: Record<string, string>) => unknown[];
};

const targets: Target[] = [
  { name: "ModelNFT", argsFor: (t) => [t] },
  { name: "ComputeRegistry", argsFor: () => [] },
  { name: "Reputation", argsFor: () => [] },
  { name: "UserWallet", argsFor: () => [] },
  { name: "BadgeSBT", argsFor: (_t, r) => [r.ModelNFT, r.Reputation] },
  {
    name: "Marketplace",
    argsFor: (t, r) => [
      r.ModelNFT,
      r.ComputeRegistry,
      r.Reputation,
      r.BadgeSBT,
      r.UserWallet,
      t,
    ],
  },
];

async function main() {
  if (network.name === "hardhat" || network.name === "localhost") {
    console.log(`Skipping verification on '${network.name}'.`);
    return;
  }

  const { treasury } = await getNamedAccounts();
  const addrs: Record<string, string> = {};
  for (const t of targets) {
    const dep = await deployments.get(t.name);
    addrs[t.name] = dep.address;
  }

  for (const t of targets) {
    const addr = addrs[t.name];
    const args = t.argsFor(treasury, addrs);
    console.log(`\nVerifying ${t.name} @ ${addr}…`);
    try {
      await run("verify:verify", { address: addr, constructorArguments: args });
      console.log(`  ✓ ${t.name} verified`);
    } catch (err: any) {
      if (String(err?.message ?? err).match(/already verified/i)) {
        console.log(`  · ${t.name} already verified`);
      } else {
        console.error(`  ✗ ${t.name} verification failed:`, err?.message ?? err);
      }
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

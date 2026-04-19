// -----------------------------------------------------------------------------
// scripts/fund-nodes.ts
//
// Sends 0.05 Sepolia ETH from the deployer to each node wallet and the Lit
// operator wallet. Sequentially — Sepolia nonces don't like parallel sends
// from the same key without bookkeeping.
// -----------------------------------------------------------------------------
import "dotenv/config";
import { ethers } from "ethers";

function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`fund-nodes: missing env var ${name}`);
  return v;
}

async function main(): Promise<void> {
  const provider = new ethers.JsonRpcProvider(required("ALCHEMY_SEPOLIA_RPC"));
  const deployer = new ethers.Wallet(
    required("DEPLOYER_PRIVATE_KEY"),
    provider
  );

  const recipients: { name: string; addr: string }[] = [
    { name: "node1", addr: required("NODE_1_ADDRESS") },
    { name: "node2", addr: required("NODE_2_ADDRESS") },
    { name: "lit-operator", addr: required("LIT_OPERATOR_ADDRESS") },
  ];

  // Per-account floor; top up to this. Avoids over-funding on re-runs.
  const TARGET = ethers.parseEther("0.05");
  const deployerBal = await provider.getBalance(deployer.address);
  console.log(
    `[fund] deployer=${deployer.address} balance=${ethers.formatEther(
      deployerBal
    )} ETH`
  );

  for (const r of recipients) {
    if (!ethers.isAddress(r.addr)) {
      throw new Error(`[fund] ${r.name}: not a valid address: ${r.addr}`);
    }
    const bal = await provider.getBalance(r.addr);
    if (bal >= TARGET) {
      console.log(
        `[fund] ${r.name} ${r.addr} already has ${ethers.formatEther(
          bal
        )} ETH — skip`
      );
      continue;
    }
    const topUp = TARGET - bal;
    const tx = await deployer.sendTransaction({ to: r.addr, value: topUp });
    await tx.wait();
    console.log(
      `[fund] ${r.name} ${r.addr} ← ${ethers.formatEther(topUp)} ETH — ${
        tx.hash
      }`
    );
  }
}

main().catch((e: unknown) => {
  console.error(e);
  process.exitCode = 1;
});

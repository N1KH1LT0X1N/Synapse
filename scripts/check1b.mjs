import { createPublicClient, http, encodeFunctionData, formatEther } from 'viem';
import { sepolia } from 'viem/chains';
import fs from 'fs';
const mp = JSON.parse(fs.readFileSync('lib/abis/Marketplace.json','utf8'));
const client = createPublicClient({ chain: sepolia, transport: http('https://eth-sepolia.g.alchemy.com/v2/H7VJefMwtyOtkJX_rpcEt') });
const MP = mp.address;
const SENDER = '0x63378648C47935EaA2beAFe45A4b900d1b9fe53E';
const TID = 1n; const MAX = 256;
const q = await client.readContract({ address: MP, abi: mp.abi, functionName: 'quote', args: [TID, MAX] });
console.log('quote (escrow):', formatEther(q), 'ETH');

const bal = await client.getBalance({ address: SENDER });
console.log('sender balance:', formatEther(bal), 'ETH');

const data = encodeFunctionData({ abi: mp.abi, functionName: 'purchaseInference', args: [TID, MAX] });
try {
  const gas = await client.estimateGas({ account: SENDER, to: MP, data, value: q });
  console.log('estimateGas:', gas, '(', Number(gas), ')');
} catch (e) {
  console.log('estimateGas ERR:', e.shortMessage || e.message);
  console.log('  details:', e.details);
  console.log('  cause data:', e.cause?.data);
}

// Also try with absurd maxTokens to see if that triggers "gas limit too high"
for (const mt of [256, 4096, 100000, 1_000_000, 4_000_000_000]) {
  try {
    const q2 = await client.readContract({ address: MP, abi: mp.abi, functionName: 'quote', args: [TID, mt] });
    const d2 = encodeFunctionData({ abi: mp.abi, functionName: 'purchaseInference', args: [TID, mt] });
    const g2 = await client.estimateGas({ account: SENDER, to: MP, data: d2, value: q2 });
    console.log(`maxTokens=${mt} quote=${formatEther(q2)} gas=${g2}`);
  } catch (e) {
    console.log(`maxTokens=${mt} ERR:`, e.shortMessage || e.message);
  }
}

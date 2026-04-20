import { createPublicClient, http, hexToString, parseEther } from 'viem';
import { sepolia } from 'viem/chains';
import fs from 'fs';
const mp = JSON.parse(fs.readFileSync('lib/abis/Marketplace.json','utf8'));
const cr = JSON.parse(fs.readFileSync('lib/abis/ComputeRegistry.json','utf8'));
const mn = JSON.parse(fs.readFileSync('lib/abis/ModelNFT.json','utf8'));
const client = createPublicClient({ chain: sepolia, transport: http('https://eth-sepolia.g.alchemy.com/v2/H7VJefMwtyOtkJX_rpcEt') });
const MP = mp.address, CR = cr.address, MN = mn.address;
const b32 = (h) => { try { return hexToString(h, { size: 32 }).replace(/\u0000+$/,''); } catch { return h; } };
const TID = 1n;
const SENDER = '0x63378648C47935EaA2beAFe45A4b900d1b9fe53E';
console.log('MP', MP, 'MN', MN, 'CR', CR);

const totalSupply = await client.readContract({ address: MN, abi: mn.abi, functionName: 'totalSupply' });
console.log('totalSupply:', totalSupply);

for (const tid of [1n, 2n, 3n]) {
  try {
    const owner = await client.readContract({ address: MN, abi: mn.abi, functionName: 'ownerOf', args: [tid] });
    const meta = await client.readContract({ address: MN, abi: mn.abi, functionName: 'model', args: [tid] });
    const p = await client.readContract({ address: MP, abi: mp.abi, functionName: 'pricing', args: [tid] });
    console.log(`#${tid} owner=${owner} pipelineTag="${b32(meta.pipelineTag)}" listed=${p[2]} ppIn=${p[0]} ppOut=${p[1]} subDay=${p[3]}`);
  } catch(e) { console.log(`#${tid} err:`, e.shortMessage||e.message); }
}

// Enumerate nodes
const len = await client.readContract({ address: CR, abi: cr.abi, functionName: 'nodeListLength' });
console.log('nodes:', len.toString());
for (let i = 0n; i < len; i++) {
  const a = await client.readContract({ address: CR, abi: cr.abi, functionName: 'nodeList', args: [i] });
  const n = await client.readContract({ address: CR, abi: cr.abi, functionName: 'node', args: [a] });
  console.log(`  ${a} active=${n.active} tasks=${n.supportedTasks.map(b32).join(',')}`);
}

// Try selectNode with the actual model pipelineTag
try {
  const meta = await client.readContract({ address: MN, abi: mn.abi, functionName: 'model', args: [TID] });
  const tag = meta.pipelineTag;
  console.log('model.pipelineTag raw:', tag, '→', b32(tag));
  const sel = await client.readContract({ address: CR, abi: cr.abi, functionName: 'selectNode', args: [tag] });
  console.log('selectNode →', sel);
} catch(e) { console.log('selectNode ERR:', e.shortMessage||e.message, e.cause?.reason||e.cause?.data); }

// simulate the whole purchaseInference
try {
  const q = await client.readContract({ address: MP, abi: mp.abi, functionName: 'quote', args: [TID, 256] });
  console.log('quote:', q);
  const r = await client.simulateContract({ account: SENDER, address: MP, abi: mp.abi, functionName: 'purchaseInference', args: [TID, 256], value: q });
  console.log('SIM OK');
} catch(e) {
  console.log('SIM ERR shortMessage:', e.shortMessage);
  console.log('SIM ERR cause:', e.cause?.shortMessage || e.cause?.message);
  console.log('SIM ERR cause.data:', e.cause?.data);
  console.log('SIM ERR cause.reason:', e.cause?.reason);
  console.log('SIM ERR details:', e.details);
}

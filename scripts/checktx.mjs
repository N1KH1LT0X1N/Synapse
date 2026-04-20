import { createPublicClient, http, decodeEventLog, decodeErrorResult } from 'viem';
import { sepolia } from 'viem/chains';
import fs from 'fs';
const mp = JSON.parse(fs.readFileSync('lib/abis/Marketplace.json','utf8'));
const client = createPublicClient({ chain: sepolia, transport: http('https://eth-sepolia.g.alchemy.com/v2/H7VJefMwtyOtkJX_rpcEt') });

const hash = process.argv[2] || '0x65bc99294da4c4c123790734cdfb0b537e51868bb7ef2411b54fc17f1a76dc6d';
console.log('tx:', hash);

const tx = await client.getTransaction({ hash });
const rcpt = await client.getTransactionReceipt({ hash });
console.log('from:', tx.from);
console.log('to:', tx.to);
console.log('value:', tx.value.toString());
console.log('status:', rcpt.status, 'gasUsed:', rcpt.gasUsed);
console.log('input (first 10 bytes):', tx.input.slice(0, 10));
console.log('logs:', rcpt.logs.length);
for (const log of rcpt.logs) {
  try {
    const decoded = decodeEventLog({ abi: mp.abi, data: log.data, topics: log.topics });
    console.log('  LOG:', decoded.eventName, decoded.args);
  } catch {}
}

// Re-simulate to see what revert would say
try {
  await client.call({ account: tx.from, to: tx.to, data: tx.input, value: tx.value, blockNumber: rcpt.blockNumber });
  console.log('replay SUCCESS (weird)');
} catch (e) {
  console.log('replay ERR:', e.shortMessage || e.message);
  console.log('  cause.data:', e.cause?.data);
  if (e.cause?.data) {
    try {
      const d = decodeErrorResult({ abi: mp.abi, data: e.cause.data });
      console.log('  DECODED:', d.errorName, d.args);
    } catch (ee) { console.log('  decode err:', ee.shortMessage || ee.message); }
  }
}

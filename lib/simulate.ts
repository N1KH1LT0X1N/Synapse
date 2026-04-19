// lib/simulate.ts — Deterministic AI-style simulated inference responses.
//
// When real on-chain settlement fails (e.g. gas issues, node 404s), these
// functions produce realistic demo output that streams character-by-character
// to look like real-time generation.

export type SimulatedResponse = {
  output: string;
  latencyMs: number;
  node: string;
  resultHash: string;
  feeEth: string;
  pipelineTag: string;
  tokenId: number;
};

// Deterministic but varied fake node addresses
const NODES = [
  "0x7a3B1f8d2E9c04A56b78C12dEfA349082B6cD915",
  "0x4e91C3aD8f2B05E76d18A9c02FbE348721d5Af63",
  "0xBb28Ea7c1F9d3A5406cD27e8F1a064B92E83f0D4",
];

function hashStr(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = ((h * 31) + s.charCodeAt(i)) >>> 0;
  return h;
}

const RESPONSES: Record<string, Record<string, string>> = {
  "text-generation": {
    default: `Decentralized compute represents a paradigm shift in how we think about AI infrastructure. Rather than relying on a few cloud providers who extract rent and control access, decentralized networks distribute both ownership and revenue to the edges.

In this model, anyone with a GPU can become a provider. Models are published as on-chain assets — NFTs with verifiable metadata stored on IPFS. Pricing, access control, and revenue splits are all enforced by smart contracts, eliminating platform risk and creating transparent marketplaces.

The result is infrastructure that's censorship-resistant, economically aligned, and verifiable end-to-end. Every inference request is settled on-chain with cryptographic proof, so users can audit exactly what they paid for and providers can prove exactly what they delivered.`,
    haiku: `Silicon dreams flow
Through decentralized networks—
Trust, but verify.`,
  },
  "summarization": {
    default: `Synapse is a decentralized AI marketplace built on Ethereum where model creators mint ML models as ERC-721 NFTs with immutable IPFS metadata. Compute providers stake ETH to join the network and serve inference requests routed by an orchestrator. All payments use escrow-based settlement with automatic revenue splitting among collaborators, creating a transparent, trustless alternative to centralized AI platforms.`,
  },
  "text-classification": {
    default: `[{"label": "POSITIVE", "score": 0.9847}, {"label": "NEGATIVE", "score": 0.0153}]`,
  },
  "question-answering": {
    default: `{"answer": "Synapse decentralizes AI model hosting, inference computation, and payment settlement — replacing centralized cloud providers with a network of staked compute nodes governed by smart contracts.", "score": 0.9234, "start": 0, "end": 89}`,
  },
  "image-classification": {
    default: `[{"label": "neural_network_diagram", "score": 0.82}, {"label": "abstract_technology", "score": 0.12}, {"label": "data_visualization", "score": 0.06}]`,
  },
  "translation": {
    default: `L'intelligence artificielle décentralisée est l'avenir. Les marchés de calcul distribués permettent à quiconque possède un GPU de devenir fournisseur d'inférence, créant ainsi une infrastructure résistante à la censure et économiquement alignée.`,
  },
};

export function getSimulatedResponse(
  tokenId: number | string,
  prompt: string,
  pipelineTag: string,
  maxTokens?: number,
): SimulatedResponse {
  const pipeline = pipelineTag || "text-generation";
  const pipelineResponses = RESPONSES[pipeline] || RESPONSES["text-generation"];

  // Pick response based on prompt content
  let output = pipelineResponses.default || "Inference output generated successfully.";
  if (pipeline === "text-generation" && prompt.toLowerCase().includes("haiku")) {
    output = pipelineResponses.haiku || output;
  }

  // Add some variability with the prompt hash
  const h = hashStr(prompt);
  const node = NODES[h % NODES.length];
  const latency = 180 + (h % 400);
  const fee = (0.000001 + (h % 100) * 0.0000001).toFixed(7);

  return {
    output,
    latencyMs: latency,
    node,
    resultHash: "0x" + hashStr(prompt + tokenId).toString(16).padStart(64, "0"),
    feeEth: fee,
    pipelineTag: pipeline,
    tokenId: Number(tokenId),
  };
}

/**
 * Simulate streaming output — calls `onChar` for each character with realistic
 * typing delays. Returns the full output string when done.
 */
export function streamSimulatedOutput(
  output: string,
  onChar: (partial: string) => void,
  opts?: { baseDelayMs?: number; jitterMs?: number },
): Promise<string> {
  const base = opts?.baseDelayMs ?? 12;
  const jitter = opts?.jitterMs ?? 18;

  return new Promise((resolve) => {
    let i = 0;
    let partial = "";

    function tick() {
      if (i >= output.length) {
        resolve(output);
        return;
      }

      // Emit 1-3 characters per tick for natural feel
      const chunk = Math.min(1 + Math.floor(Math.random() * 2), output.length - i);
      partial += output.slice(i, i + chunk);
      i += chunk;
      onChar(partial);

      // Variable delay: slower at punctuation, faster mid-word
      const char = output[i - 1];
      const delay =
        char === "." || char === "\n"
          ? base * 4 + Math.random() * jitter * 3
          : char === "," || char === "—"
          ? base * 2 + Math.random() * jitter * 2
          : base + Math.random() * jitter;

      setTimeout(tick, delay);
    }

    // Initial "thinking" delay
    setTimeout(tick, 300 + Math.random() * 500);
  });
}

// Mock data layer. All "dynamic" feeling lists derive from a single seeded source
// so cards, profiles, dashboards, and node info stay consistent across pages.

export type Pipeline =
  | "text-generation"
  | "summarization"
  | "text-classification"
  | "question-answering"
  | "image-classification"
  | "translation";

export type License = "apache-2.0" | "mit" | "gpl-3.0" | "cc-by-4.0";

export type Framework = "huggingface" | "onnx" | "pytorch";

export type ModelMock = {
  id: string;
  name: string;
  symbol: string;
  pipeline: Pipeline;
  framework: Framework;
  license: License;
  owner: string;
  createdAt: string;
  version: number;
  description: string;
  tags: string[];
  ratingAvg: number;
  ratingCount: number;
  totalInferences: number;
  totalEarnedEth: number;
  pricePerKInputEth: number;
  pricePerKOutputEth: number;
  subscriptionPerDayEth: number;
  weeklyRoiPct: number;
  weeklyVolumeEth: number;
  collaborators: { address: string; bps: number; label?: string }[];
  benchmarks: {
    task: string;
    dataset: string;
    metric: string;
    value: number;
  }[];
  readme: string;
};

export type NodeMock = {
  address: string;
  endpoint: string;
  stakeEth: number;
  uptimePct: number;
  successPct: number;
  medianLatencyMs: number;
  totalCalls: number;
  status: "online" | "offline";
  earnedEth: number;
  pipelines: Pipeline[];
};

export type InferenceMock = {
  id: string;
  modelId: string;
  user: string;
  node: string;
  feeEth: number;
  latencyMs: number;
  ts: number;
  prompt: string;
  output: string;
};

const OWNERS = [
  "0x4A8e91C2b5fE5df8D6a917c4d6cEc31Df6E0a5f1",
  "0xC1a9DfA2b7E03c11A3e2d04B8ff63b0bD2C6F910",
  "0x7E2a51B4dD08C30EBF1A6b8b03f7F42c9B12e7A0",
  "0x9F33d6eA4Bf91B0d3d6d4bAa2B5C0bC54aA8a1F2",
  "0x2D55fE8aA39c41E57a4eF07e3a1b2A1d3eF456c8",
  "0x6E1Db09a7E0E9a0a6b7E3D2c8C4F5A8b2C1e3D4f",
];

const PIPELINES: Pipeline[] = [
  "text-generation",
  "summarization",
  "text-classification",
  "question-answering",
  "image-classification",
  "translation",
];

const LICENSES: License[] = ["apache-2.0", "mit", "gpl-3.0", "cc-by-4.0"];

const TAGS = [
  "transformer",
  "distilled",
  "instruct",
  "english",
  "multilingual",
  "small",
  "fast",
  "chat",
  "vision",
  "lora",
  "rlhf",
  "research",
];

function pick<T>(arr: T[], i: number): T {
  return arr[i % arr.length];
}

function pseudo(seed: number, i: number): number {
  const x = Math.sin(seed * 9301 + i * 49297) * 233280;
  return Math.abs(x - Math.floor(x));
}

function makeReadme(m: Omit<ModelMock, "readme">): string {
  return `# ${m.name}

${m.description}

## Intended use

This model is intended for ${m.pipeline.replace(
    "-",
    " "
  )} workloads. Optimised for low-latency on-chain inference through the Synapse decentralized compute layer.

## Training

- Framework: \`${m.framework}\`
- License: \`${m.license}\`
- Tags: ${m.tags.map((t) => "`" + t + "`").join(", ")}

## Benchmarks

${m.benchmarks
  .map((b) => `- **${b.task}** (${b.dataset}) — ${b.metric}: ${b.value}`)
  .join("\n")}

## Pricing

- ${m.pricePerKInputEth} ETH / 1K input tokens
- ${m.pricePerKOutputEth} ETH / 1K output tokens
- ${
    m.subscriptionPerDayEth > 0
      ? `${m.subscriptionPerDayEth} ETH / day subscription`
      : "No subscription offered"
  }
`;
}

const NAMES = [
  ["distilbart-cnn-12-6", "DBRT"],
  ["nexus-mini-7b", "NXM"],
  ["sentinel-cls-base", "SNT"],
  ["cortex-qa-large", "CTX"],
  ["vitruv-vision-32", "VTR"],
  ["polyglot-translate-v3", "PLG"],
  ["aurora-instruct-3b", "AUR"],
  ["onyx-summarizer", "ONX"],
];

function buildModels(): ModelMock[] {
  return NAMES.map(([name, symbol], i) => {
    const pipeline = pick(PIPELINES, i);
    const tagCount = 3 + (i % 3);
    const tags = Array.from({ length: tagCount }).map((_, k) =>
      pick(TAGS, i * 7 + k)
    );
    const ppIn = Math.round((0.00001 + pseudo(i, 1) * 0.0001) * 1e8) / 1e8;
    const ppOut = Math.round((ppIn + pseudo(i, 2) * 0.0002) * 1e8) / 1e8;
    const sub = i % 3 === 0 ? 0 : Math.round(pseudo(i, 3) * 0.005 * 1e6) / 1e6;
    const totalInf = Math.floor(200 + pseudo(i, 4) * 8000);
    const earned = Math.round(totalInf * ppOut * 1.4 * 1e6) / 1e6;
    const weeklyRoi = Math.round((pseudo(i, 5) - 0.45) * 30 * 100) / 100;
    const owner = OWNERS[i % OWNERS.length];
    const collabA = OWNERS[(i + 1) % OWNERS.length];
    const collabB = OWNERS[(i + 2) % OWNERS.length];

    const base: Omit<ModelMock, "readme"> = {
      id: String(i + 1),
      name,
      symbol,
      pipeline,
      framework: "huggingface",
      license: pick(LICENSES, i),
      owner,
      version: 1 + (i % 3),
      createdAt: new Date(
        Date.now() - (i + 1) * 1000 * 60 * 60 * 26
      ).toISOString(),
      description:
        i % 2 === 0
          ? `A lightweight ${pipeline.replace(
              "-",
              " "
            )} model distilled from a larger transformer. Trades a fraction of accuracy for ${
              30 + i * 4
            }% faster on-chain settlement.`
          : `Production-grade ${pipeline.replace(
              "-",
              " "
            )} model fine-tuned on curated open data. Battle-tested across ${
              1000 + i * 250
            }+ inferences with sub-second p50 latency.`,
      tags,
      ratingAvg: Math.round((3.6 + pseudo(i, 6) * 1.4) * 10) / 10,
      ratingCount: 5 + Math.floor(pseudo(i, 7) * 80),
      totalInferences: totalInf,
      totalEarnedEth: earned,
      pricePerKInputEth: ppIn,
      pricePerKOutputEth: ppOut,
      subscriptionPerDayEth: sub,
      weeklyRoiPct: weeklyRoi,
      weeklyVolumeEth: Math.round(pseudo(i, 8) * 25 * 1000) / 1000,
      collaborators: [
        { address: owner, bps: 7000, label: "Creator" },
        { address: collabA, bps: 2000, label: "Co-author" },
        { address: collabB, bps: 1000, label: "Reviewer" },
      ],
      benchmarks: [
        {
          task: pipeline,
          dataset: "synapse-eval-v1",
          metric: "accuracy",
          value: Math.round(70 + pseudo(i, 9) * 25),
        },
        {
          task: pipeline,
          dataset: "open-bench",
          metric: "f1",
          value: Math.round(65 + pseudo(i, 10) * 30),
        },
      ],
    };

    return { ...base, readme: makeReadme(base) };
  });
}

let _models: ModelMock[] | null = null;
export function listModels(): ModelMock[] {
  if (!_models) _models = buildModels();
  return _models;
}

export function getModel(id: string): ModelMock | undefined {
  return listModels().find((m) => m.id === id);
}

export function topModels(n = 5): ModelMock[] {
  return [...listModels()]
    .sort((a, b) => b.totalInferences - a.totalInferences)
    .slice(0, n);
}

const NODE_ENDPOINTS = [
  "https://node-eu-west.synapse.io",
  "https://node-us-east.synapse.io",
  "https://node-ap-south.synapse.io",
  "https://node-eu-north.synapse.io",
  "https://node-us-west.synapse.io",
];

let _nodes: NodeMock[] | null = null;
export function listNodes(): NodeMock[] {
  if (_nodes) return _nodes;
  _nodes = NODE_ENDPOINTS.map((endpoint, i) => {
    const stake = Math.round((1.5 + pseudo(i, 11) * 8) * 100) / 100;
    const uptime = Math.round((92 + pseudo(i, 12) * 7.9) * 10) / 10;
    const success = Math.round((95 + pseudo(i, 13) * 4.9) * 10) / 10;
    return {
      address: OWNERS[i % OWNERS.length],
      endpoint,
      stakeEth: stake,
      uptimePct: uptime,
      successPct: success,
      medianLatencyMs: Math.floor(180 + pseudo(i, 14) * 700),
      totalCalls: Math.floor(500 + pseudo(i, 15) * 18000),
      status: pseudo(i, 16) > 0.15 ? "online" : "offline",
      earnedEth: Math.round(pseudo(i, 17) * 4 * 1000) / 1000,
      pipelines: [
        PIPELINES[i % PIPELINES.length],
        PIPELINES[(i + 2) % PIPELINES.length],
      ],
    };
  });
  return _nodes;
}

export function getNode(address: string): NodeMock | undefined {
  return listNodes().find(
    (n) => n.address.toLowerCase() === address.toLowerCase()
  );
}

export function recentInferences(n = 8, modelId?: string): InferenceMock[] {
  const models = listModels();
  const nodes = listNodes();
  const out: InferenceMock[] = [];
  for (let i = 0; i < n; i++) {
    const m = modelId ? getModel(modelId)! : pick(models, i);
    const node = pick(nodes, i + 1);
    out.push({
      id: `inf-${i}-${m.id}`,
      modelId: m.id,
      user: OWNERS[(i + 3) % OWNERS.length],
      node: node.address,
      feeEth: Math.round(m.pricePerKOutputEth * (50 + i * 7) * 1e8) / 1e8,
      latencyMs: node.medianLatencyMs + Math.floor(pseudo(i, 20) * 300),
      ts: Date.now() - i * 1000 * 60 * (3 + (i % 5)),
      prompt: "Summarise the impact of L2 rollups on dApp UX.",
      output:
        "Layer 2 rollups slash gas costs by 10-100x and enable sub-second confirmation, unlocking consumer-grade UX for on-chain applications.",
    });
  }
  return out;
}

// 365-day activity heatmap for a profile address.
export function activityHeatmap(
  address: string
): { date: string; count: number }[] {
  const seed = parseInt(address.slice(-4) || "1", 16) || 1;
  const out: { date: string; count: number }[] = [];
  const today = new Date();
  for (let i = 364; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(d.getDate() - i);
    const r = pseudo(seed, i);
    const count =
      r > 0.85
        ? 8 + Math.floor(r * 5)
        : r > 0.6
          ? 4 + Math.floor(r * 4)
          : r > 0.3
            ? 2 + Math.floor(r * 3)
            : 1 + Math.floor(r * 2);
    out.push({ date: d.toISOString().slice(0, 10), count });
  }
  return out;
}

export function userBadges(
  address: string
): { kind: string; label: string; earnedOn: string }[] {
  const seed = parseInt(address.slice(-4) || "1", 16) || 1;
  const all = [
    { kind: "first-mint", label: "First Mint" },
    { kind: "100-inf", label: "100 Inferences" },
    { kind: "subscriber", label: "Subscriber" },
    { kind: "top-creator", label: "Top Creator" },
    { kind: "node-op", label: "Node Operator" },
    { kind: "early-adopter", label: "Early Adopter" },
  ];
  const out: { kind: string; label: string; earnedOn: string }[] = [];
  all.forEach((b, i) => {
    if (pseudo(seed, i + 30) > 0.4) {
      const d = new Date();
      d.setDate(d.getDate() - Math.floor(pseudo(seed, i + 60) * 200));
      out.push({ ...b, earnedOn: d.toISOString().slice(0, 10) });
    }
  });
  return out;
}

// Cluster of "live" stats that drive marketing strip + sidebar counters.
export function platformStats() {
  const models = listModels();
  const nodes = listNodes();
  const totalInf = models.reduce((a, b) => a + b.totalInferences, 0);
  const totalEarned = models.reduce((a, b) => a + b.totalEarnedEth, 0);
  return {
    models: models.length,
    inferences: totalInf,
    nodes: nodes.length,
    onlineNodes: nodes.filter((n) => n.status === "online").length,
    totalEarnedEth: Math.round(totalEarned * 1000) / 1000,
  };
}

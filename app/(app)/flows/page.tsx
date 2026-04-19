"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import {
  ReactFlow,
  ReactFlowProvider,
  Background,
  BackgroundVariant,
  Controls,
  MiniMap,
  addEdge,
  applyNodeChanges,
  applyEdgeChanges,
  useReactFlow,
  type Edge,
  type Node,
  type NodeChange,
  type EdgeChange,
  type Connection,
  type ReactFlowInstance,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";

import { useModels, type PlatformModel as ModelMock } from "@/lib/platform";
import {
  InputNode,
  ModelNode,
  BranchNode,
  OutputNode,
  type ModelNodeData,
  type NodeRunStatus,
} from "@/components/flows/nodes";
import { Panel, SectionTitle, TxLink } from "@/components/app-shell/ui";
import {
  Play,
  Save,
  Sparkles,
  Trash2,
  Cpu,
  Terminal,
  ArrowRightCircle,
  GitBranch,
  Eraser,
} from "lucide-react";
import { useWallet } from "@/lib/wallet";
import { infer as callInfer } from "@/lib/api";
import {
  readQuote,
  writePurchaseInference,
  waitReceipt,
  parseSessionId,
} from "@/lib/contracts";
import type { Address } from "viem";

const nodeTypes = {
  inputNode: InputNode,
  modelNode: ModelNode,
  branchNode: BranchNode,
  outputNode: OutputNode,
};

const initialNodes: Node[] = [
  {
    id: "in",
    type: "inputNode",
    position: { x: 60, y: 220 },
    data: {
      prompt: "Summarise the impact of L2 rollups on dApp UX.",
      maxTokens: 256,
    },
  },
  {
    id: "out",
    type: "outputNode",
    position: { x: 920, y: 220 },
    data: {},
  },
];

const initialEdges: Edge[] = [];

export default function FlowsPage() {
  return (
    <ReactFlowProvider>
      <Inner />
    </ReactFlowProvider>
  );
}

function Inner() {
  const { isConnected, address, siwe } = useWallet();
  const [nodes, setNodes] = useState<Node[]>(initialNodes);
  const [edges, setEdges] = useState<Edge[]>(initialEdges);
  const [running, setRunning] = useState(false);
  const [log, setLog] = useState<string[]>([]);
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const [rfInstance, setRfInstance] = useState<ReactFlowInstance | null>(null);

  const { data: modelsResp } = useModels({ limit: 32 }, 15000);
  const allModels = useMemo(() => modelsResp?.models ?? [], [modelsResp]);

  const onNodesChange = useCallback(
    (changes: NodeChange[]) =>
      setNodes((nds) => applyNodeChanges(changes, nds)),
    []
  );
  const onEdgesChange = useCallback(
    (changes: EdgeChange[]) =>
      setEdges((eds) => applyEdgeChanges(changes, eds)),
    []
  );
  const onConnect = useCallback(
    (conn: Connection) =>
      setEdges((eds) =>
        addEdge(
          {
            ...conn,
            animated: true,
            style: { stroke: "#f107a3", strokeWidth: 2 },
          },
          eds
        )
      ),
    []
  );

  function addModelNode(model: ModelMock) {
    const id = `m-${model.id}-${Date.now().toString(36)}`;
    const pos = rfInstance
      ? rfInstance.screenToFlowPosition({ x: 480, y: 240 })
      : { x: 480, y: 240 };
    const newNode: Node = {
      id,
      type: "modelNode",
      position: pos,
      data: {
        model,
        status: "idle" as NodeRunStatus,
      } satisfies ModelNodeData,
    };
    setNodes((nds) => [...nds, newNode]);
  }

  function addBranchNode() {
    const id = `b-${Date.now().toString(36)}`;
    const pos = rfInstance
      ? rfInstance.screenToFlowPosition({ x: 500, y: 380 })
      : { x: 500, y: 380 };
    setNodes((nds) => [
      ...nds,
      { id, type: "branchNode", position: pos, data: { keyword: "rollup" } },
    ]);
  }

  function clearOutputs() {
    setNodes((nds) =>
      nds.map((n) => {
        if (n.type === "modelNode") {
          return {
            ...n,
            data: {
              ...(n.data as ModelNodeData),
              status: "idle",
              txHash: undefined,
              output: undefined,
              feeEth: undefined,
              nodeAddress: undefined,
            },
          };
        }
        if (n.type === "outputNode") {
          return { ...n, data: { text: undefined, totalEth: 0, txs: [] } };
        }
        return n;
      })
    );
    setLog([]);
  }

  function resetCanvas() {
    setNodes(initialNodes);
    setEdges([]);
    setLog([]);
  }

  function setNodeData(id: string, patch: Record<string, unknown>) {
    setNodes((nds) =>
      nds.map((n) =>
        n.id === id ? { ...n, data: { ...(n.data as object), ...patch } } : n
      )
    );
  }

  // Simple linear topo: walk from 'in' through edges in declared order
  function buildPath(): { id: string; type: string }[] {
    const adj: Record<string, string[]> = {};
    for (const e of edges) {
      adj[e.source] = adj[e.source] || [];
      adj[e.source].push(e.target);
    }
    const path: { id: string; type: string }[] = [];
    const visited = new Set<string>();
    function dfs(id: string) {
      if (visited.has(id)) return;
      visited.add(id);
      const n = nodes.find((x) => x.id === id);
      if (!n) return;
      path.push({ id, type: n.type ?? "" });
      for (const next of adj[id] ?? []) dfs(next);
    }
    dfs("in");
    return path;
  }

  // Real multi-step flow runner. Each modelNode in the path:
  //   1. Reads Marketplace.quote for its tokenId
  //   2. Signs purchaseInference tx (escrow = quote)
  //   3. Parses sessionId from InferenceRequested
  //   4. POSTs /api/infer → orchestrator routes to node, node runs HF pipeline
  //   5. Result feeds into the next step as prompt
  async function runFlow() {
    if (!isConnected || !address) {
      setLog(["⚠ Connect a wallet to settle inferences on Sepolia."]);
      return;
    }
    setRunning(true);
    clearOutputs();
    const path = buildPath();
    const inputNode = nodes.find((n) => n.id === "in");
    const maxTokens =
      (inputNode?.data as { maxTokens?: number })?.maxTokens ?? 256;
    let payload = (inputNode?.data as { prompt: string })?.prompt ?? "";
    let totalEth = 0;
    const txHashes: string[] = [];
    setLog((l) => [
      ...l,
      `▶ Run started. Path: ${path.map((p) => p.id).join(" → ")}`,
    ]);

    try {
      // Sign one SIWE token up front; reuse for every /api/infer call in the chain.
      const tok = await siwe();

      for (const step of path) {
        if (step.type !== "modelNode") continue;
        const node = nodes.find((n) => n.id === step.id);
        if (!node) continue;
        const m = (node.data as ModelNodeData).model;

        setNodeData(step.id, { status: "mining" as NodeRunStatus });
        setLog((l) => [
          ...l,
          `↻ ${m.name}: quoting + signing purchaseInference…`,
        ]);

        const quote = await readQuote(BigInt(m.id), maxTokens);
        const tx = await writePurchaseInference({
          account: address as Address,
          tokenId: BigInt(m.id),
          maxTokens,
          escrowWei: quote,
        });
        txHashes.push(tx);

        setNodeData(step.id, { status: "running", txHash: tx });
        setLog((l) => [
          ...l,
          `▶ ${m.name}: tx ${tx.slice(0, 10)}… — awaiting confirmation`,
        ]);
        const receipt = await waitReceipt(tx);
        const sid = parseSessionId(receipt);
        if (!sid) throw new Error(`${m.name}: could not parse sessionId`);
        setLog((l) => [
          ...l,
          `✓ ${m.name}: session ${(sid as string).slice(0, 10)}… opened`,
        ]);

        const resp = await callInfer(
          {
            tokenId: Number(m.id),
            prompt: payload,
            pipelineTag: m.pipeline as any,
            maxTokens,
            sessionId: sid,
            user: address,
          },
          tok
        );

        const fee = parseFloat(resp.feeEth || "0");
        totalEth += fee;
        setNodeData(step.id, {
          status: "done",
          txHash: tx,
          output: resp.output,
          feeEth: fee,
          nodeAddress: resp.node,
        });
        setLog((l) => [
          ...l,
          `✓ ${m.name}: ${resp.latencyMs}ms via ${resp.node.slice(
            0,
            10
          )}… — fee ${fee} Ξ`,
        ]);
        payload = resp.output;
      }

      setNodes((nds) =>
        nds.map((n) =>
          n.id === "out"
            ? { ...n, data: { text: payload, totalEth, txs: txHashes } }
            : n
        )
      );
      setLog((l) => [
        ...l,
        `✓ Flow complete. Real on-chain spend ${totalEth.toFixed(6)} Ξ across ${
          txHashes.length
        } tx.`,
      ]);
    } catch (e: any) {
      setLog((l) => [
        ...l,
        `✗ Flow aborted: ${e?.shortMessage || e?.message || String(e)}`,
      ]);
      // Reset any nodes left in mining/running so the UI doesn't get stuck
      setNodes((nds) =>
        nds.map((n) => {
          if (n.type === "modelNode") {
            const d = n.data as ModelNodeData;
            if (d.status === "mining" || d.status === "running") {
              return { ...n, data: { ...d, status: "idle" as NodeRunStatus } };
            }
          }
          return n;
        })
      );
    } finally {
      setRunning(false);
    }
  }

  return (
    <div className="flex h-[calc(100vh-4rem)] flex-1 flex-col overflow-hidden">
      {/* top toolbar */}
      <div className="flex flex-wrap items-center gap-3 border-b border-white/[0.06] bg-[#0a0a0c] px-4 py-3 lg:px-6">
        <div className="mr-auto flex items-center gap-2">
          <h1 className="font-display text-lg font-semibold tracking-tight">
            Flows
          </h1>
          <span className="rounded-full border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[10px] uppercase tracking-wider text-white/55">
            n8n-style canvas
          </span>
        </div>
        <button
          onClick={resetCanvas}
          className="inline-flex items-center gap-1 rounded-full border border-white/10 bg-white/[0.03] px-3 py-1.5 text-xs text-white/75 hover:bg-white/[0.06]"
        >
          <Eraser size={12} /> Reset
        </button>
        <button
          onClick={clearOutputs}
          className="inline-flex items-center gap-1 rounded-full border border-white/10 bg-white/[0.03] px-3 py-1.5 text-xs text-white/75 hover:bg-white/[0.06]"
        >
          <Trash2 size={12} /> Clear runs
        </button>
        <button className="inline-flex items-center gap-1 rounded-full border border-white/10 bg-white/[0.03] px-3 py-1.5 text-xs text-white/75 hover:bg-white/[0.06]">
          <Save size={12} /> Save flow
        </button>
        <button
          onClick={runFlow}
          disabled={running}
          className="gradient-pill inline-flex items-center gap-2 rounded-full px-4 py-2 text-xs font-semibold uppercase tracking-wider text-white disabled:opacity-50"
        >
          <Play size={13} /> {running ? "Running…" : "Run flow"}
        </button>
      </div>

      <div className="flex flex-1 min-h-0">
        {/* palette */}
        <aside className="hidden w-[260px] shrink-0 border-r border-white/[0.06] bg-[#0a0a0c] p-3 md:flex md:flex-col md:min-h-0">
          <div className="mb-3 text-[11px] uppercase tracking-wider text-white/45">
            Building blocks
          </div>
          <div className="space-y-2">
            <PaletteButton
              onClick={addBranchNode}
              icon={<GitBranch size={14} className="text-amber-400" />}
              label="Branch"
              hint="Route by keyword"
            />
            <PaletteButton
              disabled
              icon={<Terminal size={14} className="text-sky-400" />}
              label="Input"
              hint="Always present"
            />
            <PaletteButton
              disabled
              icon={<ArrowRightCircle size={14} className="text-emerald-400" />}
              label="Output"
              hint="Always present"
            />
          </div>

          <div className="mt-5 mb-2 flex items-center justify-between text-[11px] uppercase tracking-wider text-white/45">
            <span>Models</span>
            <span className="text-white/30">click to add</span>
          </div>
          <div className="space-y-1.5 overflow-y-auto pr-1 flex-1 min-h-0">
            {allModels.map((m) => (
              <button
                key={m.id}
                onClick={() => addModelNode(m)}
                className="group flex w-full items-center gap-2 rounded-lg border border-white/[0.06] bg-white/[0.02] px-2 py-2 text-left text-xs hover:border-fuchsia-400/30 hover:bg-fuchsia-500/5"
              >
                <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-gradient-to-br from-[#7b2ff7] via-[#f107a3] to-[#ff6b00] text-[10px] font-bold">
                  {m.symbol.slice(0, 2)}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-white">{m.name}</div>
                  <div className="font-mono text-[10px] text-white/45">
                    {m.pipeline}
                  </div>
                </div>
                <Cpu
                  size={12}
                  className="text-white/30 group-hover:text-fuchsia-300"
                />
              </button>
            ))}
          </div>
        </aside>

        {/* canvas */}
        <div className="relative flex-1" ref={wrapperRef}>
          <ReactFlow
            nodes={nodes}
            edges={edges}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onConnect={onConnect}
            onInit={setRfInstance}
            nodeTypes={nodeTypes}
            fitView
            colorMode="dark"
            proOptions={{ hideAttribution: true }}
          >
            <Background
              variant={BackgroundVariant.Dots}
              gap={20}
              size={1}
              color="rgba(255,255,255,0.07)"
            />
            <MiniMap
              pannable
              zoomable
              className="!bg-[#0d0d10]"
              maskColor="rgba(0,0,0,0.6)"
              nodeColor="#f107a3"
            />
            <Controls className="!bg-[#0d0d10] !border-white/10 [&>button]:!bg-transparent [&>button]:!border-white/10 [&>button]:!text-white" />
          </ReactFlow>

          {/* run log */}
          <div className="pointer-events-none absolute bottom-4 left-4 right-4 z-10 flex items-end gap-3">
            <Panel className="pointer-events-auto !p-3 max-w-md">
              <div className="mb-2 flex items-center gap-2 text-[11px] uppercase tracking-wider text-white/45">
                <Sparkles size={11} className="text-fuchsia-400" /> Run log
              </div>
              <div className="max-h-32 overflow-y-auto space-y-1 font-mono text-[11px] text-white/75">
                {log.length === 0 ? (
                  <div className="text-white/35">
                    Drop a model node, wire it from input → model → output, then
                    hit Run.
                  </div>
                ) : (
                  log.map((l, i) => <div key={i}>{l}</div>)
                )}
              </div>
            </Panel>
            {nodes.find((n) => n.id === "out")?.data &&
            (nodes.find((n) => n.id === "out")!.data as { totalEth?: number })
              .totalEth ? (
              <Panel className="pointer-events-auto !p-3">
                <div className="text-[11px] uppercase tracking-wider text-white/45">
                  Total spend
                </div>
                <div className="font-display text-2xl font-semibold text-white">
                  {(
                    nodes.find((n) => n.id === "out")!.data as {
                      totalEth: number;
                    }
                  ).totalEth.toFixed(6)}{" "}
                  Ξ
                </div>
                <div className="mt-1 flex flex-wrap gap-1.5">
                  {(
                    (
                      nodes.find((n) => n.id === "out")!.data as {
                        txs?: string[];
                      }
                    ).txs ?? []
                  ).map((t) => (
                    <TxLink key={t} hash={t} />
                  ))}
                </div>
              </Panel>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}

function PaletteButton({
  icon,
  label,
  hint,
  onClick,
  disabled,
}: {
  icon: React.ReactNode;
  label: string;
  hint: string;
  onClick?: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className={`flex w-full items-start gap-2 rounded-lg border border-white/[0.06] bg-white/[0.02] px-2 py-2 text-left text-xs ${
        disabled
          ? "opacity-40"
          : "hover:border-fuchsia-400/30 hover:bg-fuchsia-500/5"
      }`}
    >
      <span className="mt-0.5">{icon}</span>
      <span>
        <span className="block text-white">{label}</span>
        <span className="block text-[10px] text-white/45">{hint}</span>
      </span>
    </button>
  );
}

function delay(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

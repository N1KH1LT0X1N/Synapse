"use client";

import { Handle, Position, type NodeProps } from "@xyflow/react";
import {
  Cpu,
  ArrowRightCircle,
  Terminal,
  GitBranch,
  Loader2,
  Check,
  Zap,
} from "lucide-react";
import type { PlatformModel as ModelMock } from "@/lib/platform";

export type NodeRunStatus =
  | "idle"
  | "queued"
  | "mining"
  | "running"
  | "done"
  | "error";

export type InputNodeData = {
  prompt: string;
  maxTokens: number;
};

export type ModelNodeData = {
  model: ModelMock;
  status: NodeRunStatus;
  txHash?: string;
  output?: string;
  feeEth?: number;
  nodeAddress?: string;
};

export type OutputNodeData = {
  text?: string;
  totalEth?: number;
  txs?: string[];
};

export type BranchNodeData = {
  keyword: string;
};

const STATUS_TO_BORDER: Record<NodeRunStatus, string> = {
  idle: "border-white/10",
  queued: "border-white/20",
  mining: "border-amber-400/60 shadow-[0_0_24px_rgba(251,191,36,0.25)]",
  running: "border-fuchsia-400/60 shadow-[0_0_24px_rgba(241,7,163,0.35)]",
  done: "border-emerald-400/60 shadow-[0_0_24px_rgba(52,211,153,0.25)]",
  error: "border-red-500/60 shadow-[0_0_24px_rgba(239,68,68,0.25)]",
};

export function InputNode({ data }: NodeProps) {
  const d = data as InputNodeData;
  return (
    <div className="w-[260px] rounded-2xl border border-white/10 bg-[#0d0d10] p-3 shadow-2xl">
      <div className="mb-2 flex items-center gap-2 text-xs text-white/65">
        <Terminal size={12} className="text-sky-400" /> Input
      </div>
      <div className="rounded-lg border border-white/10 bg-black/40 p-2 font-mono text-[11px] text-white/80">
        {d.prompt || "—"}
      </div>
      <div className="mt-2 text-[10px] text-white/45">
        max {d.maxTokens} tokens
      </div>
      <Handle
        type="source"
        position={Position.Right}
        className="!h-2.5 !w-2.5 !border-0 !bg-fuchsia-400"
      />
    </div>
  );
}

export function ModelNode({ data, selected }: NodeProps) {
  const d = data as ModelNodeData;
  const m = d.model;
  return (
    <div
      className={`w-[280px] rounded-2xl border bg-[#0d0d10] shadow-2xl transition-all ${
        STATUS_TO_BORDER[d.status]
      } ${selected ? "ring-1 ring-white/20" : ""}`}
    >
      <div className="rounded-t-2xl bg-gradient-to-r from-[#7b2ff7] via-[#f107a3] to-[#ff6b00] px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-white">
        {m.pipeline}
      </div>
      <div className="p-3">
        <div className="flex items-center gap-2 text-xs text-white">
          <Cpu size={13} className="text-fuchsia-400" />
          <span className="truncate font-display font-semibold">{m.name}</span>
          <span className="ml-auto font-mono text-[10px] text-white/45">
            #{m.id}
          </span>
        </div>
        <div className="mt-1 text-[10px] text-white/45 font-mono">
          {m.pricePerKOutputEth} Ξ / 1K out
        </div>
        <div className="mt-2 flex items-center gap-2 text-[10px]">
          <StatusBadge status={d.status} />
          {d.txHash ? (
            <span className="font-mono text-fuchsia-300 truncate">
              {d.txHash.slice(0, 8)}…{d.txHash.slice(-4)}
            </span>
          ) : null}
        </div>
        {d.output ? (
          <div className="mt-2 max-h-20 overflow-hidden rounded-md bg-emerald-500/5 p-2 font-mono text-[10px] text-emerald-200">
            {d.output.slice(0, 160)}
            {d.output.length > 160 ? "…" : ""}
          </div>
        ) : null}
      </div>
      <Handle
        type="target"
        position={Position.Left}
        className="!h-2.5 !w-2.5 !border-0 !bg-fuchsia-400"
      />
      <Handle
        type="source"
        position={Position.Right}
        className="!h-2.5 !w-2.5 !border-0 !bg-fuchsia-400"
      />
    </div>
  );
}

export function BranchNode({ data }: NodeProps) {
  const d = data as BranchNodeData;
  return (
    <div className="w-[220px] rounded-2xl border border-white/10 bg-[#0d0d10] p-3 shadow-2xl">
      <div className="mb-2 flex items-center gap-2 text-xs text-white/65">
        <GitBranch size={12} className="text-amber-400" /> Branch
      </div>
      <div className="text-[10px] text-white/45">if output contains</div>
      <div className="mt-1 rounded-md bg-black/40 px-2 py-1 font-mono text-xs text-white">
        {d.keyword || "—"}
      </div>
      <Handle
        type="target"
        position={Position.Left}
        className="!h-2.5 !w-2.5 !border-0 !bg-fuchsia-400"
      />
      <Handle
        id="match"
        type="source"
        position={Position.Right}
        style={{ top: "35%" }}
        className="!h-2.5 !w-2.5 !border-0 !bg-emerald-400"
      />
      <Handle
        id="nomatch"
        type="source"
        position={Position.Right}
        style={{ top: "65%" }}
        className="!h-2.5 !w-2.5 !border-0 !bg-red-400"
      />
    </div>
  );
}

export function OutputNode({ data }: NodeProps) {
  const d = data as OutputNodeData;
  return (
    <div className="w-[300px] rounded-2xl border border-white/10 bg-[#0d0d10] p-3 shadow-2xl">
      <div className="mb-2 flex items-center gap-2 text-xs text-white/65">
        <ArrowRightCircle size={13} className="text-emerald-400" /> Output
      </div>
      {d.text ? (
        <div className="max-h-32 overflow-y-auto rounded-md bg-emerald-500/5 p-2 font-mono text-[11px] leading-relaxed text-emerald-200">
          {d.text}
        </div>
      ) : (
        <div className="rounded-md bg-black/40 p-2 text-[11px] text-white/45">
          Result will appear here.
        </div>
      )}
      <div className="mt-2 flex items-center justify-between text-[10px]">
        <span className="text-white/45">Total spent</span>
        <span className="font-mono text-fuchsia-300">
          {(d.totalEth ?? 0).toFixed(6)} Ξ
        </span>
      </div>
      {d.txs && d.txs.length ? (
        <div className="mt-1 text-[10px] text-white/45">
          {d.txs.length} on-chain settlements
        </div>
      ) : null}
      <Handle
        type="target"
        position={Position.Left}
        className="!h-2.5 !w-2.5 !border-0 !bg-fuchsia-400"
      />
    </div>
  );
}

function StatusBadge({ status }: { status: NodeRunStatus }) {
  if (status === "idle")
    return (
      <span className="rounded-full border border-white/10 px-1.5 py-0.5 text-white/45">
        idle
      </span>
    );
  if (status === "queued")
    return (
      <span className="rounded-full border border-white/15 px-1.5 py-0.5 text-white/65">
        queued
      </span>
    );
  if (status === "mining")
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-amber-400/30 bg-amber-400/10 px-1.5 py-0.5 text-amber-200">
        <Loader2 size={9} className="animate-spin" /> mining
      </span>
    );
  if (status === "running")
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-fuchsia-400/30 bg-fuchsia-400/10 px-1.5 py-0.5 text-fuchsia-200">
        <Zap size={9} /> running
      </span>
    );
  if (status === "done")
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-emerald-400/30 bg-emerald-400/10 px-1.5 py-0.5 text-emerald-200">
        <Check size={9} /> done
      </span>
    );
  return (
    <span className="rounded-full border border-red-500/30 bg-red-500/10 px-1.5 py-0.5 text-red-200">
      error
    </span>
  );
}

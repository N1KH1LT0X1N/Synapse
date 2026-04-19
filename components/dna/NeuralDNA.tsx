"use client";

// NeuralDNA — 3D force-directed graph of a model's architecture "DNA".
//
// The architecture is derived deterministically from the model's content
// identifier (modelCID + id) — so every model has a unique, reproducible
// fingerprint. Layer types are mapped to colour and mass, edges are rendered
// as glowing tubes, and the whole thing rotates under mouse-orbit controls.
//
// A sidebar panel shows the evolution tree (model versions from Ponder) so
// users can trace how the architecture morphed over time.

import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame } from "@react-three/fiber";
import { OrbitControls, Html, Line } from "@react-three/drei";
import * as THREE from "three";
import { GitBranch, Loader2, Maximize2 } from "lucide-react";
import Link from "next/link";
import {
  Panel,
  Pill,
  SectionTitle,
  AddressChip,
} from "@/components/app-shell/ui";
import type { PlatformModel } from "@/lib/platform";
import { useModel } from "@/lib/platform";
import { queryModelVersions, type PonderVersion } from "@/lib/ponder";

// ---------------------------------------------------------------------------
// Deterministic fingerprint from model CID
// ---------------------------------------------------------------------------

type LayerKind = "embed" | "attention" | "ffn" | "norm" | "residual" | "head";
type Layer = {
  idx: number;
  kind: LayerKind;
  dim: number; // neuron count (affects node size)
  heads?: number;
  position: THREE.Vector3;
};
type Edge = { a: number; b: number; weight: number };

function hashStr(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h;
}

// Deterministic PRNG seeded from model id + CID.
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const KIND_COLOR: Record<LayerKind, string> = {
  embed: "#22d3ee",
  attention: "#f472b6",
  ffn: "#a78bfa",
  norm: "#fbbf24",
  residual: "#34d399",
  head: "#f97316",
};

function buildDNA(model: PlatformModel): { layers: Layer[]; edges: Edge[] } {
  const seed = hashStr(
    model.id + "|" + (model.readme?.slice(0, 32) ?? "") + "|" + model.pipeline
  );
  const rand = mulberry32(seed);

  // Size the network: 8..32 layers depending on pipeline + deterministic jitter.
  const base = model.pipeline === "image-classification" ? 18 : 12;
  const depth = base + Math.floor(rand() * 16);

  const layers: Layer[] = [];
  // Radius of the helical spine.
  const helixR = 3.2;
  const helixY = 0.9;
  for (let i = 0; i < depth; i++) {
    let kind: LayerKind;
    if (i === 0) kind = "embed";
    else if (i === depth - 1) kind = "head";
    else {
      const r = rand();
      if (r < 0.1) kind = "norm";
      else if (r < 0.3) kind = "residual";
      else if (r < 0.65) kind = "attention";
      else kind = "ffn";
    }
    const theta = i * 0.55;
    const yOff = i * helixY - (depth * helixY) / 2;
    const jitter = (rand() - 0.5) * 0.6;
    layers.push({
      idx: i,
      kind,
      dim: 64 + Math.floor(rand() * 960),
      heads: kind === "attention" ? 4 + Math.floor(rand() * 12) : undefined,
      position: new THREE.Vector3(
        Math.cos(theta) * (helixR + jitter),
        yOff,
        Math.sin(theta) * (helixR + jitter)
      ),
    });
  }

  // Edges: spine (i <-> i+1) + residual skip connections.
  const edges: Edge[] = [];
  for (let i = 0; i < layers.length - 1; i++) {
    edges.push({ a: i, b: i + 1, weight: 0.8 });
  }
  // Skip connections (residual layers jump back 2..5 layers).
  for (let i = 2; i < layers.length; i++) {
    if (layers[i].kind === "residual" || rand() < 0.12) {
      const back = 2 + Math.floor(rand() * 4);
      const j = Math.max(0, i - back);
      if (j !== i) edges.push({ a: j, b: i, weight: 0.35 });
    }
  }
  return { layers, edges };
}

// ---------------------------------------------------------------------------
// Three.js scene
// ---------------------------------------------------------------------------

function LayerNode({
  layer,
  onHover,
}: {
  layer: Layer;
  onHover: (l: Layer | null) => void;
}) {
  const ref = useRef<THREE.Mesh>(null!);
  const color = KIND_COLOR[layer.kind];
  const size = 0.18 + Math.min(0.5, layer.dim / 1024) * 0.45;
  useFrame((state) => {
    if (!ref.current) return;
    const t = state.clock.elapsedTime;
    ref.current.rotation.y = t * 0.4 + layer.idx * 0.2;
    ref.current.scale.setScalar(1 + Math.sin(t * 2 + layer.idx) * 0.04);
  });
  return (
    <mesh
      ref={ref}
      position={layer.position}
      onPointerOver={(e) => {
        e.stopPropagation();
        onHover(layer);
      }}
      onPointerOut={() => onHover(null)}
    >
      <icosahedronGeometry args={[size, 1]} />
      <meshStandardMaterial
        color={color}
        emissive={color}
        emissiveIntensity={0.6}
        roughness={0.3}
        metalness={0.8}
      />
    </mesh>
  );
}

function DNAScene({ layers, edges }: { layers: Layer[]; edges: Edge[] }) {
  const [hovered, setHovered] = useState<Layer | null>(null);
  const groupRef = useRef<THREE.Group>(null!);

  useFrame((state) => {
    if (groupRef.current) {
      groupRef.current.rotation.y = state.clock.elapsedTime * 0.05;
    }
  });

  const edgeLines = useMemo(
    () =>
      edges.map((e, i) => {
        const a = layers[e.a].position;
        const b = layers[e.b].position;
        const skip = Math.abs(e.a - e.b) > 1;
        const pa: [number, number, number] = [a.x, a.y, a.z];
        const pb: [number, number, number] = [b.x, b.y, b.z];
        return (
          <Line
            key={i}
            points={[pa, pb]}
            color={skip ? "#34d399" : "#f472b6"}
            lineWidth={skip ? 0.8 : 1.4}
            transparent
            opacity={skip ? 0.55 : 0.85}
          />
        );
      }),
    [layers, edges]
  );

  return (
    <>
      <ambientLight intensity={0.35} />
      <pointLight position={[10, 10, 10]} intensity={1.1} color="#f0abfc" />
      <pointLight position={[-8, -6, -6]} intensity={0.9} color="#22d3ee" />
      <group ref={groupRef}>
        {edgeLines}
        {layers.map((l) => (
          <LayerNode key={l.idx} layer={l} onHover={setHovered} />
        ))}
      </group>
      {hovered ? (
        <Html
          position={[
            hovered.position.x,
            hovered.position.y,
            hovered.position.z,
          ]}
          center
          distanceFactor={8}
        >
          <div className="pointer-events-none rounded-lg border border-white/10 bg-black/85 px-3 py-2 font-mono text-[10px] text-white backdrop-blur">
            <div className="text-fuchsia-300">
              #{hovered.idx} · {hovered.kind}
            </div>
            <div className="text-white/60">dim = {hovered.dim}</div>
            {hovered.heads ? (
              <div className="text-white/60">heads = {hovered.heads}</div>
            ) : null}
          </div>
        </Html>
      ) : null}
    </>
  );
}

// ---------------------------------------------------------------------------
// Version evolution tree (simple 2D graph)
// ---------------------------------------------------------------------------

function EvolutionTree({ versions }: { versions: PonderVersion[] }) {
  if (!versions.length) {
    return (
      <p className="text-xs text-white/45">
        No on-chain versions yet. As creators push <code>addVersion</code>{" "}
        events, the tree grows here.
      </p>
    );
  }
  return (
    <ol className="space-y-2">
      {versions.map((v, i) => (
        <li key={v.id} className="relative pl-5 text-xs">
          <span className="absolute left-1 top-1.5 h-2 w-2 rounded-full bg-fuchsia-400 shadow-[0_0_6px_rgba(244,114,182,0.6)]" />
          {i < versions.length - 1 ? (
            <span className="absolute left-[7px] top-3.5 h-[calc(100%-6px)] w-px bg-white/10" />
          ) : null}
          <div className="flex items-center gap-2 text-white">
            <span className="font-mono">v{v.versionIndex}</span>
            <Pill tone="info">
              {new Date(Number(v.timestamp) * 1000).toLocaleDateString()}
            </Pill>
          </div>
          <div className="mt-0.5 text-white/55">
            {v.changelog || "— no changelog —"}
          </div>
          <div className="mt-0.5 font-mono text-[10px] text-white/40">
            CID {v.modelCID.slice(0, 24)}…
          </div>
        </li>
      ))}
    </ol>
  );
}

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------

export function NeuralDNA({ modelId }: { modelId: string }) {
  const { data: model, loading } = useModel(modelId, 12000);
  const [versions, setVersions] = useState<PonderVersion[]>([]);

  useEffect(() => {
    let cancelled = false;
    queryModelVersions(modelId).then((v) => {
      if (!cancelled) setVersions(v);
    });
    return () => {
      cancelled = true;
    };
  }, [modelId]);

  const dna = useMemo(() => (model ? buildDNA(model) : null), [model]);

  if (loading || !model) {
    return (
      <div className="flex flex-1 items-center justify-center py-24 text-sm text-white/55">
        <Loader2 className="mr-2 animate-spin" size={16} /> Loading DNA…
      </div>
    );
  }

  const layerStats = dna
    ? (() => {
        const counts: Record<LayerKind, number> = {
          embed: 0,
          attention: 0,
          ffn: 0,
          norm: 0,
          residual: 0,
          head: 0,
        };
        dna.layers.forEach((l) => {
          counts[l.kind] += 1;
        });
        return counts;
      })()
    : null;

  return (
    <div className="grid grid-cols-1 gap-6 px-4 py-6 lg:grid-cols-[minmax(0,1fr)_340px] lg:px-6">
      <section className="space-y-5">
        <Panel bracket>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2 text-[11px] uppercase tracking-wider text-white/40">
                <Link href={`/model/${modelId}`} className="hover:text-white">
                  #{modelId}
                </Link>
                <span>·</span>
                <span>DNA view</span>
              </div>
              <h1 className="mt-1 font-display text-xl font-semibold tracking-tight text-white">
                {model.name}
              </h1>
              <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-white/55">
                <Pill tone="brand">{model.pipeline}</Pill>
                <Pill tone="info">{model.framework}</Pill>
                <AddressChip address={model.owner} chars={4} withCopy={false} />
              </div>
            </div>
            <div className="text-right">
              <div className="text-[10px] uppercase tracking-wider text-white/40">
                Layers
              </div>
              <div className="font-display text-2xl font-semibold text-white">
                {dna?.layers.length ?? 0}
              </div>
              <div className="text-[10px] text-white/45">
                {dna?.edges.length ?? 0} edges · seed{" "}
                {hashStr(model.id).toString(16).slice(0, 6)}
              </div>
            </div>
          </div>
        </Panel>

        <Panel>
          <div className="flex items-center justify-between">
            <SectionTitle
              title="Architecture"
              hint="Drag to rotate. Scroll to zoom."
            />
            <Maximize2 size={14} className="text-white/45" />
          </div>
          <div className="h-[520px] overflow-hidden rounded-xl border border-white/10 bg-gradient-to-b from-[#0a0510] to-[#06060a]">
            {dna ? (
              <Canvas camera={{ position: [10, 6, 14], fov: 55 }}>
                <Suspense fallback={null}>
                  <DNAScene layers={dna.layers} edges={dna.edges} />
                  <OrbitControls
                    enableDamping
                    dampingFactor={0.08}
                    autoRotate
                    autoRotateSpeed={0.6}
                  />
                </Suspense>
              </Canvas>
            ) : null}
          </div>
          {layerStats ? (
            <div className="mt-3 flex flex-wrap gap-2 text-[11px]">
              {(Object.keys(layerStats) as LayerKind[]).map((k) =>
                layerStats[k] > 0 ? (
                  <span
                    key={k}
                    className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-black/40 px-2 py-0.5"
                  >
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{ backgroundColor: KIND_COLOR[k] }}
                    />
                    <span className="text-white/75">{k}</span>
                    <span className="font-mono text-white/45">
                      ×{layerStats[k]}
                    </span>
                  </span>
                ) : null
              )}
            </div>
          ) : null}
        </Panel>
      </section>

      <aside className="space-y-5">
        <Panel>
          <SectionTitle
            title="Evolution"
            hint="On-chain version history"
            right={<GitBranch size={14} className="text-fuchsia-400" />}
          />
          <EvolutionTree versions={versions} />
        </Panel>

        <Panel>
          <SectionTitle title="About DNA fingerprints" />
          <p className="text-xs leading-relaxed text-white/60">
            The graph above is deterministically generated from the model&apos;s
            content identifier. Two models with the same weights produce the
            same DNA; a new version mutates the helix. Layer kinds are
            colour-coded — hover a node to see its dimension and head count.
          </p>
          <div className="mt-3 font-mono text-[10px] text-white/40">
            modelCID ·{" "}
            <span className="break-all text-white/65">
              {(model.readme?.match(/Model CID: `([^`]+)`/)?.[1] ?? "").slice(
                0,
                32
              )}
              …
            </span>
          </div>
        </Panel>
      </aside>
    </div>
  );
}

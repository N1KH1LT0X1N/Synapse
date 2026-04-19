"use client";

// InnovationShowcase — highlights what makes Synapse architecturally unique.
// Each card has a mini-animation and links to the corresponding feature page.

import { motion, type Variants } from "framer-motion";
import {
  Swords,
  Dna,
  Pickaxe,
  Workflow,
  Shield,
  Coins,
  GitBranch,
  Cpu,
  Lock,
  Zap,
  ArrowRight,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

const container: Variants = {
  hidden: {},
  visible: { transition: { staggerChildren: 0.15 } },
};

const item: Variants = {
  hidden: { opacity: 0, y: 30 },
  visible: {
    opacity: 1,
    y: 0,
    transition: { duration: 0.6, ease: "easeOut" },
  },
};

type Feature = {
  title: string;
  description: string;
  icon: LucideIcon;
  href: string;
  accentFrom: string;
  accentTo: string;
  tag: string;
};

const FEATURES: Feature[] = [
  {
    title: "Proof-of-Inference Mining",
    description:
      "Multi-machine mining pool where browser workers find hash shares verified by the orchestrator. Credits earned across any connected device — true cross-node proof of work.",
    icon: Pickaxe,
    href: "/mine",
    accentFrom: "from-amber-500",
    accentTo: "to-red-500",
    tag: "Novel mechanism",
  },
  {
    title: "Battle Arena",
    description:
      "Two models, same prompt, head-to-head inference. Commit-reveal voting via keccak256 prevents front-running. Winner steals 10% of loser's reputation score.",
    icon: Swords,
    href: "/arena",
    accentFrom: "from-fuchsia-500",
    accentTo: "to-pink-600",
    tag: "Commit-reveal",
  },
  {
    title: "Neural DNA Fingerprint",
    description:
      "3D force-directed graph generated deterministically from a model's content identifier. Every version mutation visibly morphs the helix — a visual proof of provenance.",
    icon: Dna,
    href: "/dna",
    accentFrom: "from-cyan-500",
    accentTo: "to-blue-600",
    tag: "Generative viz",
  },
  {
    title: "Visual Flow Builder",
    description:
      "Drag-and-drop inference pipelines chaining multiple models with branch logic. Each node settles independently on-chain — composable AI workflows with transparent cost.",
    icon: Workflow,
    href: "/flows",
    accentFrom: "from-emerald-500",
    accentTo: "to-teal-600",
    tag: "Pipeline DAG",
  },
];

const STATS = [
  { label: "Smart Contracts", value: "6", sub: "deployed on Sepolia" },
  { label: "Compute Nodes", value: "2+", sub: "staked & registered" },
  { label: "Settlement", value: "<3s", sub: "on-chain finality" },
  { label: "Badge Types", value: "5", sub: "ERC-5192 soulbound" },
];

function FeatureCard({ feature, index }: { feature: Feature; index: number }) {
  const Icon = feature.icon;
  return (
    <motion.a
      href={feature.href}
      variants={item}
      className="group relative overflow-hidden rounded-2xl border border-white/[0.08] bg-[#0a0a0e]/80 p-6 transition-all duration-300 hover:border-white/20 hover:bg-[#0d0d12]"
    >
      {/* Glow accent */}
      <div
        className={`absolute -right-12 -top-12 h-32 w-32 rounded-full bg-gradient-to-br ${feature.accentFrom} ${feature.accentTo} opacity-10 blur-3xl transition-opacity duration-500 group-hover:opacity-25`}
      />

      <div className="relative">
        {/* Tag */}
        <div className="mb-4 flex items-center justify-between">
          <span
            className={`inline-flex items-center rounded-full bg-gradient-to-r ${feature.accentFrom} ${feature.accentTo} px-2.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-white`}
          >
            {feature.tag}
          </span>
          <ArrowRight
            size={14}
            className="text-white/20 transition-transform group-hover:translate-x-1 group-hover:text-white/60"
          />
        </div>

        {/* Icon */}
        <div
          className={`mb-4 flex h-12 w-12 items-center justify-center rounded-xl bg-gradient-to-br ${feature.accentFrom} ${feature.accentTo} shadow-lg`}
        >
          <Icon size={22} className="text-white" />
        </div>

        {/* Text */}
        <h3 className="font-display text-lg font-semibold tracking-tight text-white">
          {feature.title}
        </h3>
        <p className="mt-2 text-sm leading-relaxed text-white/55">
          {feature.description}
        </p>

        {/* Explore link */}
        <div className="mt-4 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-white/40 transition group-hover:text-white/80">
          Explore
          <ArrowRight size={12} />
        </div>
      </div>
    </motion.a>
  );
}

export function InnovationShowcase() {
  return (
    <section className="relative overflow-hidden py-24">
      {/* Background gradient */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 -z-10"
        style={{
          background:
            "radial-gradient(50% 50% at 50% 20%, rgba(123,47,247,0.12) 0%, transparent 70%)",
        }}
      />

      <div className="mx-auto max-w-6xl px-6">
        {/* Header */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, margin: "-100px" }}
          transition={{ duration: 0.6 }}
          className="mb-16 text-center"
        >
          <span className="mb-4 inline-flex items-center gap-2 rounded-full border border-fuchsia-500/30 bg-fuchsia-500/10 px-4 py-1.5 text-[10px] font-semibold uppercase tracking-widest text-fuchsia-300">
            <Zap size={12} /> Beyond The Marketplace
          </span>
          <h2 className="mt-6 font-display text-4xl font-bold tracking-tight text-white sm:text-5xl">
            Architectural Innovation
          </h2>
          <p className="mx-auto mt-4 max-w-2xl text-lg text-white/55">
            Not just another marketplace. Synapse introduces novel mechanisms
            for model evaluation, provenance verification, and decentralized
            compute incentivization.
          </p>
        </motion.div>

        {/* Feature cards */}
        <motion.div
          variants={container}
          initial="hidden"
          whileInView="visible"
          viewport={{ once: true, margin: "-50px" }}
          className="grid grid-cols-1 gap-5 md:grid-cols-2"
        >
          {FEATURES.map((f, i) => (
            <FeatureCard key={f.title} feature={f} index={i} />
          ))}
        </motion.div>

        {/* Stats strip */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          transition={{ duration: 0.6, delay: 0.3 }}
          className="mt-16 rounded-2xl border border-white/[0.08] bg-[#0a0a0e]/60 p-1"
        >
          <div className="grid grid-cols-2 divide-x divide-white/[0.06] md:grid-cols-4">
            {STATS.map((s) => (
              <div key={s.label} className="px-6 py-5 text-center">
                <div className="font-display text-3xl font-bold text-white">
                  {s.value}
                </div>
                <div className="mt-1 text-xs font-semibold uppercase tracking-wider text-white/60">
                  {s.label}
                </div>
                <div className="mt-0.5 text-[10px] text-white/35">{s.sub}</div>
              </div>
            ))}
          </div>
        </motion.div>

        {/* Architecture CTA */}
        <motion.div
          initial={{ opacity: 0 }}
          whileInView={{ opacity: 1 }}
          viewport={{ once: true }}
          transition={{ duration: 0.6, delay: 0.5 }}
          className="mt-10 flex justify-center"
        >
          <a
            href="/architecture"
            className="group inline-flex items-center gap-2.5 rounded-full border border-white/15 bg-white/[0.04] px-6 py-3 text-sm font-semibold text-white/80 transition hover:border-fuchsia-500/40 hover:bg-fuchsia-500/[0.08] hover:text-white"
          >
            <Cpu size={16} className="text-fuchsia-400" />
            View Live System Architecture
            <ArrowRight
              size={14}
              className="transition-transform group-hover:translate-x-1"
            />
          </a>
        </motion.div>
      </div>
    </section>
  );
}

"use client";

import {
  Wallet,
  ShieldCheck,
  Scale,
  CircleDollarSign,
  Globe2,
  Cpu
} from "lucide-react";
import { FeatureCard } from "./FeatureCard";

const features = [
  {
    icon: Wallet,
    title: "Model Ownership",
    description:
      "Models encrypted before storage. Ownership linked to blockchain wallet. Immutable metadata on-chain."
  },
  {
    icon: ShieldCheck,
    title: "Ultimate Security",
    description:
      "Cryptographic encryption safeguards model integrity, protecting developers from theft and exploitation."
  },
  {
    icon: Scale,
    title: "Fair Governance",
    description:
      "Decentralized governance gives AI developers and users control over protocols and policies."
  },
  {
    icon: CircleDollarSign,
    title: "Monetization",
    description:
      "Pay-per-use API access, subscriptions, and transparent revenue sharing via smart contracts."
  },
  {
    icon: Globe2,
    title: "Decentralized Storage",
    description:
      "Models stored on IPFS. Blockchain stores only metadata: hash, permissions, provenance."
  },
  {
    icon: Cpu,
    title: "Compute Layer",
    description:
      "Distributed inference nodes incentivized via $SYN tokens with load balancing."
  }
];

export function AdvantagesSection() {
  return (
    <section className="relative mx-auto w-full max-w-7xl px-6 py-24 lg:px-10 lg:py-32">
      <h2 className="max-w-4xl font-display text-4xl font-bold leading-[1.1] tracking-tight text-white sm:text-5xl lg:text-6xl">
        Explore the advantages of
        <br />
        a decentralized <span className="text-white/35">future.</span>
      </h2>

      <div className="mt-16 grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3 lg:gap-8">
        {features.map((f, i) => {
          const offset =
            i % 3 === 0
              ? "lg:translate-y-0"
              : i % 3 === 1
                ? "lg:translate-y-10"
                : "lg:translate-y-20";
          return (
            <FeatureCard
              key={f.title}
              index={i}
              icon={f.icon}
              title={f.title}
              description={f.description}
              className={offset}
            />
          );
        })}
      </div>
    </section>
  );
}

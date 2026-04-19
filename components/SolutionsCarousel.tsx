"use client";

import { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { ArrowLeft, ArrowRight } from "lucide-react";
import dynamic from "next/dynamic";
import { CornerBrackets } from "./CornerBrackets";

const IridescentArt = dynamic(
  () => import("./IridescentArt").then((m) => m.IridescentArt),
  { ssr: false }
);

type Variant = "ring" | "tube" | "cube";

type Slide = {
  index: string;
  title: string;
  description: string;
  variant: Variant;
};

const slides: Slide[] = [
  {
    index: "01",
    title: "Data ownership & monetization with decentralized exchanges.",
    description:
      "Synapse acts as the backbone for model provenance. A secure, auditable exchange for weights, prompts and fine-tunes with cryptographic receipts.",
    variant: "ring",
  },
  {
    index: "02",
    title: "Immutable model storage and encryption services.",
    description:
      "Encrypted weights pinned to IPFS. Only metadata, hashes and access rules live on-chain — perfect for the Synapse ecosystem.",
    variant: "tube",
  },
  {
    index: "03",
    title: "Strategy formulation for ML adoption.",
    description:
      "Leverage distributed inference and transparent royalty splits to offer users competitive rates and lower per-call fees.",
    variant: "cube",
  },
];

function SlideCard({ slide }: { slide: Slide }) {
  return (
    <div className="bracket-frame relative flex h-full flex-col p-5 sm:p-6">
      <CornerBrackets />
      <span className="text-xs font-semibold uppercase tracking-[0.25em] text-white/55">
        [ {slide.index} ]
      </span>
      <div className="mt-4 h-[280px] w-full overflow-hidden sm:h-[340px]">
        <IridescentArt variant={slide.variant} />
      </div>
      <h3 className="mt-6 font-display text-xl font-semibold leading-snug text-white sm:text-2xl">
        {slide.title}
      </h3>
      <p className="mt-3 text-sm leading-relaxed text-white/60">
        {slide.description}
      </p>
    </div>
  );
}

export function SolutionsCarousel() {
  const [index, setIndex] = useState(0);
  const total = slides.length;
  const visible = 2;
  const maxIndex = Math.max(0, total - visible);

  const prev = () => setIndex((i) => (i - 1 + (maxIndex + 1)) % (maxIndex + 1));
  const next = () => setIndex((i) => (i + 1) % (maxIndex + 1));

  return (
    <section className="relative mx-auto w-full max-w-7xl px-6 py-20 lg:px-10 lg:py-28">
      <motion.h2
        initial={{ opacity: 0, y: 30 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true, margin: "-80px" }}
        transition={{ duration: 0.7, ease: "easeOut" }}
        className="mx-auto max-w-4xl text-center font-display text-4xl font-bold leading-[1.1] tracking-tight sm:text-5xl lg:text-6xl"
      >
        Most secured web3 &amp;
        <br />
        <span className="text-white/40">blockchain</span>{" "}
        <span className="text-white">solutions.</span>
      </motion.h2>

      <div className="relative mt-14 lg:hidden">
        <div className="grid gap-6">
          {slides.map((s) => (
            <SlideCard key={s.index} slide={s} />
          ))}
        </div>
      </div>

      <div className="relative mt-14 hidden lg:block">
        <div className="overflow-hidden">
          <motion.div
            className="flex"
            animate={{ x: `calc(${-index} * (50% + 12px))` }}
            transition={{ type: "spring", stiffness: 140, damping: 22 }}
          >
            {slides.map((s) => (
              <div
                key={s.index}
                className="w-[calc(50%-12px)] shrink-0 pr-6 last:pr-0"
              >
                <AnimatePresence mode="wait">
                  <motion.div
                    key={s.index}
                    initial={{ opacity: 0, y: 30 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.4, ease: "easeOut" }}
                  >
                    <SlideCard slide={s} />
                  </motion.div>
                </AnimatePresence>
              </div>
            ))}
          </motion.div>
        </div>

        <div className="mt-12 flex items-center justify-center gap-4">
          <button
            type="button"
            onClick={prev}
            className="bracket-card group flex h-12 w-14 items-center justify-center rounded-sm text-white/70 transition hover:text-white"
            aria-label="Previous"
          >
            <CornerBrackets />
            <ArrowLeft size={18} />
          </button>
          <button
            type="button"
            onClick={next}
            className="bracket-card group flex h-12 w-14 items-center justify-center rounded-sm text-white/70 transition hover:text-white"
            aria-label="Next"
          >
            <CornerBrackets />
            <ArrowRight size={18} />
          </button>
        </div>
      </div>
    </section>
  );
}

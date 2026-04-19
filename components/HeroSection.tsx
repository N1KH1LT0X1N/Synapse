"use client";

import { motion, type Variants } from "framer-motion";
import { Sparkles } from "lucide-react";

const container: Variants = {
  hidden: {},
  visible: { transition: { staggerChildren: 0.2 } },
};

const item: Variants = {
  hidden: { opacity: 0, y: 40 },
  visible: { opacity: 1, y: 0, transition: { duration: 0.7, ease: "easeOut" } },
};

function LaurelBadge() {
  return (
    <div className="flex items-center gap-3 text-white/85">
      <svg width="28" height="34" viewBox="0 0 28 34" fill="none" aria-hidden>
        <path
          d="M24 4C20 6 16 10 14 16c-2-6-6-10-10-12 0 10 4 18 10 22"
          stroke="currentColor"
          strokeWidth="1.2"
          strokeLinecap="round"
        />
        <path
          d="M22 10c-3 2-5 5-7 10"
          stroke="currentColor"
          strokeWidth="1.2"
          strokeLinecap="round"
        />
        <path
          d="M6 10c3 2 5 5 7 10"
          stroke="currentColor"
          strokeWidth="1.2"
          strokeLinecap="round"
        />
      </svg>
      <div className="flex items-baseline gap-2">
        <span className="font-display text-3xl font-semibold leading-none">
          N<sup className="text-base">o</sup>1
        </span>
        <span className="text-xs uppercase tracking-widest text-white/70">
          Editor&apos;s
          <br />
          Choice
        </span>
      </div>
      <svg width="28" height="34" viewBox="0 0 28 34" fill="none" aria-hidden>
        <path
          d="M4 4c4 2 8 6 10 12 2-6 6-10 10-12 0 10-4 18-10 22"
          stroke="currentColor"
          strokeWidth="1.2"
          strokeLinecap="round"
        />
        <path
          d="M6 10c3 2 5 5 7 10"
          stroke="currentColor"
          strokeWidth="1.2"
          strokeLinecap="round"
        />
        <path
          d="M22 10c-3 2-5 5-7 10"
          stroke="currentColor"
          strokeWidth="1.2"
          strokeLinecap="round"
        />
      </svg>
    </div>
  );
}

export function HeroSection() {
  return (
    <section className="relative isolate overflow-hidden">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 -z-10"
        style={{
          background:
            "radial-gradient(45% 55% at 10% 25%, rgba(241,7,163,0.35) 0%, rgba(123,47,247,0.18) 40%, rgba(0,0,0,0) 75%)",
        }}
      />
      <motion.div
        variants={container}
        initial="hidden"
        animate="visible"
        className="mx-auto flex max-w-5xl flex-col items-center px-6 pb-10 pt-20 text-center lg:pt-28"
      >
        <motion.div variants={item}>
          <LaurelBadge />
        </motion.div>

        <motion.h1
          variants={item}
          className="mt-10 font-display text-5xl font-bold leading-[1.05] tracking-tight text-white sm:text-6xl lg:text-7xl"
        >
          Gateway to Web3.0
          <br />
          &amp; AI Model Marketplace.
        </motion.h1>

        <motion.p
          variants={item}
          className="mt-6 max-w-2xl text-base text-white/70 sm:text-lg"
        >
          Decentralized platform to publish, share and monetize ML models —
          trustless, transparent, permissionless.
        </motion.p>

        <motion.div
          variants={item}
          className="mt-10 flex flex-wrap items-center justify-center gap-3"
        >
          <a
            href="/browse"
            className="gradient-pill inline-flex items-center gap-2 rounded-full px-7 py-3.5 text-xs font-semibold uppercase tracking-[0.2em] text-white shadow-[0_6px_24px_-8px_rgba(241,7,163,0.55)] transition hover:brightness-110"
          >
            Browse Models
            <Sparkles size={14} className="text-white" />
          </a>
          <a
            href="/login"
            className="inline-flex items-center gap-2 rounded-full border border-white/25 bg-black/40 px-7 py-3.5 text-xs font-semibold uppercase tracking-[0.2em] text-white transition hover:border-white/60 hover:bg-black/70"
          >
            Connect Wallet
          </a>
        </motion.div>
      </motion.div>
    </section>
  );
}

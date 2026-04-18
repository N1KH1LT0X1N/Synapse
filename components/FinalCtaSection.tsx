"use client";

import { motion } from "framer-motion";
import { Sparkles } from "lucide-react";

function IridRing({ size, className }: { size: number; className?: string }) {
  return (
    <motion.div
      className={`irid-ring ${className ?? ""}`}
      style={{ width: size, height: size }}
      initial={{ rotate: 0 }}
      animate={{ rotate: 360 }}
      transition={{ duration: 24, repeat: Infinity, ease: "linear" }}
      aria-hidden
    />
  );
}

export function FinalCtaSection() {
  return (
    <section className="relative mx-auto mt-16 w-full max-w-[1400px] px-4 sm:px-6 lg:px-10">
      <div className="relative overflow-hidden rounded-sm bg-black">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 bottom-0 h-[85%]"
          style={{
            background:
              "radial-gradient(60% 80% at 50% 100%, rgba(255,107,0,0.55) 0%, rgba(241,7,163,0.45) 25%, rgba(123,47,247,0.35) 50%, rgba(0,0,0,0) 80%)"
          }}
        />

        <div aria-hidden className="pointer-events-none absolute inset-0">
          <div
            className="absolute left-1/2 top-0 h-full w-[2px] -translate-x-1/2"
            style={{
              background:
                "linear-gradient(180deg, rgba(200,220,255,0.9) 0%, rgba(140,170,255,0.55) 30%, rgba(120,140,255,0.2) 60%, rgba(0,0,0,0) 100%)",
              filter: "blur(0.5px)"
            }}
          />
          <div
            className="absolute left-1/2 top-0 h-full w-[340px] -translate-x-1/2"
            style={{
              background:
                "radial-gradient(ellipse at top, rgba(160,190,255,0.45) 0%, rgba(100,130,240,0.18) 35%, rgba(0,0,0,0) 70%)",
              filter: "blur(10px)"
            }}
          />
          <motion.div
            className="absolute left-1/2 top-[10%] h-[70%] w-[260px] -translate-x-1/2"
            style={{
              background:
                "conic-gradient(from 90deg at 50% 50%, rgba(255,255,255,0) 0deg, rgba(180,200,255,0.35) 180deg, rgba(255,255,255,0) 360deg)",
              borderRadius: "50%",
              filter: "blur(18px)",
              mixBlendMode: "screen"
            }}
            animate={{ rotate: [0, 360] }}
            transition={{ duration: 18, repeat: Infinity, ease: "linear" }}
          />
        </div>

        <IridRing
          size={240}
          className="absolute -right-16 -top-16 hidden rotate-[18deg] sm:block"
        />
        <IridRing
          size={220}
          className="absolute -bottom-16 -left-12 hidden rotate-[-24deg] sm:block"
        />

        <div className="relative z-10 mx-auto flex min-h-[520px] max-w-4xl flex-col items-center justify-center px-6 py-28 text-center sm:py-36 lg:py-44">
          <motion.h2
            initial={{ opacity: 0, y: 30 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, margin: "-80px" }}
            transition={{ duration: 0.7, ease: "easeOut" }}
            className="font-display text-4xl font-bold leading-[1.1] tracking-tight text-white sm:text-5xl lg:text-6xl"
          >
            Embrace the future of
            <br />
            Web3 and AI Marketplaces.
          </motion.h2>

          <motion.p
            initial={{ opacity: 0, y: 20 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true }}
            transition={{ duration: 0.7, ease: "easeOut", delay: 0.15 }}
            className="mt-6 max-w-xl text-[15px] leading-relaxed text-white/80 sm:text-base"
          >
            Highly scalable, fast and secure decentralized platform for AI
            model distribution, enterprise inference and permissionless
            monetization.
          </motion.p>

          <motion.div
            initial={{ opacity: 0, y: 20 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true }}
            transition={{ duration: 0.7, ease: "easeOut", delay: 0.3 }}
            className="mt-10"
          >
            <a
              href="#"
              className="inline-flex items-center gap-2 rounded-md border border-white/25 bg-black/70 px-7 py-3.5 text-xs font-semibold uppercase tracking-[0.22em] text-white backdrop-blur-sm transition hover:border-white/60 hover:bg-black/90"
            >
              Get Started Now
              <Sparkles size={14} />
            </a>
          </motion.div>
        </div>
      </div>
    </section>
  );
}

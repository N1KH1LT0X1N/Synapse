"use client";

import { motion } from "framer-motion";
import { CornerBrackets } from "./CornerBrackets";

const stats = [
  { value: "1.8M+", label: "Wallet Installs" },
  { value: "2.4B", label: "Created Assets" },
  { value: "120+", label: "Partners Worldwide" },
  { value: "$9.6B", label: "Marketplace Volume" },
  { value: "450K", label: "Active Models" },
  { value: "38K", label: "Contributors" },
];

function StatPill({ value, label }: { value: string; label: string }) {
  return (
    <div className="bracket-card mx-3 flex shrink-0 items-center gap-4 rounded-sm px-5 py-4">
      <CornerBrackets />
      <span
        className="font-display text-2xl font-bold tracking-tight"
        style={{
          background:
            "linear-gradient(90deg, #ff6b00 0%, #f107a3 55%, #7b2ff7 100%)",
          WebkitBackgroundClip: "text",
          backgroundClip: "text",
          color: "transparent",
        }}
      >
        {value}
      </span>
      <span className="whitespace-nowrap text-sm font-medium text-white/80">
        {label}
      </span>
    </div>
  );
}

export function StatsMarquee() {
  const row = [...stats, ...stats];
  return (
    <section className="relative w-full overflow-hidden border-y border-white/5 bg-black/40 py-6">
      <motion.div
        className="flex w-max"
        animate={{ x: ["0%", "-50%"] }}
        transition={{ duration: 32, ease: "linear", repeat: Infinity }}
      >
        {row.map((s, i) => (
          <StatPill key={`${s.label}-${i}`} value={s.value} label={s.label} />
        ))}
      </motion.div>
    </section>
  );
}

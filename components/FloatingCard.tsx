"use client";

import { motion } from "framer-motion";
import type { ReactNode } from "react";

type FloatingCardProps = {
  children: ReactNode;
  icon?: ReactNode;
  accent?: boolean;
  delay?: number;
  className?: string;
};

export function FloatingCard({
  children,
  icon,
  accent = false,
  delay = 0,
  className = "",
}: FloatingCardProps) {
  if (accent) {
    return (
      <motion.div
        animate={{ y: [0, -10, 0] }}
        transition={{
          duration: 3,
          repeat: Infinity,
          ease: "easeInOut",
          delay,
        }}
        className={`gradient-pill inline-flex items-center gap-2 rounded-full px-4 py-1.5 text-sm font-semibold text-white shadow-[0_10px_30px_-12px_rgba(241,7,163,0.7)] ${className}`}
      >
        {children}
      </motion.div>
    );
  }

  return (
    <motion.div
      animate={{ y: [0, -10, 0] }}
      transition={{ duration: 3, repeat: Infinity, ease: "easeInOut", delay }}
      className={`inline-flex items-center gap-3 rounded-md border border-black/10 bg-white pl-3 pr-4 py-2 text-sm font-medium text-neutral-900 shadow-[0_20px_40px_-20px_rgba(0,0,0,0.6)] ${className}`}
      style={{ borderLeft: "3px solid #ff6b00" }}
    >
      <span className="whitespace-nowrap">{children}</span>
      {icon ? <span className="shrink-0">{icon}</span> : null}
    </motion.div>
  );
}

export function FlagBadge({ code }: { code: "US" | "DE" | "RU" }) {
  const bars: Record<typeof code, string[]> = {
    US: ["#b22234", "#ffffff", "#b22234"],
    DE: ["#000000", "#dd0000", "#ffce00"],
    RU: ["#ffffff", "#0039a6", "#d52b1e"],
  };
  const colors = bars[code];
  return (
    <span
      className="inline-flex h-5 w-7 overflow-hidden rounded-sm ring-1 ring-black/10"
      aria-label={code}
    >
      {code === "US" ? (
        <span className="flex h-full w-full flex-col">
          {colors.map((c, i) => (
            <span key={i} className="flex-1" style={{ background: c }} />
          ))}
        </span>
      ) : (
        <span className="flex h-full w-full flex-col">
          {colors.map((c, i) => (
            <span key={i} className="flex-1" style={{ background: c }} />
          ))}
        </span>
      )}
    </span>
  );
}

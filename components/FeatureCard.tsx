"use client";

import { motion } from "framer-motion";
import type { LucideIcon } from "lucide-react";
import { CornerBrackets } from "./CornerBrackets";

type FeatureCardProps = {
  icon: LucideIcon;
  title: string;
  description: string;
  index?: number;
  className?: string;
};

export function FeatureCard({
  icon: Icon,
  title,
  description,
  index = 0,
  className = "",
}: FeatureCardProps) {
  return (
    <motion.article
      initial={{ opacity: 0, y: 50 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: "-80px" }}
      transition={{ duration: 0.6, ease: "easeOut", delay: index * 0.08 }}
      className={`bracket-card group rounded-sm p-7 transition-colors hover:border-white/20 sm:p-8 ${className}`}
    >
      <CornerBrackets />
      <div className="flex h-12 w-12 items-center justify-center rounded-full border border-white/15 bg-black/60">
        <Icon size={20} className="text-white" strokeWidth={1.5} />
      </div>
      <h3 className="mt-10 font-display text-xl font-semibold text-white">
        {title}
      </h3>
      <p className="mt-3 text-[15px] leading-relaxed text-white/60">
        {description}
      </p>
    </motion.article>
  );
}

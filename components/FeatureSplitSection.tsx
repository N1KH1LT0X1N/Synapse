"use client";

import { motion } from "framer-motion";
import { Check, Sparkles, type LucideIcon } from "lucide-react";
import dynamic from "next/dynamic";
import { CornerBrackets } from "./CornerBrackets";

const IridescentArt = dynamic(
  () => import("./IridescentArt").then((m) => m.IridescentArt),
  { ssr: false }
);

type Variant = "integrations" | "development" | "security";

type CTA = { label: string };

type Sub = { icon: LucideIcon; title: string; description: string };

type FeatureSplitProps = {
  eyebrow: string;
  title: string;
  mutedWord: string;
  description: string;
  bullets?: string[];
  subFeatures?: Sub[];
  cta?: CTA;
  variant: Variant;
  reverse?: boolean;
};

export function FeatureSplitSection({
  eyebrow,
  title,
  mutedWord,
  description,
  bullets,
  subFeatures,
  cta,
  variant,
  reverse = false,
}: FeatureSplitProps) {
  const titleWords = title.split(" ");
  const renderedTitle = titleWords.map((w, i) => (
    <span key={i}>
      {w === mutedWord ? (
        <span className="text-white/35">{w}</span>
      ) : (
        <span className="text-white">{w}</span>
      )}
      {i < titleWords.length - 1 ? " " : ""}
    </span>
  ));

  return (
    <section className="relative mx-auto w-full max-w-7xl px-6 py-20 lg:px-10 lg:py-28">
      <div
        className={`grid gap-10 lg:grid-cols-2 lg:gap-16 ${
          reverse ? "lg:[&>*:first-child]:order-2" : ""
        }`}
      >
        <motion.div
          initial={{ opacity: 0, y: 40 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, margin: "-100px" }}
          transition={{ duration: 0.7, ease: "easeOut" }}
          className="flex flex-col justify-center"
        >
          <span className="text-sm font-semibold uppercase tracking-[0.18em] text-[#ff6b00]">
            [ {eyebrow} ]
          </span>
          <h2 className="mt-5 font-display text-4xl font-bold leading-[1.08] tracking-tight sm:text-5xl lg:text-[3.25rem]">
            {renderedTitle}
          </h2>
          <p className="mt-6 max-w-xl text-[15px] leading-relaxed text-white/65">
            {description}
          </p>

          {bullets ? (
            <ul className="mt-8 space-y-3">
              {bullets.map((b) => (
                <li key={b} className="flex items-start gap-3 text-white/85">
                  <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-white/20">
                    <Check size={12} strokeWidth={3} className="text-white" />
                  </span>
                  <span className="text-[15px]">{b}</span>
                </li>
              ))}
            </ul>
          ) : null}

          {subFeatures ? (
            <div className="mt-10 grid gap-8 sm:grid-cols-2">
              {subFeatures.map(({ icon: Icon, title: st, description: sd }) => (
                <div key={st}>
                  <div className="flex h-11 w-11 items-center justify-center rounded-full border border-white/15 bg-black/60">
                    <Icon size={18} strokeWidth={1.5} />
                  </div>
                  <h3 className="mt-5 font-display text-lg font-semibold text-white">
                    {st}
                  </h3>
                  <p className="mt-2 text-sm leading-relaxed text-white/60">
                    {sd}
                  </p>
                </div>
              ))}
            </div>
          ) : null}

          {cta ? (
            <div className="mt-10">
              <a
                href="#"
                className="inline-flex items-center gap-2 rounded-md border border-white/25 bg-black/40 px-6 py-3 text-xs font-semibold uppercase tracking-[0.2em] text-white transition hover:border-white/60 hover:bg-black/70"
              >
                {cta.label}
                <Sparkles size={14} />
              </a>
            </div>
          ) : null}
        </motion.div>

        <motion.div
          initial={{ opacity: 0, scale: 0.95 }}
          whileInView={{ opacity: 1, scale: 1 }}
          viewport={{ once: true, margin: "-100px" }}
          transition={{ duration: 0.8, ease: "easeOut" }}
          className="bracket-card relative h-[420px] overflow-hidden rounded-sm sm:h-[500px] lg:h-[560px]"
        >
          <CornerBrackets />
          <IridescentArt variant={variant} />
        </motion.div>
      </div>
    </section>
  );
}

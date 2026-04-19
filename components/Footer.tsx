"use client";

import { ArrowRight, Mail, MapPin, PhoneCall } from "lucide-react";
import { Logo } from "./Logo";
import { CornerBrackets } from "./CornerBrackets";

const columns: { heading: string; links: string[] }[] = [
  {
    heading: "Main Pages",
    links: ["Home", "About Us", "Contact", "Pricing", "Blog"],
  },
  {
    heading: "Company",
    links: ["Pricing Single", "Blog Single", "Technology", "FAQ", "Reviews"],
  },
  {
    heading: "Template",
    links: [
      "404 Not Found",
      "Password Protected",
      "Changelog",
      "License",
      "Style Guide",
    ],
  },
  {
    heading: "Social",
    links: ["Twitter (X)", "LinkedIn", "Discord", "GitHub", "Telegram"],
  },
];

function ContactRow({
  icon: Icon,
  children,
}: {
  icon: typeof Mail;
  children: React.ReactNode;
}) {
  return (
    <li className="flex items-start gap-3 text-sm text-white/70">
      <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-white/15">
        <Icon size={13} strokeWidth={1.6} />
      </span>
      <span className="leading-relaxed">{children}</span>
    </li>
  );
}

export function Footer() {
  return (
    <footer className="relative mx-auto mt-24 w-full max-w-[1400px] px-4 sm:px-6 lg:px-10 lg:pb-10">
      <div className="bracket-frame relative px-4 py-14 sm:px-8 lg:px-12">
        <CornerBrackets />

        <div className="grid gap-14 lg:grid-cols-12 lg:gap-10">
          <div className="lg:col-span-4">
            <Logo />
            <p className="mt-6 max-w-xs text-sm leading-relaxed text-white/60">
              A decentralized, fast and secure AI model marketplace for
              developers, enterprises and permissionless inference.
            </p>

            <ul className="mt-10 space-y-5">
              <ContactRow icon={PhoneCall}>(213) 427 3457 4562</ContactRow>
              <ContactRow icon={Mail}>hello@synapse.xyz</ContactRow>
              <ContactRow icon={MapPin}>
                LA- 4140 Parker Rd. Allentown,
                <br />
                New Mexico 31134
              </ContactRow>
            </ul>
          </div>

          <div className="lg:col-span-8">
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-[0.22em] text-white/80">
                Subscribe To Newsletter
              </h3>
              <form
                onSubmit={(e) => e.preventDefault()}
                className="mt-5 flex items-center gap-3 border-b border-white/15 pb-4"
              >
                <input
                  type="email"
                  required
                  placeholder="Enter Your Email..."
                  className="w-full bg-transparent text-sm text-white placeholder:text-white/45 focus:outline-none"
                />
                <button
                  type="submit"
                  className="flex h-9 w-9 items-center justify-center rounded-full border border-white/20 text-white/80 transition hover:border-white/60 hover:text-white"
                  aria-label="Subscribe"
                >
                  <ArrowRight size={16} />
                </button>
              </form>
            </div>

            <div className="mt-16 grid grid-cols-2 gap-10 sm:grid-cols-4">
              {columns.map((col) => (
                <div key={col.heading}>
                  <h4 className="text-sm font-semibold uppercase tracking-wider text-white">
                    {col.heading}
                  </h4>
                  <ul className="mt-5 space-y-3">
                    {col.links.map((l) => (
                      <li key={l}>
                        <a
                          href="#"
                          className="text-sm text-white/60 transition hover:text-white"
                        >
                          {l}
                        </a>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="mt-16 border-t border-white/10 pt-6 text-center text-xs text-white/55">
          &copy; Copyright 2026 —{" "}
          <span className="text-[#ff6b00]">Synapse</span>
          {"  |  "}Designed &amp; built with care for the decentralized future.
        </div>
      </div>
    </footer>
  );
}

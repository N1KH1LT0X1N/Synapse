"use client";

import { ChevronDown, LayoutDashboard } from "lucide-react";
import Link from "next/link";
import { Logo } from "./Logo";

const links: { label: string; href: string; hasMenu?: boolean }[] = [
  { label: "Home", href: "/", hasMenu: true },
  { label: "Browse", href: "/browse" },
  { label: "Upload", href: "/upload" },
  { label: "Flows", href: "/flows" },
  { label: "Nodes", href: "/nodes" },
  { label: "Dashboard", href: "/dashboard" },
];

export function Navbar() {
  return (
    <header className="sticky top-0 z-50 w-full bg-black/80 backdrop-blur-[2px]">
      <nav className="mx-auto flex h-20 max-w-7xl items-center justify-between px-6 lg:px-10">
        <a href="#" aria-label="Synapse home">
          <Logo />
        </a>

        <ul className="hidden items-center gap-8 lg:flex">
          {links.map((l) => (
            <li key={l.label}>
              <Link
                href={l.href}
                className="flex items-center gap-1 text-sm text-white/80 transition hover:text-white"
              >
                {l.label}
                {l.hasMenu ? <ChevronDown size={14} /> : null}
              </Link>
            </li>
          ))}
        </ul>

        <div className="flex items-center gap-5">
          <Link
            href="/dashboard"
            className="hidden items-center gap-2 text-sm text-white/80 transition hover:text-white sm:flex"
          >
            <LayoutDashboard size={16} />
            <span>App</span>
          </Link>
          <Link
            href="/login"
            className="gradient-pill inline-flex items-center justify-center rounded-full px-5 py-2.5 text-xs font-semibold uppercase tracking-wider text-white shadow-[0_6px_24px_-8px_rgba(241,7,163,0.55)] transition hover:brightness-110"
          >
            Connect Wallet
          </Link>
        </div>
      </nav>
    </header>
  );
}

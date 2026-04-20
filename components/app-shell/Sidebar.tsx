"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import {
  Home,
  Compass,
  Activity,
  Upload,
  Workflow,
  GitCompareArrows,
  LayoutDashboard,
  User,
  Settings as SettingsIcon,
  Server,
  Cpu,
  PlusCircle,
  Swords,
  Dna,
  Pickaxe,
  Zap,
  ChevronDown,
  Network,
  Link2,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { Logo } from "@/components/Logo";
import { useWallet, shortAddress } from "@/lib/wallet";

type NavItem = { label: string; href: string; icon: LucideIcon };
type NavGroup = {
  label: string;
  items: NavItem[];
  /** If true, renders as a toggleable section. Persists open-state in localStorage. */
  collapsible?: boolean;
  /** Starting state for collapsible groups. */
  defaultOpen?: boolean;
};

// Groups are ordered by consumer journey: Use → Build → Account → Operator → Arcade.
// "Operator" is collapsed by default because first-time users are consumers.
const groups: NavGroup[] = [
  {
    label: "Use",
    items: [
      { label: "Home", href: "/", icon: Home },
      { label: "Run Inference", href: "/run", icon: Zap },
      { label: "Browse Models", href: "/browse", icon: Compass },
      { label: "Live Inferences", href: "/live", icon: Activity },
      { label: "Architecture", href: "/architecture", icon: Network },
      { label: "LangChain", href: "/langchain", icon: Link2 },
    ],
  },
  {
    label: "Build",
    items: [
      { label: "Upload Model", href: "/upload", icon: Upload },
      { label: "Flows", href: "/flows", icon: Workflow },
      { label: "Compare", href: "/compare", icon: GitCompareArrows },
    ],
  },
  {
    label: "Account",
    items: [
      { label: "Dashboard", href: "/dashboard", icon: LayoutDashboard },
      { label: "Profile", href: "/profile/me", icon: User },
      { label: "Settings", href: "/settings", icon: SettingsIcon },
    ],
  },
  {
    label: "Operator",
    collapsible: true,
    defaultOpen: false,
    items: [
      { label: "Providers", href: "/nodes", icon: Server },
      { label: "My Node", href: "/nodes/me", icon: Cpu },
      { label: "Register Node", href: "/nodes/register", icon: PlusCircle },
    ],
  },
  {
    label: "Arcade",
    items: [
      { label: "Battle Arena", href: "/arena", icon: Swords },
      { label: "Neural DNA", href: "/dna", icon: Dna },
      { label: "Proof Mining", href: "/mine", icon: Pickaxe },
    ],
  },
];

const OPEN_GROUPS_STORAGE_KEY = "synapse.sidebar.openGroups";

function useOpenGroups(groups: NavGroup[], pathname: string | null) {
  // Seed from group defaults; hydrate from localStorage on mount; auto-open a
  // collapsed group if the active route lives inside it (so deep-links don't
  // look orphaned).
  const [open, setOpen] = useState<Record<string, boolean>>(() => {
    const seed: Record<string, boolean> = {};
    for (const g of groups) if (g.collapsible) seed[g.label] = !!g.defaultOpen;
    return seed;
  });

  useEffect(() => {
    try {
      const raw = localStorage.getItem(OPEN_GROUPS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Record<string, boolean>;
        setOpen((prev) => ({ ...prev, ...parsed }));
      }
    } catch {}
  }, []);

  useEffect(() => {
    if (!pathname) return;
    for (const g of groups) {
      if (!g.collapsible) continue;
      const inside = g.items.some((it) => pathname.startsWith(it.href.split("?")[0]));
      if (inside) setOpen((prev) => (prev[g.label] ? prev : { ...prev, [g.label]: true }));
    }
  }, [pathname, groups]);

  const toggle = (label: string) => {
    setOpen((prev) => {
      const next = { ...prev, [label]: !prev[label] };
      try {
        localStorage.setItem(OPEN_GROUPS_STORAGE_KEY, JSON.stringify(next));
      } catch {}
      return next;
    });
  };

  return { open, toggle };
}

export function Sidebar() {
  const pathname = usePathname();
  const { address, ensName, isConnected } = useWallet();
  const { open, toggle } = useOpenGroups(groups, pathname);

  return (
    <aside className="hidden h-screen w-[244px] flex-col border-r border-white/[0.06] bg-[#0a0a0c] lg:flex">
      <div className="flex items-center gap-3 px-5 py-5">
        <Logo />
        <div className="leading-tight">
          <div className="font-display text-sm font-semibold tracking-tight text-white">
            Synapse
          </div>
          <div className="text-[10px] uppercase tracking-[0.18em] text-white/40">
            Decentralized AI
          </div>
        </div>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 pb-4">
        {groups.map((g) => {
          const isOpen = g.collapsible ? !!open[g.label] : true;
          return (
            <div key={g.label} className="mt-5 first:mt-0">
              {g.collapsible ? (
                <button
                  onClick={() => toggle(g.label)}
                  className="flex w-full items-center gap-1 px-3 pb-2 text-[10px] font-semibold uppercase tracking-[0.2em] text-white/35 transition hover:text-white/70"
                >
                  <span className="flex-1 text-left">{g.label}</span>
                  <ChevronDown
                    size={12}
                    className={`transition-transform ${isOpen ? "rotate-0" : "-rotate-90"}`}
                  />
                </button>
              ) : (
                <div className="px-3 pb-2 text-[10px] font-semibold uppercase tracking-[0.2em] text-white/35">
                  {g.label}
                </div>
              )}
              {isOpen ? (
                <ul className="space-y-1">
                  {g.items.map((item) => {
                    const isActive =
                      item.href === "/"
                        ? pathname === "/"
                        : pathname?.startsWith(item.href.split("?")[0]);
                    const Icon = item.icon;
                    return (
                      <li key={item.href}>
                        <Link
                          href={item.href}
                          className={`group flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition ${
                            isActive
                              ? "bg-white/[0.06] text-white ring-1 ring-white/10"
                              : "text-white/65 hover:bg-white/[0.03] hover:text-white"
                          }`}
                        >
                          <Icon size={16} className={isActive ? "text-white" : "text-white/55"} />
                          <span className="flex-1 truncate">{item.label}</span>
                          {isActive ? (
                            <span className="h-1.5 w-1.5 rounded-full bg-gradient-to-r from-[#ff6b00] to-[#f107a3] shadow-[0_0_8px_rgba(241,7,163,0.7)]" />
                          ) : null}
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              ) : null}
            </div>
          );
        })}
      </nav>

      <div className="border-t border-white/[0.06] p-3">
        {isConnected ? (
          <Link
            href={`/profile/${address}`}
            className="flex items-center gap-3 rounded-lg p-2 transition hover:bg-white/[0.04]"
          >
            <div className="h-9 w-9 rounded-full bg-gradient-to-br from-[#7b2ff7] via-[#f107a3] to-[#ff6b00] ring-1 ring-white/20" />
            <div className="min-w-0 leading-tight">
              <div className="truncate text-sm text-white">
                {ensName ?? shortAddress(address, 5)}
              </div>
              <div className="truncate font-mono text-[10px] text-white/45">
                {shortAddress(address, 4)}
              </div>
            </div>
          </Link>
        ) : (
          <Link
            href="/login"
            className="block rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2 text-center text-sm text-white/70 transition hover:bg-white/[0.06] hover:text-white"
          >
            Connect Wallet
          </Link>
        )}
      </div>
    </aside>
  );
}

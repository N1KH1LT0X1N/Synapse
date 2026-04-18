"use client";

import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState
} from "react";

type WalletState = {
  address: string | null;
  ensName: string | null;
  balanceEth: number;
  isConnected: boolean;
  connect: () => Promise<string>;
  disconnect: () => void;
};

const Ctx = createContext<WalletState | null>(null);

const STORAGE_KEY = "synapse.wallet";

function randomAddress(): string {
  const chars = "0123456789abcdef";
  let out = "0x";
  for (let i = 0; i < 40; i++) out += chars[Math.floor(Math.random() * 16)];
  return out;
}

function deterministicEns(addr: string): string | null {
  // ~30% of mock addresses get an ENS for variety
  const n = parseInt(addr.slice(2, 6), 16);
  if (n % 10 < 3) {
    const prefixes = ["alice", "bob", "synapse", "neural", "vitalik", "satoshi", "yuki"];
    return `${prefixes[n % prefixes.length]}.eth`;
  }
  return null;
}

export function WalletProvider({ children }: { children: React.ReactNode }) {
  const [address, setAddress] = useState<string | null>(null);
  const [ensName, setEnsName] = useState<string | null>(null);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as { address: string };
        setAddress(parsed.address);
        setEnsName(deterministicEns(parsed.address));
      }
    } catch {}
  }, []);

  const balanceEth = useMemo(() => {
    if (!address) return 0;
    // deterministic mock balance based on address
    const n = parseInt(address.slice(-6), 16);
    return Math.round(((n % 10000) / 1000 + 0.4) * 1000) / 1000;
  }, [address]);

  async function connect(): Promise<string> {
    // simulate wallet handshake
    await new Promise((r) => setTimeout(r, 600));
    const addr = randomAddress();
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ address: addr }));
    setAddress(addr);
    setEnsName(deterministicEns(addr));
    return addr;
  }

  function disconnect() {
    localStorage.removeItem(STORAGE_KEY);
    setAddress(null);
    setEnsName(null);
  }

  const value: WalletState = {
    address,
    ensName,
    balanceEth,
    isConnected: !!address,
    connect,
    disconnect
  };

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useWallet(): WalletState {
  const v = useContext(Ctx);
  if (!v) throw new Error("useWallet must be used inside <WalletProvider>");
  return v;
}

export function shortAddress(addr: string | null | undefined, chars = 4): string {
  if (!addr) return "";
  return `${addr.slice(0, 2 + chars)}…${addr.slice(-chars)}`;
}

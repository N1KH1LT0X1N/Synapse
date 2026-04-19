"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import {
  createPublicClient,
  createWalletClient,
  custom,
  http,
  formatEther,
  type Address,
} from "viem";
import { sepolia } from "viem/chains";

// ------------------------------------------------------------------
// Real wallet provider.
//
// - Connects to window.ethereum (MetaMask / any EIP-1193 injected).
// - Persists address in localStorage so refresh doesn't drop session.
// - SIWE message + signature live here too (so children can call
//   `siwe()` once and reuse the cached token for authenticated backend
//   requests). Header format is `Authorization: SIWE <base64(msg)>.<sig>`
//   as required by backend/orchestrator/deps.py _parse_siwe_header.
// ------------------------------------------------------------------

type SiweToken = {
  address: string;
  message: string;
  signature: string;
  issuedAt: number;
};

type WalletState = {
  address: string | null;
  ensName: string | null;
  balanceEth: number;
  isConnected: boolean;
  chainId: number | null;
  connect: () => Promise<string>;
  disconnect: () => void;
  /** Ensure a valid SIWE token is cached; sign + cache if missing/expired. */
  siwe: () => Promise<SiweToken>;
  /** Get current cached token (may be stale). */
  getSiwe: () => SiweToken | null;
};

const Ctx = createContext<WalletState | null>(null);

const STORAGE_KEY = "synapse.wallet";
const SIWE_STORAGE_KEY = "synapse.siwe";
// Backend caps SIWE at 300s; keep client < that so we refresh proactively.
const SIWE_TTL_MS = 240 * 1000;

function getEthereum(): any | null {
  if (typeof window === "undefined") return null;
  // @ts-ignore
  return window.ethereum ?? null;
}

const publicClient = createPublicClient({
  chain: sepolia,
  transport: http(
    process.env.NEXT_PUBLIC_SEPOLIA_RPC ??
      "https://eth-sepolia.g.alchemy.com/v2/Y2muOags1SPSDOHeWaF9T"
  ),
});

function b64url(s: string): string {
  if (typeof window !== "undefined") {
    return window.btoa(unescape(encodeURIComponent(s)));
  }
  return Buffer.from(s, "utf-8").toString("base64");
}

export function WalletProvider({ children }: { children: React.ReactNode }) {
  const [address, setAddress] = useState<string | null>(null);
  const [balanceEth, setBalanceEth] = useState<number>(0);
  const [chainId, setChainId] = useState<number | null>(null);
  const [siweToken, setSiweToken] = useState<SiweToken | null>(null);

  // hydrate cached address + siwe
  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as { address: string };
        setAddress(parsed.address);
      }
      const tok = localStorage.getItem(SIWE_STORAGE_KEY);
      if (tok) setSiweToken(JSON.parse(tok) as SiweToken);
    } catch {}
  }, []);

  // track chain + account changes from injected wallet
  useEffect(() => {
    const eth = getEthereum();
    if (!eth) return;
    const onAccounts = (accs: string[]) => {
      const a = accs?.[0] ?? null;
      setAddress(a);
      if (a) localStorage.setItem(STORAGE_KEY, JSON.stringify({ address: a }));
      else localStorage.removeItem(STORAGE_KEY);
    };
    const onChain = (cid: string) => setChainId(parseInt(cid, 16));
    eth.on?.("accountsChanged", onAccounts);
    eth.on?.("chainChanged", onChain);
    return () => {
      eth.removeListener?.("accountsChanged", onAccounts);
      eth.removeListener?.("chainChanged", onChain);
    };
  }, []);

  // fetch balance on address change
  useEffect(() => {
    if (!address) {
      setBalanceEth(0);
      return;
    }
    let cancelled = false;
    publicClient
      .getBalance({ address: address as Address })
      .then((wei) => {
        if (cancelled) return;
        setBalanceEth(Number(formatEther(wei)));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [address]);

  const connect = useCallback(async (): Promise<string> => {
    const eth = getEthereum();
    if (!eth) {
      throw new Error(
        "No Ethereum wallet detected. Install MetaMask or a compatible wallet extension."
      );
    }
    const wallet = createWalletClient({
      chain: sepolia,
      transport: custom(eth),
    });
    const [addr] = await wallet.requestAddresses();
    // Try to switch to Sepolia; users can dismiss (chain-id mismatch still useful for read).
    try {
      await eth.request?.({
        method: "wallet_switchEthereumChain",
        params: [{ chainId: "0xaa36a7" }],
      });
    } catch {
      /* ignore — user may cancel */
    }
    setAddress(addr);
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ address: addr }));
    try {
      const cid = await eth.request?.({ method: "eth_chainId" });
      if (cid) setChainId(parseInt(cid, 16));
    } catch {}
    return addr;
  }, []);

  const disconnect = useCallback(() => {
    localStorage.removeItem(STORAGE_KEY);
    localStorage.removeItem(SIWE_STORAGE_KEY);
    setAddress(null);
    setSiweToken(null);
  }, []);

  const siwe = useCallback(async (): Promise<SiweToken> => {
    if (!address) throw new Error("wallet not connected");
    const now = Date.now();
    if (
      siweToken &&
      siweToken.address.toLowerCase() === address.toLowerCase() &&
      now - siweToken.issuedAt < SIWE_TTL_MS
    ) {
      return siweToken;
    }

    const eth = getEthereum();
    if (!eth) throw new Error("no wallet");

    // Lazy import keeps the siwe bundle out of the initial page.
    const { SiweMessage } = await import("siwe");
    const domain =
      process.env.NEXT_PUBLIC_SIWE_DOMAIN ??
      (typeof window !== "undefined" ? window.location.host : "localhost:3000");
    const uri =
      process.env.NEXT_PUBLIC_SIWE_URI ??
      (typeof window !== "undefined"
        ? window.location.origin
        : "http://localhost:3000");

    const nonce = Math.random().toString(36).slice(2, 14);
    const issuedAt = new Date(now).toISOString();
    const expirationTime = new Date(now + SIWE_TTL_MS + 30_000).toISOString();

    const msg = new SiweMessage({
      domain,
      address,
      statement: "Sign in to Synapse",
      uri,
      version: "1",
      chainId: 11155111,
      nonce,
      issuedAt,
      expirationTime,
    });
    const message = msg.prepareMessage();

    const wallet = createWalletClient({
      chain: sepolia,
      transport: custom(eth),
    });
    const signature = await wallet.signMessage({
      account: address as Address,
      message,
    });

    const tok: SiweToken = { address, message, signature, issuedAt: now };
    localStorage.setItem(SIWE_STORAGE_KEY, JSON.stringify(tok));
    setSiweToken(tok);
    return tok;
  }, [address, siweToken]);

  const getSiwe = useCallback(() => siweToken, [siweToken]);

  const value: WalletState = useMemo(
    () => ({
      address,
      ensName: null, // TODO: resolve ENS on mainnet via viem.getEnsName once we proxy a mainnet RPC
      balanceEth,
      isConnected: !!address,
      chainId,
      connect,
      disconnect,
      siwe,
      getSiwe,
    }),
    [address, balanceEth, chainId, connect, disconnect, siwe, getSiwe]
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useWallet(): WalletState {
  const v = useContext(Ctx);
  if (!v) throw new Error("useWallet must be used inside <WalletProvider>");
  return v;
}

export function shortAddress(
  addr: string | null | undefined,
  chars = 4
): string {
  if (!addr) return "";
  return `${addr.slice(0, 2 + chars)}…${addr.slice(-chars)}`;
}

/** Build the `Authorization: SIWE <b64msg>.<sig>` header value. */
export function siweAuthHeader(tok: SiweToken): string {
  return `SIWE ${b64url(tok.message)}.${tok.signature}`;
}

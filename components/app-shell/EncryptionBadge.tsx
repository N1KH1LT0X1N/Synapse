"use client";

// EncryptionBadge — visualises whether a model's bytes are Lit-encrypted.
// Pulls the encryption block from GET /api/platform/models/{id}/events which
// inlines IPFS metadata synapse.encrypted / lit_data_hash / acl CID.

import { useState } from "react";
import { Lock, BookOpen, ChevronDown, ExternalLink } from "lucide-react";
import { useModelEvents, type ModelEncryptionInfo } from "@/lib/platform";
import { Pill } from "./ui";

function ipfsHref(cid: string | null | undefined): string | null {
  if (!cid) return null;
  const clean = cid.replace(/^ipfs:\/\//, "");
  return `https://ipfs.io/ipfs/${clean}`;
}

export function EncryptionBadge({
  tokenId,
  enc,
}: {
  tokenId?: string;
  enc?: ModelEncryptionInfo | null;
}) {
  // If enc not passed inline, fall back to fetching via events payload
  // (re-uses the 15s backend cache so this is cheap).
  const { data } = useModelEvents(enc ? undefined : tokenId, 30_000);
  const info = enc ?? data?.encryption ?? null;
  const [open, setOpen] = useState(false);

  if (!info) {
    return (
      <Pill tone="neutral">
        <Lock size={10} className="mr-1" /> encryption: —
      </Pill>
    );
  }

  const encrypted = !!info.encrypted;

  return (
    <div className="inline-flex flex-col items-start gap-1">
      <button
        onClick={() => setOpen((o) => !o)}
        className={`group inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] font-medium uppercase tracking-wider transition ${
          encrypted
            ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-200 hover:bg-emerald-500/20"
            : "border-sky-500/30 bg-sky-500/10 text-sky-200 hover:bg-sky-500/20"
        }`}
      >
        {encrypted ? <Lock size={10} /> : <BookOpen size={10} />}
        {encrypted ? "Lit-encrypted" : "Public / HF-hub"}
        <ChevronDown
          size={10}
          className={`transition ${open ? "rotate-180" : ""}`}
        />
      </button>

      {open ? (
        <div className="z-10 mt-1 w-72 max-w-[90vw] rounded-lg border border-white/10 bg-[#0d0d10] p-3 text-[11px] shadow-xl">
          <Row label="Encrypted" value={encrypted ? "yes" : "no"} />
          <Row label="Framework" value={info.framework ?? "—"} />
          <Row label="Archive" value={info.isTarArchive ? "tar" : "single file"} />
          {info.hfHubId ? <Row label="HF hub id" value={info.hfHubId} mono /> : null}
          {encrypted ? (
            <>
              <Row label="Lit network" value={info.litNetwork ?? "—"} />
              {info.litDataHash ? (
                <Row label="data hash" value={info.litDataHash} mono clip />
              ) : null}
              {info.aclCid ? (
                <div className="mt-1.5 flex items-center justify-between gap-2">
                  <span className="text-white/45">ACL cid</span>
                  <a
                    href={ipfsHref(info.aclCid) ?? "#"}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 truncate font-mono text-fuchsia-300 hover:underline"
                  >
                    {info.aclCid.slice(0, 10)}…{info.aclCid.slice(-6)}
                    <ExternalLink size={9} />
                  </a>
                </div>
              ) : null}
              <p className="mt-2 text-[10px] leading-snug text-white/45">
                Bytes on IPFS are ciphertext. Only wallets satisfying the on-chain
                access-control conditions can decrypt via Lit Protocol.
              </p>
            </>
          ) : (
            <p className="mt-2 text-[10px] leading-snug text-white/45">
              Weights are public (HuggingFace hub proxy). Anyone can fetch them.
            </p>
          )}
        </div>
      ) : null}
    </div>
  );
}

function Row({
  label,
  value,
  mono,
  clip,
}: {
  label: string;
  value: string;
  mono?: boolean;
  clip?: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-2 py-0.5">
      <span className="text-white/45">{label}</span>
      <span
        className={`${mono ? "font-mono" : ""} ${
          clip ? "max-w-[160px] truncate" : ""
        } text-white/80`}
        title={value}
      >
        {value}
      </span>
    </div>
  );
}

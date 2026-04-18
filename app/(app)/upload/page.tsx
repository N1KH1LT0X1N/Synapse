"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  UploadCloud,
  FileBox,
  Lock,
  Plus,
  Trash2,
  ChevronRight,
  ChevronLeft,
  Check,
  Sparkles
} from "lucide-react";
import { Panel, SectionTitle, Pill, AddressChip, fakeTxHash, TxLink } from "@/components/app-shell/ui";
import { ConnectGate } from "@/components/app-shell/ConnectGate";
import { useWallet } from "@/lib/wallet";

const PIPELINES = [
  "text-generation",
  "summarization",
  "text-classification",
  "question-answering",
  "image-classification",
  "translation"
];
const LICENSES = ["apache-2.0", "mit", "gpl-3.0", "cc-by-4.0", "other"];

type Collab = { address: string; bps: number };

export default function UploadPage() {
  return (
    <ConnectGate title="Wallet required to publish a model">
      <Inner />
    </ConnectGate>
  );
}

function Inner() {
  const router = useRouter();
  const { address } = useWallet();
  const [step, setStep] = useState<1 | 2 | 3>(1);
  // step 1
  const [hfId, setHfId] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [encrypt, setEncrypt] = useState(true);
  // step 2
  const [name, setName] = useState("");
  const [pipeline, setPipeline] = useState("text-generation");
  const [license, setLicense] = useState("apache-2.0");
  const [tags, setTags] = useState<string[]>([]);
  const [tagDraft, setTagDraft] = useState("");
  const [description, setDescription] = useState("");
  // step 3
  const [ppIn, setPpIn] = useState(0.00002);
  const [ppOut, setPpOut] = useState(0.00008);
  const [subDay, setSubDay] = useState(0);
  const [collabs, setCollabs] = useState<Collab[]>([]);

  const [submitting, setSubmitting] = useState(false);
  const [submitStep, setSubmitStep] = useState<string | null>(null);
  const [tx1, setTx1] = useState<string | null>(null);
  const [tx2, setTx2] = useState<string | null>(null);
  const [tokenId, setTokenId] = useState<number | null>(null);

  const totalBps =
    10000 - collabs.reduce((a, b) => a + b.bps, 0); // creator gets the remainder
  const splitsValid = collabs.every((c) => c.bps > 0 && c.address.startsWith("0x")) && totalBps >= 0;

  function addTag() {
    if (tagDraft && !tags.includes(tagDraft) && tags.length < 10) {
      setTags([...tags, tagDraft]);
      setTagDraft("");
    }
  }

  async function submit() {
    setSubmitting(true);
    try {
      setSubmitStep("Uploading model files to IPFS…");
      await delay(900);
      setSubmitStep("Encrypting against tokenId ACL…");
      await delay(700);
      setSubmitStep("Sending mintModel transaction…");
      const h1 = fakeTxHash();
      setTx1(h1);
      await delay(1200);
      const id = 9 + Math.floor(Math.random() * 50);
      setTokenId(id);
      setSubmitStep("Listing on marketplace…");
      const h2 = fakeTxHash();
      setTx2(h2);
      await delay(1200);
      setSubmitStep("Done");
      await delay(600);
      router.push(`/model/${id}`);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="grid grid-cols-1 gap-6 px-4 py-6 lg:grid-cols-[minmax(0,1fr)_320px] lg:px-6">
      <section className="space-y-5">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight">Publish a model</h1>
          <p className="mt-1 text-sm text-white/55">
            Encrypted weights stored on IPFS, ownership minted as an NFT, prices set by smart contract.
          </p>
        </div>

        {/* progress */}
        <div className="flex items-center gap-3">
          {[1, 2, 3].map((n) => (
            <div key={n} className="flex flex-1 items-center gap-3">
              <div
                className={`flex h-7 w-7 items-center justify-center rounded-full text-xs font-semibold ${
                  step > n
                    ? "bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/30"
                    : step === n
                    ? "gradient-pill text-white"
                    : "bg-white/[0.04] text-white/45 ring-1 ring-white/10"
                }`}
              >
                {step > n ? <Check size={13} /> : n}
              </div>
              <div className={`text-xs ${step >= n ? "text-white" : "text-white/40"}`}>
                {n === 1 ? "Files" : n === 2 ? "Model card" : "Pricing & splits"}
              </div>
              {n < 3 ? <div className="h-px flex-1 bg-white/[0.08]" /> : null}
            </div>
          ))}
        </div>

        {step === 1 ? (
          <Panel>
            <SectionTitle title="Model files" />
            <label className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-white/10 bg-black/40 p-10 text-center transition hover:border-fuchsia-400/40">
              <UploadCloud size={28} className="text-fuchsia-400" />
              <div className="text-sm text-white">
                {file ? file.name : "Drop weights file here or click to browse"}
              </div>
              <div className="text-xs text-white/45">.bin · .safetensors · .onnx · .tar</div>
              <input
                type="file"
                className="hidden"
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                accept=".bin,.safetensors,.onnx,.tar"
              />
            </label>

            <div className="my-4 text-center text-[11px] uppercase tracking-wider text-white/35">— or —</div>

            <div>
              <div className="mb-1 text-xs text-white/55">HuggingFace Hub ID</div>
              <input
                value={hfId}
                onChange={(e) => setHfId(e.target.value)}
                placeholder="org/model-name"
                className="w-full rounded-lg border border-white/10 bg-black/40 px-3 py-2 text-sm text-white focus:border-fuchsia-500/40 focus:outline-none"
              />
              <p className="mt-1 text-[11px] text-white/40">
                Skip the upload — register an existing public HF model. Encryption disabled automatically.
              </p>
            </div>

            <label className="mt-4 flex items-center gap-2 text-xs text-white/65">
              <input
                type="checkbox"
                checked={encrypt && !hfId}
                disabled={!!hfId}
                onChange={(e) => setEncrypt(e.target.checked)}
                className="accent-fuchsia-500"
              />
              <Lock size={12} className="text-fuchsia-400" />
              Encrypt with Lit Protocol (recommended)
            </label>
          </Panel>
        ) : step === 2 ? (
          <Panel>
            <SectionTitle title="Model card" />
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <Field label="Name *">
                <input value={name} onChange={(e) => setName(e.target.value)} placeholder="distilbart-cnn-12-6" className={inputCls} />
              </Field>
              <Field label="Pipeline tag">
                <select value={pipeline} onChange={(e) => setPipeline(e.target.value)} className={inputCls}>
                  {PIPELINES.map((p) => <option key={p} value={p}>{p}</option>)}
                </select>
              </Field>
              <Field label="License">
                <select value={license} onChange={(e) => setLicense(e.target.value)} className={inputCls}>
                  {LICENSES.map((l) => <option key={l} value={l}>{l}</option>)}
                </select>
              </Field>
              <Field label="Framework">
                <select disabled className={inputCls}>
                  <option>huggingface</option>
                </select>
                <p className="mt-1 text-[10px] text-white/40">ONNX / PyTorch coming soon.</p>
              </Field>
            </div>

            <Field label="Tags (max 10)" className="mt-4">
              <div className="flex flex-wrap gap-1.5">
                {tags.map((t) => (
                  <span key={t} className="inline-flex items-center gap-1 rounded-full border border-white/10 bg-white/[0.04] px-2 py-0.5 text-xs text-white">
                    {t}
                    <button onClick={() => setTags(tags.filter((x) => x !== t))} className="text-white/45 hover:text-white">×</button>
                  </span>
                ))}
              </div>
              <div className="mt-2 flex gap-2">
                <input
                  value={tagDraft}
                  onChange={(e) => setTagDraft(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), addTag())}
                  placeholder="add tag"
                  className={inputCls}
                />
                <button onClick={addTag} className="rounded-lg border border-white/10 bg-white/[0.04] px-3 text-sm text-white hover:bg-white/[0.08]">
                  <Plus size={14} />
                </button>
              </div>
            </Field>

            <Field label="Description (markdown)" className="mt-4">
              <textarea
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                rows={6}
                placeholder="What does this model do? Strengths, training data, license caveats…"
                className={`${inputCls} resize-y`}
              />
            </Field>
          </Panel>
        ) : (
          <Panel>
            <SectionTitle title="Pricing & revenue split" />
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              <Field label="Per 1K input tokens (ETH)">
                <input type="number" step="0.000001" min="0" value={ppIn} onChange={(e) => setPpIn(parseFloat(e.target.value) || 0)} className={inputCls} />
              </Field>
              <Field label="Per 1K output tokens (ETH)">
                <input type="number" step="0.000001" min="0" value={ppOut} onChange={(e) => setPpOut(parseFloat(e.target.value) || 0)} className={inputCls} />
              </Field>
              <Field label="Subscription / day (ETH)">
                <input type="number" step="0.000001" min="0" value={subDay} onChange={(e) => setSubDay(parseFloat(e.target.value) || 0)} className={inputCls} />
              </Field>
            </div>

            <div className="mt-6">
              <div className="mb-2 flex items-center justify-between">
                <div className="text-sm text-white">Collaborators</div>
                <button
                  onClick={() => setCollabs([...collabs, { address: "0x", bps: 500 }])}
                  className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-white/[0.04] px-2 py-1 text-xs text-white hover:bg-white/[0.08]"
                >
                  <Plus size={12} /> Add row
                </button>
              </div>
              <div className="space-y-2">
                <div className="flex items-center gap-2 rounded-lg border border-white/[0.04] bg-white/[0.02] px-3 py-2 text-xs">
                  <span className="flex-1 text-white/65">You (creator)</span>
                  <AddressChip address={address!} chars={4} withCopy={false} />
                  <span className="font-mono text-white">{(totalBps / 100).toFixed(1)}%</span>
                </div>
                {collabs.map((c, i) => (
                  <div key={i} className="flex items-center gap-2">
                    <input
                      value={c.address}
                      onChange={(e) =>
                        setCollabs(collabs.map((x, j) => (j === i ? { ...x, address: e.target.value } : x)))
                      }
                      placeholder="0x…"
                      className={`${inputCls} flex-1 font-mono text-xs`}
                    />
                    <input
                      type="number"
                      min={0}
                      max={10000}
                      value={c.bps}
                      onChange={(e) =>
                        setCollabs(collabs.map((x, j) => (j === i ? { ...x, bps: parseInt(e.target.value) || 0 } : x)))
                      }
                      className={`${inputCls} w-24 font-mono`}
                    />
                    <span className="w-12 text-right text-xs text-white/55">{(c.bps / 100).toFixed(1)}%</span>
                    <button onClick={() => setCollabs(collabs.filter((_, j) => j !== i))} className="rounded-md p-1 text-red-300 hover:bg-red-500/10">
                      <Trash2 size={13} />
                    </button>
                  </div>
                ))}
              </div>
              <div className={`mt-3 text-xs ${splitsValid ? "text-emerald-300" : "text-red-300"}`}>
                {splitsValid
                  ? `Splits sum to 100% — ${(totalBps / 100).toFixed(1)}% to you, rest to collaborators.`
                  : `Invalid split — adjust collaborator bps (must total ≤ 10000).`}
              </div>
            </div>
          </Panel>
        )}

        {/* tx flow */}
        {submitting || tx1 || tx2 ? (
          <Panel>
            <SectionTitle title="Submission" hint={submitStep ?? ""} />
            <div className="space-y-2 text-xs">
              {tx1 ? <div className="flex items-center gap-2"><Check size={12} className="text-emerald-400" /> Mint tx <TxLink hash={tx1} /> {tokenId ? <Pill tone="success">tokenId #{tokenId}</Pill> : null}</div> : null}
              {tx2 ? <div className="flex items-center gap-2"><Check size={12} className="text-emerald-400" /> List tx <TxLink hash={tx2} /></div> : null}
            </div>
          </Panel>
        ) : null}

        <div className="flex justify-between">
          <button
            disabled={step === 1}
            onClick={() => setStep((s) => (s > 1 ? ((s - 1) as 1 | 2 | 3) : s))}
            className="inline-flex items-center gap-1 rounded-full border border-white/10 px-4 py-2 text-xs uppercase tracking-wider text-white/75 hover:bg-white/5 disabled:opacity-40"
          >
            <ChevronLeft size={13} /> Back
          </button>
          {step < 3 ? (
            <button
              onClick={() => setStep((s) => ((s + 1) as 1 | 2 | 3))}
              disabled={(step === 1 && !file && !hfId) || (step === 2 && !name)}
              className="gradient-pill inline-flex items-center gap-1 rounded-full px-4 py-2 text-xs font-semibold uppercase tracking-wider text-white disabled:opacity-50"
            >
              Next <ChevronRight size={13} />
            </button>
          ) : (
            <button
              onClick={submit}
              disabled={submitting || !splitsValid}
              className="gradient-pill inline-flex items-center gap-2 rounded-full px-5 py-2.5 text-xs font-semibold uppercase tracking-wider text-white disabled:opacity-50"
            >
              <Sparkles size={13} />
              {submitting ? "Publishing…" : "Mint & list"}
            </button>
          )}
        </div>
      </section>

      <aside className="space-y-5">
        <Panel>
          <SectionTitle title="Live preview" hint="Updates as you fill the form" />
          <div className="rounded-xl border border-white/10 bg-[#0d0d10] p-4">
            <div className="flex items-center gap-3">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-[#7b2ff7] via-[#f107a3] to-[#ff6b00] font-display text-xs font-bold">
                {(name || "—").slice(0, 2).toUpperCase()}
              </div>
              <div className="min-w-0">
                <div className="truncate font-display text-sm font-semibold text-white">{name || "Untitled model"}</div>
                <div className="text-[11px] text-white/45">v1 · just now</div>
              </div>
            </div>
            <div className="mt-3 flex flex-wrap gap-1.5">
              <Pill tone="brand">{pipeline}</Pill>
              <Pill>{license}</Pill>
              {tags.slice(0, 3).map((t) => <Pill key={t}>{t}</Pill>)}
            </div>
            <p className="mt-3 line-clamp-3 text-xs text-white/55">
              {description || "Add a description and tags to make your model discoverable."}
            </p>
            <div className="mt-3 grid grid-cols-2 gap-2 text-[10px]">
              <div className="rounded-md bg-white/[0.03] p-2">
                <div className="text-white/40">Input</div>
                <div className="font-mono text-white">{ppIn} Ξ</div>
              </div>
              <div className="rounded-md bg-white/[0.03] p-2">
                <div className="text-white/40">Output</div>
                <div className="font-mono text-white">{ppOut} Ξ</div>
              </div>
            </div>
          </div>
        </Panel>

        <Panel>
          <SectionTitle title="What gets created" />
          <ul className="space-y-2 text-xs text-white/65">
            <li className="flex gap-2"><FileBox size={13} className="mt-0.5 text-fuchsia-400" /> CIDs on IPFS for weights + metadata</li>
            <li className="flex gap-2"><Lock size={13} className="mt-0.5 text-fuchsia-400" /> Lit Protocol ACL bound to tokenId</li>
            <li className="flex gap-2"><Sparkles size={13} className="mt-0.5 text-fuchsia-400" /> ERC-721 minted to your wallet</li>
            <li className="flex gap-2"><Check size={13} className="mt-0.5 text-fuchsia-400" /> Marketplace listing with prices + collaborators</li>
          </ul>
        </Panel>
      </aside>
    </div>
  );
}

function Field({
  label,
  children,
  className = ""
}: {
  label: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <label className={`block ${className}`}>
      <div className="mb-1 text-xs text-white/55">{label}</div>
      {children}
    </label>
  );
}

const inputCls =
  "w-full rounded-lg border border-white/10 bg-black/40 px-3 py-2 text-sm text-white placeholder:text-white/35 focus:border-fuchsia-500/40 focus:outline-none";

function delay(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

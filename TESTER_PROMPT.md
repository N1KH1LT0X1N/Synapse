# Synapse — End-to-End Tester Prompt

> Paste everything below (from `---` onwards) into the chat of whoever is
> running the tests. They should have the repo already cloned and the envs
> set up from me.

---

You are going to end-to-end test **Synapse**, a decentralized ML model
marketplace on Sepolia. Frontend is Next.js 14, backend is FastAPI, contracts
are already deployed at known Sepolia addresses, and there's a Ponder
indexer + Lit-Protocol sidecar in the mix.

## 0. Start the stack

From the repo root:

```bash
bash scripts/dev-up.sh
```

This script:
- Preflights Node / Python / pnpm / the `.venv`
- Verifies every required `.env` file exists AND every required key is filled
- Kills anything stale on ports 3000 / 8000 / 3011 / 3002 / 42069 / 7777
- Launches: lit-agent → ponder → orchestrator → node1 → node2 → frontend
- Waits for each health endpoint
- Smoke-tests `/api/mine/challenge`, `/api/nodes/probe`, `/api/platform/stats`
- Streams every service's log into one tail

If **preflight fails**, it exits non-zero and lists every missing / placeholder
var. Don't "fix" things by editing code — ask me which env value is wrong.

Flags: `DRY=1` (preflight only, don't start), `SKIP_NODE2=1`, `SKIP_PONDER=1`,
`SKIP_LIT=1`.

To stop: hit **Ctrl-C once** in the terminal running `dev-up.sh`. It traps
SIGINT and kills every child.

## 1. Connect MetaMask

- Chain: **Sepolia** (chainId 11155111). Script will prompt you to add it if
  missing.
- Load a wallet that has >= 0.01 Sepolia ETH for gas. If you don't have one,
  ask me for a funded test key.
- Known testable tokenIds on our deploy: **#8 and #9**. Both are owned by the
  deployer (`0x8804…9cbd`) — if you want to test owner-only UI (TeamManager,
  TransferOwnership), you need to sign in as that deployer. Otherwise you're
  testing the consumer flows.

## 2. Scripted smoke path (~5 min)

Do these in order. Report any step that deviates from the expected outcome.

### A. Platform is alive
1. Open `http://localhost:3000` — landing page renders, no 500.
2. Open `http://localhost:3000/browse` — model list shows at least 2 models.
3. Open `http://localhost:3000/nodes` — at least node1 + node2 rows. On the
   operator view (toggle top-right), the rightmost column is a `LivePill`:
   - **green** `live · Nms` for reachable nodes
   - **red** `offline` for nodes that never respond
   - **amber** `advertised offline` if a node is on-chain `active=true` but
     its endpoint doesn't answer (this is the "phantom" demo case)

### B. On-chain ownership visibility (new)
4. Open `http://localhost:3000/model/9` — this is the Lit-encrypted DistilBERT
   token. Confirm:
   - Next to the owner `AddressChip` there's an **"Etherscan"** link that
     opens the token page on sepolia.etherscan.io in a new tab.
   - In the pill row (pipeline / framework / license / tags) there is a
     **green `🔒 Lit-encrypted`** pill. Click it — dropdown expands to show
     litDataHash, ACL CID (with IPFS link), lit network, framework, tar flag,
     HF hub id.
   - Below the model description there is a **"On-chain timeline"** panel
     with a live pulse dot. It should show roughly 10 events: `mint`,
     `version`, `tagged`, `transfer`, `listed`, `collaborators`, plus
     several `inference_requested` / `inference_settled` / `distributed`
     rows. Every row has a real tx hash; click one — it opens Etherscan.
   - Filter chips at the top of the timeline ("all", "Minted", …) actually
     filter.
   - Each row's summary text makes sense:
     * `Minted · question-answering · huggingface`
     * `v2 — …` for version bump
     * `paid 0.00012Ξ · expires <date>` for subscribe
     * `128→256 tok · 0.0009Ξ` for settled inferences
     * `paid 0.00042Ξ to 0xdeadbeef…` for distributed

### C. Transfer ownership (owner-only)
5. Only do this if signed in as the model owner. Right sidebar of
   `/model/9` should show a **"Transfer ownership"** panel with an
   amber `owner only` pill.
6. Paste an invalid string → red "not a valid EVM address" warning.
7. Paste your own address → amber "that's you".
8. Paste a fresh address → button enables. Click once → amber confirm banner.
9. Click "Yes, transfer now" → MetaMask pops up. Approve.
10. After the tx mines:
    * "tx 0x…" link under the button points to a real Sepolia tx.
    * Success message "Ownership transferred".
    * Within ~10s the timeline gets a new `transfer` row.
    * Within ~6s the page's owner `AddressChip` updates to the new wallet.
    * The Transfer Ownership panel disappears (isOwner → false).

### D. Cross-machine mining pool (new)
11. Open `http://localhost:3000/mine`. Connect wallet. You should see 4 stat
    tiles: **Hashrate / My credits / Active miners / Pool shares**.
12. Click **Start mining**. Hashrate should climb to ~0.5-5 MH/s depending on
    your CPU. Within ~10s you should see accepted shares appear in the
    "Recent shares" panel with green dots and "+N credits" annotations.
13. The **Pool leaderboard** (right sidebar) lists you with a green "active"
    dot and "you" tag.
14. **Multi-browser proof**: open `/mine` in a second browser (different
    profile / incognito) with a DIFFERENT wallet connected. Start mining
    there too. Within 5-10s:
    * The **Active miners** tile on BOTH pages should read **2**.
    * Both wallets should appear in the leaderboard on BOTH pages.
    * This is the critical multi-laptop story — it proves the pool is
      server-aggregated, not browser-local.
15. Click Stop. Hashrate → 0. "Active miners" eventually decays to 1
    (whichever page is still mining), then 0 after 60s of inactivity.

### E. Inference end-to-end
16. From `/browse`, click on model #8 or #9, then **Run inference**.
17. Enter a prompt, pick pay-per-use, submit. MetaMask pops up twice
    (escrow + settle). After both mine, you get a result text back.
18. Return to `/model/<id>` — the new inference should appear in both the
    "Recent inferences" panel AND the new "On-chain timeline" panel as
    `inference_requested` → `inference_settled` → `distributed` rows.

### F. Disconnect / regression checks
19. Disconnect wallet. On `/mine`, the challenge box gets a black overlay
    "Connect wallet to earn credits — workers can still run for show."
    Clicking Start still spins the rig but submissions are skipped.
20. On `/model/9`, disconnecting should hide the TeamManager and
    TransferOwnership panels but keep the timeline + encryption pill
    visible (they're public data).
21. Click "Retry now" on any model page where the backend was briefly
    unreachable — should recover.

## 3. What I want back from you

For EACH step above, reply with ONE of:
- `✓ A1`, `✓ A2`, … (passed)
- `✗ B4 — <what you saw>` with a screenshot / paste of the console or backend
  log snippet (tail logs/orchestrator.log is usually most informative)

For any ✗:
1. Check the browser devtools Network tab for the failing request's URL and
   status code — paste it.
2. Check the terminal where `dev-up.sh` is running for the relevant service
   log line (they're prefixed `==> logs/<name>.log <==` in the tail output).
3. Don't "fix" it. Just report it.

## 4. Known quirks (not bugs — ignore)

- First page load after `dev-up.sh` is slow (~4-6s) while Next.js compiles
  routes. Subsequent navigations are fast.
- On a mint, the timeline shows BOTH a `Minted` row AND a `Transfer` row
  from `0x0000…0000` — both are real events on-chain, keeping them.
- `/api/platform/models/{id}/events` cold response is ~900ms because it
  scans ~56 log windows via publicnode.com. Subsequent hits are <50ms
  (15s server cache).
- `Duplicate share` errors in the browser console (HTTP 409) are normal
  when mining a lot — the UI drops them silently. Only worry if EVERY share
  returns non-200.
- Ponder takes ~15-30s after startup to catch up to Sepolia head. The
  `/api/mine/challenge` source flips from `synthetic` → `ponder` once it
  catches up.

## 5. Optional: multi-laptop test

If you have a second laptop on the same LAN, the full multi-machine story
is in `HANDOVER_MultiLaptop.md`. The short version: laptop B runs a node
against ngrok, registers it on-chain, then `/api/nodes/probe` from laptop A
should show 3+ reachable nodes. Only do this if steps A-F all pass first.

---

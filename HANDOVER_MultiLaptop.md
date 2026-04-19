# Synapse — Multi-Laptop Deployment

How to run the Synapse stack across 3 laptops so the orchestrator truly
dispatches across independent machines and the mining pool aggregates shares
network-wide.

Target topology:

```
    Laptop #1  ────── orchestrator (:8000) + node A (:3011) + frontend (:3000)
       │
       ├── Laptop #2 ─ node B (:3011, ngrok or LAN)
       │
       └── Laptop #3 ─ node C (:3011, ngrok or LAN)
```

Every node reaches the orchestrator over HTTP; the orchestrator pings every
registered node's `/health` in parallel (`/api/nodes/probe`, 3s timeout,
20s cache). No reverse-websocket magic — nodes just expose HTTP.

---

## LAPTOP #1 — orchestrator + node A + frontend

Prereqs: Node 20+, Python 3.11+, `uv` or `pip`.

```bash
git clone <repo> && cd GitGoneWild_Syn3rgy
pnpm install
python3 -m venv .venv && source .venv/bin/activate
pip install -r backend/requirements.txt

# One-time contract deploy (skip if already deployed on Sepolia):
cd packages/hardhat && yarn deploy:sepolia && cd ../..
pnpm --filter scripts sync-env                # pushes ABIs → backend/abis + lib/abis
```

Start the processes (three terminals on the same laptop):

```bash
# T1: orchestrator
ROLE=orchestrator .venv/bin/uvicorn backend.main:app \
    --port 8000 --env-file backend/.env

# T2: node A (lives alongside orchestrator; fine for a dev machine)
.venv/bin/uvicorn backend.main:app --port 3011 --env-file backend/.env.node1

# T3: frontend
pnpm dev                                      # → http://localhost:3000
```

Find your LAN IP and hand it to Laptops 2 and 3:

```bash
ipconfig getifaddr en0   # macOS
ip -4 addr show          # Linux
```

Then Laptops 2/3 point `NEXT_PUBLIC_ORCHESTRATOR_URL=http://<IP>:8000`
(for their frontends) and register their nodes against the same
`ComputeRegistry` on Sepolia.

---

## LAPTOP #2 / #3 — additional nodes

1. `git clone <repo>` and install Python deps:
   ```bash
   python3 -m venv .venv && source .venv/bin/activate
   pip install -r backend/requirements.txt
   ```

2. **Generate a fresh keypair.** DO NOT reuse node1/node2 keys.
   ```bash
   node -e "const {Wallet}=require('ethers'); const w=Wallet.createRandom(); \
     console.log('ADDR =',w.address); console.log('KEY  =',w.privateKey);"
   ```

3. **Fund the new address.** Send ~0.01 Sepolia ETH from the deployer key or a
   faucet so the node can pay gas to register itself.
   ```bash
   # uses DEPLOYER_PRIVATE_KEY from scripts/.env
   pnpm --filter scripts exec tsx fund-nodes.ts <NEW_ADDR>
   ```

4. **Create `backend/.env.nodeB`** (or `.env.nodeC`) by copying
   `backend/.env.node1.example` and editing:
   ```bash
   cp backend/.env.node1.example backend/.env.nodeB
   $EDITOR backend/.env.nodeB
   # Set:
   #   ROLE=node
   #   NODE_PRIVATE_KEY=<KEY from step 2>
   #   NODE_ENDPOINT=<your publicly reachable URL>      # see step 5
   #   ORCHESTRATOR_URL=http://<LAPTOP#1 IP>:8000
   #   ALCHEMY_SEPOLIA_RPC=<same as node1>
   #   CONTRACT addresses — copy verbatim from backend/.env
   ```

5. **Pick a transport.**

   - **LAN only** (all three laptops on the same Wi-Fi):
     ```
     NODE_ENDPOINT=http://192.168.x.z:3011
     ```
     Make sure your OS firewall lets inbound :3011 through.

   - **Across networks (recommended for the hackathon demo)** — ngrok:
     ```bash
     brew install ngrok && ngrok config add-authtoken <TOKEN>
     ngrok http 3011
     # → Forwarding https://xyz-1234.ngrok-free.app -> http://localhost:3011
     ```
     Put the `https://…ngrok-free.app` URL in `NODE_ENDPOINT`.

6. **Register the node on-chain.** Either (a) use the existing script after
   adding your key:
   ```bash
   # edit scripts/.env to add NODE_B_PRIVATE_KEY and NODE_B_ENDPOINT,
   # adapt scripts/register-nodes.ts to call register() for node B,
   # then:
   pnpm --filter scripts exec tsx register-nodes.ts
   ```
   or (b) register via the frontend's `/nodes/register` page using the new
   keypair in MetaMask. Stake 0.001 ETH, pick the task pipelines you want to
   serve.

7. **Start the node:**
   ```bash
   NODE_ENDPOINT=https://xyz-1234.ngrok-free.app \
       .venv/bin/uvicorn backend.main:app \
           --port 3011 --env-file backend/.env.nodeB
   ```

---

## Verify end-to-end

From Laptop #1:

```bash
# Every registered node appears, reachable flag should flip to true for B + C
curl -s http://localhost:8000/api/nodes/probe | jq '.nodes[] | {addr:.address, endpoint, reachable, latencyMs}'

# Mining pool should start crediting whichever miner submits first
curl -s http://localhost:8000/api/mine/leaderboard | jq
```

From each of Laptops 2 and 3:

```bash
curl -s <your endpoint>/health                       # should return 200
curl -s http://<LAPTOP#1 IP>:8000/api/mine/challenge  # should match Laptop 1's output
```

Open `http://<LAPTOP#1 IP>:3000/nodes` in a browser on each laptop — the
Live column shows the probe ping. Open `/mine` on each — the **Active miners
network-wide** tile should equal the number of laptops actively mining, and
the leaderboard rows with the green dot next to the address prove real
cross-machine aggregation.

Then run inference from any machine via `/run` — `Marketplace.selectNode()`
picks across all three on-chain nodes by pipeline.

---

## Troubleshooting

- **Probe reachable=false, activeOnChain=true** → node registered but
  `<endpoint>/health` didn't respond. Check ngrok tunnel up, OS firewall,
  and that uvicorn is bound to `0.0.0.0` (default) not `127.0.0.1`.
- **Share submissions return 400** → challenge is stale. Rotation is ~10s;
  workers drop stale shares silently. Only worry if every submission 400s.
- **Share submissions return 409** → duplicate nonce. Expected occasionally
  (random collisions) and silently skipped by the UI.
- **`/api/mine/leaderboard` resets** → the state file at
  `backend/.state/mining-pool.json` got wiped. It's gitignored; safe to
  regenerate.
- **Node B's inferences fail** → confirm the endpoint in
  `ComputeRegistry.node(<addr>)` (read via `/api/nodes/probe`) matches the
  ngrok URL. Deregister + re-register if wrong.

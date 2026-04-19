#!/usr/bin/env bash
# -----------------------------------------------------------------------------
# scripts/dev-up.sh — one-shot bring-up for the Synapse stack.
#
# What it does:
#   1. Preflights tooling (node, pnpm/npm, python3, curl)
#   2. Verifies every required .env file exists AND every required key in it
#      is non-empty / non-placeholder.
#   3. Verifies the .venv has the backend deps installed.
#   4. Kills anything still listening on our ports from a previous run.
#   5. Starts (in this order, backgrounded):
#        lit-agent (:7777)   — optional, only if services/lit-agent/.env exists
#        ponder    (:42069)  — optional, only if packages/ponder/.env exists
#        orchestrator (:8000)
#        node1     (:3011)
#        node2     (:3002)
#        frontend  (:3000)
#   6. Waits for each process's health endpoint to report green.
#   7. Tails all logs until you hit Ctrl-C; Ctrl-C cleanly stops every child.
#
# Usage:
#   bash scripts/dev-up.sh                   # full stack
#   SKIP_LIT=1 bash scripts/dev-up.sh        # skip lit-agent
#   SKIP_PONDER=1 bash scripts/dev-up.sh     # skip ponder
#   SKIP_NODE2=1 bash scripts/dev-up.sh      # only run node1
#   DRY=1 bash scripts/dev-up.sh             # preflight only; don't start
# -----------------------------------------------------------------------------

set -u
# Intentionally NOT `set -e` — we want the preflight to report ALL issues
# instead of bailing on the first one.

# ----- config ---------------------------------------------------------------

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

LOG_DIR="$ROOT/logs"
mkdir -p "$LOG_DIR"

VENV_PY="$ROOT/.venv/bin/python"
VENV_UVICORN="$ROOT/.venv/bin/uvicorn"

# Ports. Change here if you need to relocate any component.
PORT_FRONTEND=3000
PORT_ORCH=8000
PORT_NODE1=3011
PORT_NODE2=3002
PORT_PONDER=42069
PORT_LIT=7777

# ----- colour helpers -------------------------------------------------------

if [ -t 1 ]; then
  R=$'\e[31m'; G=$'\e[32m'; Y=$'\e[33m'; B=$'\e[34m'; D=$'\e[2m'; N=$'\e[0m'
else
  R=""; G=""; Y=""; B=""; D=""; N=""
fi

ok()   { printf "  ${G}✓${N} %s\n" "$*"; }
warn() { printf "  ${Y}!${N} %s\n" "$*"; }
bad()  { printf "  ${R}✗${N} %s\n" "$*"; }
hdr()  { printf "\n${B}▸ %s${N}\n" "$*"; }

PREFLIGHT_ERRORS=0
fail() { bad "$*"; PREFLIGHT_ERRORS=$((PREFLIGHT_ERRORS + 1)); }

# ----- 1. toolchain ---------------------------------------------------------

hdr "Toolchain"

need_bin() {
  if command -v "$1" >/dev/null 2>&1; then
    ok "$1: $("$1" --version 2>&1 | head -1)"
  else
    fail "$1 not installed"
  fi
}

need_bin node
need_bin python3
need_bin curl
if command -v pnpm >/dev/null 2>&1; then
  ok "pnpm: $(pnpm --version)"
  PKG_MGR=pnpm
elif command -v npm >/dev/null 2>&1; then
  ok "npm:  $(npm --version)  (pnpm not found; using npm)"
  PKG_MGR=npm
else
  fail "neither pnpm nor npm found"
  PKG_MGR=npm
fi

# ----- 2. virtualenv --------------------------------------------------------

hdr "Python virtualenv (.venv)"

if [ ! -x "$VENV_PY" ]; then
  fail ".venv missing — create with:  python3 -m venv .venv && .venv/bin/pip install -r backend/requirements.txt"
else
  ok "interpreter: $("$VENV_PY" --version 2>&1)"
  if "$VENV_PY" -c "import fastapi, web3, uvicorn" 2>/dev/null; then
    ok "backend deps present (fastapi/web3/uvicorn)"
  else
    fail "backend deps missing — run: .venv/bin/pip install -r backend/requirements.txt"
  fi
fi

# ----- 3. .env matrix -------------------------------------------------------

hdr ".env files"

# Usage: check_env_key <file> <key> [<disallowed_value>]*
check_env_key() {
  local file="$1" key="$2"; shift 2
  if [ ! -f "$file" ]; then
    fail "$file missing"
    return
  fi
  local line
  line="$(grep -E "^${key}=" "$file" | tail -1)"
  if [ -z "$line" ]; then
    fail "$file: $key missing"
    return
  fi
  local val="${line#*=}"
  # strip surrounding quotes
  val="${val%\"}"; val="${val#\"}"
  val="${val%\'}"; val="${val#\'}"
  if [ -z "$val" ]; then
    fail "$file: $key is empty"
    return
  fi
  for bad_val in "$@"; do
    if [ "$val" = "$bad_val" ]; then
      fail "$file: $key still a placeholder ($bad_val)"
      return
    fi
  done
  ok "$file: $key"
}

# Orchestrator env
hdr "  backend/.env (orchestrator)"
check_env_key backend/.env ROLE
check_env_key backend/.env ALCHEMY_SEPOLIA_RPC "https://eth-sepolia.g.alchemy.com/v2/REPLACE_ME"
check_env_key backend/.env MODEL_NFT_ADDRESS
check_env_key backend/.env MARKETPLACE_ADDRESS
check_env_key backend/.env COMPUTE_REGISTRY_ADDRESS
check_env_key backend/.env SIWE_EXPECTED_DOMAIN
# PINATA_JWT is optional when DEV_MOCK_IPFS=1; warn only.
if ! grep -Eq '^DEV_MOCK_IPFS=(1|true|yes|on)' backend/.env; then
  check_env_key backend/.env PINATA_JWT "REPLACE_ME"
else
  ok "backend/.env: DEV_MOCK_IPFS enabled → PINATA_JWT not required"
fi

# Node envs
for nf in backend/.env.node1 backend/.env.node2; do
  hdr "  $nf"
  check_env_key "$nf" NODE_PRIVATE_KEY
  check_env_key "$nf" NODE_ENDPOINT
  check_env_key "$nf" ALCHEMY_SEPOLIA_RPC "https://eth-sepolia.g.alchemy.com/v2/REPLACE_ME"
  check_env_key "$nf" MODEL_NFT_ADDRESS
  check_env_key "$nf" MARKETPLACE_ADDRESS
  check_env_key "$nf" COMPUTE_REGISTRY_ADDRESS
done

# Frontend env (optional — next app reads NEXT_PUBLIC_*)
if [ -f .env.local ]; then
  ok ".env.local present"
elif [ -f .env ]; then
  ok ".env present (root)"
else
  warn ".env.local not found — the frontend will use hardcoded fallback addresses from lib/contracts.ts"
fi

# Ponder
if [ "${SKIP_PONDER:-0}" != "1" ]; then
  hdr "  packages/ponder/.env"
  if [ -f packages/ponder/.env ]; then
    check_env_key packages/ponder/.env PONDER_RPC_URL_11155111
  else
    warn "packages/ponder/.env missing — Ponder will fail to start. export SKIP_PONDER=1 to skip."
  fi
fi

# Lit-agent
if [ "${SKIP_LIT:-0}" != "1" ]; then
  hdr "  services/lit-agent/.env"
  if [ -f services/lit-agent/.env ]; then
    ok "services/lit-agent/.env present"
  else
    warn "services/lit-agent/.env missing — will skip lit-agent. Encrypted-model decrypt will fail."
  fi
fi

# ----- 4. summary + gate ----------------------------------------------------

hdr "Preflight summary"

if [ "$PREFLIGHT_ERRORS" -gt 0 ]; then
  bad "$PREFLIGHT_ERRORS blocking issue(s) — fix the rows marked ✗ above and re-run."
  exit 2
fi
ok "all checks green"

if [ "${DRY:-0}" = "1" ]; then
  printf "\n${Y}DRY=1 set — stopping before any process starts.${N}\n"
  exit 0
fi

# ----- 5. kill stale listeners ---------------------------------------------

hdr "Freeing ports"

kill_port() {
  local port="$1"
  local pids
  pids="$(lsof -ti ":$port" 2>/dev/null || true)"
  if [ -n "$pids" ]; then
    warn "killing stale pids on :$port → $pids"
    kill -TERM $pids 2>/dev/null || true
    sleep 0.4
    pids="$(lsof -ti ":$port" 2>/dev/null || true)"
    [ -n "$pids" ] && kill -KILL $pids 2>/dev/null || true
  else
    ok "port $port free"
  fi
}

for p in "$PORT_FRONTEND" "$PORT_ORCH" "$PORT_NODE1" "$PORT_NODE2" "$PORT_PONDER" "$PORT_LIT"; do
  kill_port "$p"
done

# ----- 6. launch ------------------------------------------------------------

PIDS=()
NAMES=()

launch() {
  local name="$1"; shift
  local logfile="$LOG_DIR/$name.log"
  : > "$logfile"
  printf "  ${G}▶${N} %-12s → %s\n" "$name" "$logfile"
  # shellcheck disable=SC2068
  ( $@ >>"$logfile" 2>&1 ) &
  PIDS+=("$!")
  NAMES+=("$name")
}

cleanup() {
  printf "\n${Y}stopping children…${N}\n"
  for pid in "${PIDS[@]}"; do
    kill -TERM "$pid" 2>/dev/null || true
  done
  sleep 1
  for pid in "${PIDS[@]}"; do
    kill -KILL "$pid" 2>/dev/null || true
  done
  exit 0
}
trap cleanup INT TERM

hdr "Starting services"

# lit-agent — uses the `lit:dev` root script
if [ "${SKIP_LIT:-0}" != "1" ] && [ -f services/lit-agent/.env ]; then
  if [ -f services/lit-agent/package.json ]; then
    launch lit-agent $PKG_MGR run lit:dev
  fi
fi

# ponder — uses the `ponder:dev` root script
if [ "${SKIP_PONDER:-0}" != "1" ] && [ -f packages/ponder/.env ]; then
  launch ponder $PKG_MGR run ponder:dev
fi

# orchestrator
launch orchestrator "$VENV_UVICORN" backend.main:app \
  --host 0.0.0.0 --port "$PORT_ORCH" --env-file backend/.env

# node1
launch node1 "$VENV_UVICORN" backend.main:app \
  --host 0.0.0.0 --port "$PORT_NODE1" --env-file backend/.env.node1

# node2
if [ "${SKIP_NODE2:-0}" != "1" ]; then
  launch node2 "$VENV_UVICORN" backend.main:app \
    --host 0.0.0.0 --port "$PORT_NODE2" --env-file backend/.env.node2
fi

# frontend
launch frontend $PKG_MGR run dev

# ----- 7. health wait -------------------------------------------------------

hdr "Waiting for health endpoints"

wait_http() {
  local label="$1" url="$2" deadline_s="${3:-45}"
  local start
  start=$(date +%s)
  while : ; do
    if curl -fsS --max-time 2 "$url" >/dev/null 2>&1; then
      ok "$label ready ($url)"
      return 0
    fi
    local now=$(date +%s)
    if [ $((now - start)) -ge "$deadline_s" ]; then
      warn "$label not ready after ${deadline_s}s ($url) — check logs/$label.log"
      return 1
    fi
    sleep 1
  done
}

wait_http orchestrator "http://localhost:$PORT_ORCH/api/health" 60
wait_http node1        "http://localhost:$PORT_NODE1/health"   30
[ "${SKIP_NODE2:-0}" != "1" ] && wait_http node2 "http://localhost:$PORT_NODE2/health" 30
wait_http frontend     "http://localhost:$PORT_FRONTEND"       90

# ----- 8. smoke the new endpoints ------------------------------------------

hdr "Smoke tests"

# /api/mine/challenge
if curl -fsS --max-time 5 "http://localhost:$PORT_ORCH/api/mine/challenge" >/dev/null; then
  ok "mine/challenge responding"
else
  warn "mine/challenge NOT responding"
fi
# /api/nodes/probe
probe_json="$(curl -fsS --max-time 10 "http://localhost:$PORT_ORCH/api/nodes/probe" 2>/dev/null || true)"
if [ -n "$probe_json" ]; then
  reachable="$(printf '%s' "$probe_json" | grep -oE '"reachable":[0-9]+' | head -1 | cut -d: -f2)"
  total="$(printf '%s' "$probe_json" | grep -oE '"total":[0-9]+' | head -1 | cut -d: -f2)"
  ok "nodes/probe: ${reachable:-?}/${total:-?} nodes reachable"
else
  warn "nodes/probe NOT responding"
fi
# /api/platform/stats
if curl -fsS --max-time 5 "http://localhost:$PORT_ORCH/api/platform/stats" >/dev/null; then
  ok "platform/stats responding (regression)"
else
  warn "platform/stats NOT responding"
fi

# ----- 9. banner + tail ----------------------------------------------------

printf "\n${G}════════════════════════════════════════════════════════════${N}\n"
printf "  ${G}Synapse is up${N}\n"
printf "\n"
printf "  ${B}Frontend${N}        http://localhost:%d\n" "$PORT_FRONTEND"
printf "  ${B}Orchestrator${N}    http://localhost:%d/api/health\n" "$PORT_ORCH"
printf "  ${B}Node1${N}           http://localhost:%d/health\n" "$PORT_NODE1"
[ "${SKIP_NODE2:-0}" != "1" ] && \
printf "  ${B}Node2${N}           http://localhost:%d/health\n" "$PORT_NODE2"
printf "\n"
printf "  Model timeline demo:  http://localhost:%d/model/9\n" "$PORT_FRONTEND"
printf "  Mining pool demo:     http://localhost:%d/mine\n" "$PORT_FRONTEND"
printf "  Live providers:       http://localhost:%d/nodes\n" "$PORT_FRONTEND"
printf "\n"
printf "  Logs streaming below. ${Y}Ctrl-C${N} to stop everything.\n"
printf "${G}════════════════════════════════════════════════════════════${N}\n\n"

# Stream every log with a label. `tail -F` survives log rotation / truncation.
# We exec so Ctrl-C goes straight to tail, which we handle via the trap above.
tail -n 0 -F \
  "$LOG_DIR"/orchestrator.log \
  "$LOG_DIR"/node1.log \
  $( [ "${SKIP_NODE2:-0}" != "1" ] && echo "$LOG_DIR/node2.log" ) \
  "$LOG_DIR"/frontend.log \
  $( [ "${SKIP_PONDER:-0}" != "1" ] && [ -f "$LOG_DIR/ponder.log" ] && echo "$LOG_DIR/ponder.log" ) \
  $( [ "${SKIP_LIT:-0}" != "1" ] && [ -f "$LOG_DIR/lit-agent.log" ] && echo "$LOG_DIR/lit-agent.log" ) \
  2>/dev/null &
TAIL_PID=$!
wait "$TAIL_PID"

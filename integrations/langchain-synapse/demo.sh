#!/usr/bin/env bash
# One-shot demo. Starts the mock orchestrator if needed, then runs the
# LangChain client. Everything hardcoded.
set -e

REPO="/Users/Hetansh/Github/GitGoneWild_Syn3rgy"
PY="$REPO/.venv/bin/python"
UVICORN="$REPO/.venv/bin/uvicorn"
PORT=8765
export SYNAPSE_API_URL="http://localhost:$PORT"

cd "$REPO/integrations/langchain-synapse"

# 1. Start mock orchestrator if nothing is on $PORT
if ! curl -s -m 1 "$SYNAPSE_API_URL/health" >/dev/null 2>&1; then
  echo ">> starting mock orchestrator on :$PORT"
  "$UVICORN" examples.mock_orchestrator:app --port "$PORT" \
    > /tmp/synapse-mock.log 2>&1 &
  echo $! > /tmp/synapse-mock.pid
  sleep 2
fi

echo "=============================================="
echo " Synapse LangChain Demo"
echo " API: $SYNAPSE_API_URL"
echo "=============================================="
echo
echo ">> examples/demo.py"
"$PY" examples/demo.py
echo
echo ">> examples/chain_demo.py"
"$PY" examples/chain_demo.py
echo
echo ">> done. mock log: tail -f /tmp/synapse-mock.log"

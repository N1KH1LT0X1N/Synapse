#!/usr/bin/env bash
# End-to-end smoke: upload → mint → list → pay → infer → settle.
# Requires: backend/.env populated, contracts deployed, `cast` (foundry) on PATH.

set -euo pipefail

ORCH="${ORCH:-http://localhost:8000}"
MODEL_NFT="${MODEL_NFT_ADDRESS:?set MODEL_NFT_ADDRESS}"
MARKETPLACE="${MARKETPLACE_ADDRESS:?set MARKETPLACE_ADDRESS}"
CREATOR_PK="${DEPLOYER_PRIVATE_KEY:?set DEPLOYER_PRIVATE_KEY}"
RPC="${ALCHEMY_SEPOLIA_RPC:?set ALCHEMY_SEPOLIA_RPC}"

CREATOR=$(cast wallet address --private-key "$CREATOR_PK")

# 1. Upload a tiny placeholder (HF-only path so we don't blow Pinata quota).
echo "[e2e] 1. upload placeholder metadata..."
TMP_META=$(mktemp --suffix=.json)
cat > "$TMP_META" <<JSON
{
  "name": "e2e-sst2",
  "version": "1.0.0",
  "pipeline_tag": "text-classification",
  "license": "apache-2.0",
  "description": "E2E smoke model",
  "synapse": {
    "framework": "huggingface",
    "hf_hub_id": "distilbert-base-uncased-finetuned-sst-2-english"
  }
}
JSON

UPLOAD=$(curl -sf -F file=@/dev/null \
  -F "metadata_json=$(cat "$TMP_META")" \
  -F "creator=$CREATOR" \
  -F "marketplace_address=$MARKETPLACE" \
  -F "modelnft_address=$MODEL_NFT" \
  -F "encrypt=false" \
  -F "is_tar_archive=false" \
  "$ORCH/api/models/upload")

MODEL_CID=$(echo "$UPLOAD" | python -c 'import sys,json;print(json.load(sys.stdin)["modelCID"])')
META_CID=$(echo "$UPLOAD" | python -c 'import sys,json;print(json.load(sys.stdin)["metadataCID"])')
TOKEN_ID=$(echo "$UPLOAD" | python -c 'import sys,json;print(json.load(sys.stdin)["predictedTokenId"])')
echo "    modelCID=$MODEL_CID"
echo "    metadataCID=$META_CID"
echo "    predictedTokenId=$TOKEN_ID"

# 2. Mint the NFT. bytes32("huggingface"), bytes32("text-classification"), bytes32("apache-2.0").
echo "[e2e] 2. mint..."
FRAMEWORK=$(cast format-bytes32-string "huggingface")
PIPELINE=$(cast format-bytes32-string "text-classification")
LICENSE=$(cast format-bytes32-string "apache-2.0")
MINT_FEE=$(cast call "$MODEL_NFT" "mintFee()(uint96)" --rpc-url "$RPC")
cast send "$MODEL_NFT" \
  "mintModel(string,string,bytes32,bytes32,bytes32,bytes32[])" \
  "$MODEL_CID" "$META_CID" "$FRAMEWORK" "$PIPELINE" "$LICENSE" "[]" \
  --value "$MINT_FEE" --private-key "$CREATOR_PK" --rpc-url "$RPC" >/dev/null

# 3. List.
echo "[e2e] 3. list..."
PPIN=1000000000      # 1 gwei per input token
PPOUT=3000000000     # 3 gwei per output token
SUB=0
cast send "$MARKETPLACE" "list(uint256,uint96,uint96,uint96)" \
  "$TOKEN_ID" "$PPIN" "$PPOUT" "$SUB" \
  --private-key "$CREATOR_PK" --rpc-url "$RPC" >/dev/null

# 4. Buy inference.
echo "[e2e] 4. purchaseInference..."
MAX_TOKENS=32
QUOTE=$(cast call "$MARKETPLACE" "quote(uint256,uint32)(uint256)" "$TOKEN_ID" "$MAX_TOKENS" --rpc-url "$RPC")
TX=$(cast send "$MARKETPLACE" "purchaseInference(uint256,uint32)" \
  "$TOKEN_ID" "$MAX_TOKENS" --value "$QUOTE" \
  --private-key "$CREATOR_PK" --rpc-url "$RPC" --json)
SESSION_ID=$(echo "$TX" | python -c '
import sys, json
r = json.load(sys.stdin)
for log in r.get("logs", []):
    # Topic[0] = keccak256("InferenceRequested(bytes32,uint256,address,address,uint32,uint128)")
    if log["topics"][0].startswith("0x"):
        # sessionId is indexed → topics[1]
        print(log["topics"][1]); break
')
echo "    sessionId=$SESSION_ID"

# 5. /api/infer.
echo "[e2e] 5. infer..."
curl -sfX POST "$ORCH/api/infer" \
  -H 'content-type: application/json' \
  -d "$(python -c "
import json
print(json.dumps({
  'tokenId': '$TOKEN_ID',
  'prompt': 'the hackathon is going well',
  'maxTokens': $MAX_TOKENS,
  'sessionId': '$SESSION_ID',
  'user': '$CREATOR'
}))")" | tee /tmp/synapse-e2e-response.json
echo

echo "[e2e] done — check /tmp/synapse-e2e-response.json"

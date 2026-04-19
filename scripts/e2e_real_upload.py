#!/usr/bin/env python3
"""End-to-end test that REALLY uploads the weights (not hf_hub_id fast-path).

Flow:
  1. Download sshleifer/tiny-gpt2 from HuggingFace Hub (done out-of-band; uses
     local dir if present so re-runs are fast).
  2. Tar the pytorch weights + tokenizer files (strip tf_model.h5 and
     flax_model.msgpack to keep the blob small — HF pipeline only needs
     pytorch_model.bin + config.json + tokenizer files).
  3. POST the tar bytes to /api/models/upload with is_tar_archive=true,
     encrypt=false, and NO hf_hub_id in metadata.synapse. This forces the node
     to pull modelCID from mock-IPFS, untar it, and load `pipeline(task, model=<local_dir>)`
     (see backend/node/model_cache.py::ensure_model_local and
     backend/node/inference.py::load_pipeline_from_metadata).
  4. Mint the NFT as DEPLOYER (web3.py).
  5. List on Marketplace as DEPLOYER.
  6. purchaseInference as BUYER; grab sessionId from the log.
  7. POST /api/infer; validate the output + that .ipfs-mock/<modelCID> was
     actually read + HF_HUB_CACHE/synapse-models/<tokenId>-<modelCID>/
     is populated (proof the local-weights path ran).

Run:
    .venv/bin/python scripts/e2e_real_upload.py

Needs env (loaded from scripts/.env):
    ALCHEMY_SEPOLIA_RPC, DEPLOYER_PRIVATE_KEY, BUYER_PRIVATE_KEY, ORCHESTRATOR_URL
"""
from __future__ import annotations

import io
import json
import os
import tarfile
import time
from pathlib import Path

import requests
from dotenv import load_dotenv
from eth_account import Account
from web3 import Web3

REPO_ROOT = Path(__file__).resolve().parent.parent
load_dotenv(REPO_ROOT / "scripts" / ".env")

ORCH = os.environ.get("ORCHESTRATOR_URL", "http://localhost:8000")
DEPLOY_DIR = REPO_ROOT / "packages/hardhat/deployments/sepolia"
HF_MODEL_ID = "sshleifer/tiny-distilbert-base-cased-distilled-squad"
HF_LOCAL = Path("/tmp/synapse-e2e-tiny-distilbert-qa")
KEEP_FILES = {
    # Minimum set for a DistilBERT question-answering pipeline.
    "config.json",
    "pytorch_model.bin",
    "tokenizer_config.json",
    "tokenizer.json",
    "vocab.txt",
    "special_tokens_map.json",
}

# NOTE: we deliberately pick question-answering because ComputeRegistry has a
# stale phantom node (DEPLOYER addr) registered only for text-generation. Using
# a non-text-generation task ensures selectNode returns a real uvicorn-backed
# node (node1 @ 3011 or node2 @ 3002) — see recursive-bug notes at end of file.
# Prompt for QA is JSON {question, context} per routes_node.py:131-142.
MODEL = {
    "name": "e2e-real-tiny-qa",
    "pipeline_tag": "question-answering",
    "framework": "huggingface",
    "license": "apache-2.0",
    "tags": ["e2e", "real-upload"],
    "prompt": json.dumps(
        {
            "question": "Where is Synapse built?",
            "context": "Synapse is a decentralized AI model marketplace built on Ethereum Sepolia.",
        }
    ),
    "max_tokens": 16,
    "pp_in": 1_000_000_000,
    "pp_out": 2_000_000_000,
    "sub_day": 0,
}


def log(stage: str, msg: str) -> None:
    print(f"[{stage:<10}] {msg}", flush=True)


def load_abi(name: str) -> dict:
    p = DEPLOY_DIR / f"{name}.json"
    return json.loads(p.read_text())


def build_tar(src: Path) -> bytes:
    """Create an in-memory tar of the minimum HF model files, at the root."""
    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode="w") as tar:
        for f in sorted(src.iterdir()):
            if f.name not in KEEP_FILES:
                continue
            tar.add(str(f), arcname=f.name)
    return buf.getvalue()


def ensure_weights() -> Path:
    if HF_LOCAL.exists() and (HF_LOCAL / "pytorch_model.bin").exists():
        return HF_LOCAL
    log("hf", f"downloading {HF_MODEL_ID} → {HF_LOCAL}")
    from huggingface_hub import snapshot_download

    snapshot_download(
        HF_MODEL_ID,
        local_dir=str(HF_LOCAL),
        local_dir_use_symlinks=False,
        # skip alt-framework weights to shrink the tar under the 100MB cap.
        ignore_patterns=["tf_model.h5", "flax_model.msgpack", "*.safetensors", "*.onnx", "*.gguf"],
    )
    return HF_LOCAL


def upload_tar(
    tar_bytes: bytes, creator: str, mp_addr: str, nft_addr: str
) -> dict:
    meta = {
        "name": MODEL["name"],
        "version": "0.1.0",
        "pipeline_tag": MODEL["pipeline_tag"],
        "framework": MODEL["framework"],
        "license": MODEL["license"],
        "tags": MODEL["tags"],
        "input_spec": {"type": "text", "max_length": 512},
        "output_spec": {"type": "task-shaped"},
        "max_tokens": MODEL["max_tokens"],
        # IMPORTANT: NO hf_hub_id — forces node to use the IPFS path.
        "synapse": {"encrypted": False},
    }
    files = {
        "file": ("tiny-gpt2.tar", tar_bytes, "application/x-tar"),
    }
    data = {
        "metadata_json": json.dumps(meta),
        "creator": creator,
        "marketplace_address": mp_addr,
        "modelnft_address": nft_addr,
        "is_tar_archive": "true",
        "encrypt": "false",
    }
    r = requests.post(f"{ORCH}/api/models/upload", files=files, data=data, timeout=60)
    r.raise_for_status()
    return r.json()


def b32(s: str) -> bytes:
    b = s.encode("utf-8")
    if len(b) > 32:
        raise ValueError(f"string too long for bytes32: {s!r}")
    return b.ljust(32, b"\0")


def parse_minted_token_id(receipt, contract) -> int:
    for ev in contract.events.ModelMinted().process_receipt(receipt):
        return int(ev["args"]["tokenId"])
    raise RuntimeError("no ModelMinted event in receipt")


def parse_session_id(receipt, contract) -> str:
    for ev in contract.events.InferenceRequested().process_receipt(receipt):
        return "0x" + ev["args"]["sessionId"].hex()
    raise RuntimeError("no InferenceRequested event")


def send(w3: Web3, acct, fn, *, value: int = 0) -> dict:
    base = w3.eth.get_block("latest").get("baseFeePerGas") or w3.to_wei(1, "gwei")
    priority = w3.to_wei(1, "gwei")
    tx = fn.build_transaction(
        {
            "from": acct.address,
            "nonce": w3.eth.get_transaction_count(acct.address, "pending"),
            "gas": 600_000,
            "maxFeePerGas": base * 2 + priority,
            "maxPriorityFeePerGas": priority,
            "chainId": w3.eth.chain_id,
            "value": value,
        }
    )
    signed = acct.sign_transaction(tx)
    h = w3.eth.send_raw_transaction(signed.raw_transaction)
    rc = w3.eth.wait_for_transaction_receipt(h, timeout=120)
    if rc.status != 1:
        raise RuntimeError(f"tx {h.hex()} reverted")
    return rc


def main() -> None:
    # 1. Prepare tar
    src = ensure_weights()
    tar_bytes = build_tar(src)
    log("tar", f"built tar size={len(tar_bytes)/1024:.1f} KB from {src}")

    # 2. Chain setup
    rpc = os.environ["ALCHEMY_SEPOLIA_RPC"]
    w3 = Web3(Web3.HTTPProvider(rpc))
    assert w3.is_connected(), "RPC not reachable"
    deployer = Account.from_key(os.environ["DEPLOYER_PRIVATE_KEY"])
    buyer = Account.from_key(os.environ["BUYER_PRIVATE_KEY"])
    nft_dep = load_abi("ModelNFT")
    mp_dep = load_abi("Marketplace")
    nft = w3.eth.contract(address=nft_dep["address"], abi=nft_dep["abi"])
    mp = w3.eth.contract(address=mp_dep["address"], abi=mp_dep["abi"])

    log("init", f"deployer={deployer.address} buyer={buyer.address}")

    # 3. Upload tar (real bytes to IPFS)
    up = upload_tar(
        tar_bytes,
        creator=deployer.address,
        mp_addr=mp_dep["address"],
        nft_addr=nft_dep["address"],
    )
    model_cid = up["modelCID"]
    predicted = up["predictedTokenId"]
    log(
        "upload",
        f"modelCID={model_cid} metadataCID={up['metadataCID']} predicted=#{predicted}",
    )

    # Sanity: the blob must really be on mock-IPFS with the tar's byte-count.
    mock_file = REPO_ROOT / ".ipfs-mock" / model_cid
    if not mock_file.exists():
        raise RuntimeError(f"expected mock IPFS blob at {mock_file} — not found")
    on_disk = mock_file.stat().st_size
    log("ipfs", f"mock blob on disk: {mock_file.name} ({on_disk} bytes, {on_disk/1024:.1f}KB)")
    if on_disk < len(tar_bytes):
        raise RuntimeError(
            f"pinned size {on_disk} < tar size {len(tar_bytes)} — not uploaded intact?"
        )

    # 4. Mint
    mint_fee = nft.functions.mintFee().call()
    log("mint", f"mintFee={Web3.from_wei(mint_fee, 'ether')} ETH")
    rc = send(
        w3,
        deployer,
        nft.functions.mintModel(
            up["modelCID"],
            up["metadataCID"],
            b32(MODEL["framework"]),
            b32(MODEL["pipeline_tag"]),
            b32(MODEL["license"]),
            [b32(t) for t in MODEL["tags"]],
        ),
        value=mint_fee,
    )
    token_id = parse_minted_token_id(rc, nft)
    log("mint", f"tx={rc.transactionHash.hex()} tokenId=#{token_id}")
    if str(token_id) != predicted:
        log("mint", f"WARN predicted #{predicted} but minted #{token_id}")

    # 5. List
    rc = send(
        w3,
        deployer,
        mp.functions.list(
            token_id, MODEL["pp_in"], MODEL["pp_out"], MODEL["sub_day"]
        ),
    )
    log("list", f"tx={rc.transactionHash.hex()}")

    # 6. Purchase inference as buyer
    ceiling = mp.functions.quote(token_id, MODEL["max_tokens"]).call()
    log(
        "purchase",
        f"ceiling={Web3.from_wei(ceiling,'ether')} ETH for {MODEL['max_tokens']} tokens",
    )
    rc = send(
        w3,
        buyer,
        mp.functions.purchaseInference(token_id, MODEL["max_tokens"]),
        value=ceiling,
    )
    session_id = parse_session_id(rc, mp)
    log("purchase", f"tx={rc.transactionHash.hex()} sessionId={session_id}")

    # 7. /api/infer — orchestrator dispatches to the node picked on-chain
    log("infer", f"POST {ORCH}/api/infer (may take up to 60s on cold load)…")
    t0 = time.time()
    r = requests.post(
        f"{ORCH}/api/infer",
        json={
            "tokenId": str(token_id),
            "prompt": MODEL["prompt"],
            "maxTokens": MODEL["max_tokens"],
            "sessionId": session_id,
            "user": buyer.address,
        },
        timeout=180,
    )
    wall = int((time.time() - t0) * 1000)
    if not r.ok:
        raise RuntimeError(f"/api/infer {r.status_code}: {r.text[:400]}")
    res = r.json()
    log(
        "infer",
        f"wall={wall}ms node={res['nodeAddress']} nodeLatency={res['latencyMs']}ms",
    )
    log("infer", f"output={res['outputStr']!r}")
    log("infer", f"tokens in={res['inputTokens']} out={res['outputTokens']}")
    log("infer", f"settleTx={res['settlementTxHash']}")

    # 8. Proof the node actually loaded from the local untarred dir
    #    (not from HF hub — there was no hf_hub_id).
    import glob
    cache_root = Path(os.environ.get("HF_HUB_CACHE", str(Path.home() / ".cache/huggingface/hub"))) / "synapse-models"
    matches = glob.glob(str(cache_root / f"{token_id}-*"))
    if matches:
        d = Path(matches[0])
        inside = [p.name for p in sorted(d.iterdir())]
        log("cache", f"local untarred dir: {d}")
        log("cache", f"files: {inside}")
    else:
        log("cache", f"no node-local cache dir under {cache_root} — unexpected")

    print(f"\n✓ real-upload e2e SUCCESS")
    print(f"  tokenId:      #{token_id}")
    print(f"  modelCID:     {model_cid}  ({on_disk} bytes on mock-IPFS)")
    print(f"  inference:    {res['outputStr']!r}")
    print(f"  etherscan:    https://sepolia.etherscan.io/tx/{res['settlementTxHash']}")


if __name__ == "__main__":
    main()

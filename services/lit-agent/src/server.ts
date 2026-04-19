// -----------------------------------------------------------------------------
// Lit sidecar — encrypt/decrypt microservice for the Python backend.
//
// See docs/03_INFRA.md §6 for the canonical design. Key invariants:
//   - Every encrypt bakes a REAL predicted tokenId into the ACL (never "0").
//   - Decrypt picks the user-SIWE auth path iff userAddress is present,
//     else operator self-auth (operator is registered as an active compute node).
//   - Kill-switch (`LIT_KILL_SWITCH=1`) makes encrypt/decrypt pass-through so
//     the demo can proceed even if Lit goes flaky.
// -----------------------------------------------------------------------------
import "dotenv/config";
import express, { type Request, type Response } from "express";
import { ethers } from "ethers";
import { LitNodeClient } from "@lit-protocol/lit-node-client";
import { LIT_NETWORK, LIT_ABILITY, LIT_RPC } from "@lit-protocol/constants";
import { encryptString, decryptToString } from "@lit-protocol/encryption";
import {
  createSiweMessageWithRecaps,
  generateAuthSig,
  LitAccessControlConditionResource,
} from "@lit-protocol/auth-helpers";

// -----------------------------------------------------------------------------
// Bootstrapping
// -----------------------------------------------------------------------------
const app = express();
// Models are big. 500mb mirrors docs/03_INFRA.md §6 and the known V8 string
// limit caveat (encryptString runs on strings; >~500mb base64 OOMs Node).
// For production, streaming encrypt would replace this; out of hackathon scope.
app.use(express.json({ limit: "500mb" }));

// Lit v7 datil-dev. Yellowstone is Lit's EOA auth chain (NOT sepolia — this is
// a common source of confusion).
const lit = new LitNodeClient({
  litNetwork: LIT_NETWORK.DatilDev,
  debug: false,
});
await lit.connect();

// Operator wallet — must also be a registered compute node so that
// isActiveNode(operator)==true satisfies the ACL's OR branch. Funded via
// scripts/fund-nodes.ts and registered via scripts/register-nodes.ts (with an
// EMPTY task list — see §6.3).
if (!process.env.LIT_OPERATOR_PRIVATE_KEY) {
  throw new Error("lit-agent: LIT_OPERATOR_PRIVATE_KEY is required");
}
const operatorProvider = new ethers.JsonRpcProvider(
  LIT_RPC.CHRONICLE_YELLOWSTONE
);
const operatorSigner = new ethers.Wallet(
  process.env.LIT_OPERATOR_PRIVATE_KEY,
  operatorProvider
);

// Accept "1", "true", "yes", "on" (case-insensitive). Mirrors what
// pydantic-settings parses on the backend side \u2014 if both sides don't agree on
// what counts as truthy, the encrypt/decrypt round-trip breaks silently when
// only one side flips. See backend/.env.example LIT_KILL_SWITCH.
const KILL_SWITCH = ["1", "true", "yes", "on"].includes(
  String(process.env.LIT_KILL_SWITCH ?? "")
    .trim()
    .toLowerCase()
);

// -----------------------------------------------------------------------------
// Access Control — Lit v7 `evmContractConditions` (custom-contract-call shape)
// -----------------------------------------------------------------------------

type ACLEntry = Record<string, unknown>;

/**
 * Per-token unified ACL entries. Caller can decrypt iff ONE of:
 *   Marketplace.hasAccess(tokenId, :userAddress) == true
 *   OR ComputeRegistry.isActiveNode(:userAddress) == true
 *
 * `tokenId` is baked at encrypt time. Frontend predicts via ModelNFT.totalSupply()+1
 * BEFORE calling mintModel(...). On race, frontend re-uploads (see docs/02_BACKEND.md §9.1).
 *
 * Returns the ARRAY of entries. Callers pass this into
 * `encryptString({ evmContractConditions: buildACL(...), ... }, lit)` — the
 * top-level key `evmContractConditions` is what Lit v7 dispatches on.
 */
function buildACL(args: {
  marketplaceAddress: string;
  modelNFTAddress: string;
  computeRegistryAddress: string;
  tokenId: string; // stringified uint256
}): ACLEntry[] {
  const { marketplaceAddress, computeRegistryAddress, tokenId } = args;

  return [
    {
      contractAddress: marketplaceAddress,
      functionName: "hasAccess",
      functionParams: [tokenId, ":userAddress"],
      functionAbi: {
        name: "hasAccess",
        type: "function",
        stateMutability: "view",
        inputs: [
          { name: "tokenId", type: "uint256" },
          { name: "user", type: "address" },
        ],
        outputs: [{ name: "", type: "bool" }],
      },
      chain: "sepolia",
      returnValueTest: { key: "", comparator: "=", value: "true" },
    },
    { operator: "or" },
    {
      contractAddress: computeRegistryAddress,
      functionName: "isActiveNode",
      functionParams: [":userAddress"],
      functionAbi: {
        name: "isActiveNode",
        type: "function",
        stateMutability: "view",
        inputs: [{ name: "a", type: "address" }],
        outputs: [{ name: "", type: "bool" }],
      },
      chain: "sepolia",
      returnValueTest: { key: "", comparator: "=", value: "true" },
    },
  ];
}

// -----------------------------------------------------------------------------
// POST /encrypt
// -----------------------------------------------------------------------------
// Request JSON:
//   { dataB64: string,                    // raw model bytes, base64 over the wire
//     marketplaceAddress: string,
//     modelNFTAddress: string,
//     computeRegistryAddress: string,
//     tokenId: string }                   // predicted (totalSupply()+1) — NEVER "0"
//
// Response JSON:
//   { ciphertext: string,
//     dataToEncryptHash: string,
//     evmContractConditions: ACLEntry[],
//     killSwitchActive?: boolean }
// -----------------------------------------------------------------------------
app.post("/encrypt", async (req: Request, res: Response) => {
  try {
    const {
      dataB64,
      marketplaceAddress,
      modelNFTAddress,
      computeRegistryAddress,
      tokenId,
    } = req.body ?? {};

    if (typeof dataB64 !== "string" || dataB64.length === 0) {
      return res
        .status(400)
        .json({ error: "dataB64 (base64 string) is required" });
    }
    if (!tokenId || tokenId === "0") {
      return res.status(400).json({
        error:
          "tokenId required and must be a predicted mint tokenId (totalSupply()+1), not 0",
      });
    }
    if (!marketplaceAddress || !modelNFTAddress || !computeRegistryAddress) {
      return res.status(400).json({
        error:
          "marketplaceAddress, modelNFTAddress, computeRegistryAddress are all required",
      });
    }

    // `encryptString` operates on strings. Our transport contract:
    //   binary bytes (caller)  →  base64 string  →  encryptString  →  ciphertext (string)
    //   ciphertext  →  decryptToString  →  base64 string  →  binary bytes (caller)
    // Re-encoding the base64 through Buffer validates it's legal base64.
    const dataAsB64String = Buffer.from(dataB64, "base64").toString("base64");

    if (KILL_SWITCH) {
      // Pass-through: "ciphertext" IS the base64 plaintext, hash is all zeros.
      // Matches what /decrypt looks for to short-circuit.
      return res.json({
        ciphertext: dataAsB64String,
        dataToEncryptHash: "0x" + "0".repeat(64),
        evmContractConditions: [],
        killSwitchActive: true,
      });
    }

    const acl = buildACL({
      marketplaceAddress,
      modelNFTAddress,
      computeRegistryAddress,
      tokenId: String(tokenId),
    });

    const { ciphertext, dataToEncryptHash } = await encryptString(
      {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        evmContractConditions: acl as any,
        dataToEncrypt: dataAsB64String,
      },
      lit
    );

    return res.json({
      ciphertext,
      dataToEncryptHash,
      evmContractConditions: acl,
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error("[encrypt] error:", e);
    return res.status(500).json({ error: msg });
  }
});

// -----------------------------------------------------------------------------
// POST /decrypt
// -----------------------------------------------------------------------------
// Two callers:
//  (a) User download: frontend signs SIWE, orchestrator forwards
//      { userAddress, userSignature, userMessage }. We forward the SIWE as
//      Lit authSig so `:userAddress` resolves to the user.
//  (b) Node-side decrypt: node calls WITHOUT user fields. Operator self-signs;
//      operator is isActiveNode, so ACL's OR branch passes.
// -----------------------------------------------------------------------------
// Request JSON:
//   { ciphertextB64: string,             // ciphertext → utf8 → base64 over the wire
//     dataToEncryptHash: string,
//     evmContractConditions: ACLEntry[],
//     userAddress?: string,
//     userSignature?: string,
//     userMessage?: string }
//
// Response JSON: { plaintextB64: string }
// -----------------------------------------------------------------------------
app.post("/decrypt", async (req: Request, res: Response) => {
  try {
    const {
      ciphertextB64,
      dataToEncryptHash,
      evmContractConditions,
      userAddress,
      userSignature,
      userMessage,
    } = req.body ?? {};

    if (typeof ciphertextB64 !== "string" || ciphertextB64.length === 0) {
      return res.status(400).json({ error: "ciphertextB64 is required" });
    }
    if (typeof dataToEncryptHash !== "string") {
      return res.status(400).json({ error: "dataToEncryptHash is required" });
    }

    // Reverse the transport: the client sent us Buffer(ciphertext, "utf-8") then
    // base64'd it. Undo that here to get Lit's original `ciphertext` string.
    const ciphertext = Buffer.from(ciphertextB64, "base64").toString("utf-8");

    // Kill-switch pass-through: empty/missing ACL OR zero hash ⇒ ciphertext IS
    // the plaintext base64 string. Mirror of /encrypt's kill-switch branch.
    const hashIsZero =
      typeof dataToEncryptHash === "string" && /^0x0+$/.test(dataToEncryptHash);
    if (
      !Array.isArray(evmContractConditions) ||
      evmContractConditions.length === 0 ||
      hashIsZero
    ) {
      return res.json({ plaintextB64: ciphertext });
    }

    const hasUserAuth = Boolean(userAddress && userSignature && userMessage);

    const sessionSigs = await lit.getSessionSigs({
      chain: "sepolia",
      resourceAbilityRequests: [
        {
          resource: new LitAccessControlConditionResource("*"),
          ability: LIT_ABILITY.AccessControlConditionDecryption,
        },
      ],
      authNeededCallback: async ({
        uri,
        expiration,
        resourceAbilityRequests,
      }) => {
        if (hasUserAuth) {
          // Path (a): user's SIWE relayed as authSig. `:userAddress` in the
          // ACL resolves to this address, so Marketplace.hasAccess(...) decides.
          return {
            sig: userSignature as string,
            derivedVia: "web3.eth.personal.sign",
            signedMessage: userMessage as string,
            address: userAddress as string,
          };
        }
        // Path (b): operator self-signs. isActiveNode(operator)==true => pass.
        const toSign = await createSiweMessageWithRecaps({
          uri: uri!,
          expiration: expiration!,
          resources: resourceAbilityRequests!,
          walletAddress: operatorSigner.address,
          nonce: await lit.getLatestBlockhash(),
          litNodeClient: lit,
        });
        return await generateAuthSig({ signer: operatorSigner, toSign });
      },
    });

    // decryptToString returns the ORIGINAL string that was passed to
    // encryptString — which is our base64 of the binary. Return as-is.
    const plaintextB64FromLit = await decryptToString(
      {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        evmContractConditions: evmContractConditions as any,
        ciphertext,
        dataToEncryptHash,
        chain: "sepolia",
        sessionSigs,
      },
      lit
    );

    return res.json({ plaintextB64: plaintextB64FromLit });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error("[decrypt] error:", e);
    return res.status(500).json({ error: msg });
  }
});

// -----------------------------------------------------------------------------
// GET /health — used by `wait-on` and by the `yarn demo:up` orchestration.
// -----------------------------------------------------------------------------
app.get("/health", (_req: Request, res: Response) => {
  res.json({
    status: "ok",
    operator: operatorSigner.address,
    killSwitch: KILL_SWITCH,
    network: "datil-dev",
  });
});

// -----------------------------------------------------------------------------
// Listen
// -----------------------------------------------------------------------------
const port = Number(process.env.PORT || 7777);
app.listen(port, () =>
  console.log(
    `[lit-agent] :${port} operator=${operatorSigner.address} killSwitch=${KILL_SWITCH}`
  )
);

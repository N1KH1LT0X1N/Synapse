// -----------------------------------------------------------------------------
// Shared helpers for Ponder event handlers.
// -----------------------------------------------------------------------------

/**
 * Convert a bytes32 hex value to a UTF-8 string, stripping right-padded nulls.
 * Used for pipeline tags, framework names, licenses, tag names — all stored
 * on-chain as `bytes32` via `ethers.encodeBytes32String(...)` to save gas.
 *
 * Input:  0x7465787400000000000000000000000000000000000000000000000000000000
 * Output: "text"
 */
export function b32str(x: `0x${string}`): string {
  return Buffer.from(x.slice(2), "hex").toString("utf-8").replace(/\0+$/, "");
}

/**
 * Build a deterministic primary-key-style id for the `userEvent` table.
 * Collisions are impossible within a block because `logIndex` is unique per tx.
 */
export function ue(txHash: string, logIndex: number | bigint): string {
  return `${txHash}-${logIndex.toString()}`;
}

/**
 * Canonical all-zero bytes32. Used as the reclaim-vs-settle discriminator in
 * `InferenceSettled` handler (see 01_CONTRACTS.md §4.6 + 03_INFRA.md §4).
 */
export const ZERO_BYTES32 =
  "0x0000000000000000000000000000000000000000000000000000000000000000" as const;

/**
 * BadgeSBT kinds. Must stay byte-for-byte aligned with the enum in
 * contracts/BadgeSBT.sol. Index → string name. See 00_OVERVIEW.md §5.2.
 */
export const BADGE_KINDS = [
  "FIRST_MODEL",
  "TEN_MODELS",
  "HUNDRED_INFERENCES_SERVED",
  "TOP_RATED",
  "EARLY_ADOPTER",
] as const;

export function badgeKindName(kind: number | bigint): string {
  const i = Number(kind);
  return BADGE_KINDS[i] ?? `UNKNOWN_${i}`;
}

// Proof of liabilities: a Merkle sum tree over every virtual balance.
//
// The operator publishes the tree root, the total owed, and the
// account count to the vault contract. The contract rejects a total
// above the pooled balance and blocks withdraw below the published
// total. Each customer can verify their own balance is inside the
// published root with an inclusion proof, without being handed the
// full customer list.
//
// Honest limits: sibling sums in a proof reveal aggregate sums of
// neighbouring subtrees, and in a tiny tree that can narrow down a
// neighbour balance. A cheating operator can still publish a root
// that omits a customer, but that customer proof then fails against
// the on-chain root, so the omission is detectable by the victim
// and the root history stays on chain. This is detection plus a
// solvency lock, not trustlessness.

import { createHash } from "node:crypto";

export interface BalanceLeaf {
  muxedId: string;
  /** Virtual balance in stroops, decimal string. */
  balance: string;
}

export interface ProofStep {
  siblingHash: string;
  /** Sum of the sibling subtree, stroops decimal string. */
  siblingSum: string;
  /** Side the sibling sits on relative to the running node. */
  side: "left" | "right";
}

export interface LiabilitiesTree {
  /** Merkle sum root, hex, 32 bytes. */
  root: string;
  /** Total owed to customers, stroops decimal string. */
  total: string;
  count: number;
  proofs: Record<string, ProofStep[]>;
}

const sha256 = (input: string): string =>
  createHash("sha256").update(input).digest("hex");

export const EMPTY_HASH = sha256("muxport-empty-leaf");

export function leafHash(muxedId: string, balance: string): string {
  return sha256(`muxport-leaf:${muxedId}:${balance}`);
}

function nodeHash(
  leftHash: string,
  leftSum: bigint,
  rightHash: string,
  rightSum: bigint,
): string {
  return sha256(
    `muxport-node:${leftHash}:${leftSum}:${rightHash}:${rightSum}`,
  );
}

interface Node {
  hash: string;
  sum: bigint;
  /** Leaf muxed IDs under this node, for proof extraction. */
  members: string[];
}

/**
 * Build the Merkle sum tree over all virtual balances, zero
 * balances included, so every issued account can check inclusion.
 * Leaves are sorted by muxed ID. Odd nodes pair with an empty
 * zero-sum leaf, never with a duplicate of themselves, so sums
 * cannot double count.
 */
export function buildLiabilities(leaves: BalanceLeaf[]): LiabilitiesTree {
  const seen = new Set<string>();
  for (const leaf of leaves) {
    if (seen.has(leaf.muxedId)) {
      throw new Error(`duplicate muxed ID ${leaf.muxedId} in liabilities`);
    }
    seen.add(leaf.muxedId);
    if (BigInt(leaf.balance) < 0n) {
      throw new Error(`negative balance for ${leaf.muxedId}`);
    }
  }
  const sorted = [...leaves].sort((a, b) =>
    BigInt(a.muxedId) < BigInt(b.muxedId) ? -1 : 1,
  );
  if (sorted.length === 0) {
    return { root: sha256("muxport-empty-root"), total: "0", count: 0, proofs: {} };
  }

  const proofs: Record<string, ProofStep[]> = {};
  for (const leaf of sorted) proofs[leaf.muxedId] = [];

  let level: Node[] = sorted.map((leaf) => ({
    hash: leafHash(leaf.muxedId, leaf.balance),
    sum: BigInt(leaf.balance),
    members: [leaf.muxedId],
  }));

  // Always fold at least once so the root binds the total sum,
  // even for a single account.
  while (level.length > 1 || level[0].members.length === 1 && sorted.length === 1 && proofs[sorted[0].muxedId].length === 0) {
    const next: Node[] = [];
    for (let i = 0; i < level.length; i += 2) {
      const left = level[i];
      const right: Node = level[i + 1] ?? { hash: EMPTY_HASH, sum: 0n, members: [] };
      for (const id of left.members) {
        proofs[id].push({
          siblingHash: right.hash,
          siblingSum: right.sum.toString(),
          side: "right",
        });
      }
      for (const id of right.members) {
        proofs[id].push({
          siblingHash: left.hash,
          siblingSum: left.sum.toString(),
          side: "left",
        });
      }
      next.push({
        hash: nodeHash(left.hash, left.sum, right.hash, right.sum),
        sum: left.sum + right.sum,
        members: [...left.members, ...right.members],
      });
    }
    level = next;
    if (sorted.length === 1) break;
  }

  return {
    root: level[0].hash,
    total: level[0].sum.toString(),
    count: sorted.length,
    proofs,
  };
}

/**
 * Verify one customer balance against a published root and total.
 * Returns false on any tampering: wrong balance, wrong root,
 * inflated or deflated total, or a proof from a tree that omitted
 * this customer.
 */
export function verifyInclusion(
  muxedId: string,
  balance: string,
  proof: ProofStep[],
  root: string,
  total: string,
): boolean {
  try {
    if (BigInt(balance) < 0n) return false;
    let hash = leafHash(muxedId, balance);
    let sum = BigInt(balance);
    for (const step of proof) {
      const siblingSum = BigInt(step.siblingSum);
      if (siblingSum < 0n) return false;
      if (step.side === "right") {
        hash = nodeHash(hash, sum, step.siblingHash, siblingSum);
      } else {
        hash = nodeHash(step.siblingHash, siblingSum, hash, sum);
      }
      sum += siblingSum;
    }
    return hash === root && sum === BigInt(total);
  } catch {
    return false;
  }
}

/** Solvency check: total owed may not exceed the pooled balance. */
export function isSolvent(total: string, vaultBalance: bigint): boolean {
  return BigInt(total) >= 0n && BigInt(total) <= vaultBalance;
}

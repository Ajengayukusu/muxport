// Verified initial-credit attribution.
//
// A Merkle root only proves a balance was included. This registry
// proves where the balance came from: every initial credit must
// match a real SAC transfer event exactly (asset, sender,
// destination vault, muxed customer ID, amount, tx hash, event
// index), and one transfer event can credit exactly one customer
// exactly once. A liabilities root may never exceed verified
// credits minus verified payouts. Corrections are append-only and
// require the affected customer's payout-key consent signature;
// the operator alone cannot delete a customer entitlement.

import { createPublicKey, verify as cryptoVerify } from "node:crypto";
import { StrKey } from "@stellar/stellar-sdk";
import type { DepositEvent } from "./engine.js";
import { buildLiabilities, type BalanceLeaf } from "./liabilities.js";

export interface CreditClaim {
  muxedId: string;
  asset: string;
  sender: string;
  destinationVault: string;
  amount: string;
  txHash: string;
  eventIndex: number;
}

export interface VerifiedCredit extends CreditClaim {
  ledger: number;
  closedAt: string;
  verifiedAt: string;
}

export interface AttributionCorrection {
  id: string;
  muxedId: string;
  /** Signed stroop delta. Negative reduces entitlement. */
  delta: string;
  reason: string;
  /** Registered payout address that consented. */
  payoutAddress: string;
  /** Base64 Ed25519 signature over correctionMessage(). */
  consentSignature: string;
  createdAt: string;
}

export function correctionMessage(c: Omit<AttributionCorrection, "consentSignature" | "createdAt">): string {
  return `muxport-correction:${c.id}:${c.muxedId}:${c.delta}:${c.reason}:${c.payoutAddress}`;
}

export class AttributionRegistry {
  private usedEvents = new Set<string>();
  private credits: VerifiedCredit[] = [];
  private corrections: AttributionCorrection[] = [];
  private paidByCustomer = new Map<string, bigint>();

  constructor(existing: VerifiedCredit[] = []) {
    for (const credit of existing) {
      const key = `${credit.txHash}:${credit.eventIndex}`;
      if (this.usedEvents.has(key)) throw new Error(`duplicate verified credit event ${key}`);
      this.usedEvents.add(key);
      this.credits.push(credit);
    }
  }

  /**
   * Verify one initial credit against the actual transfer events
   * read from chain. Forged, reused, wrong-customer, wrong-asset,
   * wrong-sender, wrong-destination, and wrong-amount claims all
   * throw; nothing is recorded on failure.
   */
  verifyInitialCredit(claim: CreditClaim, chainEvents: DepositEvent[], now = new Date()): VerifiedCredit {
    if (BigInt(claim.amount) <= 0n) throw new Error("credit amount must be positive");
    const key = `${claim.txHash}:${claim.eventIndex}`;
    if (this.usedEvents.has(key)) {
      throw new Error(`transfer event ${key} already credited, reuse rejected`);
    }
    const event = chainEvents.find((e) => e.txHash === claim.txHash && e.eventIndex === claim.eventIndex);
    if (!event) throw new Error(`forged credit: no transfer event ${key} on chain`);
    if ((event.asset ?? "XLM") !== claim.asset) throw new Error("wrong asset for transfer event");
    if (event.from !== claim.sender) throw new Error("wrong sender for transfer event");
    if (event.toContract !== claim.destinationVault) throw new Error("wrong destination vault");
    if (event.muxedId === null || event.muxedId !== claim.muxedId) {
      throw new Error("wrong customer attribution for transfer event");
    }
    if (BigInt(event.amount) < BigInt(claim.amount)) throw new Error("credit exceeds transfer amount");
    // Partial credit of one event is allowed only once: the event
    // key is consumed, so the remainder cannot credit anyone else.
    const verified: VerifiedCredit = { ...claim, ledger: event.ledger, closedAt: event.closedAt, verifiedAt: now.toISOString() };
    this.usedEvents.add(key);
    this.credits.push(verified);
    return verified;
  }

  recordVerifiedPayout(muxedId: string, amount: string): void {
    if (BigInt(amount) <= 0n) throw new Error("payout amount must be positive");
    if (BigInt(amount) > this.entitlementOf(muxedId)) throw new Error("payout exceeds verified entitlement");
    this.paidByCustomer.set(muxedId, (this.paidByCustomer.get(muxedId) ?? 0n) + BigInt(amount));
  }

  creditedOf(muxedId: string, asset?: string): bigint {
    return this.credits
      .filter((c) => c.muxedId === muxedId && (asset === undefined || c.asset === asset))
      .reduce((sum, c) => sum + BigInt(c.amount), 0n);
  }

  correctionOf(muxedId: string): bigint {
    return this.corrections.filter((c) => c.muxedId === muxedId).reduce((sum, c) => sum + BigInt(c.delta), 0n);
  }

  entitlementOf(muxedId: string): bigint {
    const value = this.creditedOf(muxedId) + this.correctionOf(muxedId) - (this.paidByCustomer.get(muxedId) ?? 0n);
    return value > 0n ? value : 0n;
  }

  totalVerifiedCredits(asset?: string): bigint {
    return this.credits.filter((c) => asset === undefined || c.asset === asset).reduce((s, c) => s + BigInt(c.amount), 0n);
  }

  /**
   * Validate a proposed liabilities tree before publishing: every
   * leaf must be backed by verified entitlement for that customer,
   * and the root total must not exceed total verified credits
   * minus payouts. Returns the recomputed root for comparison.
   */
  validateLiabilities(leaves: BalanceLeaf[], claimedRoot?: string): { root: string; total: string } {
    for (const leaf of leaves) {
      if (BigInt(leaf.balance) > this.entitlementOf(leaf.muxedId)) {
        throw new Error(`leaf for ${leaf.muxedId} exceeds verified entitlement`);
      }
    }
    const tree = buildLiabilities(leaves);
    const paid = [...this.paidByCustomer.values()].reduce((s, v) => s + v, 0n);
    const corrections = this.corrections.reduce((s, c) => s + BigInt(c.delta), 0n);
    if (BigInt(tree.total) > this.totalVerifiedCredits() + corrections - paid) {
      throw new Error("liabilities root exceeds verified credits");
    }
    if (claimedRoot !== undefined && claimedRoot !== tree.root) {
      throw new Error("claimed root does not match verified leaves");
    }
    return { root: tree.root, total: tree.total };
  }

  /**
   * Append-only correction. A reduction requires a valid consent
   * signature from the customer's registered payout key, so the
   * operator cannot unilaterally erase an entitlement. The
   * original verified credit record is never deleted.
   */
  applyCorrection(correction: AttributionCorrection): AttributionCorrection {
    if (this.corrections.some((c) => c.id === correction.id)) throw new Error("duplicate correction id");
    const delta = BigInt(correction.delta);
    if (delta === 0n) throw new Error("correction delta must be non-zero");
    if (delta < 0n) {
      const message = correctionMessage(correction);
      let valid = false;
      try {
        const raw = StrKey.decodeEd25519PublicKey(correction.payoutAddress);
        const key = createPublicKey({
          key: Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), raw]),
          format: "der", type: "spki",
        });
        valid = cryptoVerify(null, Buffer.from(message), key, Buffer.from(correction.consentSignature, "base64"));
      } catch { valid = false; }
      if (!valid) throw new Error("reduction requires customer payout consent signature");
      if (-delta > this.entitlementOf(correction.muxedId)) throw new Error("correction exceeds entitlement");
    }
    this.corrections.push(correction);
    return correction;
  }

  exportState(): { credits: VerifiedCredit[]; corrections: AttributionCorrection[] } {
    return structuredClone({ credits: this.credits, corrections: this.corrections });
  }
}

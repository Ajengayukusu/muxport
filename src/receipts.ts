// Signed credit receipts.
//
// Every credited deposit issues a receipt signed with the operator
// Ed25519 key. A customer or auditor can verify the receipt offline
// against the operator public key, then check the tx hash on chain.
// Replaying a receipt proves nothing new: verification binds the
// receipt to one tx hash, one muxed ID, and one amount.

import { createPrivateKey, createPublicKey, sign, verify } from "node:crypto";
import type { Receipt } from "./engine.js";

export function canonicalReceiptBody(r: Omit<Receipt, "signature" | "signerPublicKey">): string {
  return [
    "muxport-receipt-v1",
    r.receiptId,
    r.muxedId,
    r.customer,
    r.amount,
    r.txHash,
    String(r.ledger),
    r.issuedAt,
  ].join("\n");
}

export function issueReceipt(
  body: Omit<Receipt, "signature" | "signerPublicKey">,
  privateKeyPem: string,
): Receipt {
  const key = createPrivateKey(privateKeyPem);
  const publicKeyDer = createPublicKey(key)
    .export({ type: "spki", format: "der" })
    .toString("base64");
  const signature = sign(
    null,
    Buffer.from(canonicalReceiptBody(body), "utf8"),
    key,
  ).toString("base64");
  return { ...body, signature, signerPublicKey: publicKeyDer };
}

export function verifyReceipt(receipt: Receipt): boolean {
  try {
    const key = createPublicKey({
      key: Buffer.from(receipt.signerPublicKey, "base64"),
      type: "spki",
      format: "der",
    });
    return verify(
      null,
      Buffer.from(canonicalReceiptBody(receipt), "utf8"),
      key,
      Buffer.from(receipt.signature, "base64"),
    );
  } catch {
    return false;
  }
}

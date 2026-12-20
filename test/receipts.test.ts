import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { issueReceipt, verifyReceipt } from "../src/receipts.js";

function keyPem(): string {
  const { privateKey } = generateKeyPairSync("ed25519");
  return privateKey.export({ type: "pkcs8", format: "pem" }).toString();
}

const body = {
  receiptId: "rcpt-abc-0",
  muxedId: "2001",
  customer: "Ada",
  amount: "20000000",
  txHash: "deadbeef",
  ledger: 6339268,
  issuedAt: "2026-12-20T00:00:00.000Z",
};

test("issued receipt verifies", () => {
  const receipt = issueReceipt(body, keyPem());
  assert.equal(verifyReceipt(receipt), true);
});

test("tampered amount fails verification", () => {
  const receipt = issueReceipt(body, keyPem());
  assert.equal(verifyReceipt({ ...receipt, amount: "99999999" }), false);
});

test("tampered tx hash fails verification", () => {
  const receipt = issueReceipt(body, keyPem());
  assert.equal(verifyReceipt({ ...receipt, txHash: "other" }), false);
});

test("receipt from another key does not verify against swapped key", () => {
  const a = issueReceipt(body, keyPem());
  const b = issueReceipt(body, keyPem());
  assert.equal(
    verifyReceipt({ ...a, signerPublicKey: b.signerPublicKey }),
    false,
  );
});

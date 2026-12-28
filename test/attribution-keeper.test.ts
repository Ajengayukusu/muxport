import assert from "node:assert/strict";
import test from "node:test";
import { createPrivateKey, sign as cryptoSign } from "node:crypto";
import { Keypair, StrKey } from "@stellar/stellar-sdk";
import { AttributionRegistry, correctionMessage, type CreditClaim } from "../src/attribution.js";
import type { DepositEvent } from "../src/engine.js";
import { monitorExpiry, planCheckpointRefresh, runKeeper, emptyKeeperState } from "../src/keeper.js";

const event: DepositEvent = {
  txHash: "a".repeat(64), eventIndex: 0, from: "GSENDER", toContract: "CVAULT",
  muxedId: "2001", asset: "XLM", amount: "20000000", ledger: 100, closedAt: "2026-12-29T00:00:00Z",
};
const claim: CreditClaim = {
  muxedId: "2001", asset: "XLM", sender: "GSENDER", destinationVault: "CVAULT",
  amount: "20000000", txHash: event.txHash, eventIndex: 0,
};

test("verified initial credit matches the real transfer event", () => {
  const r = new AttributionRegistry();
  const v = r.verifyInitialCredit(claim, [event]);
  assert.equal(v.ledger, 100);
  assert.equal(r.entitlementOf("2001"), 20000000n);
});

test("forged initial credit is rejected", () => {
  const r = new AttributionRegistry();
  assert.throws(() => r.verifyInitialCredit(claim, []), /forged/);
});

test("reused transaction hash is rejected for a second customer", () => {
  const r = new AttributionRegistry();
  r.verifyInitialCredit(claim, [event]);
  assert.throws(() => r.verifyInitialCredit({ ...claim, muxedId: "2002" }, [event]), /reuse/);
});

test("wrong customer, asset, sender, destination, amount are rejected", () => {
  const cases: Array<[Partial<CreditClaim>, RegExp]> = [
    [{ muxedId: "2002" }, /wrong customer/],
    [{ asset: "USDC" }, /wrong asset/],
    [{ sender: "GOTHER" }, /wrong sender/],
    [{ destinationVault: "COTHER" }, /wrong destination/],
    [{ amount: "20000001" }, /exceeds transfer/],
  ];
  for (const [patch, pattern] of cases) {
    const r = new AttributionRegistry();
    assert.throws(() => r.verifyInitialCredit({ ...claim, ...patch }, [event]), pattern);
    assert.equal(r.totalVerifiedCredits(), 0n);
  }
});

test("liabilities root cannot exceed verified credits or per-customer entitlement", () => {
  const r = new AttributionRegistry();
  r.verifyInitialCredit(claim, [event]);
  assert.throws(() => r.validateLiabilities([{ muxedId: "2001", balance: "20000001" }]), /exceeds verified entitlement/);
  assert.throws(() => r.validateLiabilities([{ muxedId: "2002", balance: "1" }]), /exceeds verified entitlement/);
  const ok = r.validateLiabilities([{ muxedId: "2001", balance: "20000000" }]);
  assert.equal(ok.total, "20000000");
  assert.throws(() => r.validateLiabilities([{ muxedId: "2001", balance: "20000000" }], "f".repeat(64)), /does not match/);
});

test("operator cannot reduce entitlement without customer consent; signed correction works", () => {
  const payout = Keypair.random();
  const r = new AttributionRegistry();
  r.verifyInitialCredit(claim, [event]);
  const base = { id: "c1", muxedId: "2001", delta: "-5000000", reason: "misattributed partial", payoutAddress: payout.publicKey() };
  assert.throws(
    () => r.applyCorrection({ ...base, consentSignature: Buffer.alloc(64).toString("base64"), createdAt: new Date().toISOString() }),
    /consent/,
  );
  assert.equal(r.entitlementOf("2001"), 20000000n);
  const seed = StrKey.decodeEd25519SecretSeed(payout.secret());
  const priv = createPrivateKey({ key: Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), seed]), format: "der", type: "pkcs8" });
  const signature = cryptoSign(null, Buffer.from(correctionMessage(base)), priv).toString("base64");
  r.applyCorrection({ ...base, consentSignature: signature, createdAt: new Date().toISOString() });
  assert.equal(r.entitlementOf("2001"), 15000000n);
  // Original verified credit record is preserved, append-only.
  assert.equal(r.exportState().credits.length, 1);
});

test("keeper monitors expiry with warning and critical alerts", () => {
  const alerts = monitorExpiry([
    { kind: "epoch", epoch: 5, liveUntilLedger: 1_050_000 },
    { kind: "checkpoint", customerId: "2002", checkpointIndex: 0, liveUntilLedger: 1_005_000 },
    { kind: "payout", customerId: "2001", liveUntilLedger: 2_000_000 },
  ], 1_000_000);
  assert.equal(alerts.length, 2);
  assert.equal(alerts[0].severity, "critical");
  assert.equal(alerts[1].severity, "warning");
});

test("keeper plans bounded batches for 300 and 5000 checkpoints", () => {
  const batches = planCheckpointRefresh("2002", 300);
  assert.equal(batches.length, 5);
  assert.ok(batches.every((b) => b.count <= 64));
  assert.equal(batches.reduce((s, b) => s + b.count, 0), 300);
  const big = planCheckpointRefresh("2002", 5000);
  assert.equal(big.reduce((s, b) => s + b.count, 0), 5000);
});

test("keeper interruption resumes without skipping or repeating batches", async () => {
  const state = emptyKeeperState();
  let calls = 0;
  const flaky = async () => { calls += 1; if (calls === 3) throw new Error("rpc down"); return `tx${calls}`; };
  const first = await runKeeper([{ customerId: "2002", checkpointCount: 300 }], flaky, state);
  assert.equal(first.txHashes.length, 2);
  assert.equal(state.nextIndex["2002"], 128);
  assert.equal(state.failures.length, 1);
  const resumed: number[] = [];
  const second = await runKeeper(
    [{ customerId: "2002", checkpointCount: 300 }],
    async (batch) => { resumed.push(batch.start); return `tx-${batch.start}`; },
    state,
  );
  assert.deepEqual(resumed, [128, 192, 256]);
  assert.equal(second.txHashes.length, 3);
  assert.equal(state.nextIndex["2002"], 0);
});

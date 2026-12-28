import { test } from "node:test";
import assert from "node:assert/strict";
import { Engine, recomputeLedger, type DepositEvent } from "../src/engine.js";

const VAULT = "CA6S7FGH3LATN52I323DIOS6CS76PC6VA6OSCT3TW677UOAQS43SYCRX";
let seq = 0;
function deposit(overrides: Partial<DepositEvent> = {}): DepositEvent {
  seq += 1;
  return {
    txHash: `tx${seq}`,
    eventIndex: 0,
    from: "GPAYER",
    toContract: VAULT,
    muxedId: "2001",
    amount: "20000000",
    ledger: 1000 + seq,
    closedAt: new Date().toISOString(),
    ...overrides,
  };
}

function setup() {
  const engine = new Engine();
  const account = engine.createVirtualAccount("Ada");
  return { engine, account };
}

test("exact payment credits and issues balance", () => {
  const { engine, account } = setup();
  engine.expectPayment(account.muxedId, 20_000_000n, 3600);
  const record = engine.applyDeposit(deposit());
  assert.equal(record.outcome, "credited");
  assert.equal(engine.balanceOf(account.muxedId), 20_000_000n);
  assert.equal(engine.refundQueue().length, 0);
});

test("applying the same event twice never double credits", () => {
  const { engine, account } = setup();
  engine.expectPayment(account.muxedId, 20_000_000n, 3600);
  const event = deposit();
  engine.applyDeposit(event);
  engine.applyDeposit(event);
  assert.equal(engine.state.deposits.length, 1);
  assert.equal(engine.balanceOf(account.muxedId), 20_000_000n);
});

test("partial payments accumulate until exact", () => {
  const { engine, account } = setup();
  engine.expectPayment(account.muxedId, 20_000_000n, 3600);
  const first = engine.applyDeposit(deposit({ amount: "5000000" }));
  assert.equal(first.outcome, "partial");
  const second = engine.applyDeposit(deposit({ amount: "15000000" }));
  assert.equal(second.outcome, "credited");
  assert.equal(engine.balanceOf(account.muxedId), 20_000_000n);
});

test("overpayment credits only what was owed and queues the excess", () => {
  const { engine, account } = setup();
  engine.expectPayment(account.muxedId, 20_000_000n, 3600);
  const record = engine.applyDeposit(deposit({ amount: "25000000" }));
  assert.equal(record.outcome, "overpaid");
  assert.equal(record.creditedAmount, "20000000");
  assert.equal(record.refundAmount, "5000000");
  assert.equal(record.refundStatus, "queued");
  assert.equal(engine.balanceOf(account.muxedId), 20_000_000n);
});

test("duplicate payment after credit is queued for refund", () => {
  const { engine, account } = setup();
  engine.expectPayment(account.muxedId, 20_000_000n, 3600);
  engine.applyDeposit(deposit());
  const dup = engine.applyDeposit(deposit());
  assert.equal(dup.outcome, "duplicate");
  assert.equal(dup.refundStatus, "queued");
  assert.equal(engine.balanceOf(account.muxedId), 20_000_000n);
});

test("expired expectation fails closed", () => {
  const { engine, account } = setup();
  const past = new Date(Date.now() - 7200_000);
  engine.expectPayment(account.muxedId, 20_000_000n, 3600, past);
  const record = engine.applyDeposit(deposit());
  assert.equal(record.outcome, "expired");
  assert.equal(record.refundStatus, "queued");
  assert.equal(engine.balanceOf(account.muxedId), 0n);
});

test("unknown muxed ID is unmatched and queued, never guessed", () => {
  const { engine } = setup();
  const record = engine.applyDeposit(deposit({ muxedId: "999999" }));
  assert.equal(record.outcome, "unmatched");
  assert.equal(record.refundStatus, "queued");
});

test("deposit with no muxed ID is unmatched", () => {
  const { engine } = setup();
  const record = engine.applyDeposit(deposit({ muxedId: null }));
  assert.equal(record.outcome, "unmatched");
  assert.equal(record.refundStatus, "queued");
});

test("refund marking requires a queued refund", () => {
  const { engine, account } = setup();
  engine.expectPayment(account.muxedId, 20_000_000n, 3600);
  const record = engine.applyDeposit(deposit({ amount: "25000000" }));
  const updated = engine.markRefunded(record.txHash, record.eventIndex, "refundtx");
  assert.equal(updated.refundStatus, "refunded");
  assert.throws(() => engine.markRefunded(record.txHash, record.eventIndex, "again"));
});

test("recompute from events reproduces the ledger", () => {
  const { engine, account } = setup();
  engine.expectPayment(account.muxedId, 20_000_000n, 3600);
  const events = [
    deposit({ amount: "5000000" }),
    deposit({ amount: "20000000" }),
    deposit({ muxedId: "424242" }),
  ];
  for (const e of events) engine.applyDeposit(e);
  const recomputed = recomputeLedger(
    engine.state.accounts,
    engine.state.expectations,
    events,
  );
  const outcomes = (s: typeof engine.state) =>
    s.deposits.map((d) => `${d.outcome}:${d.creditedAmount}:${d.refundAmount}`);
  assert.deepEqual(outcomes(recomputed), outcomes(engine.state));
});

test("settlement payout subtracts from virtual balance and cannot exceed it", () => {
  const { engine, account } = setup();
  engine.expectPayment(account.muxedId, 20_000_000n, 3600);
  engine.applyDeposit(deposit({ amount: "20000000" }));
  assert.equal(engine.balanceOf(account.muxedId), 20_000_000n);
  engine.recordSettlement({
    muxedId: account.muxedId,
    amount: "20000000",
    to: "GRECIPIENT",
    txHash: "settletx",
    epoch: 2,
    settledAt: "2026-12-28T00:00:00.000Z",
  });
  assert.equal(engine.balanceOf(account.muxedId), 0n);
  assert.throws(() =>
    engine.recordSettlement({
      muxedId: account.muxedId,
      amount: "1",
      to: "GRECIPIENT",
      txHash: "again",
      epoch: 3,
      settledAt: "2026-12-28T00:00:00.000Z",
    }),
  );
});

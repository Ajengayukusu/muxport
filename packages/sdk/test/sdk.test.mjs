import test from "node:test";
import assert from "node:assert/strict";
import {
  MuxPortClient,
  USDC,
  XLM,
  expectPayment,
  issueVirtualAccount,
  muxedContractAddress,
  reconcile,
  verifyInclusion,
  depositInstruction,
} from "../dist/index.js";

test("issue virtual account builds a W address per asset vault", () => {
  const usdc = issueVirtualAccount(USDC, 3001n);
  assert.equal(usdc.wAddress, "WDGVOG6LKD7NI6GC6TES6F6PPQRHY6DZNUUSMQ6LV7ZDLLQ7EAOE4AAAAAAAAAALXGEGI");
  const xlm = issueVirtualAccount(XLM, 2001n);
  assert.ok(xlm.wAddress.startsWith("WB6SBKEW"));
  assert.notEqual(usdc.wAddress, xlm.wAddress);
});

test("muxed ID above 64 bits is rejected", () => {
  assert.throws(() => muxedContractAddress(XLM.vaultId, 1n << 64n));
});

test("reconcile credits exact and fails closed on the rest", () => {
  const account = issueVirtualAccount(USDC, 3001n);
  const expectation = expectPayment(account, 50_000_000n);
  const now = new Date();
  assert.equal(reconcile(expectation, { muxedId: 3001n, amount: 50_000_000n, closedAt: now }).outcome, "credited");
  assert.equal(reconcile(expectation, { muxedId: 3001n, amount: 50_000_000n, closedAt: now, alreadyCredited: true }).outcome, "duplicate");
  const over = reconcile(expectation, { muxedId: 3001n, amount: 60_000_000n, closedAt: now });
  assert.equal(over.outcome, "overpaid");
  assert.equal(over.refundQueued, 10_000_000n);
  assert.equal(reconcile(expectation, { muxedId: 999999n, amount: 50_000_000n, closedAt: now }).outcome, "unmatched");
  assert.equal(reconcile(null, { muxedId: null, amount: 1n, closedAt: now }).outcome, "unmatched");
});

test("verifyInclusion accepts the published USDC leaf shape", async () => {
  // Single-leaf tree: root is the leaf hash, total is the balance.
  const { createHash } = await import("node:crypto");
  const root = createHash("sha256").update("muxport-leaf:3001:50000000").digest("hex");
  assert.equal(await verifyInclusion("3001", "50000000", [], root, "50000000"), true);
  assert.equal(await verifyInclusion("3001", "40000000", [], root, "50000000"), false);
});

test("client reads the USDC liabilities epoch from chain", async () => {
  const client = new MuxPortClient();
  const published = await client.liabilities(
    USDC,
    "GAECFNM7FN7MA24HWOKXF2ZO45XSZNJAX7T3FJ6V37HNBIBSZDMYAYZJ",
  );
  assert.ok(published);
  assert.equal(published.total, "50000000");
  assert.ok(published.epoch >= 1);
});

test("deposit instruction is refused until payout is registered on chain", async () => {
  const account = issueVirtualAccount(USDC, 3001n);
  assert.throws(() => depositInstruction(account, 50_000_000n, null), /payout not registered/);
  const client = new MuxPortClient();
  const reader = "GAECFNM7FN7MA24HWOKXF2ZO45XSZNJAX7T3FJ6V37HNBIBSZDMYAYZJ";
  const payout = await client.payoutOf(USDC, reader, 3001n);
  assert.equal(payout, reader);
  const instruction = await client.verifiedDepositInstruction(account, 50_000_000n, reader);
  assert.equal(instruction.payout, reader);
  assert.equal(instruction.account.wAddress, account.wAddress);
});

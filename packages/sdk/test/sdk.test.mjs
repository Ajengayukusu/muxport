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
} from "../dist/index.js";

test("issue virtual account builds a W address per asset vault", () => {
  const usdc = issueVirtualAccount(USDC, 3001n);
  assert.equal(usdc.wAddress, "WAFIYU66LYAVFSHTI4VGVYI6F34ZST3LVOX24LALC3K6QO5UXBTHKAAAAAAAAAALXFFJK");
  const xlm = issueVirtualAccount(XLM, 2001n);
  assert.ok(xlm.wAddress.startsWith("WAB4JOFB"));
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

import test from "node:test";
import assert from "node:assert/strict";
import {
  Keypair,
  MAX_REFRESH_CHECKPOINTS_PER_TX,
  MuxPortClient,
  USDC,
  XLM,
  expectPayment,
  issueVirtualAccount,
  muxedContractAddress,
  checkpointRefreshRanges,
  reconcile,
  verifyInclusion,
} from "../dist/index.js";

test("issue virtual account builds a W address per asset vault", () => {
  const usdc = issueVirtualAccount(USDC, 3001n);
  assert.equal(usdc.wAddress, "WBXZ2MAGFBRAXVQO7CFPVRD63R5LDHR56LB77N4OLMMFSU2PWKEKSAAAAAAAAAALXHHA4");
  const xlm = issueVirtualAccount(XLM, 2001n);
  assert.ok(xlm.wAddress.startsWith("WCJI6PQU"));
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

test("reconcile accumulates partials like the engine", () => {
  const account = issueVirtualAccount(USDC, 3001n);
  const expectation = expectPayment(account, 50_000_000n);
  const now = new Date();
  const first = reconcile(expectation, { muxedId: 3001n, amount: 20_000_000n, closedAt: now });
  assert.equal(first.outcome, "partial");
  assert.equal(first.credited, 20_000_000n);
  assert.equal(first.refundQueued, 0n);
  const second = reconcile(
    { ...expectation, paidSoFar: first.credited },
    { muxedId: 3001n, amount: 30_000_000n, closedAt: now },
  );
  assert.equal(second.outcome, "credited");
  assert.equal(second.credited, 30_000_000n);
  const over = reconcile(
    { ...expectation, paidSoFar: 40_000_000n },
    { muxedId: 3001n, amount: 15_000_000n, closedAt: now },
  );
  assert.equal(over.outcome, "overpaid");
  assert.equal(over.credited, 10_000_000n);
  assert.equal(over.refundQueued, 5_000_000n);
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
  const client = new MuxPortClient();
  const reader = "GAECFNM7FN7MA24HWOKXF2ZO45XSZNJAX7T3FJ6V37HNBIBSZDMYAYZJ";
  // A customer ID with no payout registered on the live USDC vault:
  // payout_of reads null from chain and the verified path refuses.
  const unregistered = issueVirtualAccount(USDC, 987654321n);
  assert.equal(await client.payoutOf(USDC, reader, 987654321n), null);
  await assert.rejects(
    client.verifiedDepositInstruction(unregistered, 50_000_000n, reader),
    /payout not registered/,
  );
  // Customer 3001 has a registered payout on chain, so the same
  // verified path issues the instruction.
  const account = issueVirtualAccount(USDC, 3001n);
  const payout = await client.payoutOf(USDC, reader, 3001n);
  assert.equal(payout, reader);
  const instruction = await client.verifiedDepositInstruction(account, 50_000_000n, reader);
  assert.equal(instruction.payout, reader);
  assert.equal(instruction.account.wAddress, account.wAddress);
});

test("pay is refused before any transfer until payout is registered", async () => {
  const client = new MuxPortClient();
  // Funded testnet reader as payer identity: pay must read payout_of
  // first and reject for an unregistered customer before building,
  // signing, or sending the SAC transfer, so no tx can exist.
  const payer = Keypair.fromPublicKey(
    "GAECFNM7FN7MA24HWOKXF2ZO45XSZNJAX7T3FJ6V37HNBIBSZDMYAYZJ",
  );
  const unregistered = issueVirtualAccount(USDC, 987654321n);
  await assert.rejects(
    client.pay(payer, unregistered, 50_000_000n),
    /payout not registered for customer 987654321/,
  );
});

test("client.pay completes a real small testnet payment", async () => {
  const client = new MuxPortClient();
  const payer = Keypair.random();
  const funded = await fetch(
    `https://friendbot.stellar.org/?addr=${payer.publicKey()}`,
  );
  assert.ok(funded.ok);
  // Customer 2001 payout is registered on the live XLM vault, so
  // the gated pay path sends a real 0.01 XLM SAC transfer to the
  // W address and confirms it on chain.
  const account = issueVirtualAccount(XLM, 2001n);
  const result = await client.pay(payer, account, 100_000n);
  assert.match(result.hash, /^[0-9a-f]{64}$/);
  assert.ok(result.ledger > 0);
});


test("checkpoint refresh ranges are bounded per transaction", () => {
  assert.equal(MAX_REFRESH_CHECKPOINTS_PER_TX, 64);
  assert.deepEqual(checkpointRefreshRanges(0), []);
  assert.deepEqual(checkpointRefreshRanges(300), [
    { startIndex: 0, count: 64 },
    { startIndex: 64, count: 64 },
    { startIndex: 128, count: 64 },
    { startIndex: 192, count: 64 },
    { startIndex: 256, count: 44 },
  ]);
  assert.throws(() => checkpointRefreshRanges(300, 65), /between 1 and 64/);
});

test("keeper reads checkpoint count and refreshes bounded range on chain", async () => {
  const client = new MuxPortClient();
  const reader = "GAECFNM7FN7MA24HWOKXF2ZO45XSZNJAX7T3FJ6V37HNBIBSZDMYAYZJ";
  const count = await client.paidCheckpointCount(XLM, reader, 2002n);
  assert.ok(count >= 3);
  const keeper = Keypair.random();
  const funded = await fetch(
    `https://friendbot.stellar.org/?addr=${keeper.publicKey()}`,
  );
  assert.ok(funded.ok);
  const result = await client.refreshAllCheckpoints(XLM, keeper, 2002n);
  assert.equal(result.totalCheckpoints, count);
  assert.equal(result.refreshed, count);
  assert.ok(result.transactions.length >= 1);
  for (const tx of result.transactions) {
    assert.ok(tx.count <= MAX_REFRESH_CHECKPOINTS_PER_TX);
    assert.match(tx.hash, /^[0-9a-f]{64}$/);
  }
});

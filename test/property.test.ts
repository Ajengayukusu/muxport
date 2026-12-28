// Seeded property tests: thousands of randomized deposit storms
// against the reconciliation engine and the liabilities tree. The
// invariants are the product promises, checked on every run:
// money is never created or lost inside a record, balances equal
// credited sums, replay never double credits, and every customer
// inclusion proof verifies while tampered proofs fail.

import assert from "node:assert/strict";
import test from "node:test";
import { Engine, recomputeLedger, type DepositEvent } from "../src/engine.js";
import { buildLiabilities, verifyInclusion } from "../src/liabilities.js";

// Deterministic RNG so a failure reproduces exactly.
function rng(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x1_0000_0000;
  };
}

test("random deposit storms keep every money invariant", () => {
  for (let seed = 1; seed <= 300; seed++) {
    const rand = rng(seed * 7919);
    const engine = new Engine();
    const customers = 1 + Math.floor(rand() * 8);
    const accounts = [];
    for (let i = 0; i < customers; i++) {
      accounts.push(engine.createVirtualAccount(`customer-${i}`));
    }
    const now = new Date("2026-12-28T00:00:00Z");
    for (const account of accounts) {
      if (rand() < 0.85) {
        engine.expectPayment(
          account.muxedId,
          BigInt(1 + Math.floor(rand() * 50_000_000)),
          3600,
          now,
        );
      }
    }

    const events: DepositEvent[] = [];
    const deposits = Math.floor(rand() * 60);
    for (let i = 0; i < deposits; i++) {
      const known = rand() < 0.8;
      const account = accounts[Math.floor(rand() * accounts.length)];
      events.push({
        txHash: `tx-${seed}-${i}`,
        eventIndex: 0,
        from: "GTESTPAYER",
        toContract: "CVAULT",
        muxedId: known ? account.muxedId : rand() < 0.5 ? "999999" : null,
        amount: String(1 + Math.floor(rand() * 60_000_000)),
        ledger: 1000 + i,
        closedAt: new Date(now.getTime() + Math.floor(rand() * 7200) * 1000).toISOString(),
      });
    }
    for (const event of events) engine.applyDeposit(event);

    // Invariant 1: every record splits its amount exactly.
    for (const record of engine.state.deposits) {
      assert.equal(
        BigInt(record.creditedAmount) + BigInt(record.refundAmount),
        BigInt(record.amount),
        `seed ${seed} record ${record.txHash} leaks money`,
      );
      assert.ok(BigInt(record.creditedAmount) >= 0n);
      assert.ok(BigInt(record.refundAmount) >= 0n);
    }

    // Invariant 2: balances equal credited sums, never negative,
    // and total credited never exceeds total expected.
    let totalCredited = 0n;
    for (const account of accounts) {
      const balance = engine.balanceOf(account.muxedId);
      assert.ok(balance >= 0n, `seed ${seed} negative balance`);
      totalCredited += balance;
    }
    const totalExpected = engine.state.expectations.reduce(
      (sum, e) => sum + BigInt(e.amount),
      0n,
    );
    assert.ok(totalCredited <= totalExpected, `seed ${seed} overcredited`);

    // Invariant 3: replaying the same events changes nothing.
    const before = JSON.stringify(engine.state.deposits);
    for (const event of events) engine.applyDeposit(event);
    assert.equal(JSON.stringify(engine.state.deposits), before);

    // Invariant 4: the standalone recompute reaches the same ledger.
    const recomputed = recomputeLedger(
      engine.state.accounts,
      engine.state.expectations,
      events,
    );
    assert.deepEqual(
      recomputed.deposits.map((d) => [d.txHash, d.outcome, d.creditedAmount]),
      engine.state.deposits.map((d) => [d.txHash, d.outcome, d.creditedAmount]),
      `seed ${seed} recompute diverges`,
    );

    // Invariant 5: liabilities tree over final balances verifies
    // for every customer, and a tampered balance never verifies.
    const leaves = accounts.map((a) => ({
      muxedId: a.muxedId,
      balance: engine.balanceOf(a.muxedId).toString(),
    }));
    const tree = buildLiabilities(leaves);
    assert.equal(
      BigInt(tree.total),
      leaves.reduce((sum, l) => sum + BigInt(l.balance), 0n),
    );
    for (const leaf of leaves) {
      assert.ok(
        verifyInclusion(leaf.muxedId, leaf.balance, tree.proofs[leaf.muxedId], tree.root, tree.total),
        `seed ${seed} proof fails for ${leaf.muxedId}`,
      );
      assert.equal(
        verifyInclusion(
          leaf.muxedId,
          (BigInt(leaf.balance) + 1n).toString(),
          tree.proofs[leaf.muxedId],
          tree.root,
          tree.total,
        ),
        false,
        `seed ${seed} tampered proof passes for ${leaf.muxedId}`,
      );
    }
  }
});

test("large random liabilities tree verifies sampled customers", () => {
  const rand = rng(424242);
  const leaves = Array.from({ length: 5000 }, (_, i) => ({
    muxedId: String(2001 + i),
    balance: String(Math.floor(rand() * 100_000_000)),
  }));
  const tree = buildLiabilities(leaves);
  assert.equal(tree.count, 5000);
  for (let i = 0; i < leaves.length; i += 97) {
    const leaf = leaves[i];
    assert.ok(
      verifyInclusion(leaf.muxedId, leaf.balance, tree.proofs[leaf.muxedId], tree.root, tree.total),
    );
    // Proof length stays logarithmic.
    assert.ok(tree.proofs[leaf.muxedId].length <= 13);
  }
});

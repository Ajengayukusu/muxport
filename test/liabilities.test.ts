import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildLiabilities,
  verifyInclusion,
  isSolvent,
} from "../src/liabilities.js";

const leaves = [
  { muxedId: "2001", balance: "20000000" },
  { muxedId: "2002", balance: "20000000" },
  { muxedId: "2003", balance: "0" },
  { muxedId: "2004", balance: "55000000" },
  { muxedId: "2005", balance: "1234567" },
];

test("every customer verifies their own balance against the root", () => {
  const tree = buildLiabilities(leaves);
  assert.equal(tree.count, 5);
  assert.equal(tree.total, "96234567");
  for (const leaf of leaves) {
    assert.equal(
      verifyInclusion(leaf.muxedId, leaf.balance, tree.proofs[leaf.muxedId], tree.root, tree.total),
      true,
      `account ${leaf.muxedId}`,
    );
  }
});

test("tampered balance fails verification", () => {
  const tree = buildLiabilities(leaves);
  assert.equal(
    verifyInclusion("2001", "19999999", tree.proofs["2001"], tree.root, tree.total),
    false,
  );
  assert.equal(
    verifyInclusion("2001", "21000000", tree.proofs["2001"], tree.root, tree.total),
    false,
  );
});

test("tampered root fails verification", () => {
  const tree = buildLiabilities(leaves);
  const fakeRoot = "0".repeat(64);
  assert.equal(
    verifyInclusion("2002", "20000000", tree.proofs["2002"], fakeRoot, tree.total),
    false,
  );
});

test("inflated or deflated total fails verification", () => {
  const tree = buildLiabilities(leaves);
  assert.equal(
    verifyInclusion("2004", "55000000", tree.proofs["2004"], tree.root, "999999999"),
    false,
  );
  assert.equal(
    verifyInclusion("2004", "55000000", tree.proofs["2004"], tree.root, "1"),
    false,
  );
});

test("operator hiding a customer is caught by that customer", () => {
  const honest = buildLiabilities(leaves);
  // Operator publishes a tree that omits account 2004 and pockets
  // the difference. The published root changes, and the victim
  // proof from the honest tree no longer verifies. The victim
  // also has no proof at all in the cheating tree.
  const cheating = buildLiabilities(leaves.filter((l) => l.muxedId !== "2004"));
  assert.notEqual(cheating.root, honest.root);
  assert.equal(cheating.proofs["2004"], undefined);
  assert.equal(
    verifyInclusion("2004", "55000000", honest.proofs["2004"], cheating.root, cheating.total),
    false,
  );
});

test("operator shrinking a balance is caught", () => {
  const honest = buildLiabilities(leaves);
  const shrunk = buildLiabilities(
    leaves.map((l) => (l.muxedId === "2005" ? { ...l, balance: "1" } : l)),
  );
  assert.notEqual(shrunk.root, honest.root);
  assert.equal(
    verifyInclusion("2005", "1234567", honest.proofs["2005"], shrunk.root, shrunk.total),
    false,
  );
});

test("single account and empty tree still bind the total", () => {
  const single = buildLiabilities([{ muxedId: "2001", balance: "42" }]);
  assert.equal(single.total, "42");
  assert.equal(
    verifyInclusion("2001", "42", single.proofs["2001"], single.root, single.total),
    true,
  );
  assert.equal(
    verifyInclusion("2001", "42", single.proofs["2001"], single.root, "43"),
    false,
  );
  const empty = buildLiabilities([]);
  assert.equal(empty.total, "0");
  assert.equal(empty.count, 0);
});

test("duplicate IDs and negative balances are rejected", () => {
  assert.throws(() =>
    buildLiabilities([
      { muxedId: "2001", balance: "1" },
      { muxedId: "2001", balance: "2" },
    ]),
  );
  assert.throws(() => buildLiabilities([{ muxedId: "2001", balance: "-5" }]));
});

test("solvency check against the pooled vault balance", () => {
  assert.equal(isSolvent("100", 100n), true);
  assert.equal(isSolvent("101", 100n), false);
  assert.equal(isSolvent("-1", 100n), false);
});

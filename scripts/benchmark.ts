// Real local benchmarks for the reconciliation engine, the
// liabilities tree, and W address encoding. Run: npm run bench
// Numbers are this machine, this run. Nothing here touches chain.

import { Engine, type DepositEvent } from "../src/engine.js";
import { buildLiabilities, verifyInclusion } from "../src/liabilities.js";
import { muxedContractAddress } from "../src/stellar.js";
import { XLM_ASSET } from "../src/assets.js";

function time(label: string, fn: () => void): number {
  const start = performance.now();
  fn();
  const ms = performance.now() - start;
  console.log(`${label}: ${ms.toFixed(1)} ms`);
  return ms;
}

// Reconcile 50,000 deposits across 10,000 virtual accounts.
const engine = new Engine();
const accounts = Array.from({ length: 10_000 }, (_, i) =>
  engine.createVirtualAccount(`customer-${i}`),
);
const now = new Date();
for (const account of accounts) {
  engine.expectPayment(account.muxedId, 20_000_000n, 86_400, now);
}
const events: DepositEvent[] = Array.from({ length: 50_000 }, (_, i) => ({
  txHash: `bench-${i}`,
  eventIndex: 0,
  from: "GBENCH",
  toContract: XLM_ASSET.vaultId,
  muxedId: accounts[i % accounts.length].muxedId,
  amount: i % 5 === 0 ? "20000000" : "5000000",
  ledger: 1000 + i,
  closedAt: now.toISOString(),
}));
const reconcileMs = time("reconcile 50,000 deposits / 10,000 accounts", () => {
  for (const event of events) engine.applyDeposit(event);
});
console.log(
  `  ${(50_000 / (reconcileMs / 1000)).toFixed(0)} deposits per second, outcomes credited=${engine.state.deposits.filter((d) => d.outcome === "credited").length} partial=${engine.state.deposits.filter((d) => d.outcome === "partial").length} duplicate=${engine.state.deposits.filter((d) => d.outcome === "duplicate").length} overpaid=${engine.state.deposits.filter((d) => d.outcome === "overpaid").length}`,
);

// Liabilities tree for 100,000 customers, plus one proof verify.
const leaves = Array.from({ length: 100_000 }, (_, i) => ({
  muxedId: String(2001 + i),
  balance: String((i * 37) % 100_000_000),
}));
let tree = buildLiabilities(leaves.slice(0, 10));
const treeMs = time("build liabilities tree, 100,000 customers", () => {
  tree = buildLiabilities(leaves);
});
const proof = tree.proofs["52001"];
console.log(
  `  root ${tree.root.slice(0, 16)}... total ${tree.total} stroops, proof steps for one customer: ${proof.length}`,
);
time("verify one inclusion proof, 100,000-customer tree", () => {
  for (let i = 0; i < 1000; i++) {
    if (!verifyInclusion("52001", leaves[50_000].balance, proof, tree.root, tree.total)) {
      throw new Error("proof failed");
    }
  }
});
console.log("  (1,000 verifications in the time above)");

// W address encoding throughput.
time("encode 100,000 W muxed contract addresses", () => {
  for (let i = 0; i < 100_000; i++) {
    muxedContractAddress(XLM_ASSET.vaultId, BigInt(2001 + i));
  }
});

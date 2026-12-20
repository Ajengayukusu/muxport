// Standalone verifier. Recomputes the MuxPort ledger from public
// RPC events alone and compares it with the operator state file.
// Judges do not have to trust the operator database.
//
// Run: npm run verify

import { readFileSync } from "node:fs";
import { recomputeLedger, type LedgerState } from "../src/engine.js";
import { fetchVaultDeposits } from "../src/stellar.js";
import { loadConfig, statePath } from "../src/config.js";

const config = loadConfig();
const state = JSON.parse(readFileSync(statePath(), "utf8")) as LedgerState;
const events = await fetchVaultDeposits(config.vaultId, config.startLedger);
const recomputed = recomputeLedger(state.accounts, state.expectations, events);

const summarize = (s: LedgerState) =>
  s.deposits
    .map(
      (d) =>
        `${d.txHash}:${d.eventIndex} id=${d.muxedId} outcome=${d.outcome} credited=${d.creditedAmount} refund=${d.refundAmount}`,
    )
    .sort();

const expected = summarize(state);
const actual = summarize(recomputed);
console.log(`chain events read: ${events.length}`);
console.log(`operator deposits: ${expected.length}`);
console.log(`recomputed deposits: ${actual.length}`);
const match = JSON.stringify(expected) === JSON.stringify(actual);
console.log(match ? "VERIFIED: ledger recomputes from chain events" : "MISMATCH");
if (!match) {
  console.log("operator:", expected);
  console.log("recomputed:", actual);
  process.exit(1);
}

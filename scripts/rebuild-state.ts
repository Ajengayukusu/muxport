// Rebuild operator state after a restart without the volume.
//
// Accounts and expectations are off-chain records, so they must
// come from the state backup. Deposits, outcomes, and balances are
// then recomputed from public RPC transfer events alone, the same
// way scripts/verify.ts checks them. Receipts are reissued under
// the same deterministic IDs.
//
// Usage: MUXPORT_STATE_BACKUP=/path/state.json npm run rebuild-state

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { recomputeLedger, type LedgerState } from "../src/engine.js";
import { fetchVaultDeposits } from "../src/stellar.js";
import { loadConfig, statePath } from "../src/config.js";
import { issueReceipt } from "../src/receipts.js";
import { receiptPrivateKeyPem } from "../src/config.js";

const backupPath = process.env.MUXPORT_STATE_BACKUP;
if (!backupPath || !existsSync(backupPath)) {
  console.error("Set MUXPORT_STATE_BACKUP to the backed up state.json path.");
  process.exit(1);
}

const config = loadConfig();
const backup = JSON.parse(readFileSync(backupPath, "utf8")) as LedgerState;
const events = await fetchVaultDeposits(config.vaultId, config.startLedger);
const rebuilt = recomputeLedger(backup.accounts, backup.expectations, events);
rebuilt.nextMuxedId = backup.nextMuxedId;
rebuilt.liabilities = backup.liabilities;

// Preserve refund execution records from the backup, since refund
// transactions are withdraw events, not deposit events.
for (const record of rebuilt.deposits) {
  const prior = backup.deposits.find(
    (d) => d.txHash === record.txHash && d.eventIndex === record.eventIndex,
  );
  if (prior && prior.refundStatus === "refunded") {
    record.refundStatus = "refunded";
    record.refundTxHash = prior.refundTxHash;
  }
}

const key = receiptPrivateKeyPem();
rebuilt.receipts = rebuilt.deposits
  .filter((d) => BigInt(d.creditedAmount) > 0n)
  .map((d) =>
    issueReceipt(
      {
        receiptId: `rcpt-${d.txHash.slice(0, 12)}-${d.eventIndex}`,
        muxedId: d.muxedId ?? "",
        customer:
          rebuilt.accounts.find((a) => a.muxedId === d.muxedId)?.customer ??
          "unknown",
        amount: d.creditedAmount,
        txHash: d.txHash,
        ledger: d.ledger,
        issuedAt: new Date().toISOString(),
      },
      key,
    ),
  );

const path = statePath();
mkdirSync(dirname(path), { recursive: true });
writeFileSync(path, JSON.stringify(rebuilt, null, 2));
console.log(
  `Rebuilt ${rebuilt.deposits.length} deposits from ${events.length} chain events into ${path}`,
);

// TTL keeper CLI. Default is a dry-run plan. With --run it creates
// a fresh unrelated testnet account, funds it with Friendbot, and
// permissionlessly refreshes customer 2002 checkpoints on the live
// vault, proving anyone can keep exit state alive. State persists
// to data/keeper-state.json so interruption resumes safely.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { Keypair } from "@stellar/stellar-sdk";
import { emptyKeeperState, monitorExpiry, planCheckpointRefresh, runKeeper, type KeeperState } from "../src/keeper.js";
import { fundWithFriendbot, latestLedger } from "../src/stellar.js";
// @ts-expect-error SDK source is TypeScript without a build step here
import { MuxPortClient, XLM } from "../packages/sdk/src/index.ts";

const VAULT = "CCJI6PQU56KL2AULIVB22QD2IYWDBRZ3XLBM6HR5SMPIAZXUZDFTK2QW";
const statePath = new URL("../data/keeper-state.json", import.meta.url);
const state: KeeperState = existsSync(statePath) ? JSON.parse(readFileSync(statePath, "utf8")) : emptyKeeperState();
const ledger = await latestLedger();
console.log("current ledger", ledger);
console.log("plan for 300 checkpoints:", planCheckpointRefresh("2002", 300).length, "bounded batches");
console.log("expiry alerts (sample entries):", monitorExpiry([
  { kind: "epoch", epoch: 5, liveUntilLedger: ledger + 5_000 },
], ledger));

if (process.argv.includes("--run")) {
  const keeper = Keypair.random();
  await fundWithFriendbot(keeper.publicKey());
  const client = new MuxPortClient();
  const count = await client.paidCheckpointCount(XLM, keeper.publicKey(), 2002n);
  const { txHashes } = await runKeeper(
    [{ customerId: "2002", checkpointCount: Number(count) }],
    async (batch) => (await client.refreshCheckpoints(XLM, keeper, 2002n, batch.start, batch.count)).hash,
    state, ledger,
  );
  writeFileSync(statePath, JSON.stringify(state, null, 2));
  console.log("keeper account", keeper.publicKey());
  console.log("refresh txs", txHashes);
  writeFileSync(new URL("../docs/keeper-proof.json", import.meta.url), JSON.stringify({
    vault: VAULT, keeperAccount: keeper.publicKey(), customerId: "2002",
    checkpointCount: Number(count), refreshTxs: txHashes, atLedger: ledger,
    checkedAt: new Date().toISOString(),
  }, null, 2));
} else {
  console.log("dry run only; pass --run for a real permissionless refresh");
}

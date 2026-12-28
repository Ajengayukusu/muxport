// Verify the three epoch-1 customer credits against the real SAC
// transfer events of their transactions on testnet RPC, then
// validate the 7 XLM liabilities tree against verified
// entitlement. Writes docs/attribution-proof.json. Read-only.
import { writeFileSync } from "node:fs";
import { rpc, scValToNative } from "@stellar/stellar-sdk";
import { AttributionRegistry } from "../src/attribution.js";
import type { DepositEvent } from "../src/engine.js";
import { rpcServer } from "../src/stellar.js";

const VAULT = "CCJI6PQU56KL2AULIVB22QD2IYWDBRZ3XLBM6HR5SMPIAZXUZDFTK2QW";
const claims = [
  { muxedId: "2001", amount: "20000000", txHash: "b7508f1d343f4dcb3d103e76de6d3985e4345e06ae0b8aa95aebfefd2d860784" },
  { muxedId: "2002", amount: "30000000", txHash: "87e3d47d075f9aa52694aa073e58f74814b9665171ef77b830841c028bbdf585" },
  { muxedId: "2003", amount: "20000000", txHash: "7b12000c2ac700e6c2d1e65f241ef14ec77275048fa40a0907d616f74ecfabee" },
];

const server = rpcServer();
const events: DepositEvent[] = [];
for (const claim of claims) {
  const tx = await server.getTransaction(claim.txHash);
  if (tx.status !== rpc.Api.GetTransactionStatus.SUCCESS) continue;
  const contractEvents = (tx.events?.contractEventsXdr ?? []).flat() as unknown as Array<{ body: { v0: { topics: never[]; data: never } } }>;
  contractEvents.forEach((ev, index) => {
    try {
      const topics = ev.body.v0.topics.map((t) => scValToNative(t));
      if (topics[0] !== "transfer") return;
      const data = scValToNative(ev.body.v0.data) as { amount: bigint; to_muxed_id?: bigint };
      events.push({
        txHash: claim.txHash, eventIndex: index, from: String(topics[1]),
        toContract: String(topics[2]), muxedId: data.to_muxed_id == null ? null : String(data.to_muxed_id),
        asset: "XLM", amount: String(data.amount), ledger: tx.ledger,
        closedAt: new Date(Number(tx.createdAt) * 1000 || Date.parse(String(tx.createdAt))).toISOString(),
      });
    } catch { /* not a transfer event */ }
  });
}

const registry = new AttributionRegistry();
const results = [];
for (const claim of claims) {
  const event = events.find((e) => e.txHash === claim.txHash && e.muxedId === claim.muxedId);
  if (!event) { results.push({ ...claim, status: "event-not-found" }); continue; }
  const verified = registry.verifyInitialCredit(
    { muxedId: claim.muxedId, asset: "XLM", sender: event.from, destinationVault: VAULT, amount: claim.amount, txHash: claim.txHash, eventIndex: event.eventIndex },
    events,
  );
  results.push({ ...claim, status: "verified", sender: verified.sender, ledger: verified.ledger });
}
let tree: { root: string; total: string } | null = null;
if (results.every((r) => r.status === "verified")) {
  tree = registry.validateLiabilities(claims.map((c) => ({ muxedId: c.muxedId, balance: c.amount })));
}
const out = { vault: VAULT, checkedAt: new Date().toISOString(), results, liabilitiesTree: tree };
writeFileSync(new URL("../docs/attribution-proof.json", import.meta.url), JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));

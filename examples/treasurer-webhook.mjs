// Treasurer webhook receiver, end to end.
//
// Scenario: a community treasurer collects monthly dues. Their
// deposit watcher (or the MuxPort operator sync) posts each SAC
// transfer event to this receiver as JSON. The receiver
// reconciles fail closed against the member expectation: exact
// credits once, duplicate and wrong amounts queue for refund,
// unknown IDs are never guessed. Member state is readable over
// HTTP so the treasurer dashboard can show who paid.
//
// Run:
//   node examples/treasurer-webhook.mjs            # serve on :8787
//   node examples/treasurer-webhook.mjs --selftest # prove it, then exit
//
// Webhook payload, one deposit event:
//   { "muxedId": "3001", "amount": "50000000",
//     "txHash": "abc...", "from": "G..." }
// Amounts are stroops as decimal strings. In production, verify
// the event against the RPC before crediting; this example keeps
// the reconciliation rules in one readable place.

import { createServer } from "node:http";

const DUES = 50_000_000n; // 5 USDC in stroops

const members = new Map([
  ["3001", { name: "Member A", expected: DUES, credited: 0n, paid: false }],
  ["3002", { name: "Member B", expected: DUES, credited: 0n, paid: false }],
]);
const refundQueue = [];
const seenTx = new Set();

function reconcile(event) {
  const member = members.get(String(event.muxedId));
  const amount = BigInt(event.amount);
  if (seenTx.has(event.txHash)) {
    return { outcome: "duplicate_event", credited: "0" };
  }
  seenTx.add(event.txHash);
  if (!member) {
    refundQueue.push({ ...event, reason: "unknown_id" });
    return { outcome: "unmatched", credited: "0", refundQueued: amount.toString() };
  }
  if (member.paid) {
    refundQueue.push({ ...event, reason: "duplicate" });
    return { outcome: "duplicate", credited: "0", refundQueued: amount.toString() };
  }
  if (amount !== member.expected) {
    refundQueue.push({ ...event, reason: "wrong_amount" });
    return { outcome: "wrong_amount", credited: "0", refundQueued: amount.toString() };
  }
  member.paid = true;
  member.credited += amount;
  return { outcome: "credited", credited: amount.toString(), member: member.name };
}

const server = createServer((req, res) => {
  const send = (code, body) => {
    res.writeHead(code, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  };
  if (req.method === "POST" && req.url === "/webhook/deposit") {
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => {
      try {
        send(200, reconcile(JSON.parse(raw)));
      } catch (error) {
        send(400, { error: String(error.message ?? error) });
      }
    });
    return;
  }
  if (req.method === "GET" && req.url === "/members") {
    send(200, {
      members: [...members.entries()].map(([muxedId, m]) => ({
        muxedId,
        name: m.name,
        expected: m.expected.toString(),
        credited: m.credited.toString(),
        paid: m.paid,
      })),
      refundQueue,
    });
    return;
  }
  send(404, { error: "not found" });
});

if (process.argv.includes("--selftest")) {
  await new Promise((resolve) => server.listen(0, resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = async (event) =>
    (await fetch(`${base}/webhook/deposit`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(event),
    })).json();
  const exact = await post({ muxedId: "3001", amount: "50000000", txHash: "tx-exact", from: "GEXAMPLE" });
  const duplicate = await post({ muxedId: "3001", amount: "50000000", txHash: "tx-duplicate", from: "GEXAMPLE" });
  const unknown = await post({ muxedId: "999999", amount: "10000000", txHash: "tx-unknown", from: "GEXAMPLE" });
  const state = await (await fetch(`${base}/members`)).json();
  console.log("exact", exact.outcome, "duplicate", duplicate.outcome, "unknown", unknown.outcome);
  console.log("members", JSON.stringify(state.members), "refunds queued", state.refundQueue.length);
  server.close();
  const ok =
    exact.outcome === "credited" &&
    duplicate.outcome === "duplicate" &&
    unknown.outcome === "unmatched" &&
    state.refundQueue.length === 2;
  if (!ok) process.exit(1);
  console.log("treasurer webhook selftest passed");
} else {
  server.listen(8787, () => {
    console.log("treasurer webhook receiver on http://127.0.0.1:8787");
    console.log("POST /webhook/deposit  GET /members");
  });
}

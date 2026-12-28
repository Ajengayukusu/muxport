// Community treasurer integration, copy this shape.
//
// Scenario: a community collects monthly dues in USDC on Stellar
// testnet. Every member gets one MuxPort virtual account on the
// pooled vault, one deposit link, and no memo to forget. The
// treasurer reconciles deposits fail closed and checks the
// published liabilities epoch before reporting the pool solvent.
//
// Run from the repo root after building the SDK:
//   npm --prefix packages/sdk run build
//   node examples/treasurer.mjs
// Read-only against testnet. No keys, no funds moved.

import { MuxPortClient, USDC, reconcile } from "../packages/sdk/dist/index.js";

const client = new MuxPortClient();
const DUES = 50_000_000n; // 5 USDC in stroops

// 1. Issue one virtual account per member. The muxed ID is the
//    member number the treasurer already keeps in their roster.
const members = [
  { name: "Member A", muxedId: 3001n },
  { name: "Member B", muxedId: 3002n },
];
for (const member of members) {
  member.account = client.issue(USDC, member.muxedId);
  member.expectation = client.expect(member.account, DUES);
  member.depositLink =
    `https://ajengayukusu.github.io/muxport/deposit.html` +
    `?asset=USDC&id=${member.muxedId}&amount=5&label=${encodeURIComponent("Monthly dues")}`;
  console.log(member.name, "deposit address", member.account.wAddress);
  console.log(member.name, "deposit link   ", member.depositLink);
}

// 2. Reconcile what the chain actually delivered. Exact credits,
//    anything else fails closed with a named outcome. These two
//    events mirror the real testnet proof transactions in the
//    README: 5 USDC exact to 3001, then the same payment again.
const chainEvents = [
  { muxedId: 3001n, amount: 50_000_000n, closedAt: new Date() },
  { muxedId: 3001n, amount: 50_000_000n, closedAt: new Date() },
];
let alreadyCredited = false;
for (const event of chainEvents) {
  const result = reconcile(members[0].expectation, { ...event, alreadyCredited });
  console.log("deposit", event.amount.toString(), "outcome", result.outcome);
  if (result.outcome === "credited") alreadyCredited = true;
}

// 3. Before reporting the pool solvent, read the liabilities epoch
//    the operator published on chain and verify one member inside
//    it. The reader key only signs the simulation, it holds nothing.
const reader = "GAECFNM7FN7MA24HWOKXF2ZO45XSZNJAX7T3FJ6V37HNBIBSZDMYAYZJ";
const published = await client.liabilities(USDC, reader);
console.log("USDC liabilities epoch on chain", published);
console.log(
  "Member A verifies against the published root with client.verify,",
  "using the proof the operator hands them. See packages/sdk/README.md.",
);

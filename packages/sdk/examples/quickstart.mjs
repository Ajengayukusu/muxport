// Quickstart: issue a USDC virtual account, expect 5 USDC, reconcile
// a deposit fail closed, and verify the published USDC liabilities
// epoch on chain. Read-only against testnet, no keys needed.
import { MuxPortClient, USDC, XLM, reconcile } from "../dist/index.js";

const client = new MuxPortClient();
const account = client.issue(USDC, 3001n);
console.log("USDC virtual account", account.muxedId.toString(), account.wAddress);
console.log("XLM virtual account", client.issue(XLM, 2001n).wAddress);

const expectation = client.expect(account, 50_000_000n);
for (const amount of [50_000_000n, 60_000_000n]) {
  const result = reconcile(expectation, {
    muxedId: 3001n,
    amount,
    closedAt: new Date(),
  });
  console.log("deposit", amount.toString(), "outcome", result.outcome);
}

const reader = "GAECFNM7FN7MA24HWOKXF2ZO45XSZNJAX7T3FJ6V37HNBIBSZDMYAYZJ";
const published = await client.liabilities(USDC, reader);
console.log("USDC liabilities on chain", published);

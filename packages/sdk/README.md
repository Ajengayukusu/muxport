# @muxport/sdk

Client SDK for MuxPort virtual deposit accounts on Stellar testnet.
One Soroban vault, every customer gets their own deposit address: a
W muxed contract address (CAP-84) pairing the vault contract with a
64-bit customer ID. Exact payments credit, wrong, duplicate,
expired, and unknown-ID deposits fail closed. The operator publishes
a proof of liabilities on chain, and customers verify their balance
is inside the root.

Testnet only. Not audited. The vault is custodial by design, and
there is no pilot partner yet.

## Install from the repo

The package is not on npm yet. Install it from a clone:

```bash
git clone https://github.com/Ajengayukusu/muxport
cd muxport/packages/sdk
npm install
npm run build
npm pack
```

Then in your project:

```bash
npm install /path/to/muxport/packages/sdk/muxport-sdk-0.1.0.tgz
```

## Quickstart

```js
import { MuxPortClient, USDC, reconcile } from "@muxport/sdk";

const client = new MuxPortClient();
const account = client.issue(USDC, 3001n);
console.log(account.wAddress);

const expectation = client.expect(account, 50_000_000n); // 5 USDC
const result = reconcile(expectation, {
  muxedId: 3001n,
  amount: 50_000_000n,
  closedAt: new Date(),
});
console.log(result.outcome); // credited

const published = await client.liabilities(USDC, "<any funded testnet G address>");
console.log(published); // root, total, count, epoch, held snapshot read from chain
```

Run the bundled example and tests:

```bash
npm run example
npm test
```

## API

- `issueVirtualAccount(asset, muxedId)` and `client.issue(...)`:
  build a virtual account and its W deposit address.
- `expectPayment(account, amount, ttlSeconds)` and
  `client.expect(...)`: register an exact-payment expectation.
- `reconcile(expectation, deposit)`: pure fail-closed outcome,
  credited, overpaid, duplicate, expired, or unmatched.
- `client.pay(payerKeypair, account, amount)`: real testnet SAC
  transfer to the W address.
- `client.liabilities(asset, readerPublicKey)`: read the published
  proof of liabilities snapshot from the vault contract.
- `client.verifyLiabilities(asset, readerPublicKey, muxedId,
  balance, proof)`: verify a customer balance against the on-chain
  root.
- Assets: `XLM` and `USDC` (Circle testnet USDC), each with its own
  vault contract.

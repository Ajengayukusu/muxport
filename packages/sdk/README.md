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

Mandatory order: register the customer payout address on chain
(register_payout, signed by admin and payout), verify payout_of
returns it, only then issue the deposit instruction and pay. The
SDK refuses both the instruction and the payment without a
registered payout, before any transfer is built or sent.

```js
import { MuxPortClient, USDC, reconcile } from "@muxport/sdk";

const client = new MuxPortClient();
const reader = "<any funded testnet G address>";
// 1. Operator registers payout on chain first (register_payout).
// 2. Verify it, then issue the verified deposit instruction:
const account = client.issue(USDC, 3001n);
const instruction = await client.verifiedDepositInstruction(account, 50_000_000n, reader);
console.log(instruction.account.wAddress, instruction.payout);

const expectation = client.expect(account, 50_000_000n); // 5 USDC
const result = reconcile(expectation, {
  muxedId: 3001n,
  amount: 50_000_000n,
  closedAt: new Date(),
});
console.log(result.outcome); // credited

const published = await client.liabilities(USDC, reader);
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
- `client.payoutOf(asset, readerPublicKey, muxedId)`: read the
  registered payout address from chain, or null.
- `client.verifiedDepositInstruction(account, amount,
  readerPublicKey)`: issue a deposit instruction only after
  payout_of is verified on chain, refuses otherwise.
- `client.pay(payerKeypair, account, amount)`: real testnet SAC
  transfer to the W address, gated the same way. It reads
  payout_of first and refuses before building or sending any
  transfer when no payout is registered.
- `client.paidCheckpointCount(asset, readerPublicKey, muxedId)`:
  read how many payout checkpoint entries a customer has.
- `client.refreshCheckpoints(asset, signer, muxedId, startIndex,
  count)`: permissionless grouped TTL refresh for one bounded
  range, at most 64 checkpoints per transaction.
- `client.refreshAllCheckpoints(asset, signer, muxedId)`: official
  keeper path. Reads the checkpoint count from chain, then
  refreshes every range in bounded transactions. Any funded
  signer may pay rent, no admin or customer authorization needed.
- `client.liabilities(asset, readerPublicKey)`: read the published
  proof of liabilities snapshot from the vault contract.
- `client.verifyLiabilities(asset, readerPublicKey, muxedId,
  balance, proof)`: verify a customer balance against the on-chain
  root.
- Assets: `XLM` and `USDC` (Circle testnet USDC), each with its own
  vault contract.

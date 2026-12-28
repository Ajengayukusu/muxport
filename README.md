# MuxPort

One Soroban vault. Every customer gets their own deposit address.

MuxPort gives every customer of a custodian, ramp, or community treasurer a
virtual deposit account on a single Stellar contract. The account is a muxed
contract address, the W address from CAP-84 in Protocol 30: the vault contract
ID plus a 64-bit customer ID. A customer pays their W address, the Stellar
Asset Contract transfer event carries the customer ID in `to_muxed_id`, and
MuxPort reconciles the deposit automatically.

Only an exact, on-time, first-time payment credits. Partial payments
accumulate. Overpaid, duplicate, expired, and unknown-ID deposits fail closed
into a refund queue instead of being silently mis-credited. Every credit
issues a signed receipt. An MCP server exposes the same flow to agents.

Two pooled assets run today, each on its own vault contract so pools,
liabilities roots, and solvency locks never mix units: native XLM and
Circle USDC on Stellar testnet. A client SDK in `packages/sdk` lets
other developers issue accounts, expect payments, reconcile deposits
fail closed, and verify liabilities from their own code.

The operator also publishes a proof of liabilities: a Merkle sum root of
every virtual balance, stored on the vault contract with the total owed
and the account count. The contract rejects a total above the pooled
balance, withdraw cannot push the pooled balance below the published
total, and the total itself cannot be lowered by publishing: it only
falls through settle, which pays a named recipient the same amount in
the same transaction. Each customer verifies their own balance is inside the on-chain
root. A cheating operator who omits a customer is caught by that
customer, because their inclusion proof stops verifying.

**Live demo: https://ajengayukusu.github.io/muxport/** No wallet and no server. Your browser creates a fresh testnet payer, Friendbot funds it, and every payment is a real Stellar testnet transaction to a W address on the vault below.

**Demo video, 1:23: https://youtu.be/0d_7II1go2U** MuxPort: One Soroban Vault, Every Customer Gets Their Own Deposit Address.

**Customer deposit page: https://ajengayukusu.github.io/muxport/deposit.html?asset=USDC&id=3001&amount=5&label=Monthly%20dues** The page a treasurer sends one customer: exact amount, their own W address with QR code, and live payment status read from chain events in the browser. The same page builds a fresh customer link for any asset, account ID, and amount.

## Judge quickstart, 60 seconds

1. Open the [live demo](https://ajengayukusu.github.io/muxport/). No wallet, no login.
2. Click **Create my testnet payer and account**, then **Register expectation**, then **Pay exact amount**. A real testnet payment credits your virtual account.
3. Click **Pay again after credit** and **Pay an unknown ID**. Both fail closed into the refund queue.
4. Click **Hide a customer balance**, **Inflate total owed above pooled**, and **Drain one stroop below liabilities**. The proof fails and the contract rejects both attacks.
5. Open the [customer deposit page](https://ajengayukusu.github.io/muxport/deposit.html?asset=USDC&id=3001&amount=5&label=Monthly%20dues) to see the customer side, then read [docs/SECURITY.md](docs/SECURITY.md) for what is prevented, detected, and not claimed.

![MuxPort manifest ledger](docs/cover.png)

## Ready now / Proof

| Claim | Proof |
| --- | --- |
| Vault contract deployed on Stellar testnet | Contract `CC6NOIDWVF7EZVG6U7C64YFN42OXEOW6KMFPXUEIJKQ5GQZNJQBIEZFP`, deploy tx [8ecf5174](https://stellar.expert/explorer/testnet/tx/8ecf51743ef5963fd96ce0c2469bf7bf070e297093aa00013434820f19d52021), initialize tx [ce606dec](https://stellar.expert/explorer/testnet/tx/ce606dec0e8fce411d046a8eb5163c5c3883df04342ddbf909f787302658cd5d) |
| SAC transfer to a W muxed contract address carries `to_muxed_id` in the event | Exact credit tx [eb3c8e4d](https://stellar.expert/explorer/testnet/tx/eb3c8e4dd7b3a6478125bee0449da0ec62eea7ebfce0d87601c91e62155d6f1f), 2 XLM to account 2001, outcome credited. Second customer tx [c8211a5a](https://stellar.expert/explorer/testnet/tx/c8211a5addb0c7a72adf8888e63980466f89b7c59041e953e5f148846d315c4b), 3 XLM to account 2002 |
| Duplicate payment fails closed and refunds | Duplicate tx [e42b5d8a](https://stellar.expert/explorer/testnet/tx/e42b5d8a20e860d9d02e986f44a9459ba3dfc62edc03e7f911a41d9cf08e5823), refund tx [b0f5d219](https://stellar.expert/explorer/testnet/tx/b0f5d219900fd0c288cbb69e2c4a8b5efef0c15dbfd7599dd42a857544fb79a6) |
| Unknown ID payment is never guessed | Tx [f9cd324d](https://stellar.expert/explorer/testnet/tx/f9cd324df09d4add6512bb0e9b17c83753dbc1c7e72b564323daef8d77aa578e), ID 999999, outcome unmatched, refund queued |
| Proof of liabilities published on chain | Epoch 1 tx [3ae038a9](https://stellar.expert/explorer/testnet/tx/3ae038a9538137b26f37734a76e5fd2af5ad16d7aeda079debc2379ee0535196), root `fde35846260d736dfb704c6b9c92586e1b665cb6ba3c764322b3d1f84d1bdf22`, total 5 XLM owed to 2 accounts, pooled 6 XLM. Settle epoch 2 tx [6af0a245](https://stellar.expert/explorer/testnet/tx/6af0a2456a13a40cdfebd4fdd1282db2bfd228e0499e3b70a312d12ac896bfa7), account 2001 settled in full, total fell 5 to 3 XLM atomically, pooled 3.5 XLM |
| Customer inclusion proof verifies against the on-chain root | `npm run proof` verifies both customers, included true, solvent true. The public demo button Verify operator epoch proof checks operator account 2002 against the liabilities epoch already published on chain. A visitor demo balance is not in that epoch and is not claimed as verified there |
| Operator attacks are rejected | Hide a balance: victim proof fails against the cheating root. Inflate total owed above the pooled balance: contract simulation rejects with error 7. Drain one stroop below the published total: contract solvency lock rejects with error 6. Lower the total without paying a customer: contract simulation rejects with error 8, verified on the live vault. All four are buttons in the Attack the operator panel on the public demo |
| Liabilities total only falls by paying | `settle` pays a named recipient and lowers the published total by the same amount atomically, Settled event on chain. Account 2001 settled in full in tx [6af0a245](https://stellar.expert/explorer/testnet/tx/6af0a2456a13a40cdfebd4fdd1282db2bfd228e0499e3b70a312d12ac896bfa7), total 5 to 3 XLM, pooled 3.5 XLM, account 2002 inclusion verified against the new root |
| Vault cannot be claimed at deploy | `initialize` requires the admin authorization, covered by a contract test that initializes without auth and fails. The hardened vaults above were deployed and initialized with that check live |
| Operator withdraw of surplus above liabilities | Tx [a170a379](https://stellar.expert/explorer/testnet/tx/a170a379a7efc91a1afcaf0743f4e7a35eca52f70616fb342602c955592193e6), 0.5 XLM, pooled balance stayed above the published total |
| Ledger recomputes from chain events alone | `npm run verify` reads SAC transfer events from the public RPC and compares the recomputed ledger with the operator state |
| Contract safety cases | 16 Rust tests in `contracts/vault/src/lib.rs`: double initialize, initialize without admin auth rejected, overdraw, zero and negative withdraw, paused withdraw, unauthorized withdraw, uninitialized calls, publish and read back liabilities, inflated liabilities rejected, publish cannot lower the total, settle pays and lowers the total atomically, settle above the total rejected, withdraw below liabilities rejected while surplus works, unauthorized publish rejected |
| Engine and liabilities safety cases | 28 TypeScript tests, including second-asset configuration, W address cases, and seeded property tests over 300 randomized deposit storms plus a 5,000-customer liabilities tree: exact, partial accumulation, overpaid excess, duplicate, expired, unknown ID, no ID, idempotent replay, refund marking, ledger recompute, receipt tamper cases, Merkle sum inclusion for every customer, tampered balance, tampered root, inflated and deflated total, hidden customer caught, shrunk balance caught, single and empty tree, duplicate IDs, solvency check |
| Agents can drive the same flow | MCP server in `src/mcp.ts` with create_virtual_account, expect_payment, check_deposit, get_balance, get_receipt, request_refund, publish_liabilities, verify_my_balance |
| Public demo runs real testnet payments in the browser | https://ajengayukusu.github.io/muxport/ creates a fresh payer, funds it with Friendbot, pays wrong, exact, duplicate, and unknown-ID amounts to W addresses, reads each SAC event back from the public RPC, and reconciles fail closed. Operator-only refund, publish, and withdraw are shown as real proof transactions, never fake buttons. Demo accounts are browser-issued, so operator sync queues those deposits for refund as unmatched, which is the fail-closed rule on real chain events |
| Second asset: Circle USDC on testnet | USDC vault `CANEAZT6RZ6SEF44RVUPY4C24G23AQMPLAZXBO574UTEIHBR4GZZD4GW`, issuer `GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5`, SAC `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`. Exact 5 USDC to account 3001 credited tx [48f327bb](https://stellar.expert/explorer/testnet/tx/48f327bb144df65f75e02ba8ed099731c940dc50c17fc91ca463ed29f9d68fad), duplicate fail closed tx [a712b7c1](https://stellar.expert/explorer/testnet/tx/a712b7c11ed119a2567739fa881c38be7f384a355353fc972df6675b1a75e4cf), USDC liabilities epoch 1 tx [d709207c](https://stellar.expert/explorer/testnet/tx/d709207c13a9e285a87b4eb5feda9fd5ca9b1f16a89c21963cf57c8212fe4578), 5 USDC owed to 2 accounts against 10 USDC pooled, inclusion verified. Full log in `docs/usdc-proof.json`, rerun with `npm run proof:usdc` |
| Client SDK for other developers | `packages/sdk` (`@muxport/sdk`): issue virtual account, expect payment, reconcile fail closed, pay, read and verify liabilities for XLM and USDC. Install from the repo tarball, see `packages/sdk/README.md`. Example and 5 SDK tests run green, and a clean consumer install from the packed tarball was verified |
| Operator attacks clickable on the public demo | Attack the operator panel on https://ajengayukusu.github.io/muxport/ : hide a customer is recomputed in the judge browser from the published epoch leaves and the victim proof fails, inflate total owed and drain below liabilities are simulated against the vault contract as the admin account with no secret and nothing sent, and the contract rejects both, error 7 and error 6 |
| Honest limitation | Testnet only. Not audited. No real funds. No pilot partner. The vault is custodial: the operator admin key can withdraw the surplus and can publish a root that omits a customer, but the omission is detectable by that customer and withdraw below the published total is blocked on chain. Sibling sums in an inclusion proof reveal aggregate subtree sums. Virtual balances are an off-chain ledger anchored to on-chain events, and the shipped verifier recomputes them from the event stream. |

| Customer deposit page with QR and live status | [deposit.html](https://ajengayukusu.github.io/muxport/deposit.html?asset=USDC&id=3001&amount=5&label=Monthly%20dues) derives the W address in the browser, shows exact amount and QR, watches public RPC events for that customer ID, and builds a fresh link per customer. Source `src/deposit.ts` |
| Scale evidence | [docs/BENCHMARKS.md](docs/BENCHMARKS.md), rerun with `npm run bench`: about 450,000 deposits reconciled per second across 10,000 accounts, 100,000-customer liabilities tree in about 0.9 s, 17-step inclusion proofs |
| Security model, stated plainly | [docs/SECURITY.md](docs/SECURITY.md): prevented, detected, bounded, and not prevented, threat by threat, plus what production still needs |
| Treasurer integration example | `node examples/treasurer.mjs` issues member accounts, prints deposit links, reconciles exact then duplicate fail closed, and reads the published USDC liabilities epoch from chain |

Full proof log: [docs/PROOF.md](docs/PROOF.md)

## Why a W address, not a memo

| Deposit attribution | Memo on a shared account | Muxed G account (CAP-27) | MuxPort W address (CAP-84) |
| --- | --- | --- | --- |
| Customer identity travels in | A memo the payer must remember to attach | The destination address | The destination address |
| Forgotten or wrong identifier | Deposit lands unattributed, manual rescue | Cannot happen, ID is in the address | Cannot happen, ID is in the address |
| Where funds pool | One classic account | One classic account | One Soroban vault contract |
| Contract can enforce solvency rules | No | No | Yes, withdraw below published liabilities is rejected on chain |
| Proof of liabilities anchored on chain | No | No | Yes, Merkle sum root, total, count, epoch, root history |
| Works for SAC token deposits to a contract | Memo only on classic payments | Classic account only | Yes, the SAC transfer event carries `to_muxed_id` |

Muxed G accounts solved the forgotten memo for classic accounts.
MuxPort takes the same idea into Soroban: the pooled funds sit in a
contract that can refuse to break its own published solvency, and
every customer can check their balance inside the published root.

## How to run

Prerequisites: Node 22 or newer, Rust with the `wasm32v1-none` target, and
Stellar CLI v30.

```bash
npm install
bash scripts/deploy.sh   # deploys your own testnet vault, writes .secrets/config.json
npm start                # demo at http://localhost:4173
```

The public demo at https://ajengayukusu.github.io/muxport/ needs no wallet
and no server. The visitor browser creates and funds its own testnet payer.
The local operator demo below uses a sponsored testnet payer held by the
server, so an operator can also publish liabilities, refund, and withdraw
against real testnet transactions.

Other commands:

```bash
npm test          # engine, receipt, liabilities, and asset tests
npm run test:sdk  # client SDK tests in packages/sdk
npm run proof:usdc # second-asset USDC proof cycle on testnet
npm run verify    # recompute the ledger from public RPC events
npm run proof     # run the full cycle again and print tx hashes as JSON
npm run mcp       # MCP server over stdio
npm run bench     # engine, liabilities tree, and W encoding benchmarks
node examples/treasurer.mjs  # treasurer integration, read-only testnet
npm run build     # production build into dist/
npm run rebuild-state  # rebuild deposits from chain events after volume loss
cd contracts/vault && cargo test   # contract tests
```

## How it works

1. The operator deploys one vault contract and initializes it with an admin
   and an asset. Two vaults run today, one for native XLM and one for Circle USDC on testnet, each through its Stellar Asset Contract, so pools and liabilities never mix units.
2. `createVirtualAccount` hands out the next muxed ID and returns the W
   address: vault contract ID plus customer ID, encoded per SEP-23.
3. `expectPayment` registers an exact amount and a deadline for that ID.
4. The customer pays the W address with an SAC `transfer`. The balance lands
   in the vault. The transfer event topic names the vault, and the event data
   carries `amount` and `to_muxed_id`.
5. The engine reads transfer events from the RPC, matches each deposit by
   muxed ID, and applies the fail-closed rules. Deposits are keyed by tx hash
   and event index, so re-syncing never double-credits.
6. Credits issue Ed25519-signed receipts bound to the tx hash, muxed ID, and
   amount. Refunds and payouts leave through the vault `withdraw` function,
   admin authorized, pause aware, balance checked.
7. The operator publishes a Merkle sum root of all virtual balances with
   `publish_liabilities`. The contract stores root, total, count, and epoch,
   rejects a total above the pooled balance, rejects any total below the
   previous epoch, and blocks withdraw below the published total. Paying a
   customer out goes through `settle`, which transfers the amount and
   lowers the total atomically. Customers verify inclusion against the
   on-chain root.

## Layout

- `contracts/vault/` Soroban vault contract in Rust, soroban-sdk 30
- `src/engine.ts` deterministic reconciliation engine
- `src/liabilities.ts` Merkle sum tree proof of liabilities
- `src/stellar.ts` testnet RPC integration, W address encoding, event reader
- `src/sdk.ts` operator SDK used by the demo and the MCP server
- `src/server.ts` demo server and JSON API
- `src/mcp.ts` MCP server for agents
- `src/assets.ts` XLM and USDC vault configuration
- `src/pages.ts` public browser demo, bundled into `docs/` for GitHub Pages
- `packages/sdk/` client SDK for other developers, installable from the repo tarball
- `public/` manifest ledger demo page
- `scripts/` deploy, spike, proof, and verifier scripts
- `examples/treasurer.mjs` community treasurer integration example
- `docs/SECURITY.md` threat model and self-audit
- `docs/BENCHMARKS.md` reproducible scale numbers
- `test/` engine, receipt, liabilities, asset, and property tests

## License

MIT. See [LICENSE](LICENSE).

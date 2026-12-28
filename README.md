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
total, and only surplus that existed when the epoch was published may
leave, so a fresh deposit after the epoch stays locked until the next
epoch accounts for it. The total itself cannot be lowered by
publishing: it only falls through settle, which verifies the customer
inclusion proof against the published root on chain, caps the amount
at the proven customer balance, and pays the named recipient the same
amount in the same transaction. Each customer verifies their own balance is inside the on-chain
root. A cheating operator who omits a customer is caught by that
customer, because their inclusion proof stops verifying.

**Live demo: https://ajengayukusu.github.io/muxport/** No wallet and no server. Your browser creates a fresh testnet payer, Friendbot funds it, and every payment is a real Stellar testnet transaction to a W address on the vault below.

**Demo video, 1:23: https://youtu.be/0d_7II1go2U** MuxPort: One Soroban Vault, Every Customer Gets Their Own Deposit Address.

**Customer deposit page: https://ajengayukusu.github.io/muxport/deposit.html?asset=USDC&id=3001&amount=5&label=Monthly%20dues** The page a treasurer sends one customer: exact amount, their own W address with QR code, and live payment status read from chain events in the browser. The same page builds a fresh customer link for any asset, account ID, and amount.

## Judge quickstart, 60 seconds

1. Open the [live demo](https://ajengayukusu.github.io/muxport/). No wallet, no login.
2. Click **Create my testnet payer and account**, then **Register expectation**, then **Pay exact amount**. A real testnet payment credits your virtual account.
3. Click **Pay again after credit** and **Pay an unknown ID**. Both fail closed into the refund queue.
4. Click **Hide a customer balance**, **Inflate total owed above pooled**, **Drain one stroop below liabilities**, **Lower the total owed without paying**, and **Withdraw a fresh deposit against a stale epoch**. The proof fails and the contract rejects every attack. **Settle a proven balance to the operator** shows the honest limit: proof bound and amount capped, recipient visible, not prevented.
5. Open the [customer deposit page](https://ajengayukusu.github.io/muxport/deposit.html?asset=USDC&id=3001&amount=5&label=Monthly%20dues) to see the customer side, then read [docs/SECURITY.md](docs/SECURITY.md) for what is prevented, detected, and not claimed.

![MuxPort manifest ledger](docs/cover.png)

## Ready now / Proof

| Claim | Proof |
| --- | --- |
| Vault contract deployed on Stellar testnet | Contract `CCIEB7ADLLDHNGB7L3XKWHGW35A3URPKX5HPFO272GZODZYG7ZGWJ4RR`, deploy tx [d180d279](https://stellar.expert/explorer/testnet/tx/d180d27922324adb786288bf559f474fbfd37230dea954337c98cf24bd8397fb), initialize tx [31398d4c](https://stellar.expert/explorer/testnet/tx/31398d4c685d4faa4e7428a107c05481966fe0945725669a85960d5f29c9aec6) |
| SAC transfer to a W muxed contract address carries `to_muxed_id` in the event | Exact credit tx [059d86af](https://stellar.expert/explorer/testnet/tx/059d86afdf63cdd6f7fc2f0548d368b40418f9f538e58096d3cf40d9bd72dc40), 2 XLM to account 2001, outcome credited. Second customer tx [e81d4652](https://stellar.expert/explorer/testnet/tx/e81d46529a9a7d2fecd5ca27ba6c639be8aef44a5e0abf2d38a6a0ce9de232c1), 3 XLM to account 2002 |
| Duplicate payment fails closed and refunds | Duplicate tx [cc65e606](https://stellar.expert/explorer/testnet/tx/cc65e60670db5cc62fda4fe0b95a80a38df70b8e4c5ad890f0a5d0f4d868c6a9), refund tx [98ea5c22](https://stellar.expert/explorer/testnet/tx/98ea5c228929c442c5d94fc4cb53974f44e0fb10c284c01f6a94c3be7b3d42b6) |
| Unknown ID payment is never guessed | Tx [2a9ea4db](https://stellar.expert/explorer/testnet/tx/2a9ea4db663afdd6acc6fbea670d7f314195f1cdd839ac9f571d1623dfb286ab), ID 999999, outcome unmatched, refund queued |
| Proof of liabilities published on chain | Epoch 1 tx [1a0efedb](https://stellar.expert/explorer/testnet/tx/1a0efedb1bd9c6e170caf8bba18c5656cf1e46b489496df6f4f89ba1f5fc718b), root `fde35846260d736dfb704c6b9c92586e1b665cb6ba3c764322b3d1f84d1bdf22`, total 5 XLM owed to 2 accounts, pooled 6 XLM. Settle epoch 2 tx [22cf9376](https://stellar.expert/explorer/testnet/tx/22cf93766bc68baf4a296029da66f6c4f5f8f55c7d296021644ee07181e19a67), account 2001 settled in full, total fell 5 to 3 XLM atomically, pooled 3.5 XLM |
| Customer inclusion proof verifies against the on-chain root | `npm run proof` verifies both customers, included true, solvent true. The public demo button Verify operator epoch proof checks operator account 2002 against the liabilities epoch already published on chain. A visitor demo balance is not in that epoch and is not claimed as verified there |
| Operator attacks are rejected | Hide a balance: victim proof fails against the cheating root. Inflate total owed above the pooled balance: contract simulation rejects with error 7. Drain one stroop below the published total: contract solvency lock rejects with error 6. Lower the total without paying a customer: contract simulation rejects with error 8. Withdraw a fresh post-epoch deposit against the stale total: rejected with error 6, only epoch-time surplus may leave, verified live after a real 1 XLM fresh deposit tx [0f8a9491](https://stellar.expert/explorer/testnet/tx/0f8a9491205494315ee01940abd908265ad594fce7c3c22eebf183575860d8c3) and republished in epoch 3 tx [7eeb33a5](https://stellar.expert/explorer/testnet/tx/7eeb33a5704fcbc142c9bc3c14d68ac7f16dbba6ccb426934d9c90b4dbb56713), 4 XLM owed to 2 accounts against 4.5 XLM pooled. All are buttons in the Attack the operator panel on the public demo, plus settle-to-operator showing the disclosed recipient limit |
| Liabilities total only falls by paying a proven balance | `settle` verifies the customer Merkle inclusion proof against the published root inside the contract, rejects bad proofs with error 10 and amounts above the proven customer balance with error 11, keeps the account count fixed, pays the named recipient, and lowers the published total by the same amount atomically. The Settled event carries the customer ID and recipient. The recipient address itself is operator named and visible, not prevented, because virtual accounts have no on-chain payout registry. Account 2001 settled in full in tx [22cf9376](https://stellar.expert/explorer/testnet/tx/22cf93766bc68baf4a296029da66f6c4f5f8f55c7d296021644ee07181e19a67), total 5 to 3 XLM, pooled 3.5 XLM, account 2002 inclusion verified against the new root |
| Vault cannot be claimed at deploy | `initialize` requires the admin authorization, covered by a contract test that initializes without auth and fails. The hardened vaults above were deployed and initialized with that check live |
| Operator withdraw of surplus above liabilities | Tx [ec22395e](https://stellar.expert/explorer/testnet/tx/ec22395e8e730e2249a5180ee7231b30503bf0f70d8340dcf1d1bcffeb8fbe5d), 0.5 XLM, pooled balance stayed above the published total |
| Ledger recomputes from chain events alone | `npm run verify` reads SAC transfer events from the public RPC and compares the recomputed ledger with the operator state |
| Contract safety cases | 19 Rust tests in `contracts/vault/src/lib.rs`: double initialize, initialize without admin auth rejected, overdraw, zero and negative withdraw, paused withdraw, unauthorized withdraw, uninitialized calls, publish and read back liabilities, inflated liabilities rejected, publish cannot lower the total, settle with a real Merkle proof pays and lowers the total atomically, settle with a bad proof or above the proven balance rejected, settle above the total rejected, fresh deposit after an epoch locked until the next epoch, settle does not unlock a fresh deposit, withdraw below liabilities rejected while epoch surplus works, unauthorized publish rejected |
| Engine and liabilities safety cases | 29 TypeScript tests, including settlement payout balance subtraction, second-asset configuration, W address cases, and seeded property tests over 300 randomized deposit storms plus a 5,000-customer liabilities tree: exact, partial accumulation, overpaid excess, duplicate, expired, unknown ID, no ID, idempotent replay, refund marking, ledger recompute, receipt tamper cases, Merkle sum inclusion for every customer, tampered balance, tampered root, inflated and deflated total, hidden customer caught, shrunk balance caught, single and empty tree, duplicate IDs, solvency check |
| Agents can drive the same flow | MCP server in `src/mcp.ts` with create_virtual_account, expect_payment, check_deposit, get_balance, get_receipt, request_refund, publish_liabilities, verify_my_balance |
| Public demo runs real testnet payments in the browser | https://ajengayukusu.github.io/muxport/ creates a fresh payer, funds it with Friendbot, pays wrong, exact, duplicate, and unknown-ID amounts to W addresses, reads each SAC event back from the public RPC, and reconciles fail closed. Operator-only refund, publish, and withdraw are shown as real proof transactions, never fake buttons. Demo accounts are browser-issued, so operator sync queues those deposits for refund as unmatched, which is the fail-closed rule on real chain events |
| Second asset: Circle USDC on testnet | USDC vault `CBPZKA6IVTDLG5QMT2D2NY3DXG3JWY4ETEFOXVYW3C5EMQOX2Y6TB2ZB`, issuer `GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5`, SAC `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`. Exact 5 USDC to account 3001 credited tx [b14e0f97](https://stellar.expert/explorer/testnet/tx/b14e0f97d0a5d37fdf003b6303142a237e98f0dd528d6123143e5a39b9867aec), duplicate fail closed tx [2bb7eabf](https://stellar.expert/explorer/testnet/tx/2bb7eabf410a46e624c332be4759f5e72ee3362d89f8731dbd40adf9a983cb30), USDC liabilities epoch 1 tx [74a8f8b7](https://stellar.expert/explorer/testnet/tx/74a8f8b716cb60cd8f33bd4d5deb65637eb84659d3b94677ceed49c8b003e939), 5 USDC owed to 2 accounts against 10 USDC pooled, inclusion verified. Full log in `docs/usdc-proof.json`, rerun with `npm run proof:usdc` |
| Client SDK for other developers | `packages/sdk` (`@muxport/sdk`): issue virtual account, expect payment, reconcile fail closed, pay, read and verify liabilities for XLM and USDC. Install from the repo tarball, see `packages/sdk/README.md`. Example and 5 SDK tests run green, and a clean consumer install from the packed tarball was verified |
| Operator attacks clickable on the public demo | Attack the operator panel on https://ajengayukusu.github.io/muxport/ : hide a customer is recomputed in the judge browser from the published epoch leaves and the victim proof fails, inflate, drain, lower, and stale-epoch withdraw are simulated against the vault contract as the admin account with no secret and nothing sent, and the contract rejects them, errors 7, 6, 8, and 6. Settle-to-operator simulates successfully and is labelled as the disclosed recipient limit |
| Honest limitation | Testnet only. Not audited. No real funds. No pilot partner. The vault is custodial: the operator admin key can withdraw the epoch surplus, can settle a proven customer balance to an address it controls with the customer ID and recipient visible in the Settled event, and can publish a root that omits a customer, but the omission is detectable by that customer, withdraw below the published total is blocked on chain, and fresh post-epoch deposits stay locked until the next epoch. Sibling sums in an inclusion proof reveal aggregate subtree sums. Virtual balances are an off-chain ledger anchored to on-chain events, and the shipped verifier recomputes them from the event stream. |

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
   `publish_liabilities`. The contract stores root, total, count, epoch,
   and the pooled balance snapshot, rejects a total above the pooled
   balance, rejects any total below the previous epoch, and lets withdraw
   take only surplus that existed at epoch time. Paying a customer out
   goes through `settle`, which verifies that customer inclusion proof
   against the published root on chain, caps the amount at the proven
   balance, transfers the amount, and lowers the total atomically.
   Customers verify inclusion against the on-chain root.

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

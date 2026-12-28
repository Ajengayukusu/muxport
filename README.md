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
publishing: it only falls through a proven payout. Settle verifies the
customer inclusion proof against the published root on chain, caps the
amount at the proven customer balance, pays only the payout address
the customer registered with their own signature, and recomputes the
root transition before the total falls. And the customer does not
need the operator at all: claim_exit lets any customer inside a
published epoch prove their balance, sign with their registered
payout address, and exit directly from the contract. An operator who
refuses or disappears cannot hold money that entered a published
epoch. Each customer verifies their own balance is inside the
on-chain root. A cheating operator who omits a customer is caught by
that customer, because their inclusion proof stops verifying, and
claims cover published epochs only.

**Live demo: https://ajengayukusu.github.io/muxport/** No wallet and no server. Your browser creates a fresh testnet payer, Friendbot funds it, and every payment is a real Stellar testnet transaction to a W address on the vault below.

**Demo video, 1:23: https://youtu.be/0d_7II1go2U** MuxPort: One Soroban Vault, Every Customer Gets Their Own Deposit Address.

**Customer deposit page: https://ajengayukusu.github.io/muxport/deposit.html?asset=USDC&id=3001&amount=5&label=Monthly%20dues** The page a treasurer sends one customer: exact amount, their own W address with QR code, and live payment status read from chain events in the browser. The same page builds a fresh customer link for any asset, account ID, and amount.

## Judge quickstart, 60 seconds

1. Open the [live demo](https://ajengayukusu.github.io/muxport/). No wallet, no login.
2. Click **Create my testnet payer and account**, then **Register expectation**, then **Pay exact amount**. A real testnet payment credits your virtual account.
3. Click **Pay again after credit** and **Pay an unknown ID**. Both fail closed into the refund queue.
4. Click **Hide a customer balance**, **Inflate total owed above pooled**, **Drain one stroop below liabilities**, **Lower the total owed without paying**, and **Withdraw a fresh deposit against a stale epoch**. The proof fails and the contract rejects every attack. **Settle a proven balance to the operator** is rejected, payout only goes to the customer registered address. Then click **Customer claims exit, no operator** and **Fake claim, inflated balance**: the honest exit simulates accepted, the fake claim rejects.
5. Open the [customer deposit page](https://ajengayukusu.github.io/muxport/deposit.html?asset=USDC&id=3001&amount=5&label=Monthly%20dues) to see the customer side, then read [docs/SECURITY.md](docs/SECURITY.md) for what is prevented, detected, and not claimed.

![MuxPort manifest ledger](docs/cover.png)

## Ready now / Proof

| Claim | Proof |
| --- | --- |
| Vault contract deployed on Stellar testnet | Contract `CBGZPKTEGJMMZ2BEVL7VBH36BRJXC7AM3F5CEFEPKGJGB265ECD56YKH`, deploy tx [018fb5f7](https://stellar.expert/explorer/testnet/tx/018fb5f7e875a7ff75815b892eb03e77fc3c78e0b681bc9a2af6da1fe99f54c9), initialize tx [5056fe0a](https://stellar.expert/explorer/testnet/tx/5056fe0a18bdc1e8b7fbc9f34503b9d9b609c7ead1627cd2820f8dfbe94eca2d) |
| SAC transfer to a W muxed contract address carries `to_muxed_id` in the event | Exact credit tx [aa7c7b55](https://stellar.expert/explorer/testnet/tx/aa7c7b55c3e69e3a49a74aea1446daaaaeace38e3af4fee0733412771c1260f9), 2 XLM to account 2001, outcome credited. Second customer tx [239b89a3](https://stellar.expert/explorer/testnet/tx/239b89a3d397b49150ef2fdec0e7e1428a3c69ee9423e3c38a0deca01456ea67), 3 XLM to account 2002 |
| Duplicate payment fails closed and refunds | Duplicate tx [c21dc657](https://stellar.expert/explorer/testnet/tx/c21dc657f90fbd00001423c239c9036080bb70f16b6461d7e7a6f10a4a1a8e48), refund tx [64d32c1e](https://stellar.expert/explorer/testnet/tx/64d32c1ee9c2619d32967d844f83a24166cc6936fecd42f577ae2f63c986b252) |
| Unknown ID payment is never guessed | Tx [f5fa722c](https://stellar.expert/explorer/testnet/tx/f5fa722c776375943e6a949f15ffd21a51965d671452433969a2d0587fca36c2), ID 999999, outcome unmatched, refund queued |
| Proof of liabilities published on chain | Epoch 1 tx [dc235d7c](https://stellar.expert/explorer/testnet/tx/dc235d7c12cd2ed0829fb19a043122900e8e11473f9f249bd7e14cb41c79857f), root `fde35846260d736dfb704c6b9c92586e1b665cb6ba3c764322b3d1f84d1bdf22`, total 5 XLM owed to 2 accounts, pooled 6 XLM. Settle epoch 2 tx [60ab9eda](https://stellar.expert/explorer/testnet/tx/60ab9edad5f2cf53290d226c3d95903ee74163cfb614f8b51484e21038e9b25f), account 2001 settled in full, total fell 5 to 3 XLM atomically, pooled 3.5 XLM |
| Customer inclusion proof verifies against the on-chain root | `npm run proof` verifies both customers, included true, solvent true. The public demo button Verify operator epoch proof checks operator account 2002 against the liabilities epoch already published on chain. A visitor demo balance is not in that epoch and is not claimed as verified there |
| Operator attacks are rejected | Hide a balance: victim proof fails against the cheating root. Inflate total owed above the pooled balance: contract simulation rejects with error 7. Drain one stroop below the published total: contract solvency lock rejects with error 6. Lower the total without paying a customer: contract simulation rejects with error 8. Withdraw a fresh post-epoch deposit against the stale total: rejected with error 6, only epoch-time surplus may leave, verified live after a real 1 XLM fresh deposit tx [1297caf2](https://stellar.expert/explorer/testnet/tx/1297caf215410b8a2540298c885e6752957eff93ea040a086cf967a673b0f019) and republished in epoch 3 tx [977b2897](https://stellar.expert/explorer/testnet/tx/977b289704bfbf25ec3e44d6bf0c45bfad0e0d28c608e23d8b21460c8648e200), 4 XLM owed to 2 accounts against 4.5 XLM pooled. All are buttons in the Attack the operator panel on the public demo, plus settle-to-operator rejected by the registered payout binding, error 13, and a tampered fresh root rejected by the transition check, error 14 |
| Liabilities total only falls by paying a proven balance to the registered payout | Payout registration tx [2ac322f5](https://stellar.expert/explorer/testnet/tx/2ac322f5674de8cb19ba7a9e27b918f4ba231383c4bc6b83848f5e5c4e0e99c3) for account 2001 and [87e980f2](https://stellar.expert/explorer/testnet/tx/87e980f2e4400c868e7ef95e42b1759f7f7389d2ac323adaa9799c34136e7d87) for account 2002, each signed by admin and payout address. `settle` verifies the Merkle inclusion proof on chain, rejects bad proofs error 10, amounts above the proven balance error 11, unregistered payout error 12, wrong recipient error 13, and a tampered fresh root error 14, keeps the account count fixed, pays only the registered payout, and lowers the total atomically. Account 2001 settled in full in tx [60ab9eda](https://stellar.expert/explorer/testnet/tx/60ab9edad5f2cf53290d226c3d95903ee74163cfb614f8b51484e21038e9b25f), total 5 to 3 XLM, pooled 3.5 XLM |
| Customer exits without the operator | Account 2002 claimed 1 XLM directly from the contract in tx [375431dc](https://stellar.expert/explorer/testnet/tx/375431dcb0696c3c6a381a39a62077f73ef3943e924badd87bb150ba53f81147), signed only by its registered payout address, no admin signature. Epoch 4 total fell 4 to 3 XLM, pooled 3.5 XLM. A second claim with the old proof simulates rejected error 10 because the root moved, and a fake inflated-balance claim rejects in the demo |
| Vault cannot be claimed at deploy | `initialize` requires the admin authorization, covered by a contract test that initializes without auth and fails. The hardened vaults above were deployed and initialized with that check live |
| Operator withdraw of surplus above liabilities | Tx [e9354956](https://stellar.expert/explorer/testnet/tx/e9354956059721d2e0fa59924cf0cb40942109e24cc8412acddeed79135dd15e), 0.5 XLM, pooled balance stayed above the published total |
| Ledger recomputes from chain events alone | `npm run verify` reads SAC transfer events from the public RPC and compares the recomputed ledger with the operator state |
| Contract safety cases | 24 Rust tests in `contracts/vault/src/lib.rs`: double initialize, initialize without admin auth rejected, overdraw, zero and negative withdraw, paused withdraw, unauthorized withdraw, uninitialized calls, publish and read back liabilities, inflated liabilities rejected, publish cannot lower the total, settle with a real Merkle proof pays and lowers the total atomically, settle with a bad proof or above the proven balance rejected, settle above the total rejected, fresh deposit after an epoch locked until the next epoch, settle does not unlock a fresh deposit, settle to unregistered or wrong recipient rejected, tampered transition root rejected, payout registry auth rules, customer claims exit without operator, fake or unsigned claim rejected, withdraw below liabilities rejected while epoch surplus works, unauthorized publish rejected |
| Engine and liabilities safety cases | 29 TypeScript tests, including settlement payout balance subtraction, second-asset configuration, W address cases, and seeded property tests over 300 randomized deposit storms plus a 5,000-customer liabilities tree: exact, partial accumulation, overpaid excess, duplicate, expired, unknown ID, no ID, idempotent replay, refund marking, ledger recompute, receipt tamper cases, Merkle sum inclusion for every customer, tampered balance, tampered root, inflated and deflated total, hidden customer caught, shrunk balance caught, single and empty tree, duplicate IDs, solvency check |
| Agents can drive the same flow | MCP server in `src/mcp.ts` with create_virtual_account, expect_payment, check_deposit, get_balance, get_receipt, request_refund, publish_liabilities, verify_my_balance |
| Public demo runs real testnet payments in the browser | https://ajengayukusu.github.io/muxport/ creates a fresh payer, funds it with Friendbot, pays wrong, exact, duplicate, and unknown-ID amounts to W addresses, reads each SAC event back from the public RPC, and reconciles fail closed. Operator-only refund, publish, and withdraw are shown as real proof transactions, never fake buttons. Demo accounts are browser-issued, so operator sync queues those deposits for refund as unmatched, which is the fail-closed rule on real chain events |
| Second asset: Circle USDC on testnet | USDC vault `CA5PZT2JA7JKOZROLOQPN3Z26DDYF4EY5K5DAYQK6LBHQYYI4ZGVS25A`, issuer `GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5`, SAC `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`. Exact 5 USDC to account 3001 credited tx [79fa37e1](https://stellar.expert/explorer/testnet/tx/79fa37e1c9c0363f27a2050aaaffa4d7fe427319ee64992ba709959f4515c2c1), duplicate fail closed tx [ba68ce5d](https://stellar.expert/explorer/testnet/tx/ba68ce5dbe926fd453f788773bbd5dad76fe9e989a7e7f46533a90392ec060dd), USDC liabilities epoch 1 tx [49dd7306](https://stellar.expert/explorer/testnet/tx/49dd7306bc9939dfc4f6e24449af485ad134fdc864acf637df14c48892495d16), 5 USDC owed to 2 accounts against 10 USDC pooled, inclusion verified. Full log in `docs/usdc-proof.json`, rerun with `npm run proof:usdc` |
| Client SDK for other developers | `packages/sdk` (`@muxport/sdk`): issue virtual account, expect payment, reconcile fail closed, pay, read and verify liabilities for XLM and USDC. Install from the repo tarball, see `packages/sdk/README.md`. Example and 5 SDK tests run green, and a clean consumer install from the packed tarball was verified |
| Operator attacks clickable on the public demo | Attack the operator panel on https://ajengayukusu.github.io/muxport/ : hide a customer is recomputed in the judge browser from the published epoch leaves and the victim proof fails, inflate, drain, lower, and stale-epoch withdraw are simulated against the vault contract as the admin account with no secret and nothing sent, and the contract rejects them, errors 7, 6, 8, and 6. Settle-to-operator is rejected error 13 by the registered payout binding. Customer exit and fake claim buttons simulate claim_exit against the contract |
| Honest limitation | Testnet only. Not audited. No real funds. No pilot partner. The vault is custodial with an enforceable exit: the operator admin key can withdraw the epoch surplus and can publish a root that omits a customer, but the omission is detectable by that customer and claims cover published epochs only. Settle can only pay the payout address the customer registered with their own signature, withdraw below the published total is blocked on chain, fresh post-epoch deposits stay locked until the next epoch, and any customer inside a published epoch can claim their proven balance directly from the contract without the operator. Sibling sums in an inclusion proof reveal aggregate subtree sums. Virtual balances are an off-chain ledger anchored to on-chain events, and the shipped verifier recomputes them from the event stream. |

| Customer deposit page with QR and live status | [deposit.html](https://ajengayukusu.github.io/muxport/deposit.html?asset=USDC&id=3001&amount=5&label=Monthly%20dues) derives the W address in the browser, shows exact amount and QR, watches public RPC events for that customer ID, and builds a fresh link per customer. Source `src/deposit.ts` |
| Scale evidence | [docs/BENCHMARKS.md](docs/BENCHMARKS.md), rerun with `npm run bench`: about 450,000 deposits reconciled per second across 10,000 accounts, 100,000-customer liabilities tree in about 0.9 s, 17-step inclusion proofs |
| Security model, stated plainly | [docs/SECURITY.md](docs/SECURITY.md): prevented, detected, bounded, and not prevented, threat by threat, plus what production still needs |
| Treasurer integration example | `node examples/treasurer.mjs` issues member accounts, prints deposit links, reconciles exact then duplicate fail closed, and reads the published USDC liabilities epoch from chain. `node examples/treasurer-webhook.mjs --selftest` proves the webhook receiver: exact credited, duplicate and unknown queued for refund |
| Judge-reproducible test run | [docs/CI.md](docs/CI.md): clean clone, no secrets, TypeScript tests, SDK tests, treasurer webhook selftest, and Rust contract tests, 58 passed total, with the GitHub Actions workflow ready to enable |
| W address compatibility, honest | [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md): SAC transfers, stellar-sdk, CLI, and browser payer tested on testnet; consumer wallets, exchanges, anchors, and mainnet explicitly untested |
| Operator runbook | [docs/RUNBOOK.md](docs/RUNBOOK.md): issue, register payout, reconcile, publish epochs, settle, support claim_exit, incidents |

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
   balance, pays only the registered payout address, recomputes the
   root transition, and lowers the total atomically. Or the customer
   exits alone through `claim_exit`, signing with their registered
   payout address, no operator signature. Customers verify inclusion
   against the on-chain root.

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

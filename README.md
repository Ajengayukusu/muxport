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
need the operator at all: claim_exit lets any customer prove their
balance in any published epoch, sign with their registered payout
address, and exit directly from the contract. Pause blocks operator
operations only, never customer exit. Every published epoch root
stays on chain, so an operator who omits a customer from a newer
root cannot kill that exit: the older proof still pays, capped by
payouts already recorded since that epoch, so the same balance can
never pay twice. Each customer verifies their own balance is
inside the on-chain root.

**Live demo: https://ajengayukusu.github.io/muxport/** No wallet and no server. Your browser creates a fresh testnet payer, Friendbot funds it, and every payment is a real Stellar testnet transaction to a W address on the vault below.

**Demo video, 1:23: https://youtu.be/0d_7II1go2U** MuxPort: One Soroban Vault, Every Customer Gets Their Own Deposit Address.

**Customer deposit page: https://ajengayukusu.github.io/muxport/deposit.html?asset=USDC&id=3001&amount=5&label=Monthly%20dues** The page a treasurer sends one customer: exact amount, their own W address with QR code, and live payment status read from chain events in the browser. The same page builds a fresh customer link for any asset, account ID, and amount.

## Judge quickstart, 60 seconds

1. Open the [live demo](https://ajengayukusu.github.io/muxport/). No wallet, no login.
2. Open **Live demo** from the menu. Click **Create my testnet payer and account**, then **Register expectation**, then **Pay exact amount**. A real testnet payment credits your virtual account.
3. Click **Pay again after credit** and **Pay an unknown ID**. Both fail closed into the refund queue.
4. Open **Attack panel** from the menu. Click **Hide a customer balance**, **Inflate total owed above pooled**, **Drain one stroop below liabilities**, **Lower the total owed without paying**, and **Withdraw a fresh deposit against a stale epoch**. The proof fails and the contract rejects every attack. **Settle a proven balance to the operator** is rejected, payout only goes to the customer registered address. Then open **Customer exit** and click **Customer claims exit, no operator**, **Omitted customer claims an older epoch**, and **Fake claim, inflated balance**: the honest and historical exits simulate accepted, the fake claim rejects.
5. Open the [customer deposit page](https://ajengayukusu.github.io/muxport/deposit.html?asset=USDC&id=3001&amount=5&label=Monthly%20dues) to see the customer side, then read [docs/SECURITY.md](docs/SECURITY.md) for what is prevented, detected, and not claimed.

![MuxPort manifest ledger](docs/cover.png)

## Ready now / Proof

| Claim | Proof |
| --- | --- |
| Vault contract deployed on Stellar testnet | Contract `CCUSB254O5QA2LBAP5NVRPIMTRAK3AE5BBC2KCHXE7FYHA2RZ4MQZGKB`, deploy tx [43670091](https://stellar.expert/explorer/testnet/tx/43670091de278c1cb4221261cdf8494e7be612d36ec6a1aa1ef582d1be6a409e), initialize tx [993b8a25](https://stellar.expert/explorer/testnet/tx/993b8a259354f2939f826b230fe165081cde67758d90f608ac844f56374bfdf1) |
| SAC transfer to a W muxed contract address carries `to_muxed_id` in the event | Exact credit tx [3b4b70e8](https://stellar.expert/explorer/testnet/tx/3b4b70e87317d67c84f2a9c18a6062f7235ccd1332635ba2e1df87053e9a68ea), 2 XLM to account 2001, outcome credited. Second customer tx [685a261e](https://stellar.expert/explorer/testnet/tx/685a261eac6860372bdb390045953a2d5792cac5107457391b6083fe17f80f49), 3 XLM to account 2002. Third customer tx [d957aad0](https://stellar.expert/explorer/testnet/tx/d957aad0ae09372dece0ae0f58b05d365c5230d3c240eae61fe19a323386ff14), 2 XLM to account 2003 |
| Duplicate payment fails closed and refunds | Duplicate tx [cbc9d1a2](https://stellar.expert/explorer/testnet/tx/cbc9d1a2329065fcfd1053f7619f68bcfc0bce46a462a868c13031f73e181354), refund tx [7b4008c2](https://stellar.expert/explorer/testnet/tx/7b4008c21f0b8a5a292dcf304184a31355b1f6f5946a6262c1b607cfbb211acb) |
| Unknown ID payment is never guessed | Tx [8091f765](https://stellar.expert/explorer/testnet/tx/8091f76599b3f215a9bbbee64732ea027c82ff5c033e530f939e2eb40e45e789), ID 999999, outcome unmatched, refund queued |
| Proof of liabilities published on chain | Epoch 1 tx [8bf41330](https://stellar.expert/explorer/testnet/tx/8bf41330e353bed4d41caf1c11ce4802a53174256b0fd337b7aedd26bba5a786), root `8a63a0409e4fc0324e584fcdea1544a0a8eadef8f40f05e05caa2ecf52e3d5d1`, total 7 XLM owed to 3 accounts, pooled 8 XLM. Settle epoch 2 tx [446a3e2f](https://stellar.expert/explorer/testnet/tx/446a3e2f509eccf359f81d1fa7f4f3e471b6456252beccbf26e6c6465073280a), account 2001 settled in full, total fell 7 to 5 XLM atomically. Epoch 8 tx [56fdf215](https://stellar.expert/explorer/testnet/tx/56fdf215d63e9d8ecc366967f7afdeb3c49f65cfe45ac68e8a02ba536b49eeb6), 3 XLM owed to 3 accounts against 3.5 XLM pooled after the exit proofs below |
| Customer inclusion proof verifies against the on-chain root | `npm run proof` verifies both customers, included true, solvent true. The public demo button Verify operator epoch proof checks operator account 2002 against the liabilities epoch already published on chain. A visitor demo balance is not in that epoch and is not claimed as verified there |
| Operator attacks are rejected | Hide a balance: victim proof fails against the cheating root. Inflate total owed above the pooled balance: error 7. Drain one stroop below the published total: error 6. Lower the total without paying: error 8. Withdraw a fresh post-epoch deposit against the stale total: error 6, verified live after a real 1 XLM fresh deposit tx [53859961](https://stellar.expert/explorer/testnet/tx/5385996163b57f5876277b59810ccc645ca4c78f72ed4c246ec1b73680de13f9). Settle-to-operator rejected error 13, tampered fresh root error 14. All clickable in the Attack panel menu page |
| Liabilities total only falls by paying a proven balance to the registered payout | Payout registration tx [5210a90d](https://stellar.expert/explorer/testnet/tx/5210a90d27549b8674eaa6cf29e028bf6a7fd457be8c31f237643f2bd5031788) for 2001, [df013772](https://stellar.expert/explorer/testnet/tx/df013772829f333043cc77b3a23543a64e8d50641642f07d87a77c9dde7d2013) for 2002, [f0a2aa77](https://stellar.expert/explorer/testnet/tx/f0a2aa777d33f40f5ab410b4519fd897f579e3d47e964559983c8f0ea8e14c66) for 2003, each signed by admin and payout address. `settle` verifies the Merkle proof on chain, rejects bad proofs error 10, amounts above the proven balance error 11, unregistered payout error 12, wrong recipient error 13, tampered root error 14, pays only the registered payout, lowers the total atomically. Account 2001 settled in full tx [446a3e2f](https://stellar.expert/explorer/testnet/tx/446a3e2f509eccf359f81d1fa7f4f3e471b6456252beccbf26e6c6465073280a), total 7 to 5 XLM |
| Customer exits without the operator, even paused, even omitted | Account 2002 claimed 1 XLM directly tx [73b14118](https://stellar.expert/explorer/testnet/tx/73b14118cdb4576cb598d708c5b93924a947efe03a3c21dad987765a64a99710), signed only by its registered payout. Operator then paused the vault tx [b3b1161d](https://stellar.expert/explorer/testnet/tx/b3b1161d273989d236b43d9fca3416f932acf95e4e65ebc43372acceb29b55f0) and 2002 claimed another 1 XLM anyway tx [64f75489](https://stellar.expert/explorer/testnet/tx/64f75489c702e6b833785b409f5103cdd62a679d452575fc2b9df7ffd0f4f9c6): pause blocks operator operations, never customer exit. Operator then published a root omitting 2002 tx [40ec2540](https://stellar.expert/explorer/testnet/tx/40ec2540177a9be6ce993dd857dfc99f3d8cf976f6ee2c550cb771bce94170a6) and 2002 claimed 1 XLM against epoch 5, the older epoch that included it, tx [8fdc5113](https://stellar.expert/explorer/testnet/tx/8fdc5113a113d2b74a2ca7cbb5f28bb8bcd719b6154ca79070030f64b64b0910). Claiming the same historical balance again simulates rejected error 11, the paid cap is spent |
| Vault cannot be claimed at deploy | `initialize` requires the admin authorization, covered by a contract test that initializes without auth and fails. The hardened vaults above were deployed and initialized with that check live |
| Operator withdraw of surplus above liabilities | Tx [e0b284cd](https://stellar.expert/explorer/testnet/tx/e0b284cd18ad424ed97d26d6f19dae1ff3e6c5ac3fc252e363cbcf1e2e429971), 0.5 XLM, pooled stayed above the published total |
| Ledger recomputes from chain events alone | `npm run verify` reads SAC transfer events from the public RPC and compares the recomputed ledger with the operator state |
| Contract safety cases | 28 Rust tests in `contracts/vault/src/lib.rs`, including pause blocks operator operations but never customer exit, omitted customer claims a historical epoch, settle then historical claim of the same balance rejected, historical claim then settle cannot double pay, plus initialize auth, solvency lock, stale epoch lock, proof-bound settle, payout registry, root transition, fake and unsigned claim rejection |
| Engine and liabilities safety cases | 29 TypeScript tests, including settlement payout balance subtraction, second-asset configuration, W address cases, and seeded property tests over 300 randomized deposit storms plus a 5,000-customer liabilities tree: exact, partial accumulation, overpaid excess, duplicate, expired, unknown ID, no ID, idempotent replay, refund marking, ledger recompute, receipt tamper cases, Merkle sum inclusion for every customer, tampered balance, tampered root, inflated and deflated total, hidden customer caught, shrunk balance caught, single and empty tree, duplicate IDs, solvency check |
| Agents can drive the same flow | MCP server in `src/mcp.ts` with create_virtual_account, expect_payment, check_deposit, get_balance, get_receipt, request_refund, publish_liabilities, verify_my_balance |
| Public demo runs real testnet payments in the browser | https://ajengayukusu.github.io/muxport/ creates a fresh payer, funds it with Friendbot, pays wrong, exact, duplicate, and unknown-ID amounts to W addresses, reads each SAC event back from the public RPC, and reconciles fail closed. Operator-only refund, publish, and withdraw are shown as real proof transactions, never fake buttons. Demo accounts are browser-issued, so operator sync queues those deposits for refund as unmatched, which is the fail-closed rule on real chain events |
| Second asset: Circle USDC on testnet | USDC vault `CDFGLKKRQUGDEBA4QEJKXFBAJFVVVBDGNWZUMJ64WHELNFMTEEVXRAPX`, deploy tx [ad576473](https://stellar.expert/explorer/testnet/tx/ad576473bbc13d1d4744641861608323375a8ef8096083ebe886aa77b7ea23ce), initialize tx [83126e98](https://stellar.expert/explorer/testnet/tx/83126e98f73862a62464782982aa4c2e08e032d8881bdb3d13e7209882611ae4), issuer `GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5`, SAC `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`. Exact 5 USDC to account 3001 credited tx [b7f115a1](https://stellar.expert/explorer/testnet/tx/b7f115a12eea10a2ea761184425496e6e649c37ce1c48c1c11443bd4f8761872), duplicate fail closed tx [d93db4a5](https://stellar.expert/explorer/testnet/tx/d93db4a5bff81871cf5a37df5d3db6f6ef7c17f90b3ed3fffb9b55d24c8b0c8f), USDC liabilities epoch 1 tx [a740f17d](https://stellar.expert/explorer/testnet/tx/a740f17da8272e23d132f527507db863d08e43157f5089a23435851814d79329), 5 USDC owed to 2 accounts against 10 USDC pooled, inclusion verified. Full log in `docs/usdc-proof.json`, rerun with `npm run proof:usdc` |
| Client SDK for other developers | `packages/sdk` (`@muxport/sdk`): issue virtual account, expect payment, reconcile fail closed, pay, read and verify liabilities for XLM and USDC. Install from the repo tarball, see `packages/sdk/README.md`. Example and 5 SDK tests run green, and a clean consumer install from the packed tarball was verified |
| Operator attacks clickable on the public demo | Menu pages on https://ajengayukusu.github.io/muxport/ : Overview, Live demo, Attack panel, Customer exit, Proof. Hide is recomputed in the judge browser, inflate, drain, lower, stale-epoch withdraw, and settle-to-operator are simulated against the contract as the admin account with no secret and nothing sent, errors 7, 6, 8, 6, and 13. Customer exit, omitted-customer historical exit, and fake claim simulate claim_exit |
| Honest limitation | Testnet only. Not audited. No real funds. No pilot partner. The vault is custodial with an enforceable exit: the operator can withdraw epoch surplus and can publish a root that omits a customer, but that customer can still claim against an older epoch that included them, and pause cannot block the claim. A balance that never entered any published epoch cannot claim, and a historical claim still needs pooled funds and accounting total to cover it, so paying out inflated balances to others first can leave the pool short. Sibling sums in an inclusion proof reveal aggregate subtree sums. Virtual balances are an off-chain ledger anchored to on-chain events. |

| Customer deposit page with QR and live status | [deposit.html](https://ajengayukusu.github.io/muxport/deposit.html?asset=USDC&id=3001&amount=5&label=Monthly%20dues) derives the W address in the browser, shows exact amount and QR, watches public RPC events for that customer ID, and builds a fresh link per customer. Source `src/deposit.ts` |
| Scale evidence | [docs/BENCHMARKS.md](docs/BENCHMARKS.md), rerun with `npm run bench`: about 450,000 deposits reconciled per second across 10,000 accounts, 100,000-customer liabilities tree in about 0.9 s, 17-step inclusion proofs |
| Security model, stated plainly | [docs/SECURITY.md](docs/SECURITY.md): prevented, detected, bounded, and not prevented, threat by threat, plus what production still needs |
| Treasurer integration example | `node examples/treasurer.mjs` issues member accounts, prints deposit links, reconciles exact then duplicate fail closed, and reads the published USDC liabilities epoch from chain. `node examples/treasurer-webhook.mjs --selftest` proves the webhook receiver: exact credited, duplicate and unknown queued for refund |
| Judge-reproducible test run | [docs/CI.md](docs/CI.md): clean clone, no secrets, TypeScript tests, SDK tests, treasurer webhook selftest, and Rust contract tests, 62 passed total, with the GitHub Actions workflow ready to enable |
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
   `publish_liabilities`. The contract stores every epoch root, total,
   count, and pooled balance snapshot, rejects a total above the pooled
   balance, rejects any total below the previous accounting total, and
   lets withdraw take only surplus that existed at epoch time. Paying a
   customer out goes through `settle`, which verifies that customer
   inclusion proof on chain, caps the amount at the proven balance minus
   payouts already recorded since that epoch, pays only the registered
   payout address, recomputes the root transition, and lowers the total
   atomically. Or the customer exits alone through `claim_exit` against
   any published epoch that included them, signing with their registered
   payout address, no operator signature, and pause cannot block it.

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

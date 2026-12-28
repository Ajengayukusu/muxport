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
never pay twice. The total also cannot rise without new money:
a publish that increases the total by more than the pooled inflow
since the previous epoch snapshot is rejected, so a paid balance
cannot be resurrected and paid again from other customers funds.
Every epoch record, payout registration, and paid record is kept
at the maximum protocol TTL, extended on access, and anyone may
call the permissionless refresh function to extend them, so a
customer can keep their own exit alive without the operator.
Each customer verifies their own balance is
inside the on-chain root.

**Live demo: https://ajengayukusu.github.io/muxport/** No wallet and no server. Your browser creates a fresh testnet payer, Friendbot funds it, and every payment is a real Stellar testnet transaction to a W address on the vault below.

**Demo video, 1:23: https://youtu.be/0d_7II1go2U** MuxPort: One Soroban Vault, Every Customer Gets Their Own Deposit Address.

**Customer deposit page: https://ajengayukusu.github.io/muxport/deposit.html?asset=USDC&id=3001&amount=5&label=Monthly%20dues** The page a treasurer sends one customer: exact amount, their own W address with QR code, and live payment status read from chain events in the browser. The same page builds a fresh customer link for any asset, account ID, and amount.

Mandatory order: register the customer payout address on chain and verify payout_of before issuing any deposit instruction. The SDK refuses a deposit instruction and refuses pay() before any transfer without a registered payout, and the customer deposit page stays inactive until payout_of is verified. The first credit attribution and first published root remain operator assertions, bounded afterwards by inflow, cumulative entitlement, and root history, not trustless.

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
| Vault contract deployed on Stellar testnet | Contract `CB6SBKEWYCBTX7FU425ULBNKIDN74KQLL6WTAKFJ7C5TQ5JJHTNMA6AX`, deploy tx [fa889027](https://stellar.expert/explorer/testnet/tx/fa889027a5adab72071efe933e75dcb7dd958bfff9b56226d924f88bb2ca76ed), initialize tx [d7d39065](https://stellar.expert/explorer/testnet/tx/d7d390656113c4974ede8a736af62038753d5fcdd5c3bccb1e6a335726bec1a7) |
| SAC transfer to a W muxed contract address carries `to_muxed_id` in the event | Exact credit tx [9fae3999](https://stellar.expert/explorer/testnet/tx/9fae39997a6e47583863da29784a2c09f082c939551a14427a6abf9e1451f3ad), 2 XLM to account 2001, outcome credited. Second customer tx [b221b9ab](https://stellar.expert/explorer/testnet/tx/b221b9ab95e3d336103c65d05623a44b0d572f5cd45e222d51892e1ec6b4409b), 3 XLM to account 2002. Third customer tx [e01bbdbd](https://stellar.expert/explorer/testnet/tx/e01bbdbd4265034faedf45d8ccaf08e7f0af166dfc4149660f7f52cb1ae8499b), 2 XLM to account 2003 |
| Duplicate payment fails closed and refunds | Duplicate tx [a12b7424](https://stellar.expert/explorer/testnet/tx/a12b74248f4c751ee0f11d323218459fe39707eead1b9bde481c35d51785c3fb), refund tx [e3a4932b](https://stellar.expert/explorer/testnet/tx/e3a4932b2ff5328115e5bd5892d93e79ffbeed5af52b52713e8c0abdfc6a6342) |
| Unknown ID payment is never guessed | Tx [ab4f074b](https://stellar.expert/explorer/testnet/tx/ab4f074bfd1be3a219c2be7a4513c4292a8d8bf618abb45ef2a4bfb3a58dd1e4), ID 999999, outcome unmatched, refund queued |
| Proof of liabilities published on chain | Epoch 1 tx [dc194c88](https://stellar.expert/explorer/testnet/tx/dc194c889463a8de17566727739af63e5e27767e5757c521378d4b0605ed6614), root `8a63a0409e4fc0324e584fcdea1544a0a8eadef8f40f05e05caa2ecf52e3d5d1`, total 7 XLM owed to 3 accounts, pooled 8 XLM. Settle epoch 2 tx [cb52e125](https://stellar.expert/explorer/testnet/tx/cb52e125088a10c01cb52cbfbe54d2557e971c6363a767a8998a6c2131a26343), account 2001 settled in full, total fell 7 to 5 XLM atomically. Epoch 8 tx [c019f038](https://stellar.expert/explorer/testnet/tx/c019f0389f0f5af7b2a13c3ee4ac5a2e912b977007818df32c7a003382fd4b7d), 3 XLM owed to 3 accounts against 3.5 XLM pooled after the exit proofs below |
| Customer inclusion proof verifies against the on-chain root | `npm run proof` verifies both customers, included true, solvent true. The public demo button Verify operator epoch proof checks operator account 2002 against the liabilities epoch already published on chain. A visitor demo balance is not in that epoch and is not claimed as verified there |
| Operator attacks are rejected | Hide a balance: victim proof fails against the cheating root. Inflate total owed above the pooled balance: error 7. Drain one stroop below the published total: error 6. Lower the total without paying: error 8. Withdraw a fresh post-epoch deposit against the stale total: error 6, verified live after a real 1 XLM fresh deposit tx [a2f27d7c](https://stellar.expert/explorer/testnet/tx/a2f27d7cd790744be5830f87fe67bf7cf68e7e1ed372098885b0520f115ea7ae). Settle-to-operator rejected error 13, tampered fresh root error 14. All clickable in the Attack panel menu page |
| Liabilities total only falls by paying a proven balance to the registered payout | Payout registration tx [e1468a75](https://stellar.expert/explorer/testnet/tx/e1468a7546fd149ccb5acf1a1a884c39b162b5c28c38982d750289a1e9bad779) for 2001, [979f4d19](https://stellar.expert/explorer/testnet/tx/979f4d19c7cc4f15925f7195a3ca101f234584f2809d94e2c7d74385f7081f94) for 2002, [8017cfee](https://stellar.expert/explorer/testnet/tx/8017cfee5e1d963e17342098bad181bf63b451793d57fc90b64b044b9e7617e1) for 2003, each signed by admin and payout address. `settle` verifies the Merkle proof on chain, rejects bad proofs error 10, amounts above the proven balance error 11, unregistered payout error 12, wrong recipient error 13, tampered root error 14, pays only the registered payout, lowers the total atomically. Account 2001 settled in full tx [cb52e125](https://stellar.expert/explorer/testnet/tx/cb52e125088a10c01cb52cbfbe54d2557e971c6363a767a8998a6c2131a26343), total 7 to 5 XLM |
| Customer exits without the operator, even paused, even omitted | Account 2002 claimed 1 XLM directly tx [ebe50078](https://stellar.expert/explorer/testnet/tx/ebe500786b4e54ea15ec5ba343b4ed915a599939f24348ab01641d854fc9a2df), signed only by its registered payout. Operator then paused the vault tx [585ab062](https://stellar.expert/explorer/testnet/tx/585ab062fd1ac06527fe65acbf72573d9169c2c97880acf9bfd1657906127e23) and 2002 claimed another 1 XLM anyway tx [47cce6bf](https://stellar.expert/explorer/testnet/tx/47cce6bf519ef948be86cc064c50af8819d3f30f2b76c1d99a30a10992720b59): pause blocks operator operations, never customer exit. Operator then published a root omitting 2002 tx [15067ab3](https://stellar.expert/explorer/testnet/tx/15067ab3d991e56926f17419cfa54b7c5d9fa518d7245fa65eb4c71a5501c684) and 2002 claimed 1 XLM against epoch 5, the older epoch that included it, tx [ef900c6b](https://stellar.expert/explorer/testnet/tx/ef900c6b3b15591ba0d861d666e431f1c4193adc8007ec2dfdd8f5f5369bc12c). Claiming the same historical balance again simulates rejected error 11, the paid cap is spent |
| Paid balance cannot resurrect, exit state cannot quietly expire | Resurrection guard: the liabilities total may only rise by pooled inflow since the previous epoch snapshot. Simulated against the live vault at epoch 8 (3 XLM owed, 3.5 XLM pooled, zero inflow since the snapshot), republishing a 3.5 XLM total was rejected error 7 even though it does not exceed the pooled balance. A genuine new deposit raises the pool first and a genuine re-credit passes, covered by the contract test paid_balance_cannot_resurrect_without_new_inflow. Same-total reallocation is also closed: legitimate credits are recorded per customer bounded by unallocated inflow, the publish total must rise by at least pending credits, and every payout is capped at cumulative credited minus cumulative paid, so moving another customer balance into a fresh root cannot repay a paid balance. Exact adversarial contract test same_total_reallocation_cannot_repay_paid_customer, credit without inflow rejected error 17. TTL: instance, epoch records, payout registrations, and paid records extend to the maximum protocol TTL on write and on access in claim paths, and refresh(epoch, customer_id, paid_epoch) is permissionless. A fresh unrelated account with no role in the vault refreshed epoch 5 and customer 2002 in tx [93740dbd](https://stellar.expert/explorer/testnet/tx/93740dbd4e661bb3198fc60f653ce9737bff19e97d4ac4d8eb0f1043ab2c6b3f). Honest bound: entries still expire if nobody touches or refreshes the vault for the full maximum TTL window, refresh only pays rent to keep existing state |
| Vault cannot be claimed at deploy | `initialize` requires the admin authorization, covered by a contract test that initializes without auth and fails. The hardened vaults above were deployed and initialized with that check live |
| Operator withdraw of surplus above liabilities | Tx [ae37df71](https://stellar.expert/explorer/testnet/tx/ae37df714d7fdc49708bc4183234b76ed0ce1e06f0600bfe279e0ad5ffc02d24), 0.5 XLM, pooled stayed above the published total |
| Ledger recomputes from chain events alone | `npm run verify` reads SAC transfer events from the public RPC and compares the recomputed ledger with the operator state |
| Contract safety cases | 31 Rust tests in `contracts/vault/src/lib.rs`, including pause blocks operator operations but never customer exit, omitted customer claims a historical epoch, settle then historical claim of the same balance rejected, historical claim then settle cannot double pay, paid balance cannot resurrect without new inflow, permissionless refresh extends TTL near expiry, plus initialize auth, solvency lock, stale epoch lock, proof-bound settle, payout registry, root transition, fake and unsigned claim rejection |
| Engine and liabilities safety cases | 29 TypeScript tests, including settlement payout balance subtraction, second-asset configuration, W address cases, and seeded property tests over 300 randomized deposit storms plus a 5,000-customer liabilities tree: exact, partial accumulation, overpaid excess, duplicate, expired, unknown ID, no ID, idempotent replay, refund marking, ledger recompute, receipt tamper cases, Merkle sum inclusion for every customer, tampered balance, tampered root, inflated and deflated total, hidden customer caught, shrunk balance caught, single and empty tree, duplicate IDs, solvency check |
| Agents can drive the same flow | MCP server in `src/mcp.ts` with create_virtual_account, expect_payment, check_deposit, get_balance, get_receipt, request_refund, publish_liabilities, verify_my_balance |
| Public demo runs real testnet payments in the browser | https://ajengayukusu.github.io/muxport/ creates a fresh payer, funds it with Friendbot, pays wrong, exact, duplicate, and unknown-ID amounts to W addresses, reads each SAC event back from the public RPC, and reconciles fail closed. Operator-only refund, publish, and withdraw are shown as real proof transactions, never fake buttons. Demo accounts are browser-issued, so operator sync queues those deposits for refund as unmatched, which is the fail-closed rule on real chain events |
| Second asset: Circle USDC on testnet | USDC vault `CDGVOG6LKD7NI6GC6TES6F6PPQRHY6DZNUUSMQ6LV7ZDLLQ7EAOE5KHQ`, deploy tx [219eb33a](https://stellar.expert/explorer/testnet/tx/219eb33a1dabb07c9a43e24a2f8fea0c3b607a515c31533f0056b83068c4da61), initialize tx [c5c14058](https://stellar.expert/explorer/testnet/tx/c5c1405895cdd3a48e43a81cce8756ef8733b4185e0e5bae69dbc79a4eeaabab), issuer `GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5`, SAC `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`. Exact 5 USDC to account 3001 credited tx [f276e3fa](https://stellar.expert/explorer/testnet/tx/f276e3faf3ec2904cc252d5a0d2c358afb6914d64d011f46b9e60fa1af64cf48), duplicate fail closed tx [98280b21](https://stellar.expert/explorer/testnet/tx/98280b21a3e9e4b9717af1ac81847bdcbf43e33dff11ba50ee6fe46ba25044ba), USDC liabilities epoch 1 tx [b287401f](https://stellar.expert/explorer/testnet/tx/b287401f1c3ff20efbf0c604d1d1a93c908bbb72a8c7f4015348a967f44a6b9e), 5 USDC owed to 2 accounts against 10 USDC pooled, inclusion verified. Full log in `docs/usdc-proof.json`, rerun with `npm run proof:usdc` |
| Client SDK for other developers | `packages/sdk` (`@muxport/sdk`): issue virtual account, expect payment, reconcile fail closed, pay, read and verify liabilities for XLM and USDC. Install from the repo tarball, see `packages/sdk/README.md`. Example and 7 SDK tests run green, and a clean consumer install from the packed tarball was verified |
| Operator attacks clickable on the public demo | Menu pages on https://ajengayukusu.github.io/muxport/ : Overview, Live demo, Attack panel, Customer exit, Proof. Hide is recomputed in the judge browser, inflate, drain, lower, stale-epoch withdraw, and settle-to-operator are simulated against the contract as the admin account with no secret and nothing sent, errors 7, 6, 8, 6, and 13. Customer exit, omitted-customer historical exit, and fake claim simulate claim_exit |
| Honest limitation | Testnet only. Not audited. No real funds. No pilot partner. The vault is custodial with an enforceable exit: the operator can withdraw epoch surplus and can publish a root that omits a customer, but that customer can still claim against an older epoch that included them, and pause cannot block the claim. A balance that never entered any published epoch cannot claim, and a historical claim still needs pooled funds and accounting total to cover it, so paying out inflated balances to others first can leave the pool short. Epoch, payout, and paid records live at maximum protocol TTL and anyone can refresh them, but they still expire if nobody refreshes for the full maximum window. Sibling sums in an inclusion proof reveal aggregate subtree sums. Virtual balances are an off-chain ledger anchored to on-chain events. |

| Customer deposit page with QR and live status | [deposit.html](https://ajengayukusu.github.io/muxport/deposit.html?asset=USDC&id=3001&amount=5&label=Monthly%20dues) derives the W address in the browser, shows exact amount and QR, watches public RPC events for that customer ID, and builds a fresh link per customer. Source `src/deposit.ts` |
| Scale evidence | [docs/BENCHMARKS.md](docs/BENCHMARKS.md), rerun with `npm run bench`: about 450,000 deposits reconciled per second across 10,000 accounts, 100,000-customer liabilities tree in about 0.9 s, 17-step inclusion proofs |
| Security model, stated plainly | [docs/SECURITY.md](docs/SECURITY.md): prevented, detected, bounded, and not prevented, threat by threat, plus what production still needs |
| Treasurer integration example | `node examples/treasurer.mjs` issues member accounts, prints deposit links, reconciles exact then duplicate fail closed, and reads the published USDC liabilities epoch from chain. `node examples/treasurer-webhook.mjs --selftest` proves the webhook receiver: exact credited, duplicate and unknown queued for refund |
| Judge-reproducible test run | [docs/CI.md](docs/CI.md): clean clone, no secrets, TypeScript tests, SDK tests, treasurer webhook selftest, and Rust contract tests, 67 passed total, with the GitHub Actions workflow ready to enable, activation blocked by token workflow scope, not claimed active |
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
   A publish may raise the total only by pooled inflow since the
   previous epoch snapshot, so paid balances cannot resurrect.
   Epoch, payout, and paid records sit at maximum protocol TTL,
   extended on access, and the permissionless refresh function lets
   anyone, including the customer, extend them again.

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

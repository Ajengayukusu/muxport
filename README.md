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
balance, and withdraw cannot push the pooled balance below the published
total. Each customer verifies their own balance is inside the on-chain
root. A cheating operator who omits a customer is caught by that
customer, because their inclusion proof stops verifying.

**Live demo: https://ajengayukusu.github.io/muxport/** No wallet and no server. Your browser creates a fresh testnet payer, Friendbot funds it, and every payment is a real Stellar testnet transaction to a W address on the vault below.

**Demo video, 1:23: https://youtu.be/0d_7II1go2U** MuxPort: One Soroban Vault, Every Customer Gets Their Own Deposit Address.

![MuxPort manifest ledger](docs/cover.png)

## Ready now / Proof

| Claim | Proof |
| --- | --- |
| Vault contract deployed on Stellar testnet | Contract `CAB4JOFBSJR2HOVQ6AHYDJNKMYV54SR6A5HUCMG44CUTRSMQZ7GY4NAB`, deploy tx [de1e34ee](https://stellar.expert/explorer/testnet/tx/de1e34eedde86f0f6663e14d2542d2e3a1ed3932240e3a37d97710b5cff42eca), initialize tx [dc6f864f](https://stellar.expert/explorer/testnet/tx/dc6f864f2edf24290259185e144a8a7d96c113e7c7c5a17d3d8af465f633ff2b) |
| SAC transfer to a W muxed contract address carries `to_muxed_id` in the event | Exact credit tx [91952089](https://stellar.expert/explorer/testnet/tx/91952089e11f2fb7aa7f0c998b155d8986401c04ab294442691dac3f7eb101d7), 2 XLM to account 2001, outcome credited. Second customer tx [1e976e77](https://stellar.expert/explorer/testnet/tx/1e976e77d4c72ffae03fe8b44d2b8aff8afa702300e17c6c6215683071a4ac59), 3 XLM to account 2002 |
| Duplicate payment fails closed and refunds | Duplicate tx [c705c25a](https://stellar.expert/explorer/testnet/tx/c705c25ace3d90bc2ecbadff7cca9629b9f05d20f13d387bf1223cbdce499ad7), refund tx [f3140091](https://stellar.expert/explorer/testnet/tx/f31400910b50655cb88bdaf6d41e9c0a7d7898eac8eaab2072025e0d538957ef) |
| Unknown ID payment is never guessed | Tx [940d2a6e](https://stellar.expert/explorer/testnet/tx/940d2a6ed96d741e4e8251d63337a33dcd41ad19d99f1045524b65f90a42efa9), ID 999999, outcome unmatched, refund queued |
| Proof of liabilities published on chain | Epoch 1 tx [ddcae27b](https://stellar.expert/explorer/testnet/tx/ddcae27b9c4a7040881a592dd5c156ac3fc289b2cc5b7c352157db82e9833344), root `fde35846260d736dfb704c6b9c92586e1b665cb6ba3c764322b3d1f84d1bdf22`, total 5 XLM owed to 2 accounts, pooled 6 XLM. Latest epoch 3 tx [e6cf43e7](https://stellar.expert/explorer/testnet/tx/e6cf43e74f82a259326345445d940ae3080d57e0abb7ee0dbbf90216ae3367ec), 7 XLM owed to 4 accounts, pooled 7.5 XLM |
| Customer inclusion proof verifies against the on-chain root | `npm run proof` verifies both customers, included true, solvent true. The public demo button Verify operator epoch proof checks operator account 2001 against the liabilities epoch already published on chain. A visitor demo balance is not in that epoch and is not claimed as verified there |
| Operator attacks are rejected | Hide a balance: victim proof fails against the cheating root. Inflate total owed above the pooled balance: contract simulation rejects with error 7. Drain one stroop below the published total: contract solvency lock rejects with error 6. All three run in `npm run proof`, as buttons in the local operator demo, and in the Attack the operator panel on the public demo |
| Operator withdraw of surplus above liabilities | Tx [703249b3](https://stellar.expert/explorer/testnet/tx/703249b3aff6200467cdd5fe4f99189d6eee7e86d49e0310dedcbb078936bdcf), 0.5 XLM, pooled balance stayed above the published total |
| Ledger recomputes from chain events alone | `npm run verify` reads SAC transfer events from the public RPC and compares the recomputed ledger with the operator state |
| Contract safety cases | 12 Rust tests in `contracts/vault/src/lib.rs`: double initialize, overdraw, zero and negative withdraw, paused withdraw, unauthorized withdraw, uninitialized calls, publish and read back liabilities, inflated liabilities rejected, withdraw below liabilities rejected while surplus works, unauthorized publish rejected |
| Engine and liabilities safety cases | 26 TypeScript tests, including second-asset configuration and W address cases: exact, partial accumulation, overpaid excess, duplicate, expired, unknown ID, no ID, idempotent replay, refund marking, ledger recompute, receipt tamper cases, Merkle sum inclusion for every customer, tampered balance, tampered root, inflated and deflated total, hidden customer caught, shrunk balance caught, single and empty tree, duplicate IDs, solvency check |
| Agents can drive the same flow | MCP server in `src/mcp.ts` with create_virtual_account, expect_payment, check_deposit, get_balance, get_receipt, request_refund, publish_liabilities, verify_my_balance |
| Public demo runs real testnet payments in the browser | https://ajengayukusu.github.io/muxport/ creates a fresh payer, funds it with Friendbot, pays wrong, exact, duplicate, and unknown-ID amounts to W addresses, reads each SAC event back from the public RPC, and reconciles fail closed. Operator-only refund, publish, and withdraw are shown as real proof transactions, never fake buttons. Demo accounts are browser-issued, so operator sync queues those deposits for refund as unmatched, which is the fail-closed rule on real chain events |
| Second asset: Circle USDC on testnet | USDC vault `CAFIYU66LYAVFSHTI4VGVYI6F34ZST3LVOX24LALC3K6QO5UXBTHL2IP`, issuer `GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5`, SAC `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`. Exact 5 USDC to account 3001 credited tx [5aacdd24](https://stellar.expert/explorer/testnet/tx/5aacdd241aeb1ba6e5583efc3b6ecc620650fe3042b69239f1eed3b38115e659), duplicate fail closed tx [f89f7a97](https://stellar.expert/explorer/testnet/tx/f89f7a97c36d6e3b5ba66e23c6bca6f170b56f91c4462b4e634fadc246e3c277), USDC liabilities epoch 1 tx [042d5726](https://stellar.expert/explorer/testnet/tx/042d5726b69b71f532751a9e8a21c9e8827d45d46e84c74c919bb94592426cb9), 5 USDC owed to 2 accounts against 10 USDC pooled, inclusion verified. Full log in `docs/usdc-proof.json`, rerun with `npm run proof:usdc` |
| Client SDK for other developers | `packages/sdk` (`@muxport/sdk`): issue virtual account, expect payment, reconcile fail closed, pay, read and verify liabilities for XLM and USDC. Install from the repo tarball, see `packages/sdk/README.md`. Example and 5 SDK tests run green, and a clean consumer install from the packed tarball was verified |
| Operator attacks clickable on the public demo | Attack the operator panel on https://ajengayukusu.github.io/muxport/ : hide a customer is recomputed in the judge browser from the published epoch leaves and the victim proof fails, inflate total owed and drain below liabilities are simulated against the vault contract as the admin account with no secret and nothing sent, and the contract rejects both, error 7 and error 6 |
| Honest limitation | Testnet only. Not audited. No real funds. No pilot partner. The vault is custodial: the operator admin key can withdraw the surplus and can publish a root that omits a customer, but the omission is detectable by that customer and withdraw below the published total is blocked on chain. Sibling sums in an inclusion proof reveal aggregate subtree sums. Virtual balances are an off-chain ledger anchored to on-chain events, and the shipped verifier recomputes them from the event stream. |

Full proof log: [docs/PROOF.md](docs/PROOF.md)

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
   rejects a total above the pooled balance, and blocks withdraw below the
   published total. Customers verify inclusion against the on-chain root.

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
- `test/` engine and receipt tests

## License

MIT. See [LICENSE](LICENSE).

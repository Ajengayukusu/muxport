# MuxPort proof log

All entries are Stellar testnet. Explorer base:
https://stellar.expert/explorer/testnet/tx/

## Deployment, 20 Dec 2026

- WASM upload tx: e0eaf9659e030bd516ca1a1b980524d6710e26871c296b3312a60908a268937d
- Vault deploy tx: 69fbc97a0a07c01cebae26f8f40a0de1430219295bf6b6ac3cf727b561d2f677
- Vault contract: CA6S7FGH3LATN52I323DIOS6CS76PC6VA6OSCT3TW677UOAQS43SYCRX
- Initialize tx: ca0a10180cf8ad89142fc91119ed0f946a5a2c8bba02c8a5fbc52b3a2f4ee438
- Admin: GACLQHY4CJRQ5O6K7LZXBBJPOTJCEC3ED6TBXDSSAOGOIDW2CCCXJYQ5
- Demo payer: GAECFNM7FN7MA24HWOKXF2ZO45XSZNJAX7T3FJ6V37HNBIBSZDMYAYZJ
- Asset: native XLM SAC CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC
- Toolchain: Rust 1.100.1, wasm32v1-none, Stellar CLI 30.1.0, soroban-sdk 30, @stellar/stellar-sdk 17.5.0

## Kill gate spike

- SAC transfer of 1 XLM to W address for muxed ID 1001:
  WA6S7FGH3LATN52I323DIOS6CS76PC6VA6OSCT3TW677UOAQS43SYAAAAAAAAAAD5FY54
- Tx: 699f6dd211d5d5254586d485996be9331c21d4c5cb94365de9b0769f64da1371
- Ledger: 6339268
- Event read back from RPC: topics transfer, payer, vault, native.
  Data: amount 10000000, to_muxed_id 1001. Kill gate passed.
- The engine later classified this deposit unmatched, because no account
  1001 exists. It sits in the refund queue. That is the fail-closed rule
  working on a real deposit.

## Full cycle proof, npm run proof

- Virtual account 2001, Proof Customer.
  W address WA6S7FGH3LATN52I323DIOS6CS76PC6VA6OSCT3TW677UOAQS43SYAAAAAAAAAAH2HXKK
- Expectation: 2 XLM, one hour.
- Exact payment tx: 7a39c3469ba18385cecc6bf27ec8164da0055d84ba6a735c9faee6fa767e227a
  Ledger 6339279. Outcome credited. Signed receipt rcpt-7a39c3469ba1-0 verifies.
- Duplicate payment tx: 967a1a4fc3855fc1304d157ab753b4d2261bbc1758c472509dc1f36b3c8d9059
  Ledger 6339280. Outcome duplicate, refund queued.
- Unknown ID 999999 payment tx: 6badf4cfde263e6216159189155133634082cb974fd1f38e9f13da70eed75dc7
  Ledger 6339281. Outcome unmatched, refund queued.
- Duplicate refund tx: 85405e298672be69815e0984d2025b30e395379f7ef9ee6f8ae4b65dbe0877f9
  Ledger 6339282.
- Operator withdraw 0.5 XLM tx: 2d19fbe6c6d98ecfb1efaaf44b526c64bdff66a803724c1f699c420d6d3dbf30
  Ledger 6339283.
- Vault balance after proof: 35000000 stroops.

## Browser end to end, Playwright

- Issued account 2002 for Judge Demo in the page, registered a 2 XLM
  expectation, paid exact, balance showed 2 XLM, paid again, manifest
  showed CREDITED and DUPLICATE stamps, zero console errors.
- Credited tx: 1c9c20cf84b512dc96893577c095a23d9fbbdb2260836a10c6f4cfd1bd892825
- Duplicate tx: b2ac596834e70fabf6b50ecff7aa0c42c88fec30eccbf487f8d7f94f4d28c4cb
- Screenshots: docs/screenshots/desktop.png, mobile.png, e2e.png.
  Cover: docs/cover.png.

## Tests

- Contract: cargo test, 8 passed, 0 failed.
- Engine and receipts: npm test, 14 passed, 0 failed.
- TypeScript: npx tsc --noEmit, clean.
- Verifier: npm run verify recomputed the ledger from public RPC events
  and matched the operator state.
- MCP: initialize and tools/list over stdio returned the six MuxPort tools.

## Not yet done at that point, all closed later in this log

- Public repo. Waiting for Ajeng approval to publish.
- Live hosted demo URL. The demo runs locally today.
- Demo video. Optional in the rules, later published, see final section.
- DoraHacks registration and BUIDL submission. Fields go to Ajeng first.

## Proof of liabilities upgrade, 20 Dec 2026

Critical judge review first: docs/JUDGE-REVIEW.md. Biggest hole was
custodial trust confessed in the footer with no solvency proof.
Upgrade: Merkle sum tree over every virtual balance, root and
total published to the vault contract, contract rejects a total
above the pooled balance, withdraw blocked below the published
total, customer inclusion proof against the on-chain root.

- WASM upload tx: ed91eb7a71649ff1b40948a62c2bcb2a7d9afa49b3fc3a2122790fa3f530705f
- Vault deploy tx: de1e34eedde86f0f6663e14d2542d2e3a1ed3932240e3a37d97710b5cff42eca
- Vault contract: CAB4JOFBSJR2HOVQ6AHYDJNKMYV54SR6A5HUCMG44CUTRSMQZ7GY4NAB
- Initialize tx: dc6f864f2edf24290259185e144a8a7d96c113e7c7c5a17d3d8af465f633ff2b
- Previous vault CA6S7FGH3LATN52I323DIOS6CS76PC6VA6OSCT3TW677UOAQS43SYCRX
  remains on testnet with its earlier proof cycle. The demo and
  config now point at the new vault.

Full cycle on the new vault, npm run proof:

- Exact 2 XLM to account 2001 credited, tx
  91952089e11f2fb7aa7f0c998b155d8986401c04ab294442691dac3f7eb101d7, ledger 6340811.
- Duplicate 2 XLM fail closed, tx
  c705c25ace3d90bc2ecbadff7cca9629b9f05d20f13d387bf1223cbdce499ad7, ledger 6340812.
- Unknown ID 999999 unmatched, tx
  940d2a6ed96d741e4e8251d63337a33dcd41ad19d99f1045524b65f90a42efa9, ledger 6340813.
- Exact 3 XLM to account 2002 credited, tx
  1e976e77d4c72ffae03fe8b44d2b8aff8afa702300e17c6c6215683071a4ac59, ledger 6340814.
- Duplicate refund tx
  f31400910b50655cb88bdaf6d41e9c0a7d7898eac8eaab2072025e0d538957ef, ledger 6340815.
- Liabilities epoch 1 published, tx
  ddcae27b9c4a7040881a592dd5c156ac3fc289b2cc5b7c352157db82e9833344, ledger 6340816.
  Root fde35846260d736dfb704c6b9c92586e1b665cb6ba3c764322b3d1f84d1bdf22,
  total 50000000 stroops owed to 2 accounts, pooled 60000000.
- Both customers verified included and solvent against the
  on-chain root.
- Attack hide account 2002: cheating root differs, victim proof
  verifies false, caught true.
- Attack inflate total to 70000000 against pooled 60000000:
  contract simulation rejected, HostError Error(Contract, #7).
- Attack drain 10000001 stroops, one stroop into customer money:
  contract simulation rejected, HostError Error(Contract, #6).
- Surplus withdraw 0.5 XLM tx
  703249b3aff6200467cdd5fe4f99189d6eee7e86d49e0310dedcbb078936bdcf, ledger 6340817.
  Pooled balance after: 55000000 stroops, still above the total.

Browser end to end on the new vault: Judge Demo account 2003 paid
2 XLM exact and credited, liabilities epoch 2 published tx
a5cb3572e9e06e49ffca89a8c39bf36735036e65da6caf28935e633d7ea3532b,
7 XLM owed to 3 accounts. Verify, hide, inflate, and drain buttons
all returned the expected verdicts, zero console errors. Epoch 3
published tx
e6cf43e74f82a259326345445d940ae3080d57e0abb7ee0dbbf90216ae3367ec,
7 XLM owed to 4 accounts, pooled 7.5 XLM, account 2001 inclusion
verified true. Screenshots and cover regenerated in the bold
signal-flag palette.

Tests after the upgrade:

- Contract: cargo test, 12 passed, 0 failed.
- TypeScript: npm test, 23 passed, 0 failed.
- TypeScript: npx tsc --noEmit, clean. Production build clean.
- Verifier: npm run verify, 4 chain events, ledger recomputes.
- MCP: tools/list returns 8 tools including publish_liabilities
  and verify_my_balance.
- Deploy package: production build run with env-only secrets and a
  missing config file path. Health 200, state 200, withdraw
  without token 403, payment above cap 429, verify-balance 200.
  Docker itself is not installed on the build VM, so the image
  build is not yet proven. See docs/DEPLOY.md.

Still not done at that point, all closed later except BUIDL submission:
public repo, hosted public URL, demo video, DoraHacks registration.
Ceiling re-rated in docs/JUDGE-REVIEW.md at about 78 of 100, not
a podium claim.

## Public GitHub demo, 20 Dec 2026

Ajeng decision: full GitHub is fine as long as the build is not
generic. The public demo is GitHub Pages, no external hosting:
https://ajengayukusu.github.io/muxport/
Source: https://github.com/Ajengayukusu/muxport

The Pages demo holds no operator secret. The visitor browser
creates a fresh testnet payer, funds it with Friendbot, issues a
virtual account on vault
CAB4JOFBSJR2HOVQ6AHYDJNKMYV54SR6A5HUCMG44CUTRSMQZ7GY4NAB,
registers a local expectation, and pays the W address with real
SAC transfers. Each transfer event is read back from the public
RPC and reconciled in the browser: wrong amount and duplicate
fail closed into the operator refund queue, exact credits,
unknown ID is unmatched and never guessed. The liabilities
button reads the published root from the contract and verifies
the account 2001 inclusion proof from docs/liabilities-proof.json
against that on-chain root. Refund, publish root, and withdraw
stay operator steps and are shown as real proof transactions.

Chain proof of the exact browser flow, fresh payer
GDGOTPXBIL6MKCPBKYBEQTMOJIGGBKK2ITIBAEXX54WJKH7BCLZ5HOLQ,
virtual account 463848064:

- Wrong amount 2.5 XLM against a 2 XLM expectation, tx
  5471db73e34c03e7caf2f93197e3a86f27fd4c5d638f6dd1677302dda3e03478,
  event to_muxed_id 463848064 amount 25000000, credited 0.
- Exact 2 XLM credited, tx
  cfe1f222ef44e2b653e14f69983328b0bbdde6cb74eb232885f9784ea1a8ba06,
  event to_muxed_id 463848064 amount 20000000.
- Duplicate 2 XLM fail closed, tx
  ce050f08106cf33be088df80264b711ed211314791fc7a4eab345bdfb59c8c8e.
- Unknown ID 999999 unmatched, tx
  d5782eb6f0e2dafa1d27557ac3eba292fc2d89795c933059c2bc4f85f1cf4927.
- Liabilities epoch 3 read from the contract, root
  d6f1eb76b802e7839ae358aa42bf56a2c64b58137197cc086fb2956fddb977b7,
  total 70000000 stroops, account 2001 inclusion verified true.


## Second asset, SDK, and operator attack panel, 20 Dec 2026

Circle USDC on Stellar testnet, issuer
GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5 and SAC
CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA, verified
against Circle and Stellar developer docs. Its own vault contract
CAFIYU66LYAVFSHTI4VGVYI6F34ZST3LVOX24LALC3K6QO5UXBTHL2IP, deploy tx
62af7e19ced900fdfd2fea40447a51106ba085c6dd49c440c1e44dff1097863d,
initialize tx
9e5da543c94ba14e0124330efb1b55bc84d74e36554d496ce0d93fcae4377dda.
Payer trustline tx
b5eb948c5e66e0394d34ef094a6090d5970d224a96a7bbbc8d2f071469f7cfb0,
bought 20 USDC on the SDEX in tx
4f59a42f574525366c57a56e48e3bec98024dba8b19d5c4075d8b44355c0b505.
Exact 5 USDC to account 3001 W address
WAFIYU66LYAVFSHTI4VGVYI6F34ZST3LVOX24LALC3K6QO5UXBTHKAAAAAAAAAALXFFJK
credited in tx
5aacdd241aeb1ba6e5583efc3b6ecc620650fe3042b69239f1eed3b38115e659.
Duplicate 5 USDC failed closed in tx
f89f7a97c36d6e3b5ba66e23c6bca6f170b56f91c4462b4e634fadc246e3c277,
credited 0, refund queued 50000000 units, reconciled from RPC
events alone. USDC liabilities epoch 1 published in tx
042d5726b69b71f532751a9e8a21c9e8827d45d46e84c74c919bb94592426cb9,
root e4efc51810a4cc70a511e3925498aa4ef459b863fd647e87805b118cff2c0aac,
5 USDC owed to 2 accounts against 10 USDC pooled, account 3001
inclusion verified true. Inflate simulation rejected with contract
error 7, drain simulation rejected with contract error 6. Machine
readable log: docs/usdc-proof.json. Rerun: npm run proof:usdc.

Client SDK in packages/sdk (@muxport/sdk): issue virtual account,
expect payment, reconcile fail closed, pay, read liabilities, verify
liabilities, for XLM and USDC. Not published to npm. Install from
the repo tarball per packages/sdk/README.md. Verified: 5 SDK tests
green including a live USDC liabilities read, the bundled example
runs, and a clean consumer project installed the packed tarball and
read the USDC epoch from chain.

Operator attack panel on the public demo: hide a customer balance is
recomputed in the judge browser from the published epoch leaves and
the victim inclusion proof fails against the cheating root, which is
detection, not prevention. Inflate total owed and drain one stroop
below liabilities are simulated against the vault contract as the
admin public account, no secret, no signature, nothing sent, and
the contract rejects both, error 7 and error 6, verified with the
same simulation calls the page makes. The USDC epoch proof button
reads the USDC vault root from chain and verifies account 3001
inclusion in the browser.

## Public surfaces, 20 Dec 2026

- Live demo: https://ajengayukusu.github.io/muxport/, real testnet
  payments from the judge browser, operator attack panel and USDC
  epoch proof clickable, no wallet and no server.
- Source: https://github.com/Ajengayukusu/muxport, public, MIT.
- Demo video: https://youtu.be/0d_7II1go2U, public, 1:23, title
  "MuxPort: One Soroban Vault, Every Customer Gets Their Own Deposit
  Address".
- DoraHacks registration completed 20 Dec 2026. BUIDL submitted
  20 Dec 2026 after Ajeng approved every field:
  https://dorahacks.io/build/55676
- Tests: 26 TypeScript tests, 5 SDK tests, 12 contract tests,
  TypeScript compiler clean.
- Honest limits unchanged: testnet only, not audited, no real
  funds, no pilot partner, custodial by design, omission from a
  new liabilities root is detectable by the omitted customer, not
  prevented.

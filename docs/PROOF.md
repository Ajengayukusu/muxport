# MuxPort proof log

## Final state first, 29 Dec 2026

Final XLM vault `CCJI6PQU56KL2AULIVB22QD2IYWDBRZ3XLBM6HR5SMPIAZXUZDFTK2QW`,
final USDC vault `CBXZ2MAGFBRAXVQO7CFPVRD63R5LDHR56LB77N4OLMMFSU2PWKEKTTUD`,
WASM SHA256 `6f78cca4838249fcec0b79bb31af096d2422259ca953a122b58636f79b4ffe01`,
84 tests pass (38 TypeScript, 11 SDK, 35 contract). Paused exit
`26423ab326bdf7bcbd2ce4257e4b3c3828a3f8140754eb5987ba8a671807e3fe`,
omitted customer historical claim
`a2025c95d75cfd777141c0ddc8bac5c117a34fa413f081f925e8e16049e5396a`.
Live demo: https://ajengayukusu.github.io/muxport/?v=muxport1
Demo video: https://youtu.be/i7Qi_lqaf8E
Final improvement pass 29 Dec: verified initial attribution
(`docs/attribution-proof.json`, epoch-1 credits reproduce the
published root), TTL keeper with monitoring and resumable runs
(`docs/keeper-proof.json`), internal security review
(`docs/SECURITY-REVIEW.md`), pilot status honest
(`docs/PILOT.md`).
Sections below marked previous or dated earlier are historical records;
the final technical closure section at the end is the current proof.

All entries are Stellar testnet. Explorer base:
https://stellar.expert/explorer/testnet/tx/

## Previous live vaults, enforceable exit, 28 Dec 2026

Round 3 closes the last two contract holes and adds the
differentiator: a customer inside a published epoch can exit
directly from the contract without the operator.

1. Payout registry. register_payout needs both signatures, admin
   who issued the customer ID and the payout address proving
   customer control. change_payout needs the old payout signature
   and the new payout signature; the admin cannot redirect a
   customer payout. Settle and claim_exit pay only the registered
   address: unregistered error 12, wrong recipient error 13.
2. Root transition verification. The contract recomputes the
   fresh root from the proof path with the reduced leaf and
   rejects a supplied root that differs, error 14. No other
   balance can change inside a settle or claim.
3. claim_exit. The customer proves their balance in the published
   root, signs with the registered payout address, and the
   contract pays them and lowers the total atomically. No admin
   authorization in the path. Double claim with the old proof
   fails error 10 because the root moved. Honest bound: claims
   cover published epochs only; a customer omitted from the root
   cannot claim against it, omission stays detectable.

Contract tests: 24 passed. TypeScript tests: 29 passed. SDK
tests: 5 passed. Total 58 passed, 0 failed. Judge-reproducible run in docs/CI.md covers all suites plus
the treasurer webhook selftest from a clean clone.

- XLM vault: CBGZPKTEGJMMZ2BEVL7VBH36BRJXC7AM3F5CEFEPKGJGB265ECD56YKH
  deploy tx 018fb5f7e875a7ff75815b892eb03e77fc3c78e0b681bc9a2af6da1fe99f54c9,
  initialize tx 5056fe0a18bdc1e8b7fbc9f34503b9d9b609c7ead1627cd2820f8dfbe94eca2d
- USDC vault: CA5PZT2JA7JKOZROLOQPN3Z26DDYF4EY5K5DAYQK6LBHQYYI4ZGVS25A
  deploy tx 68be530633586931552cf41d0ce928556cc1be28d5f016321bafe3e9202fff80,
  initialize tx 65e7d915e907ff01216203059ee5b971a58526920e7873a6f5659229dbb2e902

XLM full cycle, every step a real transaction: exact 2 XLM to
2001 credited tx
aa7c7b55c3e69e3a49a74aea1446daaaaeace38e3af4fee0733412771c1260f9,
duplicate fail closed tx
c21dc657f90fbd00001423c239c9036080bb70f16b6461d7e7a6f10a4a1a8e48,
unknown ID 999999 unmatched tx
f5fa722c776375943e6a949f15ffd21a51965d671452433969a2d0587fca36c2,
second customer 3 XLM to 2002 credited tx
239b89a3d397b49150ef2fdec0e7e1428a3c69ee9423e3c38a0deca01456ea67,
duplicate refund tx
64d32c1ee9c2619d32967d844f83a24166cc6936fecd42f577ae2f63c986b252.
Payout registration 2001 tx
2ac322f5674de8cb19ba7a9e27b918f4ba231383c4bc6b83848f5e5c4e0e99c3
and 2002 tx
87e980f2e4400c868e7ef95e42b1759f7f7389d2ac323adaa9799c34136e7d87,
each signed by admin and payout address. Epoch 1 tx
dc235d7c12cd2ed0829fb19a043122900e8e11473f9f249bd7e14cb41c79857f,
5 XLM owed to 2 accounts against 6 XLM pooled, both included,
solvent. Inflate rejected error 7, drain rejected error 6 in
simulation. Surplus withdraw 0.5 XLM tx
e9354956059721d2e0fa59924cf0cb40942109e24cc8412acddeed79135dd15e.
Settle 2001 in full to its registered payout tx
60ab9edad5f2cf53290d226c3d95903ee74163cfb614f8b51484e21038e9b25f,
epoch 2 total 5 to 3 XLM, pooled 3.5 XLM. Fresh 1 XLM deposit tx
1297caf215410b8a2540298c885e6752957eff93ea040a086cf967a673b0f019,
stale withdraw rejected error 6, epoch 3 republished tx
977b289704bfbf25ec3e44d6bf0c45bfad0e0d28c608e23d8b21460c8648e200,
4 XLM owed against 4.5 XLM pooled. Settle to operator simulated
rejected error 13. Tampered fresh root simulated rejected
error 14. Customer exit: account 2002 claimed 1 XLM directly
from the contract tx
375431dcb0696c3c6a381a39a62077f73ef3943e924badd87bb150ba53f81147,
signed only by its registered payout address, epoch 4 total
4 to 3 XLM, pooled 3.5 XLM. Double claim with the old proof
simulated rejected error 10.

USDC full cycle: exact 5 USDC to 3001 credited tx
79fa37e1c9c0363f27a2050aaaffa4d7fe427319ee64992ba709959f4515c2c1,
duplicate fail closed tx
ba68ce5dbe926fd453f788773bbd5dad76fe9e989a7e7f46533a90392ec060dd,
epoch 1 tx
49dd7306bc9939dfc4f6e24449af485ad134fdc864acf637df14c48892495d16,
5 USDC owed to 2 accounts against 10 USDC pooled, inclusion
verified, inflate error 7 and drain error 6 rejected.

## Previous vaults, proof-bound settle and stale-epoch lock, 28 Dec 2026

A second outside review found two more real holes, both verified
in our own code before fixing. First, settle took recipient,
amount, and fresh root from the admin with no on-chain check that
any customer was owed that amount. Second, deposits landing
after a published epoch looked like surplus against the stale
total and could be withdrawn before the next epoch.

Fixes, both in the contract and redeployed. Settle now verifies
the customer Merkle inclusion proof against the previous root
on chain, using the exact leaf and node preimages from
src/liabilities.ts, rejects bad proofs with error 10 and amounts
above the proven customer balance with error 11, and keeps the
account count fixed. The recipient stays operator named and
visible in the Settled event with the customer ID, not
prevented, because virtual accounts have no on-chain payout
registry. Each epoch now stores the pooled balance snapshot,
withdraw may only take surplus that existed at epoch time, and
withdrawing spends the snapshot down, so fresh post-epoch
deposits stay locked until the next epoch. Contract tests: 19
passed, including real tree vectors, bad proof rejected, amount
above proven balance rejected, fresh deposit locked, and settle
does not unlock a fresh deposit.

- WASM upload tx: 5def2b3b07c04d6c6ec107108fc251ef4cb8082f60845e5abfab2344ee4cb76
- XLM vault: CCIEB7ADLLDHNGB7L3XKWHGW35A3URPKX5HPFO272GZODZYG7ZGWJ4RR
  deploy tx d180d27922324adb786288bf559f474fbfd37230dea954337c98cf24bd8397fb,
  initialize tx 31398d4c685d4faa4e7428a107c05481966fe0945725669a85960d5f29c9aec6
- USDC vault: CBPZKA6IVTDLG5QMT2D2NY3DXG3JWY4ETEFOXVYW3C5EMQOX2Y6TB2ZB
  deploy tx 10cb4e6f207c04d6c6ec107108fc251ef4cb8082f60845e5abfab2344ee4cb76,
  initialize tx 235bfeccc0900cf51e8198636e2f941c308e4712863579f6274a72d4cfe67749

XLM full cycle on the current vault: exact 2 XLM to 2001
credited tx
059d86afdf63cdd6f7fc2f0548d368b40418f9f538e58096d3cf40d9bd72dc40,
duplicate fail closed tx
cc65e60670db5cc62fda4fe0b95a80a38df70b8e4c5ad890f0a5d0f4d868c6a9,
duplicate refund tx
98ea5c228929c442c5d94fc4cb53974f44e0fb10c284c01f6a94c3be7b3d42b6,
unknown ID 999999 unmatched tx
2a9ea4db663afdd6acc6fbea670d7f314195f1cdd839ac9f571d1623dfb286ab,
exact 3 XLM to 2002 credited tx
e81d46529a9a7d2fecd5ca27ba6c639be8aef44a5e0abf2d38a6a0ce9de232c1,
liabilities epoch 1 tx
1a0efedb1bd9c6e170caf8bba18c5656cf1e46b489496df6f4f89ba1f5fc718b,
5 XLM owed to 2 accounts against 6 XLM pooled, both customers
included and solvent. Inflate rejected error 7, drain rejected
error 6. Surplus withdraw 0.5 XLM tx
ec22395e8e730e2249a5180ee7231b30503bf0f70d8340dcf1d1bcffeb8fbe5d.

Proof-bound settle: settling account 2001 paid 2 XLM out and
lowered the total 5 to 3 XLM atomically, epoch 2, tx
22cf93766bc68baf4a296029da66f6c4f5f8f55c7d296021644ee07181e19a67,
with the inclusion proof verified inside the contract. A fresh
1 XLM deposit to 2002 then landed after the epoch, tx
0f8a9491205494315ee01940abd908265ad594fce7c3c22eebf183575860d8c3,
pooled 4.5 XLM against 3 XLM owed, epoch snapshot held 3.5 XLM,
withdrawable only the 0.5 XLM epoch surplus. Simulating a
withdraw of 0.5000001 XLM against the stale total was rejected
with error 6. Epoch 3 republished including the fresh deposit,
tx 7eeb33a5704fcbc142c9bc3c14d68ac7f16dbba6ccb426934d9c90b4dbb56713,
4 XLM owed to 2 accounts against 4.5 XLM pooled, both customers
included and solvent. Settling 0.1 XLM of account 2002 proven
4 XLM balance to the operator own address simulated
successfully, as disclosed: proof bound, amount capped,
recipient visible, not prevented. The demo attack panel now has
six buttons: hide, inflate, drain, lower, stale epoch, and
settle to operator.

USDC full cycle on the current vault, npm run proof:usdc: buy
tx 0a4b1b6cfb6fca924e4849b79c665f651ed1ce840cb3c83ddbb6279b6e45c802,
exact 5 USDC to 3001 credited tx
b14e0f97d0a5d37fdf003b6303142a237e98f0dd528d6123143e5a39b9867aec,
duplicate fail closed tx
2bb7eabf410a46e624c332be4759f5e72ee3362d89f8731dbd40adf9a983cb30,
liabilities epoch 1 tx
74a8f8b716cb60cd8f33bd4d5deb65637eb84659d3b94677ceed49c8b003e939,
5 USDC owed to 2 accounts against 10 USDC pooled, inclusion
true, inflate and drain simulations rejected error 7 and 6.
Machine readable log: docs/usdc-proof.json.

Current tests: 29 TypeScript tests including seeded property
tests over 300 randomized deposit storms and settlement payout
balance subtraction, 5 SDK tests, 19 contract tests, TypeScript
compiler clean. Total 53 tests.

Honest limits unchanged: testnet only, not audited by a third
party, no real funds, no pilot partner, custodial by design. An
operator can still settle a proven balance to an address they
control, visible on chain in the Settled event with the
customer ID, and can omit a customer from a new root,
detectable by that customer. MuxPort proves deposit attribution
and published solvency with a lock the operator cannot talk
down, drain against a stale epoch, or settle beyond a proven
balance, not trustlessness.

## Previous live vaults, hardened 28 Dec 2026, superseded below

An outside review found two real contract holes, both verified in
our own code before fixing: initialize did not require the admin
authorization, so a fresh vault could be claimed between deploy
and initialize, and publish_liabilities could lower the total, so
the operator could talk the solvency lock down before draining.
Both are fixed, tested, and redeployed. Sections below this one
are the dated history on the previous vaults.

Fixes: initialize requires admin.require_auth. publish_liabilities
rejects a total below the previous epoch total with error 8. The
total only decreases through settle, which pays a named recipient
and lowers the total by the same amount atomically, emitting a
Settled event. Contract tests: 16 passed, including initialize
without auth rejected, publish cannot lower total, settle pays
and lowers atomically, settle above total rejected.

- WASM upload tx: 1423bf1b4e86c41c6b433ecbd974678584f993aa16ff15eeca500f852c975d2a
- XLM vault: CC6NOIDWVF7EZVG6U7C64YFN42OXEOW6KMFPXUEIJKQ5GQZNJQBIEZFP
  deploy tx 8ecf51743ef5963fd96ce0c2469bf7bf070e297093aa00013434820f19d52021,
  initialize tx ce606dec0e8fce411d046a8eb5163c5c3883df04342ddbf909f787302658cd5d
- USDC vault: CANEAZT6RZ6SEF44RVUPY4C24G23AQMPLAZXBO574UTEIHBR4GZZD4GW
  deploy tx cfaf88566efecc89a59756010b16d083f7e500f1e4feb88abf77d2a78644b6f1,
  initialize tx d06b1578bd992459c7dbfee0ae77792d28bddc26026ece3d5f41c8190ad12c41

XLM full cycle on the hardened vault, npm run proof:
exact 2 XLM to 2001 credited tx
eb3c8e4dd7b3a6478125bee0449da0ec62eea7ebfce0d87601c91e62155d6f1f,
duplicate fail closed tx
e42b5d8a20e860d9d02e986f44a9459ba3dfc62edc03e7f911a41d9cf08e5823,
unknown ID 999999 unmatched tx
f9cd324df09d4add6512bb0e9b17c83753dbc1c7e72b564323daef8d77aa578e,
exact 3 XLM to 2002 credited tx
c8211a5addb0c7a72adf8888e63980466f89b7c59041e953e5f148846d315c4b,
duplicate refund tx
b0f5d219900fd0c288cbb69e2c4a8b5efef0c15dbfd7599dd42a857544fb79a6,
liabilities epoch 1 tx
3ae038a9538137b26f37734a76e5fd2af5ad16d7aeda079debc2379ee0535196,
5 XLM owed to 2 accounts against 6 XLM pooled, both customers
included and solvent. Hide attack caught, inflate rejected error
7, drain rejected error 6. Surplus withdraw 0.5 XLM tx
a170a379a7efc91a1afcaf0743f4e7a35eca52f70616fb342602c955592193e6.

Settle proof: simulating publish of a total one stroop lower was
rejected with error 8. Settling account 2001 paid 2 XLM out and
lowered the total from 5 to 3 XLM atomically, epoch 2, tx
6af0a2456a13a40cdfebd4fdd1282db2bfd228e0499e3b70a312d12ac896bfa7,
root da6c4cd6282877c83b8d9c7ff1a217a1c40987a6410dd539b16d87bfad5e0fb7,
pooled 3.5 XLM, account 2002 inclusion verified against the new
root. The demo attack panel now has a fourth button, lower the
total owed without paying, simulated against the contract.

USDC full cycle on the hardened vault, npm run proof:usdc:
exact 5 USDC to 3001 credited tx
48f327bb144df65f75e02ba8ed099731c940dc50c17fc91ca463ed29f9d68fad,
duplicate fail closed tx
a712b7c11ed119a2567739fa881c38be7f384a355353fc972df6675b1a75e4cf,
liabilities epoch 1 tx
d709207c13a9e285a87b4eb5feda9fd5ca9b1f16a89c21963cf57c8212fe4578,
5 USDC owed to 2 accounts against 10 USDC pooled, inclusion true,
inflate and drain simulations rejected error 7 and error 6.
Machine readable log: docs/usdc-proof.json.

Customer deposit page:
https://ajengayukusu.github.io/muxport/deposit.html?asset=USDC&id=3001&amount=5&label=Monthly%20dues
Exact amount, W address with QR, live status from public RPC
events, and a treasurer link builder. Source src/deposit.ts.

Current tests: 28 TypeScript tests including seeded property
tests over 300 randomized deposit storms, 5 SDK tests, 16
contract tests, TypeScript compiler clean. Benchmarks in
docs/BENCHMARKS.md, threat model in docs/SECURITY.md.

Honest limits unchanged: testnet only, not audited by a third
party, no real funds, no pilot partner, custodial by design. An
operator can still settle to an address they control, visible on
chain in the Settled event, and can omit a customer from a new
root, detectable by that customer. MuxPort proves attribution
and published solvency with a lock the operator cannot talk down,
not trustlessness.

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
WANEAZT6RZ6SEF44RVUPY4C24G23AQMPLAZXBO574UTEIHBR4GZZCAAAAAAAAAALXEI6M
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

## Previous: enforceable exit hardened, pause cannot block it, omission cannot kill it

Vaults of that round, redeployed with epoch history and paid caps:

- XLM vault `CCUSB254O5QA2LBAP5NVRPIMTRAK3AE5BBC2KCHXE7FYHA2RZ4MQZGKB`, deploy tx [43670091](https://stellar.expert/explorer/testnet/tx/43670091de278c1cb4221261cdf8494e7be612d36ec6a1aa1ef582d1be6a409e), initialize tx [993b8a25](https://stellar.expert/explorer/testnet/tx/993b8a259354f2939f826b230fe165081cde67758d90f608ac844f56374bfdf1)
- USDC vault `CDFGLKKRQUGDEBA4QEJKXFBAJFVVVBDGNWZUMJ64WHELNFMTEEVXRAPX`, deploy tx [ad576473](https://stellar.expert/explorer/testnet/tx/ad576473bbc13d1d4744641861608323375a8ef8096083ebe886aa77b7ea23ce), initialize tx [83126e98](https://stellar.expert/explorer/testnet/tx/83126e98f73862a62464782982aa4c2e08e032d8881bdb3d13e7209882611ae4)

Full XLM cycle, rerun with `npm run proof`:

- Exact credits: 2001 tx [3b4b70e8](https://stellar.expert/explorer/testnet/tx/3b4b70e87317d67c84f2a9c18a6062f7235ccd1332635ba2e1df87053e9a68ea), 2002 tx [685a261e](https://stellar.expert/explorer/testnet/tx/685a261eac6860372bdb390045953a2d5792cac5107457391b6083fe17f80f49), 2003 tx [d957aad0](https://stellar.expert/explorer/testnet/tx/d957aad0ae09372dece0ae0f58b05d365c5230d3c240eae61fe19a323386ff14)
- Duplicate fail closed tx [cbc9d1a2](https://stellar.expert/explorer/testnet/tx/cbc9d1a2329065fcfd1053f7619f68bcfc0bce46a462a868c13031f73e181354), refund tx [7b4008c2](https://stellar.expert/explorer/testnet/tx/7b4008c21f0b8a5a292dcf304184a31355b1f6f5946a6262c1b607cfbb211acb). Unknown ID tx [8091f765](https://stellar.expert/explorer/testnet/tx/8091f76599b3f215a9bbbee64732ea027c82ff5c033e530f939e2eb40e45e789)
- Payout registration: 2001 tx [5210a90d](https://stellar.expert/explorer/testnet/tx/5210a90d27549b8674eaa6cf29e028bf6a7fd457be8c31f237643f2bd5031788), 2002 tx [df013772](https://stellar.expert/explorer/testnet/tx/df013772829f333043cc77b3a23543a64e8d50641642f07d87a77c9dde7d2013), 2003 tx [f0a2aa77](https://stellar.expert/explorer/testnet/tx/f0a2aa777d33f40f5ab410b4519fd897f579e3d47e964559983c8f0ea8e14c66)
- Epoch 1 tx [8bf41330](https://stellar.expert/explorer/testnet/tx/8bf41330e353bed4d41caf1c11ce4802a53174256b0fd337b7aedd26bba5a786), 7 XLM owed to 3 accounts, pooled 8 XLM, both checked customers included and solvent
- Attacks simulated rejected: inflate error 7, drain error 6, stale epoch withdraw error 6 after fresh deposit tx [53859961](https://stellar.expert/explorer/testnet/tx/5385996163b57f5876277b59810ccc645ca4c78f72ed4c246ec1b73680de13f9), settle to operator error 13, tampered root error 14, double claim error 10, historical double claim error 11
- Surplus withdraw 0.5 XLM tx [e0b284cd](https://stellar.expert/explorer/testnet/tx/e0b284cd18ad424ed97d26d6f19dae1ff3e6c5ac3fc252e363cbcf1e2e429971). Settle 2001 in full tx [446a3e2f](https://stellar.expert/explorer/testnet/tx/446a3e2f509eccf359f81d1fa7f4f3e471b6456252beccbf26e6c6465073280a), total 7 to 5 XLM
- Customer exit: 2002 claimed 1 XLM tx [73b14118](https://stellar.expert/explorer/testnet/tx/73b14118cdb4576cb598d708c5b93924a947efe03a3c21dad987765a64a99710), payout signature only
- Paused exit: admin paused tx [b3b1161d](https://stellar.expert/explorer/testnet/tx/b3b1161d273989d236b43d9fca3416f932acf95e4e65ebc43372acceb29b55f0), 2002 claimed another 1 XLM tx [64f75489](https://stellar.expert/explorer/testnet/tx/64f75489c702e6b833785b409f5103cdd62a679d452575fc2b9df7ffd0f4f9c6), admin unpaused tx [af62522a](https://stellar.expert/explorer/testnet/tx/af62522ae5c344c10a04f2ecd705eddeb086e938432dc14e578ab08ac0435a05). Pause blocks withdraw, publish, settle, and register. It never blocks claim_exit
- Historical exit: operator published an omission root dropping 2002 tx [40ec2540](https://stellar.expert/explorer/testnet/tx/40ec2540177a9be6ce993dd857dfc99f3d8cf976f6ee2c550cb771bce94170a6), total kept at 4 XLM by inflating 2003. Account 2002 claimed 1 XLM against epoch 5 tx [8fdc5113](https://stellar.expert/explorer/testnet/tx/8fdc5113a113d2b74a2ca7cbb5f28bb8bcd719b6154ca79070030f64b64b0910). Every published epoch root is stored on chain, and payouts are recorded per epoch, so a claim against an older epoch is capped at the proven balance minus everything paid since that epoch
- Final honest epoch 8 tx [56fdf215](https://stellar.expert/explorer/testnet/tx/56fdf215d63e9d8ecc366967f7afdeb3c49f65cfe45ac68e8a02ba536b49eeb6), 3 XLM owed to 3 accounts, pooled 3.5 XLM, account 2002 balance 1 XLM included

USDC cycle, rerun with `npm run proof:usdc`: exact 5 USDC tx [b7f115a1](https://stellar.expert/explorer/testnet/tx/b7f115a12eea10a2ea761184425496e6e649c37ce1c48c1c11443bd4f8761872), duplicate tx [d93db4a5](https://stellar.expert/explorer/testnet/tx/d93db4a5bff81871cf5a37df5d3db6f6ef7c17f90b3ed3fffb9b55d24c8b0c8f), epoch 1 tx [a740f17d](https://stellar.expert/explorer/testnet/tx/a740f17da8272e23d132f527507db863d08e43157f5089a23435851814d79329), 5 USDC owed to 2 accounts against 10 USDC pooled, inclusion verified, inflate and drain simulated rejected errors 7 and 6.

Tests at this proof: 29 TypeScript, 5 SDK, 28 contract, 62 passed, 0 failed.

## Current live vaults: maximum TTL, permissionless refresh, resurrection guard, 29 Dec 2026

Two holes closed and redeployed. First, epoch records, payout
registrations, and paid records previously extended to a fixed
200,000 ledger TTL, about eleven days, so a historical exit could
quietly expire during judging. They now extend to the maximum
protocol TTL via env.storage().max_ttl() on write and on access
in the claim path, and refresh(epoch, customer_id, paid_epoch) is
permissionless: anyone, including the customer, can extend the
instance and their own records. Honest bound: state still expires
if nobody touches or refreshes the vault for the full maximum TTL
window. Second, a paid balance could be resurrected: after a
claim lowered the total, the operator could republish the same
balance and pay it again from the pool. publish_liabilities now
rejects any total increase above the pooled inflow since the
previous epoch snapshot, error 7. A genuine new deposit raises
the pool first and passes; operator money deposited to back an
increase also passes, and then the claim is paid from that
backing, not from other customers.

- WASM upload tx [469988c5](https://stellar.expert/explorer/testnet/tx/469988c5deee5efe3fa71ed2f7194da9c7a5433e44f92f4d921d5d853c929d13)
- XLM vault `CANJNPDL5W6KRSPDIOTYNCKJNVT7CD6DQICJWQZ7P2R7C2APPQZ7CSVE`, deploy tx [7a55a570](https://stellar.expert/explorer/testnet/tx/7a55a570dc9e0395215c43bc16cd7d33e12062813881819975b33200dbe0e599), initialize tx [3f04abaa](https://stellar.expert/explorer/testnet/tx/3f04abaa86667f4a2c3dac01fae68830f5a48f2edb773d70fc9db842b35f8c6c)
- USDC vault `CDC6ZQGVCRL4VCMECJDFFBMUL643DYXPPOWGACNWWQ4GXQ6GWC35O2ET`, deploy tx [83dcb4ad](https://stellar.expert/explorer/testnet/tx/83dcb4adc935987845edb2b11f959597f2e4fd3c93173e54c3ea32d9c4e2e72d), initialize tx [cb8ed3c3](https://stellar.expert/explorer/testnet/tx/cb8ed3c3de8ebfdcd0f6d36dac3cab98a515ddaa420e488db90477f4fd861b19), initialized with the Circle USDC SAC `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`

Full XLM cycle rerun on the new vault, `npm run proof`:

- Exact credits: 2001 tx [6a4e4efb](https://stellar.expert/explorer/testnet/tx/6a4e4efba1731a544beb47a6f8edbb80ac7dacf3606ddd309b82e1e6388be5dc), 2002 tx [b221b9ab](https://stellar.expert/explorer/testnet/tx/b221b9ab95e3d336103c65d05623a44b0d572f5cd45e222d51892e1ec6b4409b), 2003 tx [e01bbdbd](https://stellar.expert/explorer/testnet/tx/e01bbdbd4265034faedf45d8ccaf08e7f0af166dfc4149660f7f52cb1ae8499b)
- Duplicate fail closed tx [a12b7424](https://stellar.expert/explorer/testnet/tx/a12b74248f4c751ee0f11d323218459fe39707eead1b9bde481c35d51785c3fb), refund tx [4929263c](https://stellar.expert/explorer/testnet/tx/4929263cbe9bbb5c076737ff27090f892b65eca1bda71234c2bbb7f7d0ed847f). Unknown ID tx [5585463e](https://stellar.expert/explorer/testnet/tx/5585463e09e1677db5458ec92050394891ca2f687d473338b849200796a4a5dc)
- Payout registration: 2001 tx [e1468a75](https://stellar.expert/explorer/testnet/tx/e1468a7546fd149ccb5acf1a1a884c39b162b5c28c38982d750289a1e9bad779), 2002 tx [979f4d19](https://stellar.expert/explorer/testnet/tx/979f4d19c7cc4f15925f7195a3ca101f234584f2809d94e2c7d74385f7081f94), 2003 tx [8017cfee](https://stellar.expert/explorer/testnet/tx/8017cfee5e1d963e17342098bad181bf63b451793d57fc90b64b044b9e7617e1)
- Epoch 1 tx [b1973cf4](https://stellar.expert/explorer/testnet/tx/b1973cf48bfc5ad0f595f0461dc55a764947742372a4183afe9d72c050a19330), 7 XLM owed to 3 accounts, pooled 8 XLM, checked customers included and solvent. Surplus withdraw 0.5 XLM tx [ae37df71](https://stellar.expert/explorer/testnet/tx/ae37df714d7fdc49708bc4183234be5990ce1e06f0600bfe279e0ad5ffc02d24). Settle 2001 in full tx [cd9362f5](https://stellar.expert/explorer/testnet/tx/cd9362f56ff4e3d400a04e1cd86e67fe9df95a0cafe0ba5e6bb3094b47af3aa5), total 7 to 5 XLM. Fresh deposit tx [a2f27d7c](https://stellar.expert/explorer/testnet/tx/a2f27d7cd790744be5830f87fe67bf7cf68e7e1ed372098885b0520f115ea7ae), stale epoch withdraw simulated rejected error 6, epoch 3 republished tx [d5c5aabd](https://stellar.expert/explorer/testnet/tx/d5c5aabda1bd228be73592f18ac27951c7ef609944e605b9eb243a32d550cdd7)
- Customer exit: 2002 claimed 1 XLM tx [75a93416](https://stellar.expert/explorer/testnet/tx/75a93416b8f8a05d7ee78a96d01a09404d03812c0032b477b649aefc10d578b3), payout signature only, double claim simulated rejected error 10
- Paused exit: admin paused tx [637fa97b](https://stellar.expert/explorer/testnet/tx/637fa97b5cce45bef3e5160f49eb3c2aeb2a05a3740b8ec91a3f083b94e9630a), 2002 claimed another 1 XLM tx [194b0c2a](https://stellar.expert/explorer/testnet/tx/194b0c2a21bbd60f7d3745cca51c29e808d98eeba8428c255692b45f439789c2), admin unpaused tx [57cabe13](https://stellar.expert/explorer/testnet/tx/57cabe138808538f3461af95d44bd4144c3d2b5decde3b062f970f8a4bb19b73)
- Historical exit: omission root dropping 2002 tx [36b387a2](https://stellar.expert/explorer/testnet/tx/36b387a223f6e10e1c535dd10ec50ead145a24d1e3220b9d6b61e7cc9c8c9385), 2002 claimed 1 XLM against epoch 5 tx [fa885955](https://stellar.expert/explorer/testnet/tx/fa885955af40ab38523539ba5484e23afae26f346fa7a31b37a5dfa787fb9d00), repeat historical claim simulated rejected error 11
- Final honest epoch 8 tx [c019f038](https://stellar.expert/explorer/testnet/tx/c019f0389f0f5af7b2a13c3ee4ac5a2e912b977007818df32c7a003382fd4b7d), 3 XLM owed to 3 accounts, pooled 3.5 XLM, account 2002 balance 1 XLM included
- Attacks simulated rejected: inflate error 7, drain error 6, stale epoch withdraw error 6, settle to operator error 13, tampered root error 14
- Permissionless refresh: a fresh account with no role in the vault, GAL3N7OHNZIE5TYWSQCWNDARGVORBO5P4EVYLZZVCZ6NJBXY6GI4YUEL, called refresh(5, 2002, 5) in tx [36962c5a](https://stellar.expert/explorer/testnet/tx/36962c5a43e8776b2997b478196083b5c7cb8c89470b683fad56b927a21fb7eb), extending epoch 5, the payout registration, and the paid record to maximum protocol TTL
- Resurrection guard, simulated against the live vault: at epoch 8 the vault owes 3 XLM against 3.5 XLM pooled with zero inflow since the snapshot. Republishing a 3.5 XLM total, a paid balance resurrected, was rejected error 7 even though 3.5 XLM does not exceed the pooled balance. Epoch 8 read back unchanged after the simulation

USDC cycle rerun on the new vault, `npm run proof:usdc`: exact 5 USDC tx [969bf534](https://stellar.expert/explorer/testnet/tx/969bf53455e005aa21425116ab8097dc73af18f67ea48857c3010d0a8fedbe2b), duplicate tx [287a6e5f](https://stellar.expert/explorer/testnet/tx/287a6e5fb3bcd137fcca8fa745b78d5cae115e240dda1fa3cbfb76617f4e69c6), epoch 1 tx [cdf9506f](https://stellar.expert/explorer/testnet/tx/cdf9506f7ec428d938658eeddbb64898cb3cec42c57082f4130014b8dd49dd12), 5 USDC owed to 2 accounts against 10 USDC pooled, inclusion verified, inflate and drain simulated rejected errors 7 and 6. Machine readable log: docs/usdc-proof.json.

Tests at this proof: 29 TypeScript, 5 SDK, 30 contract, 64 passed, 0 failed, TypeScript compiler clean. New contract tests: paid_balance_cannot_resurrect_without_new_inflow and refresh_extends_ttl_permissionless_near_expiry.

## Current live vaults: cumulative credit entitlement, 29 Dec 2026

Same-total reallocation closed. Before this round, publishing a
fresh root at an unchanged total reset root_epoch, so paid_after
forgot earlier payouts: epoch 1 owed 2001 200k and 2002 300k,
an omission root inflated 2001 to 500k, 2002 claimed 300k
historically, then a root with 2001 0 and 2002 200k at the same
200k total let 2002 claim again from 2001 money. Now legitimate
credits are recorded per customer with record_credit, bounded by
unallocated pooled inflow, the next publish total must rise by at
least the pending credits, and every payout is capped at
cumulative credited minus cumulative paid for that customer,
independent of which root proves the balance. Contract test
same_total_reallocation_cannot_repay_paid_customer runs the exact
scenario: second claim rejected error 11, credit without inflow
rejected error 17, 2001 still exits in full against epoch 1.
Refresh also extends credited and paid-total records, and the
refresh test now creates a real PaidAt record through a proven
claim before advancing past the old TTL ceiling.

- XLM vault `CB6SBKEWYCBTX7FU425ULBNKIDN74KQLL6WTAKFJ7C5TQ5JJHTNMA6AX`, deploy tx [fa889027](https://stellar.expert/explorer/testnet/tx/fa889027a5adab72071efe933e75dcb7dd958bfff9b56226d924f88bb2ca76ed), initialize tx [d7d39065](https://stellar.expert/explorer/testnet/tx/d7d390656113c4974ede8a736af62038753d5fcdd5c3bccb1e6a335726bec1a7)
- USDC vault `CDGVOG6LKD7NI6GC6TES6F6PPQRHY6DZNUUSMQ6LV7ZDLLQ7EAOE5KHQ`, deploy tx [219eb33a](https://stellar.expert/explorer/testnet/tx/219eb33a1dabb07c9a43e24a2f8fea0c3b607a515c31533f0056b83068c4da61), initialize tx [c5c14058](https://stellar.expert/explorer/testnet/tx/c5c1405895cdd3a48e43a81cce8756ef8733b4185e0e5bae69dbc79a4eeaabab)

Full XLM cycle rerun, `npm run proof`, credits recorded on chain
before each publish:

- Exact credits: 2001 tx [9fae3999](https://stellar.expert/explorer/testnet/tx/9fae39997a6e47583863da29784a2c09f082c939551a14427a6abf9e1451f3ad), 2002 tx [412d4ffc](https://stellar.expert/explorer/testnet/tx/412d4ffc3c362a27e6a30d15cce0a3850f44fd1d8641aa5a960603a9cb8affc2), 2003 tx [37d5a4d3](https://stellar.expert/explorer/testnet/tx/37d5a4d38d2d6edfc5db75e9cf4791271f84a9b3a3e5b81c1b1814965412f28b)
- Duplicate fail closed, refund tx [e3a4932b](https://stellar.expert/explorer/testnet/tx/e3a4932b2ff5328115e5bd5892d93e79ffbeed5af52b52713e8c0abdfc6a6342). Unknown ID tx [ab4f074b](https://stellar.expert/explorer/testnet/tx/ab4f074bfd1be3a219c2be7a4513c4292a8d8bf618abb45ef2a4bfb3a58dd1e4)
- Epoch 1 tx [dc194c88](https://stellar.expert/explorer/testnet/tx/dc194c889463a8de17566727739af63e5e27767e5757c521378d4b0605ed6614), 7 XLM owed to 3 accounts. Settle 2001 tx [cb52e125](https://stellar.expert/explorer/testnet/tx/cb52e125088a10c01cb52cbfbe54d2557e971c6363a767a8998a6c2131a26343), fresh deposit tx [58af6b5c](https://stellar.expert/explorer/testnet/tx/58af6b5cb1f27851a518745d1b892b12c1fbd622f6a473cedc599a6143bef50f), epoch 3 tx [b101d6be](https://stellar.expert/explorer/testnet/tx/b101d6bece4d1d6b341bb1b9dda1c407e8581a997665d43d6f8f4021f3c50f06)
- Customer exit tx [ebe50078](https://stellar.expert/explorer/testnet/tx/ebe500786b4e54ea15ec5ba343b4ed915a599939f24348ab01641d854fc9a2df), paused exit tx [47cce6bf](https://stellar.expert/explorer/testnet/tx/47cce6bf519ef948be86cc064c50af8819d3f30f2b76c1d99a30a10992720b59) after pause tx [585ab062](https://stellar.expert/explorer/testnet/tx/585ab062fd1ac06527fe65acbf72573d9169c2c97880acf9bfd1657906127e23), omission tx [15067ab3](https://stellar.expert/explorer/testnet/tx/15067ab3d991e56926f17419cfa54b7c5d9fa518d7245fa65eb4c71a5501c684), historical claim tx [ef900c6b](https://stellar.expert/explorer/testnet/tx/ef900c6b3b15591ba0d861d666e431f1c4193adc8007ec2dfdd8f5f5369bc12c), final epoch 8 tx [82e91313](https://stellar.expert/explorer/testnet/tx/82e913134aa5482a61daaff7aae7c2e076083c88c7b40e1fd1543d9082656e12), 3 XLM owed, pooled 4.5 XLM
- Permissionless refresh by fresh account GDHZSBHQONUBVO6U5PQ6IAC4VDXDU2TZEADTEZRMEDLXA6TJE3WHJ6Q4, refresh(5, 2002, 7) tx [93740dbd](https://stellar.expert/explorer/testnet/tx/93740dbd4e661bb3198fc60f653ce9737bff19e97d4ac4d8eb0f1043ab2c6b3f)
- Attacks simulated rejected: inflate 7, drain 6, stale epoch 6, settle to operator 13, tampered root 14, double claim 10, historical double claim 11

USDC cycle rerun: exact tx [f276e3fa](https://stellar.expert/explorer/testnet/tx/f276e3faf3ec2904cc252d5a0d2c358afb6914d64d011f46b9e60fa1af64cf48), duplicate tx [98280b21](https://stellar.expert/explorer/testnet/tx/98280b21a3e9e4b9717af1ac81847bdcbf43e33dff11ba50ee6fe46ba25044ba), record credit tx [bd0a892c](https://stellar.expert/explorer/testnet/tx/bd0a892c6d4290fff9a1a119d4b856c1f68c14794fd97e9baebf4011f2f783bc), epoch 1 tx [b287401f](https://stellar.expert/explorer/testnet/tx/b287401f1c3ff20efbf0c604d1d1a93c908bbb72a8c7f4015348a967f44a6b9e), 5 USDC owed against 10 pooled, inflate and drain rejected 7 and 6.

Tests at this proof: 29 TypeScript, 5 SDK, 31 contract, 65 passed, 0 failed, TypeScript compiler clean.

## Round 7: payout prerequisite before deposit, 29 Dec 2026

Exit prerequisite enforced in order: register payout on chain,
verify payout_of, only then issue deposit instructions. SDK
verifiedDepositInstruction reads payout_of and refuses when null,
pure depositInstruction throws on a null payout, and the customer
deposit page hides the address and QR with a do-not-pay warning
until payout_of is registered. USDC customer 3001 payout was
registered on the live vault in tx
9b1adff71c3299c94e261571b536bd8951e836cbd3f7391cc90713214537e5eb
so the public deposit page activates through the same gate.
Trust bound stated plainly: the first credit attribution and the
first published root are operator assertions, bounded afterwards
by pooled inflow, cumulative credited minus paid, and root
history. Not trustless.

Tests at this proof: 29 TypeScript, 6 SDK, 31 contract, 66 passed,
0 failed, TypeScript compiler clean, treasurer webhook selftest
passed.

## Round 8: verified-only deposit path, 29 Dec 2026

README SDK test count corrected to 6. The SDK deposit instruction
builder is now internal and unexported; verifiedDepositInstruction
is the only public deposit path and reads payout_of from chain
first. Its test proves both on-chain states against the live USDC
vault: customer 987654321 has no payout registered, payout_of
reads null and the verified path rejects; customer 3001 has a
registered payout and the same path issues the instruction. The
customer deposit page distinguishes payout not registered from
RPC verification failure, keeps QR and copy hidden in both
states, and offers a retry button in both.

Tests at this proof: 29 TypeScript, 6 SDK, 31 contract, 66 passed,
0 failed, TypeScript compiler clean, treasurer webhook selftest
passed.

## Round 9: pay() payout gate, 29 Dec 2026

ChatGPT claim verified true: MuxPortClient.pay() sent the SAC
transfer without checking payout_of, bypassing the deposit
instruction gate. Fixed: pay() now reads payout_of from chain
first and refuses before building, signing, or sending any
transfer when the customer has no registered payout. New SDK
test proves it against the live USDC vault: customer 987654321
has no payout registered and pay() rejects with payout not
registered, so no transaction exists. SDK README quickstart now
states the mandatory order register payout, verify payout_of,
then issue and pay. SECURITY distinguishes the SDK gate from a
protocol ban: an external wallet that already knows a W address
can still transfer directly, so the address is never published
before registration is verified.

Tests at this proof: 29 TypeScript, 7 SDK, 31 contract, 67 passed,
0 failed, treasurer webhook selftest passed.

## Round 10: paid_after scaling, runbook, SDK partials, 29 Dec 2026

ChatGPT claims verified and fixed. paid_after scanned one PaidAt
entry per epoch since the proof epoch, so a historical exit after
hundreds of thousands of epochs would read hundreds of thousands
of entries. It now binary-searches cumulative payout checkpoints
kept in one PaidHistory entry per customer: one storage read and
O(log payouts) comparisons, independent of epoch count. Benchmark
shape: proof at epoch 1 claimed at epoch 501 previously meant 500
PaidAt reads; now 1 entry read. New contract test
historical_exit_after_many_epochs_stays_capped publishes 500
omission epochs, claims epoch 1 in full, and the second claim is
rejected error 11. The live testnet vaults predate this
optimization and remain functionally identical; it applies to the
contract source in this repo and the next deploy.

RUNBOOK incident text wrongly said pause blocks claim_exit. Fixed:
pause blocks operator operations only, never customer exit. All
docs grepped, no other wrong pause claim found.

SDK reconcile now accumulates partial payments like the engine:
below the remaining amount is a partial credit, exactly the
remainder completes, above it credits only what was owed and
queues the excess. New SDK tests cover partial accumulation and a
positive client.pay completing a real 0.01 XLM testnet payment to
customer 2001 W address through the payout gate.

Tests at this proof: 29 TypeScript, 9 SDK, 32 contract, 70 passed,
0 failed. Clean-clone run log: docs/CLEAN-CLONE.md.

## Round 11: separate checkpoint entries, fresh vaults, 29 Dec 2026

The round 10 PaidHistory Vec was still one unbounded entry per
customer. It is gone. Each payout checkpoint is now its own small
PaidCheckpoint(customer, index) entry with a PaidCheckpointMeta
count, and paid_after binary-searches checkpoint indexes reading
O(log payouts) small entries, never the whole history. New
contract test hundreds_of_checkpoints_stay_separate_entries_and_cap
runs 300 real proven payouts of 1,000 stroops, asserts 300
checkpoint entries, exact paid_after values, historical double
claim rejected error 11, and permissionless refresh_checkpoint.
WASM size 26,358 bytes.

Fresh vaults deployed with this contract and the full proof cycle
rerun. XLM vault CA7VDLTMNFYYCPZTVHTU522K5ABYCAZEN6KD2SXLUDSMC5Z6FW27KH6N,
deploy tx e8606873109ac0c42b2c0c7840723401e881120d9e86999dc844a0e01b65de07,
initialize tx 4a57bf4d5751f1e0f7e90643360c94edc8e856fb7e63def33baf2a3b9be1ea99.
Exact 604399b449f1dcf0fb395786aff6f12e601a4cbc18798374d2c85c9f17f4e408,
duplicate 1a16eb46d0df526117f67221a2322979e8a365c8525d9b6ce1d221899c277c9a,
refund 274f1fbdb0c5a2288fba5fbc1aec00bb5593a31ed89801c7d57d55f1ced9ed73,
unknown 7ebca589408de594d02fcfb45b5c22c94a51f6457be65cb1baa129d5718fece9,
epoch 1 7e82d19b861a19bd641b05d5e0f9be313951358798ba14b7de9d8d370a1cfc55,
settle 9c3bce38419a781fa37b921e055b8feb24acf33c7158d23440354229fc47d4f9,
customer exit 1ceacd2c5f4db1527989839a0d6647497e3a40f83452478420c05aa307bacc13,
pause b19ac8b5661703d3e6279ffe1ba3b9154ae069f9fbc120f0e6d1063b0086f47b,
paused exit e6ee8d2629e36c7e7d3c8c040fe29deef7a006e32319a2e051ab010509a3437e,
omission aec18103df97f7cd4121baf08af5b65d533a563ffa13ae6b96105912c9632bc7,
historical claim f9f2767a03415a66e5dc2c281a9c6e9d9f49f768e97314af5c5452f5e09b65d4,
historical double claim simulated rejected error 11, final epoch 8
e415143938e9b0744d03473a6b76530e445b1ea08a31a34f4528d75d5d3fb884,
3 XLM owed against 3.5 XLM pooled. Fresh unrelated account
GC2HLYOVQPITCQOFTCY6UP2L6L4V4NSDRBO2M4EDFUJ5MHFW5HUDADAT refreshed
epoch 5 and customer 2002 tx
8eb793a277eef17e95967afa6b54eb257b167dbf67e23b723dadc4a16219837b and
one checkpoint entry tx
e8f0676b41cfe5883bdee2ad39195847c648a30108bcd5d233210dad52f75b06.
paid_checkpoint_count for 2002 reads 3 on chain. Recording a credit
with zero new inflow simulated rejected error 17, the
reallocation guard.

USDC vault CDWXIWCJNKQLYGB2WAWVB2WF3YWOVCNXAT2WUBDZ6YSJT6OPMT3FG3CF,
deploy tx 01a7081e1f907bc0c0153207ec33e165e324e6abf7795547db7ed2d79eede235,
initialize tx 556f3492ceca416322cb870bd072530e87b045fbf9052f0efd2549da7cd0a459,
exact 3a42bbaa144190a31674ace4fcb7243aaa1b88344dd778691473e4ff9a78550a,
duplicate 39a40fa14861bf521589f28045dabf7dc95e74d86cd48ae3f7187e569ae80a4e,
epoch 1 e311d04a576031a571225fadc6595300b47fc4e1085e96efa4d377d7876dc677,
payout registration for 3001
0646eb31f01f7193d5f3d045cb4e3ab2496e4e1da6967982d93efd5ce52f8714 so the
public deposit page passes its payout gate.

Tests at this proof: 29 TypeScript, 9 SDK, 33 contract, 71 passed.

## Final technical closure: grouped checkpoint refresh, 29 Dec 2026

Grouped permissionless checkpoint refresh closes the last TTL
scaling gap. `refresh_checkpoints(customer_id, start, count)`
extends at most 64 PaidCheckpoint entries per transaction and
rejects larger ranges with error 19. The SDK keeper path reads
`paid_checkpoint_count` from chain, then
`refreshAllCheckpoints` refreshes bounded ranges sequentially.
A checkpoint entry missing after TTL expiry while its meta
count survives now fails closed with typed error 18
CheckpointMissing in paid_after and claim paths, never an
unwrap trap and never treated as zero paid. Contract test
`hundreds_of_checkpoints_refresh_grouped_near_ttl_then_historical_exit`
creates 300 real payout checkpoints, advances the ledger to
near maximum TTL, refreshes base records and all 300
checkpoints in ranges of 64 with no auth entries, advances
past the original maximum window, then historical exit against
epoch 1 pays exactly the remaining 1_000 and a second claim
rejects error 11. `missing_checkpoint_fails_closed_not_trap`
covers the missing-entry and range-bound cases.

Deployed WASM SHA256:
`6f78cca4838249fcec0b79bb31af096d2422259ca953a122b58636f79b4ffe01`
(27,429 bytes optimized), upload tx
33f67477253ca73c8af3b26df632a016039214d5a09c548732d6f92db67f5377.
Both live vaults run this exact WASM hash.

XLM vault CCJI6PQU56KL2AULIVB22QD2IYWDBRZ3XLBM6HR5SMPIAZXUZDFTK2QW,
deploy tx 5f129d78a59ba2ce4a4919d46197a21bcfc3be67412506123e1a812763f1f029,
initialize tx e9d28cb762f777ba99377e7db5a6090c682a5b736993386c1107667c19dd0d91.
Full proof cycle rerun: exact b7508f1d343f4dcb3d103e76de6d3985e4345e06ae0b8aa95aebfefd2d860784,
duplicate d9c148f2f5fbc10efcadb747bfc1db882dc6a5a6b202fa7459c1e7905b6224ab,
refund 22acea3c45cf52b33c3464683a9d29a8b772aa0931016a28e905058a297eef80,
unknown a515044c95286973190d53ea2848c057a9aff438b7f4ab07b8d0362140d18db8,
epoch 1 0e582d43615a8697c122fb712ffcc8a034ac8efe5636734eff9cb0131508a440,
settle 455e51300a783ed7a73c2bed3b61478740df3f1e38acb204c337abe2536cb8cf,
customer exit 2bf3e241b0d237018f954448c42c5e07958a1426274dd17672959cd316e85470,
pause e3d357f2a45a0faec2e672fdd6e8e9a41d8bd8886940650d355522b1c103ede8,
paused exit 26423ab326bdf7bcbd2ce4257e4b3c3828a3f8140754eb5987ba8a671807e3fe,
omission e6b5e35daa22ba669dff6ba4b2e4a2bd5df6fa741ac5538e1940c3de5875346f,
historical claim a2025c95d75cfd777141c0ddc8bac5c117a34fa413f081f925e8e16049e5396a,
historical double claim simulated rejected error 11, final epoch 8
9c5eedb2270c39d5c4b4b6c01769a9f05038151df85a3e46d118c198975fa0f2,
3 XLM owed against 3.5 XLM pooled. Fresh unrelated account
GC2HLYOVQPITCQOFTCY6UP2L6L4V4NSDRBO2M4EDFUJ5MHFW5HUDADAT refreshed
epoch 5 and customer 2002 tx
8fdc88ccb885ddba5d72b9f1aa56fe74bcac9c9a4ecd8ea41d0f99215090c923.
Fresh keeper GC4UK6HO2J6A2BEBXKRNX3QYUOEYWQLBDHKADYDMBVJCM7IS66P66QOL
read paid_checkpoint_count 3 for customer 2002 and grouped
refreshAllCheckpoints refreshed all 3 in tx
50eead7f86d77deee90b1c933d7c76c83e3ba95fd6d1ff79b25ff4b7409d18f4.
Recording a credit with zero new inflow simulated rejected
error 17, the reallocation guard.

USDC vault CBXZ2MAGFBRAXVQO7CFPVRD63R5LDHR56LB77N4OLMMFSU2PWKEKTTUD,
deploy tx 6babfa95f83da2dfc4db106c3c3fc022f6f5abced5c7952f19355cbbd16d1067,
initialize tx e259487e43a17c50b7ab4788372d0a9fdf955e0b8623846196cc7f9d99dd9d4c,
exact eae4ccffbacc8ef08791366e326b68c96773b2ee77866d4284b2029b09eb9a41,
duplicate 6be4d77dbfe4e098dfc02a2a6f5c91e5472c4aedd1064b5c7c25dfbd3b166f05,
record credit 732d722872b3e0471b1df41764a2155688edb8528f79e9e64a4e8702c2febc57,
epoch 1 523bc7d296ddcf21b3e50060619a9c4f358fc9c2a001ccd777b15a178171c57f,
payout registration for 3001
12d55a66839326146eddd7e4b1e3a3a77c3eb9a242d57d7ac6132e14d6a9e0ee so the
public deposit page passes its payout gate.

Tests at final proof: 38 TypeScript, 11 SDK, 35 contract, 84 passed.
Demo https://ajengayukusu.github.io/muxport/?v=muxport1 and deposit page
point at these vaults, logo docs/logo.png is the M mark with
three customer dots, demo video https://youtu.be/i7Qi_lqaf8E.

# MuxPort security model and self-audit

Testnet only. Not audited by a third party. No real funds. This page
states exactly what MuxPort protects, what it only detects, and what
it does not protect at all, so a judge or an integrator never has to
guess.

## Assets and trust boundaries

1. The pooled balance sits in the vault contract. Only the admin key
   can withdraw, pause, and publish liabilities.
2. Virtual balances are an off-chain ledger. The chain events are
   the source of truth, and the shipped verifier recomputes the
   ledger from public RPC events alone.
3. Customers trust the operator to credit honestly and to publish
   epochs that include them. Once a balance is inside any published
   epoch, the customer can exit directly from the contract without
   the operator, even if a newer root omits them and even while
   the vault is paused. MuxPort makes cheating detectable, bounds it on
   chain, and removes the operator from the exit path. It does not
   remove the operator from crediting and publishing.

## Threats and answers

| Threat | Answer | Kind |
| --- | --- | --- |
| Deposit credited to the wrong customer | The customer ID rides inside the W address and returns in the SAC event `to_muxed_id`. Unknown IDs and missing IDs are never guessed, they queue for refund. | Prevented |
| Duplicate or replayed deposit double credits | Deposits are keyed by tx hash and event index. Re-sync and replay return the original record. Property tests replay randomized storms and assert no change. | Prevented |
| Wrong amount silently accepted | Exact credits, partial accumulates, overpaid credits only what was owed and queues the excess for refund, expired queues in full. Every record splits credited plus refund equal to the deposit amount, asserted in property tests. | Prevented |
| Cross-asset credit, USDC counted as XLM | One vault per asset, and the engine refuses to credit a deposit whose asset differs from the account asset. | Prevented |
| Operator drains customer money | Withdraw cannot push the pooled balance below the published liabilities total. The contract rejects it with error 6, clickable in the demo attack panel. | Prevented, for the published total |
| Operator withdraws a fresh deposit against a stale epoch | Each epoch stores the pooled balance snapshot. Withdraw may only take surplus that existed at epoch time, and withdrawing spends that snapshot down, so balance growth after the epoch stays locked until the next epoch accounts for it. Verified live: a real 1 XLM fresh deposit after the settle epoch, withdraw one stroop above epoch surplus simulated and rejected error 6, then epoch 3 republished including it. Clickable in the demo. Republishing a root that omits the fresh customer to unlock it is the omission attack below: detectable by that customer, with the held and total sequence on chain. | Prevented against a stale total, omission on republish detected |
| Operator talks the lock down, then drains | Publishing a total below the previous epoch is rejected with error 8, verified by simulation against the live vault and clickable in the demo. The total only falls through a proven payout, settle or claim_exit, which verifies the customer Merkle inclusion proof against the published root inside the contract, rejects bad proofs error 10, amounts above the proven customer balance error 11, unregistered payout error 12, wrong recipient error 13, and a tampered fresh root error 14, keeps the account count fixed, pays only the registered payout address atomically, and emits a Settled event carrying the customer ID and recipient. | Prevented |
| Operator settles money no customer is owed | Settle requires a valid inclusion proof for the named customer ID and proven balance against the previous root, verified on chain with the exact leaf and node preimages from src/liabilities.ts, and the amount cannot exceed that proven balance. Contract tests use real tree vectors from the TypeScript tree. | Prevented |
| Operator settles a proven balance to their own address | Payout addresses are registered on chain with both signatures: admin who issued the customer ID, and the payout address proving customer control. Settle and claim_exit pay only the registered address, wrong recipient rejected error 13, verified live in simulation and clickable in the demo. Changing payout needs the old payout signature and the new payout signature, the admin cannot redirect it. The fresh root is recomputed by the contract from the proof path with the reduced leaf, tampered root rejected error 14. | Prevented |
| Operator refuses payout, disappears, pauses, or omits the customer | claim_exit against any published epoch: the customer proves their balance in that epoch root, signs with the registered payout address, and the contract pays them directly. No admin authorization in the path, and pause blocks operator operations only, never claim_exit. Every epoch root is stored on chain, and the claim is capped at the proven balance minus payouts already recorded in later epochs, settle included, so omission from a newer root cannot kill the exit and the same balance cannot pay twice. Verified live: normal claim tx 73b14118cdb4576cb598d708c5b93924a947efe03a3c21dad987765a64a99710, paused claim tx 64f75489c702e6b833785b409f5103cdd62a679d452575fc2b9df7ffd0f4f9c6 after pause tx b3b1161d273989d236b43d9fca3416f932acf95e4e65ebc43372acceb29b55f0, omission root tx 40ec2540177a9be6ce993dd857dfc99f3d8cf976f6ee2c550cb771bce94170a6 then historical claim against epoch 5 tx 8fdc5113a113d2b74a2ca7cbb5f28bb8bcd719b6154ca79070030f64b64b0910, repeat historical claim simulated rejected error 11. Bound: a balance that never entered any published epoch cannot claim, and a historical claim still needs pooled funds and accounting total to cover it. | Prevented for balances in any published epoch |
| Attacker claims a fresh vault at deploy | initialize requires the admin authorization. A contract test initializes without auth and fails. | Prevented |
| Operator inflates liabilities to fake solvency | The contract rejects a published total above the pooled balance, error 7, also clickable in the demo. | Prevented |
| Operator omits a customer from the liabilities root | The omitted customer inclusion proof fails against the new root, which detects the omission, and the customer can still claim against an older published epoch that included them, capped by payouts already recorded since that epoch. Omission no longer traps the money. | Detected, and exit preserved |
| Operator publishes a stale root, then drains the difference | The total cannot fall without a proof-bound settle payout, and withdraw only takes epoch-time surplus, so deposits landing after an epoch are locked, not surplus. Epochs should still be frequent so customers enter a root quickly and refunds of post-epoch unmatched deposits can leave. Root history makes the sequence auditable. | Prevented against the stale total |
| Admin key compromise | The attacker can withdraw the surplus and publish false roots. Customer funds below the last honest published total stay locked by the solvency rule, a false low root cannot be published at all, and settle is capped by proven balances, and settle can only pay registered payout addresses, but the attacker can still omit customers from new roots and pause operator operations. Pause cannot block claim_exit, and omitted customers can claim against older epochs, so the exit path survives a compromised admin as long as pooled funds cover it. Key custody is the operator responsibility: hardware key, multisig admin, and frequent epochs are the production answer, none of which this testnet build claims. | Not prevented |
| Receipt forgery | Receipts are Ed25519 signed over tx hash, muxed ID, and amount. Tampered amount, tampered hash, and swapped signer key all fail verification in tests. | Prevented |
| Sibling sum privacy leak | Inclusion proofs reveal aggregate sums of neighbouring subtrees. In a tiny tree that can narrow down a neighbour balance. | Known limit |
| RPC lies or lags | The verifier reads events from the public RPC. A lying RPC can hide deposits from one reader, it cannot forge the event stream for every reader, and tx hashes are checkable on any explorer. | Detected by cross-check |

## Contract surface

The vault contract is deliberately small: initialize once with the
admin authorization, balance, withdraw with admin authorization,
pause, register and change payout addresses with customer
signatures, publish liabilities with the solvency checks and epoch
balance snapshot, settle a proof-bound customer payout to the
registered address while lowering the total atomically, claim_exit
for customer exit without the operator, and read liabilities and
payouts back.
Twenty-eight Rust tests cover double initialize, initialize without
auth, overdraw, zero and negative withdraw, paused withdraw,
unauthorized withdraw and publish, uninitialized calls, inflated
liabilities, publish cannot lower the total, settle with a real
Merkle proof pays and lowers atomically, settle with a bad proof
or above the proven balance rejected, settle above the total
rejected, fresh deposit after an epoch locked until the next
epoch, settle does not unlock a fresh deposit, settle to unregistered or wrong recipient rejected, tampered transition root rejected, payout registry auth rules, customer claims exit without operator, pause blocks operator operations but never customer exit, omitted customer claims a historical epoch, settle then historical claim rejected, historical claim then settle cannot double pay, fake or unsigned claim rejected, and withdraw below
liabilities while epoch surplus withdraw works.

## Engine invariants under test

Seeded property tests run 300 randomized deposit storms with known,
unknown, and missing IDs, partial, exact, overpaid, duplicate, and
expired payments, and assert on every storm: credited plus refund
equals the deposit, balances are never negative, total credited
never exceeds total expected, replay changes nothing, the standalone
recompute reaches the identical ledger, and every liabilities proof
verifies while a tampered balance never does. A 5,000-customer tree
test asserts logarithmic proof length.

## What production would still need

1. A third-party contract and engine audit.
2. Multisig or hardware custody for the admin key, with a published
   key rotation path.
3. Short, scheduled liabilities epochs with an alert when an epoch
   is late.
4. A customer proof checker hosted independently of the operator,
   so omission detection does not depend on operator pages.
5. Mainnet deployment with real asset issuers and a pilot operator
   reconciling real deposits.

None of that is claimed today. MuxPort proves deposit attribution,
published solvency, and enforceable customer exit on testnet, not
trustlessness.

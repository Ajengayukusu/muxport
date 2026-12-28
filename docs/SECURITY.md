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
3. Customers trust the operator to credit honestly and to pay out.
   MuxPort makes cheating detectable and bounds it on chain. It does
   not remove the operator.

## Threats and answers

| Threat | Answer | Kind |
| --- | --- | --- |
| Deposit credited to the wrong customer | The customer ID rides inside the W address and returns in the SAC event `to_muxed_id`. Unknown IDs and missing IDs are never guessed, they queue for refund. | Prevented |
| Duplicate or replayed deposit double credits | Deposits are keyed by tx hash and event index. Re-sync and replay return the original record. Property tests replay randomized storms and assert no change. | Prevented |
| Wrong amount silently accepted | Exact credits, partial accumulates, overpaid credits only what was owed and queues the excess for refund, expired queues in full. Every record splits credited plus refund equal to the deposit amount, asserted in property tests. | Prevented |
| Cross-asset credit, USDC counted as XLM | One vault per asset, and the engine refuses to credit a deposit whose asset differs from the account asset. | Prevented |
| Operator drains customer money | Withdraw cannot push the pooled balance below the published liabilities total. The contract rejects it with error 6, clickable in the demo attack panel. | Prevented, for the published total |
| Operator withdraws a fresh deposit against a stale epoch | Each epoch stores the pooled balance snapshot. Withdraw may only take surplus that existed at epoch time, and withdrawing spends that snapshot down, so balance growth after the epoch stays locked until the next epoch accounts for it. Verified live: a real 1 XLM fresh deposit after the settle epoch, withdraw one stroop above epoch surplus simulated and rejected error 6, then epoch 3 republished including it. Clickable in the demo. Republishing a root that omits the fresh customer to unlock it is the omission attack below: detectable by that customer, with the held and total sequence on chain. | Prevented against a stale total, omission on republish detected |
| Operator talks the lock down, then drains | Publishing a total below the previous epoch is rejected with error 8, verified by simulation against the live vault and clickable in the demo. The total only falls through settle, which verifies the customer Merkle inclusion proof against the published root inside the contract, rejects bad proofs error 10 and amounts above the proven customer balance error 11, keeps the account count fixed, pays the named recipient the same amount atomically, and emits a Settled event carrying the customer ID and recipient. | Prevented as a silent or unproven move, settle to a self controlled address stays visible on chain |
| Operator settles money no customer is owed | Settle requires a valid inclusion proof for the named customer ID and proven balance against the previous root, verified on chain with the exact leaf and node preimages from src/liabilities.ts, and the amount cannot exceed that proven balance. Contract tests use real tree vectors from the TypeScript tree. | Prevented |
| Operator settles a proven balance to their own address | Virtual accounts have no on-chain payout registry, so the recipient is operator named. The amount is capped by the proven balance, the account count cannot change inside settle, and the Settled event carries customer ID and recipient, so the victim can prove exactly what was taken. The demo settle-to-operator button simulates this honestly. The fresh root transition after settle is checked by customers against their proofs, not recomputed by the contract. | Bounded and visible, not prevented |
| Attacker claims a fresh vault at deploy | initialize requires the admin authorization. A contract test initializes without auth and fails. | Prevented |
| Operator inflates liabilities to fake solvency | The contract rejects a published total above the pooled balance, error 7, also clickable in the demo. | Prevented |
| Operator omits a customer from the liabilities root | The omitted customer inclusion proof fails against the on-chain root, and root history stays on chain. The demo hide attack shows the proof failing. | Detected, not prevented |
| Operator publishes a stale root, then drains the difference | The total cannot fall without a proof-bound settle payout, and withdraw only takes epoch-time surplus, so deposits landing after an epoch are locked, not surplus. Epochs should still be frequent so customers enter a root quickly and refunds of post-epoch unmatched deposits can leave. Root history makes the sequence auditable. | Prevented against the stale total |
| Admin key compromise | The attacker can withdraw the surplus and publish false roots. Customer funds below the last honest published total stay locked by the solvency rule, a false low root cannot be published at all, and settle is capped by proven balances, but the attacker can still settle proven balances to their own address visibly and omit customers from new roots. Key custody is the operator responsibility: hardware key, multisig admin, and frequent epochs are the production answer, none of which this testnet build claims. | Not prevented |
| Receipt forgery | Receipts are Ed25519 signed over tx hash, muxed ID, and amount. Tampered amount, tampered hash, and swapped signer key all fail verification in tests. | Prevented |
| Sibling sum privacy leak | Inclusion proofs reveal aggregate sums of neighbouring subtrees. In a tiny tree that can narrow down a neighbour balance. | Known limit |
| RPC lies or lags | The verifier reads events from the public RPC. A lying RPC can hide deposits from one reader, it cannot forge the event stream for every reader, and tx hashes are checkable on any explorer. | Detected by cross-check |

## Contract surface

The vault contract is deliberately small: initialize once with the
admin authorization, balance, withdraw with admin authorization,
pause, publish liabilities with the solvency checks and epoch
balance snapshot, settle a proof-bound customer payout while
lowering the total atomically, and read liabilities back.
Nineteen Rust tests cover double initialize, initialize without
auth, overdraw, zero and negative withdraw, paused withdraw,
unauthorized withdraw and publish, uninitialized calls, inflated
liabilities, publish cannot lower the total, settle with a real
Merkle proof pays and lowers atomically, settle with a bad proof
or above the proven balance rejected, settle above the total
rejected, fresh deposit after an epoch locked until the next
epoch, settle does not unlock a fresh deposit, and withdraw below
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

None of that is claimed today. MuxPort proves deposit attribution
and published solvency on testnet, not trustlessness.

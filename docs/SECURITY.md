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
4. The first credit and the first root are operator assertions.
   record_credit bounds credited entitlement by pooled inflow and
   every later payout by cumulative credited minus cumulative
   paid, but the contract cannot judge whether the first inflow
   attribution or the first published distribution was honest.
   That initial attribution is trusted, then bounded and auditable
   from chain events and root history. It is not trustless.
5. Mandatory order before any deposit instruction is issued:
   register the customer payout address on chain, verify
   payout_of returns it, only then issue the deposit address.
   The SDK verifiedDepositInstruction refuses otherwise, and
   SDK client.pay checks payout_of and refuses before building
   or sending any SAC transfer. The instruction builder is
   internal, so a caller-supplied unverified payout string cannot
   issue deposit instructions. This gate is an SDK and deposit
   page rule, not a protocol ban: Stellar cannot stop an
   external wallet that already knows a W address from sending
   a SAC transfer to it directly. That is why the W address is
   never published before payout registration is verified. A
   direct external transfer that arrives anyway is handled by
   reconciliation and the refund queue, and the customer exit
   only exists once payout is registered and the balance enters
   a published epoch. The customer deposit page hides
   the address, QR, and copy button with a do-not-pay warning
   until payout_of is registered, and distinguishes payout not
   registered from RPC verification failure, with a retry button
   in both states.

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
| Operator refuses payout, disappears, pauses, or omits the customer | claim_exit against any published epoch: the customer proves their balance in that epoch root, signs with the registered payout address, and the contract pays them directly. No admin authorization in the path, and pause blocks operator operations only, never claim_exit. Every epoch root is stored on chain, and the claim is capped at the proven balance minus payouts already recorded in later epochs, settle included, so omission from a newer root cannot kill the exit and the same balance cannot pay twice. Verified live: normal claim tx 2bf3e241b0d237018f954448c42c5e07958a1426274dd17672959cd316e85470, paused claim tx 26423ab326bdf7bcbd2ce4257e4b3c3828a3f8140754eb5987ba8a671807e3fe after pause tx e3d357f2a45a0faec2e672fdd6e8e9a41d8bd8886940650d355522b1c103ede8, omission root tx e6b5e35daa22ba669dff6ba4b2e4a2bd5df6fa741ac5538e1940c3de5875346f then historical claim against epoch 5 tx a2025c95d75cfd777141c0ddc8bac5c117a34fa413f081f925e8e16049e5396a, repeat historical claim simulated rejected error 11. Bound: a balance that never entered any published epoch cannot claim, and a historical claim still needs pooled funds and accounting total to cover it. | Prevented for balances in any published epoch |
| Operator resurrects a paid balance and pays it again from other customers funds | The liabilities total may only rise by pooled inflow since the previous epoch snapshot. Republishing a paid balance needs a total increase with no new money behind it and is rejected with error 7, verified by simulation against the live vault: epoch 8 owes 3 XLM against 3.5 XLM pooled with zero inflow since the snapshot, and a 3.5 XLM total still rejected. A genuine new deposit raises the pool first, so a genuine re-credit passes, and operator money deposited to back an increase means the claim is paid from that backing, not from other customers. Contract test paid_balance_cannot_resurrect_without_new_inflow covers reject, genuine inflow, and re-claim. Bound: the guard compares against the previous epoch snapshot, so it relies on epochs being published; it does not judge whether an inflow was a customer deposit or operator money, only that the increase is backed | Prevented, for increases above the previous snapshot |
| Operator reallocates another customer balance at the same total to repay a paid customer | record_credit attributes legitimate credit per customer bounded by unallocated pooled inflow, publish total must rise by at least pending credits, and every proven payout is capped at cumulative credited minus cumulative paid independent of root_epoch. Exact scenario in contract test same_total_reallocation_cannot_repay_paid_customer: second claim rejected error 11, credit without inflow error 17, victim entitlement intact. Demo attack panel simulates record_credit with zero inflow against the live vault. | Prevented |
| Epoch, payout, or paid records expire and the exit dies quietly | Instance, epoch records, payout registrations, and paid records are extended to the maximum protocol TTL on write and on access in the claim path, replacing the earlier fixed 200,000 ledger window. refresh(epoch, customer_id, paid_epoch), refresh_checkpoint(customer_id, index), and grouped refresh_checkpoints(customer_id, start, count) capped at 64 per transaction are permissionless; SDK refreshAllCheckpoints reads paid_checkpoint_count and refreshes bounded ranges. A missing checkpoint entry fails closed with typed error 18, never a trap and never treated as zero paid, payout checkpoints are separate small entries per payout, never one unbounded history value and changes nothing except paying rent: a fresh unrelated account refreshed epoch 5 and customer 2002 on the live vault in tx 8fdc88ccb885ddba5d72b9f1aa56fe74bcac9c9a4ecd8ea41d0f99215090c923. Contract tests refresh 300 checkpoints in bounded ranges near maximum TTL with no auth entries, advance past the original window, then historical exit pays exactly the remainder; missing_checkpoint_fails_closed_not_trap covers expiry of one entry. Fresh keeper grouped refresh tx 50eead7f86d77deee90b1c933d7c76c83e3ba95fd6d1ff79b25ff4b7409d18f4 refreshed all 3 checkpoints for customer 2002. Bound: state still expires if nobody touches or refreshes the vault for the full maximum TTL window; a production operator runs a scheduled refresh keeper, and any customer can refresh their own records without asking | Bounded, permissionless refresh |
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
for customer exit without the operator, permissionless refresh
for TTL extension, and read liabilities and
payouts back.
Thirty-one Rust tests cover double initialize, initialize without
auth, overdraw, zero and negative withdraw, paused withdraw,
unauthorized withdraw and publish, uninitialized calls, inflated
liabilities, publish cannot lower the total, settle with a real
Merkle proof pays and lowers atomically, settle with a bad proof
or above the proven balance rejected, settle above the total
rejected, fresh deposit after an epoch locked until the next
epoch, settle does not unlock a fresh deposit, settle to unregistered or wrong recipient rejected, tampered transition root rejected, payout registry auth rules, customer claims exit without operator, pause blocks operator operations but never customer exit, omitted customer claims a historical epoch, settle then historical claim rejected, historical claim then settle cannot double pay, fake or unsigned claim rejected, withdraw below
liabilities while epoch surplus withdraw works, paid balance
cannot resurrect without new inflow, and permissionless refresh
extends TTL near expiry.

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
   is late, plus a scheduled permissionless refresh keeper so epoch,
   payout, and paid records never approach TTL expiry.
4. A customer proof checker hosted independently of the operator,
   so omission detection does not depend on operator pages.
5. Mainnet deployment with real asset issuers and a pilot operator
   reconciling real deposits.

None of that is claimed today. MuxPort proves deposit attribution,
published solvency, and enforceable customer exit on testnet, not
trustlessness.

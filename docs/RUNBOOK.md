# Operator runbook

How a custodian, ramp, or community treasurer runs MuxPort day
to day. Testnet only, not audited, no real funds.

## 1. Issue and register

1. Issue one virtual account per customer. The muxed ID is your
   existing customer number.
2. Register the customer payout address on chain before the
   first payout. Registration needs two signatures: your admin
   key, because you issued the ID after verifying the customer,
   and the customer payout address, proving they control it.
   Neither side can register alone.
3. Send the customer their deposit link. Exact amount, their W
   address, QR code, live status. No memo.

## 2. Reconcile deposits

1. Register an expectation before asking for payment: exact
   amount and deadline.
2. Sync SAC transfer events from the RPC. Exact, on-time,
   first-time payments credit and issue a signed receipt.
3. Partial payments accumulate. Overpaid, duplicate, expired,
   and unknown-ID deposits fail closed into the refund queue.
   Never guess a customer for an unmatched deposit.
4. Refund queued deposits back to the original sender from the
   epoch surplus. Refunds are operator transactions and stay
   visible on chain.

## 3. Publish liabilities epochs

1. Publish an epoch after every reconciliation batch that
   credits customers, and at least daily while money is pooled.
2. The contract rejects a total above the pooled balance and
   rejects lowering the total by publishing. Fresh deposits
   after an epoch stay locked until the next epoch accounts
   for them, so publish promptly or customer money sits locked.
3. Give each customer their inclusion proof for the epoch.
   A customer who cannot verify is a stop signal: check for an
   omission before publishing anything else.

## 4. Pay out

Two paths, same contract checks:

- Operator settle: you sign, the contract verifies the customer
  inclusion proof, caps the amount at the proven balance, pays
  only the registered payout address, and recomputes the root
  transition before the total falls.
- Customer claim_exit: the customer signs with their registered
  payout address and exits without you. Support it, do not
  block it. An operator who disappears cannot hold money that
  entered a published epoch.

Payout address changes need the old payout signature and the new
payout signature. You cannot redirect a customer payout, even
with the admin key. If a customer loses their payout key, that
is a support and identity problem off chain; the contract will
not let you override it.

## 5. Incidents

- Omission complaint: customer proof fails against the latest
  root. Compare the root history on chain, republish an honest
  epoch including the customer, and show the customer the new
  proof. The omission was detectable by design; treat it as a
  severity one accounting bug.
- Admin key compromise: pause the vault immediately. Pause
  blocks operator operations only: withdraw, settle, publish,
  and registration. It never blocks claim_exit, so customers
  can still exit while paused. Use it to stop a drain, then
  rotate to a fresh vault and republish liabilities there.
  Multisig and hardware custody for the admin key are required
  before any real funds.
- Stale epoch: deposits landed but no epoch published. Publish
  before attempting any withdraw; the contract locks fresh
  deposits until the epoch accounts for them.
- Wrong amount or duplicate: refund from surplus, keep the
  receipt and refund transaction linked to the deposit record.

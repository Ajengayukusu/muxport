# Critical judge review, 20 Dec 2026

Reviewed from zero as a judge with no wallet: README, BUIDL draft,
local demo, proof log, and the official rubric. Biggest hole first.
No win percentage. The field holds 514 private builds, so any
percentage would be invented.

## Why a judge would not pick MuxPort yet, before this upgrade

1. Custodial trust was only confessed in the footer. The operator
   key could drain the pooled balance and a customer had no way to
   check their balance was even in the operator ledger. Previous
   Stellar winners showed money moving after verified proof and
   automatic refunds. MuxPort had the refund half and no solvency
   half.
2. Innovation was borrowed. CAP-84 muxed contract addresses are new
   in Protocol 30, but the organizer suggested deposit addresses,
   and the twist was reconciliation polish, not a new mechanism.
3. No live hosted endpoint. Winners shipped live endpoints judges
   could click. MuxPort ran on localhost, which scores as not done
   for a judge who cannot confirm it.
4. Market fit had a named user, custodians and ramps losing memos
   on smart accounts, but zero pilot, zero demand evidence, one
   asset, testnet only.
5. Code quality was clean but small: 8 contract tests, 14 engine
   tests, no audit, state in a JSON file.

Scores before, ceiling not prediction:
Working product 25 of 30, Innovation 15 of 25, Market fit 16 of 25,
Code quality 15 of 20. Total about 71 of 100. Podium not credible.

## The one upgrade executed: proof of liabilities with a solvency lock

Chosen over more features because it attacks the biggest hole,
custodial trust, on both Innovation and Market fit at once. The
organizer warned proof-of-reserves demos are overbuilt, so a root
display alone would have been rejected as cosmetic. What shipped
goes further:

- Merkle sum tree over every virtual balance, zero balances
  included, in `src/liabilities.ts`.
- `publish_liabilities` on the vault contract stores root, total,
  count, and epoch, and emits an event. Root history is on chain.
- The contract rejects a published total above the pooled balance.
- Withdraw cannot push the pooled balance below the published
  total. Paying a customer out means publishing a fresh lower root
  first, which leaves an on-chain trail.
- Each customer verifies inclusion of their own balance against
  the on-chain root in the demo, the SDK, and MCP
  `verify_my_balance`.
- Attack buttons: hide my balance (victim proof fails against the
  cheating root), inflate total owed (contract simulation rejects,
  error 7), drain below liabilities (contract simulation rejects,
  error 6).

Honest limits, unchanged: a cheating operator can omit a customer
from a new root, but the victim proof then fails, so omission is
detectable, not preventable. Sibling sums leak aggregate subtree
sums, and in a tiny tree that narrows a neighbour balance. Testnet
only, not audited, no pilot.

## Scores after, ceiling not prediction

- Working product 26 of 30. Full cycle plus liabilities publish,
  verify, and three rejected attacks, all with tx hashes. Still
  capped: no hosted public URL yet, testnet only.
- Innovation 18 of 25. CAP-84 per-customer W addresses plus
  fail-closed reconciliation plus an enforced solvency lock is a
  combination rivals in the visible field do not show. Capped
  because each ingredient exists elsewhere and proof of reserves
  is a crowded demo genre.
- Market fit 18 of 25. The pitch is now concrete for a custodian:
  per-customer deposit addresses, automatic reconciliation, and a
  solvency proof customers check themselves. Capped: no pilot
  partner, no mainnet, single asset, no demand evidence.
- Code quality 16 of 20. 12 contract tests, 23 TypeScript tests,
  verifier, deploy package with guardrails. Capped: no audit,
  JSON state file, first Soroban codebase.

Total ceiling about 78 of 100. Still not a podium claim against
514 private builds with mainnet products. The remaining closable
holes before freeze, in order: hosted public demo, demo video,
public repo, then submission. The unclosable hole in this window
is a pilot partner.

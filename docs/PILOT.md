# Pilot status, honest

No pilot partner has agreed to test MuxPort yet. No partnership,
customer, or willingness-to-pay claim is made anywhere in this
repository. Andi Pangeran is not a tester, customer, pilot, or
team member for MuxPort.

## Pilot protocol ready to run

Target profile: one community treasurer, custodian, ramp, or
payment operator who receives member payments into a shared
account today and reconciles manually.

One testnet cycle, about 30 minutes of operator time:

1. Operator issues 3 member virtual accounts and registers each
   member payout address before issuing deposit instructions.
2. Members pay exact amounts to their W addresses; one pays a
   wrong amount and one pays twice, both fail closed.
3. Operator reconciles, publishes a liabilities epoch, and each
   member verifies inclusion.
4. One member exits directly with claim_exit while the operator
   is paused, proving exit without operator approval.
5. Record: operator minutes, errors, fees, confusion points,
   and whether the operator would use it again and pay.

Success criteria are recorded before the run. Feedback is quoted
only with the partner's permission and dated.

## Outreach text, not sent

Sending requires the project owner's approval of the exact text
and recipient. Draft:

"Hello, I built MuxPort on Stellar testnet: one vault contract,
each member gets their own deposit address, payments reconcile
automatically, and members can exit directly from the contract
even if the operator is paused. Would you test one 30-minute
testnet cycle with three member accounts and tell me honestly
what breaks? No real funds, testnet only. Demo:
https://ajengayukusu.github.io/muxport/?v=rivalclass2"

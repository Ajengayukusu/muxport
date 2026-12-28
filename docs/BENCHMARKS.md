# MuxPort benchmarks

Real local runs, reproducible with `npm run bench`. Machine: Linux
x86_64, Node v24.22.1, single process, no chain access. Numbers
vary by machine, the orders of magnitude are the claim.

| Operation | Result |
| --- | --- |
| Reconcile 50,000 deposits across 10,000 virtual accounts | about 110 ms, roughly 450,000 deposits per second |
| Build proof of liabilities tree, 100,000 customers | about 0.9 s |
| Verify one customer inclusion proof in that tree | 17 proof steps, 1,000 verifications in about 21 ms |
| Encode 100,000 W muxed contract addresses | about 0.35 s |

The benchmark deposit mix produces 10,000 credited, 24,000 partial,
and 16,000 duplicate outcomes, so the fail-closed paths are inside
the measured work, not skipped.

Why this matters: a custodian or ramp reconciles deposits
continuously. The engine is indexed by deposit key, account ID, and
expectation list, so per-deposit work stays near constant as the
customer count grows. A 100,000-customer liabilities epoch builds
in about a second, so publishing frequent epochs is cheap, and each
customer checks inclusion with a 17-step proof instead of trusting
an operator screenshot.

An earlier unindexed engine reconciled the same workload at about
725 deposits per second. The indexed engine is roughly 600 times
faster on this workload, with identical outcomes asserted by the
test suite, including the seeded property tests.

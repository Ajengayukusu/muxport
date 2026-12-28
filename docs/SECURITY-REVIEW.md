# MuxPort internal security review, 29 Dec 2026

Internal adversarial review by the builder. This is not a
professional audit and MuxPort must not be described as audited.
Testnet only, no real funds.

## Scope reviewed

Vault contract admin paths, publish/settle/claim_exit, historical
roots, pause, TTL refresh, payout registry, record_credit bounds,
engine reconciliation, attribution registry, keeper, SDK payout
gate, deposit page gate.

## Findings

| ID | Severity | Finding | Status |
| --- | --- | --- | --- |
| SR-1 | High | Initial credit attribution was an operator assertion; a root proved inclusion, not origin | Mitigated off chain: `src/attribution.ts` verifies asset, sender, destination, muxed ID, amount, tx hash and event index against real transfer events, rejects reuse, caps roots at verified entitlement, and requires customer payout consent for reductions. Proven on the three epoch-1 credits in `docs/attribution-proof.json`, root matches the published epoch-1 root. Residual: the contract itself still cannot verify a tx hash; enforcement is in the operator/verifier layer, and record_credit remains bounded by inflow on chain |
| SR-2 | High | Single admin key compromise: attacker can pause, omit from new roots, withdraw epoch surplus | Bounded, not prevented: cannot lower total by publishing, cannot settle above proven balance, cannot redirect payout, cannot block claim_exit, historical roots preserve exit. Production answer: multisig or hardware custody for admin, evaluated below, not claimed today |
| SR-3 | Medium | TTL expiry could kill historical exit if nobody refreshes for the full maximum window | Mitigated: maximum TTL on write/access, permissionless grouped refresh capped at 64, keeper planning/monitoring/alerts/resumable runs in `src/keeper.ts`, real keeper refresh tx in `docs/keeper-proof.json`. Residual: someone must run the keeper within the window |
| SR-4 | Medium | Underfunded vault: inflated payouts to others first could leave pool short for historical claim | Bounded by solvency lock, cumulative credited-minus-paid caps, and inflow-bound record_credit; residual stated honestly in SECURITY.md |
| SR-5 | Medium | Invalid Merkle proof or manipulated sibling sum | Rejected on chain, errors 10 and 11, contract tests with real tree vectors |
| SR-6 | Low | Concurrent withdraw and settle | Soroban transactions are atomic and sequential per ledger; each path rechecks total and balance inside the same invocation, so no interleaving inside one call |
| SR-7 | Low | Sibling sums leak aggregate neighbour balances | Known limit, documented |
| SR-8 | Low | Consumer wallet W-address support unproven | Documented untested in COMPATIBILITY.md with a safe fallback deposit flow; no compatibility claimed |

## Admin multisig evaluation

The vault admin is a single Address. Soroban authorization allows
that address to be a smart-contract account with threshold
signers, so multisig custody does not require changing vault
logic: deploy with a threshold account as admin, or rotate admin
to one in production. This testnet build uses a single key and
does not claim multisig. Recommended production policy: 2-of-3
hardware keys, separate pause-only key if the contract is ever
extended, published rotation procedure, frequent epochs so the
honest total is always recent.

## Verification

84 tests: 38 TypeScript, 11 SDK, 35 contract. Attribution and
keeper cases cover forged credit, reused tx, wrong customer,
asset, sender, destination and amount, root above verified
credits, consent-less reduction, expiry alerts, 300 and 5,000
checkpoint batching, and keeper interruption resume.

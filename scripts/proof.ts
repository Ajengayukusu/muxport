// Full-cycle proof on Stellar testnet. Every step is a real
// transaction. Output is JSON with tx hashes for docs/PROOF.md.
//
// Run: npm run proof

import { writeFileSync } from "node:fs";
import { MuxPort } from "../src/sdk.js";

const muxport = new MuxPort();
const log: Record<string, unknown> = { vaultId: muxport.vaultId };

const account = muxport.createVirtualAccount("Proof Customer");
log.account = account;

const expectation = muxport.expectPayment(account.muxedId, 20_000_000n, 3600);
log.expectation = expectation;

const exact = await muxport.pay(account.muxedId, 20_000_000n);
log.exactPayment = { hash: exact.hash, ledger: exact.ledger, wAddress: exact.wAddress };

const duplicate = await muxport.pay(account.muxedId, 20_000_000n);
log.duplicatePayment = { hash: duplicate.hash, ledger: duplicate.ledger };

const unknown = await muxport.pay("999999", 10_000_000n);
log.unknownPayment = { hash: unknown.hash, ledger: unknown.ledger };

const second = muxport.createVirtualAccount("Second Customer");
log.secondAccount = second;
muxport.expectPayment(second.muxedId, 30_000_000n, 3600);
const secondExact = await muxport.pay(second.muxedId, 30_000_000n);
log.secondExactPayment = { hash: secondExact.hash, ledger: secondExact.ledger };

await muxport.syncDeposits();
log.balanceStroops = muxport.getBalance(account.muxedId).toString();
log.secondBalanceStroops = muxport.getBalance(second.muxedId).toString();
log.deposits = muxport.listDeposits().map((d) => ({
  txHash: d.txHash,
  muxedId: d.muxedId,
  amount: d.amount,
  outcome: d.outcome,
  creditedAmount: d.creditedAmount,
  refundAmount: d.refundAmount,
  refundStatus: d.refundStatus,
}));
log.receipts = muxport.engine.state.receipts.map((r) => ({
  receiptId: r.receiptId,
  amount: r.amount,
  txHash: r.txHash,
  valid: muxport.verifyReceipt(r),
}));

const queued = muxport.refundQueue().find((d) => d.txHash === duplicate.hash);
if (queued) {
  const refund = await muxport.requestRefund(queued.txHash, queued.eventIndex);
  log.duplicateRefund = { hash: refund.hash, ledger: refund.ledger };
}

// Register payout addresses first: admin and payout both sign,
// settle and claim_exit can then only pay the registered address.
log.registerPayoutFirst = await muxport.registerPayout(account.muxedId);
log.registerPayoutSecond = await muxport.registerPayout(second.muxedId);

const published = await muxport.publishLiabilities();
log.liabilitiesPublished = published;
log.verifyFirst = await muxport.verifyMyBalance(account.muxedId);
log.verifySecond = await muxport.verifyMyBalance(second.muxedId);
log.attackHide = muxport.attackHideBalance(second.muxedId);
log.attackInflate = await muxport.attackInflateLiabilities();
log.attackDrain = await muxport.attackDrainBelowLiabilities();

const withdraw = await muxport.withdraw(muxport.config.payerPublic, 5_000_000n);
log.withdraw = { hash: withdraw.hash, ledger: withdraw.ledger };

// Settle account 2001 in full. The contract verifies the customer
// inclusion proof against the published root on chain before the
// total falls.
const settle = await muxport.settleCustomer(
  account.muxedId,
  muxport.config.payerPublic,
  20_000_000n,
);
log.settle = settle;
log.balanceAfterSettleStroops = muxport.getBalance(account.muxedId).toString();

// Fresh deposit after the settle epoch. Against the stale total it
// looks like surplus, but the epoch snapshot locks it: simulating
// a withdraw one stroop above the epoch surplus must reject.
muxport.expectPayment(second.muxedId, 10_000_000n, 3600);
const fresh = await muxport.pay(second.muxedId, 10_000_000n);
log.freshDepositAfterEpoch = { hash: fresh.hash, ledger: fresh.ledger };
log.attackStaleEpoch = await muxport.attackStaleEpochWithdraw();

// Republish so the fresh deposit enters the root, then verify.
const republished = await muxport.publishLiabilities();
log.republished = republished;
log.verifyFirstAfter = await muxport.verifyMyBalance(account.muxedId);
log.verifySecondAfter = await muxport.verifyMyBalance(second.muxedId);

// Operator tries to settle a proven balance to itself: the
// registered payout binding must reject it in simulation.
log.attackSettleToSelf = await muxport.attackSettleToSelf(second.muxedId, 1_000_000n);
// Operator tries a tampered fresh root: transition check rejects.
log.attackTamperedRoot = await muxport.attackTamperedRoot(second.muxedId, 1_000_000n);

// Enforceable exit: customer 2002 claims 1 XLM directly from the
// contract, signing with the registered payout address. No
// operator signature in this transaction.
const claim = await muxport.claimExit(second.muxedId, 10_000_000n);
log.claimExit = claim;
log.secondBalanceAfterClaimStroops = muxport.getBalance(second.muxedId).toString();
// Double claim with the pre-claim balance and proof: root moved,
// simulation must reject.
log.attackDoubleClaim = await muxport.attackDoubleClaim(second.muxedId, 10_000_000n, 40_000_000n);
log.vaultBalanceStroops = (await muxport.vaultBalance()).toString();

const tree = muxport.liabilitiesTree();
writeFileSync(
  new URL("../docs/liabilities-proof.json", import.meta.url),
  JSON.stringify(
    {
      epoch: claim.epoch,
      txHash: claim.hash,
      claimExitTx: claim.hash,
      root: tree.root,
      total: tree.total,
      count: tree.count,
      leaves: muxport.engine.state.accounts.map((a) => ({
        muxedId: a.muxedId,
        balance: muxport.getBalance(a.muxedId).toString(),
      })),
      proofs: tree.proofs,
    },
    null,
    2,
  ) + "\n",
);

console.log(JSON.stringify(log, null, 2));

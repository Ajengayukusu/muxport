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

const third = muxport.createVirtualAccount("Third Customer");
log.thirdAccount = third;
muxport.expectPayment(third.muxedId, 20_000_000n, 3600);
const thirdExact = await muxport.pay(third.muxedId, 20_000_000n);
log.thirdExactPayment = { hash: thirdExact.hash, ledger: thirdExact.ledger };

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
log.registerPayoutThird = await muxport.registerPayout(third.muxedId);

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
// Double claim with the pre-claim balance and proof: the paid
// cap for that epoch is spent, simulation must reject.
log.attackDoubleClaim = await muxport.attackDoubleClaim(second.muxedId, 10_000_000n, 40_000_000n);

// Pause blocks the operator, never the customer. Admin pauses,
// customer 2002 claims another 1 XLM with only the payout
// signature, then the operator unpauses.
const treeBeforePause = muxport.liabilitiesTree();
log.pause = await muxport.pause();
const pausedClaim = await muxport.claimExit(second.muxedId, 10_000_000n);
log.pausedClaimExit = pausedClaim;
log.unpause = await muxport.unpause();
log.secondBalanceAfterPausedClaimStroops = muxport.getBalance(second.muxedId).toString();

// Omission attack, acted out honestly: operator publishes a
// root that drops account 2002 and inflates account 2003 to
// keep the same total. The omitted customer then claims
// against the older epoch that included them. Snapshot that
// epoch proof first.
const honestTree = muxport.liabilitiesTree();
const honestEpoch = pausedClaim.epoch as number;
const honestProof2002 = honestTree.proofs[second.muxedId] ?? [];
const honestBalance2002 = muxport.getBalance(second.muxedId);
const omission = await muxport.publishCustomLiabilities([
  { muxedId: account.muxedId, balance: "0" },
  {
    muxedId: third.muxedId,
    balance: (muxport.getBalance(third.muxedId) + honestBalance2002).toString(),
  },
]);
log.omissionPublish = omission;
const historicalClaim = await muxport.claimHistoricalExit(
  second.muxedId,
  10_000_000n,
  honestEpoch,
  honestBalance2002,
  honestProof2002,
);
log.historicalClaimExit = historicalClaim;
// Claiming the same historical balance again beyond the paid
// cap must reject in simulation.
log.attackHistoricalDoubleClaim = await muxport.simulateHistoricalClaim(
  second.muxedId,
  honestBalance2002,
  honestEpoch,
  honestBalance2002,
  honestProof2002,
);
// Operator republishes the honest tree so the demo epoch, the
// local ledger, and the chain agree again.
const finalPublish = await muxport.publishLiabilities();
log.finalPublish = finalPublish;
log.verifySecondFinal = await muxport.verifyMyBalance(second.muxedId);
log.vaultBalanceStroops = (await muxport.vaultBalance()).toString();

const tree = muxport.liabilitiesTree();
writeFileSync(
  new URL("../docs/liabilities-proof.json", import.meta.url),
  JSON.stringify(
    {
      epoch: finalPublish.epoch,
      txHash: finalPublish.hash,
      claimExitTx: claim.hash,
      pausedClaimExitTx: pausedClaim.hash,
      historicalClaimExitTx: historicalClaim.hash,
      historicalEpoch: honestEpoch,
      historicalBalance: honestBalance2002.toString(),
      historicalProof: honestProof2002,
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

// Full-cycle proof on Stellar testnet. Every step is a real
// transaction. Output is JSON with tx hashes for docs/PROOF.md.
//
// Run: npm run proof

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

const published = await muxport.publishLiabilities();
log.liabilitiesPublished = published;
log.verifyFirst = await muxport.verifyMyBalance(account.muxedId);
log.verifySecond = await muxport.verifyMyBalance(second.muxedId);
log.attackHide = muxport.attackHideBalance(second.muxedId);
log.attackInflate = await muxport.attackInflateLiabilities();
log.attackDrain = await muxport.attackDrainBelowLiabilities();

const withdraw = await muxport.withdraw(muxport.config.payerPublic, 5_000_000n);
log.withdraw = { hash: withdraw.hash, ledger: withdraw.ledger };
log.vaultBalanceStroops = (await muxport.vaultBalance()).toString();

console.log(JSON.stringify(log, null, 2));

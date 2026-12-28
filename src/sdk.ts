// MuxPort SDK: the operator-facing API over the reconciliation
// engine and the Stellar testnet vault.
//
// The same class backs the web demo and the MCP server, so agents
// and humans drive identical logic.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { Keypair } from "@stellar/stellar-sdk";
import {
  Engine,
  emptyState,
  type DepositRecord,
  type Expectation,
  type LedgerState,
  type Receipt,
  type VirtualAccount,
} from "./engine.js";
import { issueReceipt, verifyReceipt } from "./receipts.js";
import {
  claimExit,
  fetchVaultDeposits,
  muxedContractAddress,
  readPayout,
  registerPayout,
  simulateClaimExit,
  payVirtualAccount,
  pauseVault,
  unpauseVault,
  publishLiabilities,
  readCredited,
  readLiabilities,
  recordCredit,
  settleLiabilities,
  simulatePublishLiabilities,
  simulateSettle,
  simulateWithdraw,
  vaultBalanceAs,
  vaultWithdraw,
} from "./stellar.js";
import {
  buildLiabilities,
  verifyInclusion,
  isSolvent,
  type LiabilitiesTree,
} from "./liabilities.js";
import { loadConfig, receiptPrivateKeyPem, statePath, type MuxPortConfig } from "./config.js";

export class MuxPort {
  readonly config: MuxPortConfig;
  readonly engine: Engine;
  private admin: Keypair;
  private payer: Keypair;
  private receiptKey: string;

  constructor(config: MuxPortConfig = loadConfig()) {
    this.config = config;
    this.admin = Keypair.fromSecret(config.adminSecret);
    this.payer = Keypair.fromSecret(config.payerSecret);
    this.receiptKey = receiptPrivateKeyPem();
    this.engine = new Engine(this.loadState());
  }

  private loadState(): LedgerState {
    const path = statePath();
    if (!existsSync(path)) return emptyState();
    return JSON.parse(readFileSync(path, "utf8")) as LedgerState;
  }

  private save() {
    const path = statePath();
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify(this.engine.state, null, 2));
  }

  get vaultId(): string {
    return this.config.vaultId;
  }

  wAddress(muxedId: string): string {
    return muxedContractAddress(this.config.vaultId, BigInt(muxedId));
  }

  createVirtualAccount(customer: string): VirtualAccount & { wAddress: string } {
    const account = this.engine.createVirtualAccount(customer);
    this.save();
    return { ...account, wAddress: this.wAddress(account.muxedId) };
  }

  expectPayment(muxedId: string, amountStroops: bigint, ttlSeconds = 3600): Expectation {
    const expectation = this.engine.expectPayment(muxedId, amountStroops, ttlSeconds);
    this.save();
    return expectation;
  }

  /** Demo payer pays a virtual account on testnet. Judges need no wallet. */
  async pay(muxedId: string, amountStroops: bigint) {
    const result = await payVirtualAccount(
      this.payer,
      this.config.vaultId,
      BigInt(muxedId),
      amountStroops,
    );
    const deposits = await this.syncDeposits();
    return { ...result, deposits };
  }

  /**
   * Pull vault deposit events from the RPC and reconcile them.
   * Idempotent: re-syncing never double-credits.
   */
  async syncDeposits(): Promise<DepositRecord[]> {
    const events = await fetchVaultDeposits(
      this.config.vaultId,
      this.config.startLedger,
    );
    const applied: DepositRecord[] = [];
    for (const event of events) {
      const before = this.engine.state.deposits.length;
      const record = this.engine.applyDeposit(event);
      if (this.engine.state.deposits.length > before) {
        applied.push(record);
        if (BigInt(record.creditedAmount) > 0n) {
          this.issueReceiptFor(record);
        }
      }
    }
    this.save();
    return applied;
  }

  private issueReceiptFor(record: DepositRecord): Receipt {
    const account = this.engine.accountByMuxedId(record.muxedId ?? "");
    const receipt = issueReceipt(
      {
        receiptId: `rcpt-${record.txHash.slice(0, 12)}-${record.eventIndex}`,
        muxedId: record.muxedId ?? "",
        customer: account?.customer ?? "unknown",
        amount: record.creditedAmount,
        txHash: record.txHash,
        ledger: record.ledger,
        issuedAt: new Date().toISOString(),
      },
      this.receiptKey,
    );
    this.engine.state.receipts.push(receipt);
    return receipt;
  }

  verifyReceipt(receipt: Receipt): boolean {
    return verifyReceipt(receipt);
  }

  getBalance(muxedId: string): bigint {
    return this.engine.balanceOf(muxedId);
  }

  listDeposits(muxedId?: string): DepositRecord[] {
    return this.engine.state.deposits.filter(
      (d) => muxedId === undefined || d.muxedId === muxedId,
    );
  }

  refundQueue(): DepositRecord[] {
    return this.engine.refundQueue();
  }

  /** Execute a queued refund back to the original sender. */
  async requestRefund(txHash: string, eventIndex: number) {
    const record = this.engine.state.deposits.find(
      (d) => d.txHash === txHash && d.eventIndex === eventIndex,
    );
    if (!record) throw new Error("deposit not found");
    if (record.refundStatus !== "queued") {
      throw new Error(`refund is ${record.refundStatus}, not queued`);
    }
    const result = await vaultWithdraw(
      this.admin,
      this.config.vaultId,
      record.from,
      BigInt(record.refundAmount),
    );
    const updated = this.engine.markRefunded(txHash, eventIndex, result.hash);
    this.save();
    return { ...result, record: updated };
  }

  /** Operator payout from the pooled vault to any testnet account. */
  async withdraw(to: string, amountStroops: bigint) {
    return vaultWithdraw(this.admin, this.config.vaultId, to, amountStroops);
  }

  async vaultBalance(): Promise<bigint> {
    return vaultBalanceAs(this.admin, this.config.vaultId);
  }

  /** Merkle sum tree over every current virtual balance. */
  liabilitiesTree(): LiabilitiesTree {
    return buildLiabilities(
      this.engine.state.accounts.map((a) => ({
        muxedId: a.muxedId,
        balance: this.engine.balanceOf(a.muxedId).toString(),
      })),
    );
  }

  /**
   * Publish the proof of liabilities snapshot to the vault
   * contract. The contract rejects a total above the pooled
   * balance and locks withdraw at the published total.
   */
  async publishLiabilities() {
    // Record legitimate credits on chain first, attributed per
    // customer and bounded by inflow. Cumulative credited minus
    // cumulative paid caps every payout, so a same-total
    // reallocation root cannot repay a paid balance.
    for (const account of this.engine.state.accounts) {
      const settled = (this.engine.state.settlements ?? [])
        .filter((x) => x.muxedId === account.muxedId)
        .reduce((sum, x) => sum + BigInt(x.amount), 0n);
      const target = this.engine.balanceOf(account.muxedId) + settled;
      const onChainCredited = await readCredited(this.admin, this.config.vaultId, account.muxedId);
      if (target > onChainCredited) {
        await recordCredit(this.admin, this.config.vaultId, account.muxedId, target - onChainCredited);
      }
    }
    const tree = this.liabilitiesTree();
    const result = await publishLiabilities(
      this.admin,
      this.config.vaultId,
      tree.root,
      BigInt(tree.total),
      tree.count,
    );
    const onChain = await readLiabilities(this.admin, this.config.vaultId);
    this.engine.state.liabilities = {
      root: tree.root,
      total: tree.total,
      count: tree.count,
      epoch: onChain?.epoch ?? 0,
      txHash: result.hash,
      publishedAt: new Date().toISOString(),
    };
    this.save();
    return { ...result, root: tree.root, total: tree.total, count: tree.count, epoch: onChain?.epoch ?? null };
  }

  /**
   * Register the customer payout address on chain. Admin and
   * payout address both sign; settle and claim_exit can then
   * only pay this address. In this operator SDK the payout key
   * is the demo payer key, standing in for the customer wallet.
   */
  async registerPayout(muxedId: string) {
    const result = await registerPayout(this.admin, this.payer, this.config.vaultId, muxedId);
    const registered = await readPayout(this.admin, this.config.vaultId, muxedId);
    return { ...result, muxedId, payout: registered };
  }

  async payoutOf(muxedId: string) {
    return readPayout(this.admin, this.config.vaultId, muxedId);
  }

  /**
   * Settle a customer payout bound to the published proof. The
   * contract verifies this customer inclusion proof against the
   * published root on chain, rejects amounts above the proven
   * balance, pays only the registered payout address, and
   * recomputes the root transition before the total falls.
   */
  async settleCustomer(muxedId: string, to: string, amountStroops: bigint) {
    const onChain = await readLiabilities(this.admin, this.config.vaultId);
    if (!onChain) throw new Error("publish liabilities first");
    const tree = this.liabilitiesTree();
    if (tree.root !== onChain.root || tree.total !== onChain.rootTotal) {
      throw new Error("local tree does not match published epoch, publish first");
    }
    const balance = this.engine.balanceOf(muxedId);
    if (amountStroops > balance) throw new Error("amount exceeds virtual balance");
    const proof = tree.proofs[muxedId] ?? [];
    const remaining = buildLiabilities(
      this.engine.state.accounts.map((a) => ({
        muxedId: a.muxedId,
        balance: (
          this.engine.balanceOf(a.muxedId) -
          (a.muxedId === muxedId ? amountStroops : 0n)
        ).toString(),
      })),
    );
    const result = await settleLiabilities(
      this.admin,
      this.config.vaultId,
      to,
      amountStroops,
      muxedId,
      balance,
      proof,
      remaining.root,
      remaining.count,
    );
    const after = await readLiabilities(this.admin, this.config.vaultId);
    this.engine.recordSettlement({
      muxedId,
      amount: amountStroops.toString(),
      to,
      txHash: result.hash,
      epoch: after?.epoch ?? onChain.epoch + 1,
      settledAt: new Date().toISOString(),
    });
    this.engine.state.liabilities = {
      root: remaining.root,
      total: remaining.total,
      count: remaining.count,
      epoch: after?.epoch ?? onChain.epoch + 1,
      txHash: result.hash,
      publishedAt: new Date().toISOString(),
    };
    this.save();
    return { ...result, epoch: after?.epoch ?? null, total: remaining.total, root: remaining.root };
  }

  /**
   * Attack: fresh deposit after the epoch, operator withdraws it
   * against the stale total. Simulated: withdrawable is only the
   * surplus that existed at epoch time, one stroop above that
   * must reject.
   */
  async attackStaleEpochWithdraw() {
    const onChain = await readLiabilities(this.admin, this.config.vaultId);
    if (!onChain) throw new Error("publish liabilities first");
    const pooled = await this.vaultBalance();
    const epochSurplus = BigInt(onChain.held) - BigInt(onChain.total);
    const currentSurplus = pooled - BigInt(onChain.total);
    const withdrawable = epochSurplus < currentSurplus ? epochSurplus : currentSurplus;
    const attempt = withdrawable + 1n;
    const sim = await simulateWithdraw(this.admin, this.config.vaultId, this.config.payerPublic, attempt);
    return {
      vaultBalance: pooled.toString(),
      liabilitiesTotal: onChain.total,
      heldAtEpoch: onChain.held,
      withdrawable: withdrawable.toString(),
      attemptedWithdraw: attempt.toString(),
      rejected: sim.rejected,
      error: sim.error ?? null,
    };
  }

  /**
   * Attack: settle a proven customer balance to the operator
   * own address. The contract must reject it because the
   * recipient is not the payout address the customer registered
   * with their own signature.
   */
  async attackSettleToSelf(muxedId: string, amountStroops: bigint) {
    const onChain = await readLiabilities(this.admin, this.config.vaultId);
    if (!onChain) throw new Error("publish liabilities first");
    const tree = this.liabilitiesTree();
    const balance = this.engine.balanceOf(muxedId);
    const remaining = buildLiabilities(
      this.engine.state.accounts.map((a) => ({
        muxedId: a.muxedId,
        balance: (
          this.engine.balanceOf(a.muxedId) -
          (a.muxedId === muxedId ? amountStroops : 0n)
        ).toString(),
      })),
    );
    const sim = await simulateSettle(
      this.admin,
      this.config.vaultId,
      this.config.adminPublic,
      amountStroops,
      muxedId,
      balance,
      tree.proofs[muxedId] ?? [],
      remaining.root,
      remaining.count,
    );
    return {
      muxedId,
      provenBalance: balance.toString(),
      attemptedAmount: amountStroops.toString(),
      recipient: this.config.adminPublic,
      registeredPayout: await this.payoutOf(muxedId),
      simulationRejected: sim.rejected,
      error: sim.error ?? null,
    };
  }

  /**
   * Attack: settle to the right payout address but with a
   * tampered fresh root, smuggling other balance changes into
   * the settle. The contract recomputes the transition root
   * from the proof path and must reject the mismatch.
   */
  async attackTamperedRoot(muxedId: string, amountStroops: bigint) {
    const onChain = await readLiabilities(this.admin, this.config.vaultId);
    if (!onChain) throw new Error("publish liabilities first");
    const tree = this.liabilitiesTree();
    const balance = this.engine.balanceOf(muxedId);
    const payout = await this.payoutOf(muxedId);
    if (!payout) throw new Error("register payout first");
    const sim = await simulateSettle(
      this.admin,
      this.config.vaultId,
      payout,
      amountStroops,
      muxedId,
      balance,
      tree.proofs[muxedId] ?? [],
      tree.root,
      tree.count,
    );
    return {
      muxedId,
      attemptedAmount: amountStroops.toString(),
      recipient: payout,
      simulationRejected: sim.rejected,
      error: sim.error ?? null,
    };
  }

  /**
   * Enforceable exit: the customer claims their proven balance
   * directly from the contract, signing with the registered
   * payout address. No operator signature anywhere in the
   * transaction. The contract verifies the inclusion proof and
   * the root transition, pays the registered address, and
   * lowers the total atomically.
   */
  async claimExit(muxedId: string, amountStroops: bigint) {
    const onChain = await readLiabilities(this.admin, this.config.vaultId);
    if (!onChain) throw new Error("publish liabilities first");
    const tree = this.liabilitiesTree();
    if (tree.root !== onChain.root || tree.total !== onChain.rootTotal) {
      throw new Error("local tree does not match published epoch, publish first");
    }
    const balance = this.engine.balanceOf(muxedId);
    if (amountStroops > balance) throw new Error("amount exceeds virtual balance");
    const remaining = buildLiabilities(
      this.engine.state.accounts.map((a) => ({
        muxedId: a.muxedId,
        balance: (
          this.engine.balanceOf(a.muxedId) -
          (a.muxedId === muxedId ? amountStroops : 0n)
        ).toString(),
      })),
    );
    const result = await claimExit(
      this.payer,
      this.config.vaultId,
      amountStroops,
      muxedId,
      balance,
      tree.proofs[muxedId] ?? [],
      remaining.root,
      remaining.count,
      onChain.rootEpoch,
    );
    const after = await readLiabilities(this.admin, this.config.vaultId);
    this.engine.recordSettlement({
      muxedId,
      amount: amountStroops.toString(),
      to: this.config.payerPublic,
      txHash: result.hash,
      epoch: after?.epoch ?? onChain.epoch + 1,
      settledAt: new Date().toISOString(),
    });
    this.engine.state.liabilities = {
      root: remaining.root,
      total: remaining.total,
      count: remaining.count,
      epoch: after?.epoch ?? onChain.epoch + 1,
      txHash: result.hash,
      publishedAt: new Date().toISOString(),
    };
    this.save();
    return { ...result, epoch: after?.epoch ?? null, total: remaining.total, root: remaining.root };
  }

  /** Pause operator operations. Customer exit stays open. */
  async pause() {
    return pauseVault(this.admin, this.config.vaultId);
  }

  async unpause() {
    return unpauseVault(this.admin, this.config.vaultId);
  }

  /**
   * Publish an arbitrary liabilities tree. Used by the proof
   * cycle to act out the omission attack honestly on testnet:
   * a root that drops a customer while keeping the total.
   */
  async publishCustomLiabilities(leaves: { muxedId: string; balance: string }[]) {
    const tree = buildLiabilities(leaves);
    const result = await publishLiabilities(
      this.admin,
      this.config.vaultId,
      tree.root,
      BigInt(tree.total),
      tree.count,
    );
    const onChain = await readLiabilities(this.admin, this.config.vaultId);
    return { ...result, root: tree.root, total: tree.total, count: tree.count, epoch: onChain?.epoch ?? null };
  }

  /**
   * Historical exit: claim against an older published epoch
   * that included this customer, after a newer root omitted
   * them. The contract caps the amount at the proven balance
   * minus payouts already recorded since that epoch.
   */
  async claimHistoricalExit(
    muxedId: string,
    amountStroops: bigint,
    epoch: number,
    provenBalance: bigint,
    proof: { siblingHash: string; siblingSum: string; side: "left" | "right" }[],
  ) {
    const onChain = await readLiabilities(this.admin, this.config.vaultId);
    if (!onChain) throw new Error("publish liabilities first");
    const result = await claimExit(
      this.payer,
      this.config.vaultId,
      amountStroops,
      muxedId,
      provenBalance,
      proof,
      onChain.root,
      onChain.count,
      epoch,
    );
    const after = await readLiabilities(this.admin, this.config.vaultId);
    this.engine.recordSettlement({
      muxedId,
      amount: amountStroops.toString(),
      to: this.config.payerPublic,
      txHash: result.hash,
      epoch: after?.epoch ?? onChain.epoch + 1,
      settledAt: new Date().toISOString(),
    });
    this.save();
    return { ...result, epoch: after?.epoch ?? null, total: after?.total ?? null, sourceEpoch: epoch };
  }

  /** Simulate a historical claim, for double-claim checks. */
  async simulateHistoricalClaim(
    muxedId: string,
    amountStroops: bigint,
    epoch: number,
    provenBalance: bigint,
    proof: { siblingHash: string; siblingSum: string; side: "left" | "right" }[],
  ) {
    const onChain = await readLiabilities(this.admin, this.config.vaultId);
    if (!onChain) throw new Error("publish liabilities first");
    const sim = await simulateClaimExit(
      this.payer,
      this.config.vaultId,
      amountStroops,
      muxedId,
      provenBalance,
      proof,
      onChain.root,
      onChain.count,
      epoch,
    );
    return { simulationRejected: sim.rejected, error: sim.error ?? null };
  }

  /**
   * Attack: claim again with the same proof after a successful
   * exit, or claim with a fake balance. Simulated against the
   * current published root; the moved root must reject it.
   */
  async attackDoubleClaim(muxedId: string, amountStroops: bigint, claimedBalance: bigint) {
    const onChain = await readLiabilities(this.admin, this.config.vaultId);
    if (!onChain) throw new Error("publish liabilities first");
    const tree = this.liabilitiesTree();
    const sim = await simulateClaimExit(
      this.payer,
      this.config.vaultId,
      amountStroops,
      muxedId,
      claimedBalance,
      tree.proofs[muxedId] ?? [],
      tree.root,
      tree.count,
      onChain.rootEpoch,
    );
    return {
      muxedId,
      attemptedAmount: amountStroops.toString(),
      claimedBalance: claimedBalance.toString(),
      simulationRejected: sim.rejected,
      error: sim.error ?? null,
    };
  }

  /**
   * Customer-side check: read the published root from the contract
   * and verify this account balance is inside it, and that the
   * total owed does not exceed the pooled vault balance.
   */
  async verifyMyBalance(muxedId: string) {
    const onChain = await readLiabilities(this.admin, this.config.vaultId);
    const balance = this.engine.balanceOf(muxedId).toString();
    if (!onChain) {
      return { muxedId, balance, published: false, included: false, solvent: false };
    }
    const tree = this.liabilitiesTree();
    const proof = tree.proofs[muxedId] ?? [];
    const included = verifyInclusion(muxedId, balance, proof, onChain.root, onChain.rootTotal);
    const pooled = await this.vaultBalance();
    return {
      muxedId,
      balance,
      published: true,
      included,
      solvent: isSolvent(onChain.total, pooled),
      root: onChain.root,
      total: onChain.total,
      count: onChain.count,
      epoch: onChain.epoch,
      vaultBalance: pooled.toString(),
      proofSteps: proof.length,
      stale: tree.root !== onChain.root,
    };
  }

  /**
   * Attack: operator publishes a tree that hides this account.
   * The victim inclusion proof must fail against the cheating
   * root. Pure computation, labeled as a simulation in the demo.
   */
  attackHideBalance(muxedId: string) {
    const honest = this.liabilitiesTree();
    const balance = this.engine.balanceOf(muxedId).toString();
    const cheating = buildLiabilities(
      this.engine.state.accounts
        .filter((a) => a.muxedId !== muxedId)
        .map((a) => ({
          muxedId: a.muxedId,
          balance: this.engine.balanceOf(a.muxedId).toString(),
        })),
    );
    const victimProof = honest.proofs[muxedId] ?? [];
    const included = verifyInclusion(
      muxedId,
      balance,
      victimProof,
      cheating.root,
      cheating.total,
    );
    return {
      muxedId,
      balance,
      honestRoot: honest.root,
      cheatingRoot: cheating.root,
      cheatingTotal: cheating.total,
      includedInCheatingTree: included,
      caught: !included && cheating.root !== honest.root,
    };
  }

  /**
   * Attack: operator tries to publish a liabilities total above
   * the pooled balance. Simulated against the contract, which
   * must reject it.
   */
  async attackInflateLiabilities() {
    const pooled = await this.vaultBalance();
    const tree = this.liabilitiesTree();
    const inflated = pooled + 10_000_000n;
    const sim = await simulatePublishLiabilities(
      this.admin,
      this.config.vaultId,
      tree.root,
      inflated,
      tree.count,
    );
    return {
      vaultBalance: pooled.toString(),
      attemptedTotal: inflated.toString(),
      rejected: sim.rejected,
      error: sim.error ?? null,
    };
  }

  /**
   * Attack: operator tries to withdraw one stroop into customer
   * money, below the published liabilities total. Simulated
   * against the contract solvency lock, which must reject it.
   */
  async attackDrainBelowLiabilities() {
    const onChain = await readLiabilities(this.admin, this.config.vaultId);
    if (!onChain) throw new Error("publish liabilities first");
    const pooled = await this.vaultBalance();
    const surplus = pooled - BigInt(onChain.total);
    const attempt = surplus + 1n;
    const sim = await simulateWithdraw(
      this.admin,
      this.config.vaultId,
      this.config.payerPublic,
      attempt,
    );
    return {
      vaultBalance: pooled.toString(),
      liabilitiesTotal: onChain.total,
      attemptedWithdraw: attempt.toString(),
      rejected: sim.rejected,
      error: sim.error ?? null,
    };
  }

  snapshot() {
    return {
      vaultId: this.config.vaultId,
      deployTx: this.config.deployTx,
      initTx: this.config.initTx,
      adminPublic: this.config.adminPublic,
      payerPublic: this.config.payerPublic,
      accounts: this.engine.state.accounts.map((a) => ({
        ...a,
        wAddress: this.wAddress(a.muxedId),
        balance: this.engine.balanceOf(a.muxedId).toString(),
      })),
      expectations: this.engine.state.expectations,
      deposits: this.engine.state.deposits,
      receipts: this.engine.state.receipts,
      refundQueue: this.engine.refundQueue(),
      liabilities: this.engine.state.liabilities ?? null,
    };
  }
}

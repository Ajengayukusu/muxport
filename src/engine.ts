// MuxPort reconciliation engine.
//
// Deposits arrive as Stellar Asset Contract transfer events whose
// `to_muxed_id` names the virtual account they belong to. The engine
// matches every deposit against an open payment expectation and
// fails closed: anything that is not an exact, on-time, first-time
// payment is queued for refund instead of being mis-credited.
//
// The engine is pure and deterministic. Given the same expectations
// and the same chain events, anyone recomputes the same ledger. The
// verifier in scripts/verify.ts does exactly that from RPC events.

export type ExpectationStatus =
  | "expected"
  | "partial"
  | "credited"
  | "overpaid"
  | "expired";

export type DepositOutcome =
  | "credited"
  | "partial"
  | "overpaid"
  | "duplicate"
  | "expired"
  | "unmatched";

export interface VirtualAccount {
  /** 64-bit muxed ID, decimal string. Embedded in the W address. */
  muxedId: string;
  customer: string;
  /** Pooled asset code this account settles in. Defaults to XLM. */
  asset?: string;
  createdAt: string;
}

export interface Expectation {
  id: string;
  muxedId: string;
  customer: string;
  asset?: string;
  /** Expected amount in stroops, decimal string. */
  amount: string;
  /** Amount received so far in stroops, decimal string. */
  paid: string;
  status: ExpectationStatus;
  createdAt: string;
  expiresAt: string;
  creditedTxHash?: string;
}

export interface DepositEvent {
  txHash: string;
  eventIndex: number;
  from: string;
  /** Underlying vault contract address from the event topic. */
  toContract: string;
  /** Customer ID from to_muxed_id. Null when the deposit carried none. */
  muxedId: string | null;
  asset?: string;
  /** Amount in stroops, decimal string. */
  amount: string;
  ledger: number;
  closedAt: string;
}

export interface DepositRecord extends DepositEvent {
  outcome: DepositOutcome;
  expectationId?: string;
  /** Amount credited to the virtual balance, stroops decimal string. */
  creditedAmount: string;
  /** Amount queued for refund, stroops decimal string. */
  refundAmount: string;
  refundStatus: "none" | "queued" | "refunded";
  refundTxHash?: string;
}

export interface Receipt {
  receiptId: string;
  muxedId: string;
  customer: string;
  amount: string;
  txHash: string;
  ledger: number;
  issuedAt: string;
  /** Ed25519 signature over the canonical receipt body, base64. */
  signature: string;
  /** Ed25519 public key of the operator, base64 DER. */
  signerPublicKey: string;
}

export interface PublishedLiabilities {
  root: string;
  total: string;
  count: number;
  epoch: number;
  txHash: string;
  publishedAt: string;
}

export interface LedgerState {
  accounts: VirtualAccount[];
  expectations: Expectation[];
  deposits: DepositRecord[];
  receipts: Receipt[];
  /** Next muxed ID to hand out, decimal string. */
  nextMuxedId: string;
  /** Latest proof of liabilities snapshot published on chain. */
  liabilities?: PublishedLiabilities;
}

export function emptyState(firstMuxedId = "2001"): LedgerState {
  return {
    accounts: [],
    expectations: [],
    deposits: [],
    receipts: [],
    nextMuxedId: firstMuxedId,
  };
}

export class Engine {
  state: LedgerState;
  private seen = new Set<string>();

  constructor(state: LedgerState = emptyState()) {
    this.state = state;
    for (const d of state.deposits) {
      this.seen.add(`${d.txHash}:${d.eventIndex}`);
    }
  }

  createVirtualAccount(customer: string, now = new Date(), asset = "XLM"): VirtualAccount {
    const muxedId = this.state.nextMuxedId;
    this.state.nextMuxedId = (BigInt(muxedId) + 1n).toString();
    const account: VirtualAccount = {
      muxedId,
      customer,
      asset,
      createdAt: now.toISOString(),
    };
    this.state.accounts.push(account);
    return account;
  }

  accountByMuxedId(muxedId: string): VirtualAccount | undefined {
    return this.state.accounts.find((a) => a.muxedId === muxedId);
  }

  expectPayment(
    muxedId: string,
    amountStroops: bigint,
    ttlSeconds: number,
    now = new Date(),
  ): Expectation {
    const account = this.accountByMuxedId(muxedId);
    if (!account) throw new Error(`unknown virtual account ${muxedId}`);
    if (amountStroops <= 0n) throw new Error("amount must be positive");
    const expectation: Expectation = {
      id: `exp-${muxedId}-${this.state.expectations.length + 1}`,
      muxedId,
      customer: account.customer,
      asset: account.asset ?? "XLM",
      amount: amountStroops.toString(),
      paid: "0",
      status: "expected",
      createdAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + ttlSeconds * 1000).toISOString(),
    };
    this.state.expectations.push(expectation);
    return expectation;
  }

  /**
   * Apply one chain deposit event. Idempotent: the same
   * txHash:eventIndex applied twice changes nothing the second time
   * and returns the original record.
   */
  applyDeposit(event: DepositEvent): DepositRecord {
    const key = `${event.txHash}:${event.eventIndex}`;
    const existing = this.state.deposits.find(
      (d) => `${d.txHash}:${d.eventIndex}` === key,
    );
    if (existing) return existing;
    this.seen.add(key);

    const amount = BigInt(event.amount);
    const record: DepositRecord = {
      ...event,
      outcome: "unmatched",
      creditedAmount: "0",
      refundAmount: amount.toString(),
      refundStatus: "queued",
    };

    const account =
      event.muxedId !== null
        ? this.accountByMuxedId(event.muxedId)
        : undefined;
    if (!account || event.muxedId === null) {
      // Unknown customer ID, or no ID at all. Never guess an owner.
      this.state.deposits.push(record);
      return record;
    }

    if ((event.asset ?? "XLM") !== (account.asset ?? "XLM")) {
      // Right customer, wrong pooled asset. Never credit across assets.
      this.state.deposits.push(record);
      return record;
    }

    const open = this.state.expectations.find(
      (e) =>
        e.muxedId === event.muxedId &&
        (e.status === "expected" || e.status === "partial"),
    );

    if (!open) {
      // The account exists but nothing is owed. If a past expectation
      // was already credited, this is a duplicate payment.
      const credited = this.state.expectations.some(
        (e) => e.muxedId === event.muxedId && e.status === "credited",
      );
      record.outcome = credited ? "duplicate" : "unmatched";
      this.state.deposits.push(record);
      return record;
    }

    record.expectationId = open.id;
    const depositTime = new Date(event.closedAt).getTime();
    if (depositTime > new Date(open.expiresAt).getTime()) {
      open.status = "expired";
      record.outcome = "expired";
      this.state.deposits.push(record);
      return record;
    }

    const expected = BigInt(open.amount);
    const alreadyPaid = BigInt(open.paid);
    const total = alreadyPaid + amount;

    if (total < expected) {
      open.paid = total.toString();
      open.status = "partial";
      record.outcome = "partial";
      record.creditedAmount = amount.toString();
      record.refundAmount = "0";
      record.refundStatus = "none";
    } else if (total === expected) {
      open.paid = total.toString();
      open.status = "credited";
      open.creditedTxHash = event.txHash;
      record.outcome = "credited";
      record.creditedAmount = amount.toString();
      record.refundAmount = "0";
      record.refundStatus = "none";
    } else {
      // Overpaid. Credit only what was owed, queue the excess for
      // refund. The customer never silently loses the difference,
      // and the operator never credits money that was not owed.
      const owed = expected - alreadyPaid;
      open.paid = expected.toString();
      open.status = "overpaid";
      open.creditedTxHash = event.txHash;
      record.outcome = "overpaid";
      record.creditedAmount = owed.toString();
      record.refundAmount = (amount - owed).toString();
      record.refundStatus = "queued";
    }

    this.state.deposits.push(record);
    return record;
  }

  /** Virtual balance in stroops: credited minus refunded. */
  balanceOf(muxedId: string, asset?: string): bigint {
    let balance = 0n;
    for (const d of this.state.deposits) {
      if (d.muxedId !== muxedId) continue;
      if (asset !== undefined && (d.asset ?? "XLM") !== asset) continue;
      balance += BigInt(d.creditedAmount);
    }
    return balance;
  }

  refundQueue(): DepositRecord[] {
    return this.state.deposits.filter((d) => d.refundStatus === "queued");
  }

  markRefunded(txHash: string, eventIndex: number, refundTxHash: string) {
    const record = this.state.deposits.find(
      (d) => d.txHash === txHash && d.eventIndex === eventIndex,
    );
    if (!record) throw new Error("deposit not found");
    if (record.refundStatus !== "queued") {
      throw new Error(`deposit refund is ${record.refundStatus}, not queued`);
    }
    record.refundStatus = "refunded";
    record.refundTxHash = refundTxHash;
    return record;
  }
}

/**
 * Recompute a ledger from expectations and chain events alone.
 * Used by the standalone verifier so judges do not have to trust
 * the operator database.
 */
export function recomputeLedger(
  accounts: VirtualAccount[],
  expectations: Expectation[],
  events: DepositEvent[],
): LedgerState {
  const state = emptyState();
  state.accounts = structuredClone(accounts);
  // Reset expectation progress, then replay events in ledger order.
  state.expectations = expectations.map((e) => ({
    ...structuredClone(e),
    paid: "0",
    status: "expected" as ExpectationStatus,
    creditedTxHash: undefined,
  }));
  const engine = new Engine(state);
  const ordered = [...events].sort(
    (a, b) => a.ledger - b.ledger || a.eventIndex - b.eventIndex,
  );
  for (const event of ordered) engine.applyDeposit(event);
  return engine.state;
}

// @muxport/sdk: client for MuxPort virtual deposit accounts.
//
// One Soroban vault, many virtual accounts. Each customer pays a W
// muxed contract address (CAP-84): the vault contract ID plus a
// 64-bit customer ID. The SAC transfer event carries the customer
// ID in to_muxed_id, and reconciliation accumulates partial payments
// toward an expectation and credits exact completion. Everything else fails closed.
//
// Testnet only. Not audited. The vault is custodial by design.

import {
  Address,
  Asset,
  BASE_FEE,
  Contract,
  Keypair,
  Networks,
  StrKey,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
} from "@stellar/stellar-sdk";

export const TESTNET_RPC = "https://soroban-testnet.stellar.org";

/** Contract-enforced bound for one grouped checkpoint refresh tx. */
export const MAX_REFRESH_CHECKPOINTS_PER_TX = 64;

export interface CheckpointRefreshRange {
  startIndex: number;
  count: number;
}

/** Split a checkpoint history into bounded refresh ranges. */
export function checkpointRefreshRanges(
  totalCheckpoints: number,
  batchSize = MAX_REFRESH_CHECKPOINTS_PER_TX,
): CheckpointRefreshRange[] {
  if (!Number.isInteger(totalCheckpoints) || totalCheckpoints < 0) {
    throw new Error("totalCheckpoints must be a non-negative integer");
  }
  if (
    !Number.isInteger(batchSize) ||
    batchSize < 1 ||
    batchSize > MAX_REFRESH_CHECKPOINTS_PER_TX
  ) {
    throw new Error(
      `batchSize must be between 1 and ${MAX_REFRESH_CHECKPOINTS_PER_TX}`,
    );
  }
  const ranges: CheckpointRefreshRange[] = [];
  for (let startIndex = 0; startIndex < totalCheckpoints; startIndex += batchSize) {
    ranges.push({
      startIndex,
      count: Math.min(batchSize, totalCheckpoints - startIndex),
    });
  }
  return ranges;
}

export interface PooledAsset {
  code: string;
  issuer: string | null;
  sacId: string;
  vaultId: string;
}

export const XLM: PooledAsset = {
  code: "XLM",
  issuer: null,
  sacId: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
  vaultId: "CCJI6PQU56KL2AULIVB22QD2IYWDBRZ3XLBM6HR5SMPIAZXUZDFTK2QW",
};

/** Circle USDC on Stellar testnet, with its own MuxPort vault. */
export const USDC: PooledAsset = {
  code: "USDC",
  issuer: "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
  sacId: "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA",
  vaultId: "CBXZ2MAGFBRAXVQO7CFPVRD63R5LDHR56LB77N4OLMMFSU2PWKEKTTUD",
};

export interface VirtualAccount {
  muxedId: bigint;
  wAddress: string;
  asset: PooledAsset;
}

export interface Expectation {
  muxedId: bigint;
  amount: bigint;
  expiresAt: Date;
  /** Already paid toward this expectation by earlier partials. */
  paidSoFar?: bigint;
}

export type ReconcileOutcome =
  | "partial"
  | "credited"
  | "overpaid"
  | "duplicate"
  | "expired"
  | "unmatched";

export interface ProofStep {
  siblingHash: string;
  siblingSum: string;
  side: "left" | "right";
}

/** Build the W muxed contract address for a vault and customer ID. */
export function muxedContractAddress(vaultId: string, muxedId: bigint): string {
  const packed = new Uint8Array(40);
  packed.set(StrKey.decodeContract(vaultId), 0);
  let rest = muxedId;
  for (let i = 39; i >= 32; i--) {
    packed[i] = Number(rest & 0xffn);
    rest >>= 8n;
  }
  if (rest !== 0n) throw new Error("muxed ID exceeds 64 bits");
  return StrKey.encodeMuxedContract(packed);
}

/** Issue a virtual deposit account on a pooled asset vault. */
export function issueVirtualAccount(asset: PooledAsset, muxedId: bigint): VirtualAccount {
  return { muxedId, wAddress: muxedContractAddress(asset.vaultId, muxedId), asset };
}

/**
 * Exit prerequisite, enforced before any deposit instruction is
 * issued: the customer payout address must already be registered
 * on chain (register_payout, signed by admin and payout). Without
 * it settle and claim_exit cannot pay the customer, so issuing a
 * deposit address first would trap the exit path. Order is fixed:
 * register payout, verify payout_of on chain, then deposit.
 */
export function assertPayoutRegistered(
  account: VirtualAccount,
  payout: string | null,
): string {
  if (!payout) {
    throw new Error(
      `payout not registered for customer ${account.muxedId}: register and verify the payout address on chain before issuing deposit instructions or paying`,
    );
  }
  return payout;
}

export interface DepositInstruction {
  account: VirtualAccount;
  amount: bigint;
  payout: string;
  expectation: Expectation;
}

/**
 * Internal builder. Not exported: the only public deposit path is
 * MuxPortClient.verifiedDepositInstruction, which reads payout_of
 * from chain first. A caller-supplied payout string is unverified
 * and must never be enough to issue deposit instructions.
 */
function buildDepositInstruction(
  account: VirtualAccount,
  amount: bigint,
  payout: string | null,
  ttlSeconds = 3600,
): DepositInstruction {
  return {
    account,
    amount,
    payout: assertPayoutRegistered(account, payout),
    expectation: expectPayment(account, amount, ttlSeconds),
  };
}

/** Register an exact-payment expectation for a virtual account. */
export function expectPayment(
  account: VirtualAccount,
  amount: bigint,
  ttlSeconds = 3600,
): Expectation {
  if (amount <= 0n) throw new Error("amount must be positive");
  return {
    muxedId: account.muxedId,
    amount,
    expiresAt: new Date(Date.now() + ttlSeconds * 1000),
  };
}

/**
 * Reconcile one deposit against an expectation, fail closed.
 * Pure and deterministic: same inputs, same outcome, anywhere.
 */
export function reconcile(
  expectation: Expectation | null,
  deposit: { muxedId: bigint | null; amount: bigint; closedAt: Date; alreadyCredited?: boolean },
): { outcome: ReconcileOutcome; credited: bigint; refundQueued: bigint } {
  if (expectation === null || deposit.muxedId === null || deposit.muxedId !== expectation.muxedId) {
    return { outcome: "unmatched", credited: 0n, refundQueued: deposit.amount };
  }
  if (deposit.alreadyCredited) {
    return { outcome: "duplicate", credited: 0n, refundQueued: deposit.amount };
  }
  if (deposit.closedAt > expectation.expiresAt) {
    return { outcome: "expired", credited: 0n, refundQueued: deposit.amount };
  }
  // Partial accumulation, same rule as the engine: payments
  // toward one expectation add up. Below the remaining amount
  // is a partial credit, exactly the remainder completes it,
  // above it credits only what was owed and queues the excess.
  const remaining = expectation.amount - (expectation.paidSoFar ?? 0n);
  if (remaining <= 0n) {
    return { outcome: "duplicate", credited: 0n, refundQueued: deposit.amount };
  }
  if (deposit.amount < remaining) {
    return { outcome: "partial", credited: deposit.amount, refundQueued: 0n };
  }
  if (deposit.amount === remaining) {
    return { outcome: "credited", credited: deposit.amount, refundQueued: 0n };
  }
  return {
    outcome: "overpaid",
    credited: remaining,
    refundQueued: deposit.amount - remaining,
  };
}

async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Verify a Merkle sum inclusion proof against a published root. */
export async function verifyInclusion(
  muxedId: string,
  balance: string,
  proof: ProofStep[],
  root: string,
  total: string,
): Promise<boolean> {
  let hash = await sha256Hex(`muxport-leaf:${muxedId}:${balance}`);
  let sum = BigInt(balance);
  for (const step of proof) {
    const siblingSum = BigInt(step.siblingSum);
    hash =
      step.side === "right"
        ? await sha256Hex(`muxport-node:${hash}:${sum}:${step.siblingHash}:${siblingSum}`)
        : await sha256Hex(`muxport-node:${step.siblingHash}:${siblingSum}:${hash}:${sum}`);
    sum += siblingSum;
  }
  return hash === root && sum === BigInt(total);
}

export class MuxPortClient {
  private server: rpc.Server;

  constructor(rpcUrl: string = TESTNET_RPC) {
    this.server = new rpc.Server(rpcUrl);
  }

  issue(asset: PooledAsset, muxedId: bigint): VirtualAccount {
    return issueVirtualAccount(asset, muxedId);
  }

  expect(account: VirtualAccount, amount: bigint, ttlSeconds = 3600): Expectation {
    return expectPayment(account, amount, ttlSeconds);
  }

  /**
   * Pay a virtual account from a testnet payer keypair. Real tx.
   * Payout gate first: reads payout_of from chain and refuses
   * before building or sending any SAC transfer when the customer
   * has no registered payout, so this SDK path cannot fund an
   * account whose exit path is not registered yet.
   */
  async pay(
    payer: Keypair,
    account: VirtualAccount,
    amount: bigint,
  ): Promise<{ hash: string; ledger: number }> {
    const payout = await this.payoutOf(account.asset, payer.publicKey(), account.muxedId);
    assertPayoutRegistered(account, payout);
    const source = await this.server.getAccount(payer.publicKey());
    const tx = new TransactionBuilder(source, {
      // Inclusion fee above base so testnet surge pricing does not
      // leave the payment unincluded until it expires.
      fee: "100000",
      networkPassphrase: Networks.TESTNET,
    })
      .addOperation(
        new Contract(account.asset.sacId).call(
          "transfer",
          new Address(payer.publicKey()).toScVal(),
          new Address(account.wAddress).toScVal(),
          nativeToScVal(amount, { type: "i128" }),
        ),
      )
      .setTimeout(120)
      .build();
    const prepared = await this.server.prepareTransaction(tx);
    prepared.sign(payer);
    const sent = await this.server.sendTransaction(prepared);
    if (sent.status === "ERROR") throw new Error("sendTransaction failed");
    for (let attempt = 0; attempt < 60; attempt++) {
      const result = await this.server.getTransaction(sent.hash);
      if (result.status === rpc.Api.GetTransactionStatus.SUCCESS) {
        return { hash: sent.hash, ledger: result.ledger };
      }
      if (result.status === rpc.Api.GetTransactionStatus.FAILED) {
        throw new Error(`transaction ${sent.hash} failed on chain`);
      }
      await new Promise((r) => setTimeout(r, 1000));
    }
    throw new Error("transaction not confirmed in 60 seconds");
  }

  /** Read the registered payout address for a customer, or null. */
  async payoutOf(
    asset: PooledAsset,
    readerPublicKey: string,
    muxedId: bigint,
  ): Promise<string | null> {
    const source = await this.server.getAccount(readerPublicKey);
    const tx = new TransactionBuilder(source, {
      fee: BASE_FEE,
      networkPassphrase: Networks.TESTNET,
    })
      .addOperation(
        new Contract(asset.vaultId).call(
          "payout_of",
          nativeToScVal(muxedId, { type: "u64" }),
        ),
      )
      .setTimeout(60)
      .build();
    const sim = await this.server.simulateTransaction(tx);
    if (rpc.Api.isSimulationError(sim)) throw new Error(sim.error);
    const value = sim.result?.retval ? scValToNative(sim.result.retval) : null;
    return value ? String(value) : null;
  }

  /**
   * Verified deposit instruction: reads payout_of from chain and
   * refuses to issue deposit instructions when no payout is
   * registered for this customer yet.
   */
  async verifiedDepositInstruction(
    account: VirtualAccount,
    amount: bigint,
    readerPublicKey: string,
    ttlSeconds = 3600,
  ): Promise<DepositInstruction> {
    const payout = await this.payoutOf(account.asset, readerPublicKey, account.muxedId);
    return buildDepositInstruction(account, amount, payout, ttlSeconds);
  }

  /** Number of payout checkpoint entries stored for a customer. */
  async paidCheckpointCount(
    asset: PooledAsset,
    readerPublicKey: string,
    muxedId: bigint,
  ): Promise<number> {
    const source = await this.server.getAccount(readerPublicKey);
    const tx = new TransactionBuilder(source, {
      fee: BASE_FEE,
      networkPassphrase: Networks.TESTNET,
    })
      .addOperation(
        new Contract(asset.vaultId).call(
          "paid_checkpoint_count",
          nativeToScVal(muxedId, { type: "u64" }),
        ),
      )
      .setTimeout(60)
      .build();
    const sim = await this.server.simulateTransaction(tx);
    if (rpc.Api.isSimulationError(sim)) throw new Error(sim.error);
    const value = sim.result?.retval ? scValToNative(sim.result.retval) : 0;
    return Number(value);
  }

  /**
   * Permissionless grouped checkpoint TTL refresh for one bounded
   * range. Any funded testnet signer may pay the rent; no admin
   * or customer authorization is required by the contract.
   */
  async refreshCheckpoints(
    asset: PooledAsset,
    signer: Keypair,
    muxedId: bigint,
    startIndex: number,
    count: number,
  ): Promise<{ hash: string; ledger: number; refreshed: number }> {
    if (!Number.isInteger(startIndex) || startIndex < 0) {
      throw new Error("startIndex must be a non-negative integer");
    }
    if (
      !Number.isInteger(count) ||
      count < 1 ||
      count > MAX_REFRESH_CHECKPOINTS_PER_TX
    ) {
      throw new Error(
        `count must be between 1 and ${MAX_REFRESH_CHECKPOINTS_PER_TX}`,
      );
    }
    const source = await this.server.getAccount(signer.publicKey());
    const tx = new TransactionBuilder(source, {
      fee: "100000",
      networkPassphrase: Networks.TESTNET,
    })
      .addOperation(
        new Contract(asset.vaultId).call(
          "refresh_checkpoints",
          nativeToScVal(muxedId, { type: "u64" }),
          nativeToScVal(startIndex, { type: "u32" }),
          nativeToScVal(count, { type: "u32" }),
        ),
      )
      .setTimeout(120)
      .build();
    const prepared = await this.server.prepareTransaction(tx);
    prepared.sign(signer);
    const sent = await this.server.sendTransaction(prepared);
    if (sent.status === "ERROR") throw new Error("sendTransaction failed");
    for (let attempt = 0; attempt < 60; attempt++) {
      const result = await this.server.getTransaction(sent.hash);
      if (result.status === rpc.Api.GetTransactionStatus.SUCCESS) {
        const refreshed =
          result.returnValue != null
            ? Number(scValToNative(result.returnValue))
            : 0;
        return { hash: sent.hash, ledger: result.ledger, refreshed };
      }
      if (result.status === rpc.Api.GetTransactionStatus.FAILED) {
        throw new Error(`transaction ${sent.hash} failed on chain`);
      }
      await new Promise((r) => setTimeout(r, 1000));
    }
    throw new Error("transaction not confirmed in 60 seconds");
  }

  /**
   * Official keeper path: read paid_checkpoint_count from chain,
   * then refresh the whole history in bounded ranges.
   */
  async refreshAllCheckpoints(
    asset: PooledAsset,
    signer: Keypair,
    muxedId: bigint,
    batchSize = MAX_REFRESH_CHECKPOINTS_PER_TX,
  ): Promise<{
    totalCheckpoints: number;
    refreshed: number;
    transactions: { startIndex: number; count: number; hash: string; ledger: number }[];
  }> {
    const totalCheckpoints = await this.paidCheckpointCount(
      asset,
      signer.publicKey(),
      muxedId,
    );
    const transactions = [];
    let refreshed = 0;
    for (const range of checkpointRefreshRanges(totalCheckpoints, batchSize)) {
      const result = await this.refreshCheckpoints(
        asset,
        signer,
        muxedId,
        range.startIndex,
        range.count,
      );
      refreshed += result.refreshed;
      transactions.push({ ...range, hash: result.hash, ledger: result.ledger });
    }
    return { totalCheckpoints, refreshed, transactions };
  }

  /** Read the published proof of liabilities from a vault contract. */
  async liabilities(
    asset: PooledAsset,
    readerPublicKey: string,
  ): Promise<{ root: string; total: string; count: number; epoch: number; held: string } | null> {
    const source = await this.server.getAccount(readerPublicKey);
    const tx = new TransactionBuilder(source, {
      fee: BASE_FEE,
      networkPassphrase: Networks.TESTNET,
    })
      .addOperation(new Contract(asset.vaultId).call("liabilities"))
      .setTimeout(60)
      .build();
    const sim = await this.server.simulateTransaction(tx);
    if (rpc.Api.isSimulationError(sim)) throw new Error(sim.error);
    const value = sim.result?.retval ? scValToNative(sim.result.retval) : null;
    if (!value) return null;
    const raw = value as { root: Uint8Array; total: bigint; count: number; epoch: bigint; held: bigint };
    return {
      root: [...raw.root].map((b) => b.toString(16).padStart(2, "0")).join(""),
      total: raw.total.toString(),
      count: Number(raw.count),
      epoch: Number(raw.epoch),
      held: raw.held.toString(),
    };
  }

  /** Verify one customer balance against the on-chain root. */
  async verifyLiabilities(
    asset: PooledAsset,
    readerPublicKey: string,
    muxedId: string,
    balance: string,
    proof: ProofStep[],
  ): Promise<{ published: boolean; included: boolean; epoch: number | null }> {
    const published = await this.liabilities(asset, readerPublicKey);
    if (!published) return { published: false, included: false, epoch: null };
    const included = await verifyInclusion(muxedId, balance, proof, published.root, published.total);
    return { published: true, included, epoch: published.epoch };
  }
}

export { Asset, Keypair };

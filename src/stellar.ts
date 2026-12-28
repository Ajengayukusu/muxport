// Stellar testnet integration for MuxPort.
//
// Everything here talks to the public testnet RPC and Horizon.
// No mainnet, no real funds. Operator and demo payer keys are
// testnet-only and live in .secrets/, never in the repo.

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
  xdr,
} from "@stellar/stellar-sdk";
import type { DepositEvent } from "./engine.js";

export const RPC_URL = "https://soroban-testnet.stellar.org";
export const HORIZON_URL = "https://horizon-testnet.stellar.org";
export const NETWORK_PASSPHRASE = Networks.TESTNET;

/** Native XLM Stellar Asset Contract ID on testnet. */
export function nativeSacId(): string {
  return Asset.native().contractId(NETWORK_PASSPHRASE);
}

export function rpcServer(): rpc.Server {
  return new rpc.Server(RPC_URL);
}

/**
 * Build the W muxed contract address for a vault contract and a
 * customer muxed ID. This is the address a customer pays.
 */
export function muxedContractAddress(vaultContractId: string, muxedId: bigint): string {
  const contractBytes = StrKey.decodeContract(vaultContractId);
  const packed = new Uint8Array(40);
  packed.set(contractBytes, 0);
  let id = muxedId;
  for (let i = 39; i >= 32; i--) {
    packed[i] = Number(id & 0xffn);
    id >>= 8n;
  }
  if (id !== 0n) throw new Error("muxed ID exceeds 64 bits");
  return StrKey.encodeMuxedContract(packed);
}

export async function fundWithFriendbot(publicKey: string): Promise<void> {
  const res = await fetch(
    `https://friendbot.stellar.org?addr=${encodeURIComponent(publicKey)}`,
  );
  if (!res.ok) {
    const body = await res.text();
    // Friendbot returns an error when the account already exists and
    // is funded. That is fine for our purposes.
    if (!body.includes("createAccountAlreadyExist")) {
      throw new Error(`friendbot failed: ${res.status} ${body.slice(0, 200)}`);
    }
  }
}

async function submitAndWait(
  server: rpc.Server,
  tx: ReturnType<TransactionBuilder["build"]>,
): Promise<{ hash: string; ledger: number; events: rpc.Api.EventResponse[] }> {
  const sent = await server.sendTransaction(tx);
  if (sent.status === "ERROR") {
    throw new Error(`sendTransaction failed: ${JSON.stringify(sent.errorResult)}`);
  }
  const hash = sent.hash;
  for (let attempt = 0; attempt < 180; attempt++) {
    const result = await server.getTransaction(hash);
    if (result.status === rpc.Api.GetTransactionStatus.SUCCESS) {
      return { hash, ledger: result.ledger, events: [] };
    }
    if (result.status === rpc.Api.GetTransactionStatus.FAILED) {
      throw new Error(`transaction ${hash} failed on chain`);
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`transaction ${hash} not confirmed in 180 seconds`);
}

async function invokeContract(
  source: Keypair,
  contractId: string,
  method: string,
  args: ReturnType<typeof nativeToScVal>[],
): Promise<{ hash: string; ledger: number }> {
  const server = rpcServer();
  const account = await server.getAccount(source.publicKey());
  const contract = new Contract(contractId);
  const tx = new TransactionBuilder(account, {
    // Inclusion fee well above base: testnet surge pricing can
    // otherwise leave a prepared transaction unincluded until it
    // expires. Still a fraction of a cent on testnet.
    fee: "200000",
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(contract.call(method, ...args))
    .setTimeout(300)
    .build();
  const prepared = await server.prepareTransaction(tx);
  prepared.sign(source);
  return submitAndWait(server, prepared);
}

/**
 * Pay a virtual account: SAC transfer from the payer to the W muxed
 * contract address. The transfer event carries to_muxed_id.
 */
export async function payVirtualAccount(
  payer: Keypair,
  vaultContractId: string,
  muxedId: bigint,
  amountStroops: bigint,
  sacId: string = nativeSacId(),
): Promise<{ hash: string; ledger: number; wAddress: string }> {
  const wAddress = muxedContractAddress(vaultContractId, muxedId);
  const result = await invokeContract(payer, sacId, "transfer", [
    new Address(payer.publicKey()).toScVal(),
    new Address(wAddress).toScVal(),
    nativeToScVal(amountStroops, { type: "i128" }),
  ]);
  return { ...result, wAddress };
}

/** Operator withdraw from the vault. Used for payouts and refunds. */
export async function vaultWithdraw(
  admin: Keypair,
  vaultContractId: string,
  to: string,
  amountStroops: bigint,
): Promise<{ hash: string; ledger: number }> {
  return invokeContract(admin, vaultContractId, "withdraw", [
    new Address(to).toScVal(),
    nativeToScVal(amountStroops, { type: "i128" }),
  ]);
}

export interface OnChainLiabilities {
  root: string;
  total: string;
  count: number;
  epoch: number;
  /** Pooled balance snapshot at epoch time. Withdraw may only
   * take surplus that existed then, so fresh deposits after the
   * epoch stay locked until the next epoch. */
  held: string;
}

export interface ContractProofStep {
  siblingHash: string;
  siblingSum: string;
  side: "left" | "right";
}

function proofToScVal(proof: ContractProofStep[]) {
  return xdr.ScVal.scvVec(
    proof.map((step) =>
      xdr.ScVal.scvMap([
        new xdr.ScMapEntry({
          key: xdr.ScVal.scvSymbol("sibling_hash"),
          val: xdr.ScVal.scvBytes(Buffer.from(step.siblingHash, "hex")),
        }),
        new xdr.ScMapEntry({
          key: xdr.ScVal.scvSymbol("sibling_is_left"),
          val: xdr.ScVal.scvBool(step.side === "left"),
        }),
        new xdr.ScMapEntry({
          key: xdr.ScVal.scvSymbol("sibling_sum"),
          val: nativeToScVal(BigInt(step.siblingSum), { type: "i128" }),
        }),
      ]),
    ),
  );
}

async function simulateContract(
  reader: Keypair,
  contractId: string,
  method: string,
  args: ReturnType<typeof nativeToScVal>[],
): Promise<{ ok: boolean; value?: unknown; error?: string }> {
  const server = rpcServer();
  const account = await server.getAccount(reader.publicKey());
  const contract = new Contract(contractId);
  const tx = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(contract.call(method, ...args))
    .setTimeout(60)
    .build();
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) {
    return { ok: false, error: sim.error };
  }
  const retval = sim.result?.retval;
  return { ok: true, value: retval ? scValToNative(retval) : undefined };
}

/** Publish a proof of liabilities snapshot. Admin authorized. */
export async function publishLiabilities(
  admin: Keypair,
  vaultContractId: string,
  rootHex: string,
  totalStroops: bigint,
  count: number,
): Promise<{ hash: string; ledger: number }> {
  return invokeContract(admin, vaultContractId, "publish_liabilities", [
    nativeToScVal(Buffer.from(rootHex, "hex"), { type: "bytes" }),
    nativeToScVal(totalStroops, { type: "i128" }),
    nativeToScVal(count, { type: "u32" }),
  ]);
}

/**
 * Settle a customer payout bound to the published proof: the
 * contract verifies the customer inclusion proof against the
 * previous root on chain, rejects amounts above the proven
 * customer balance, pays the recipient, and lowers the total by
 * the same amount atomically. The recipient address itself is
 * operator named and lands in the Settled event with the
 * customer ID, visible rather than prevented.
 */
export async function settleLiabilities(
  admin: Keypair,
  vaultContractId: string,
  to: string,
  amountStroops: bigint,
  customerId: string,
  customerBalanceStroops: bigint,
  proof: ContractProofStep[],
  rootHex: string,
  count: number,
): Promise<{ hash: string; ledger: number }> {
  return invokeContract(admin, vaultContractId, "settle", [
    new Address(to).toScVal(),
    nativeToScVal(amountStroops, { type: "i128" }),
    nativeToScVal(BigInt(customerId), { type: "u64" }),
    nativeToScVal(customerBalanceStroops, { type: "i128" }),
    proofToScVal(proof),
    nativeToScVal(Buffer.from(rootHex, "hex"), { type: "bytes" }),
    nativeToScVal(count, { type: "u32" }),
  ]);
}

/** Simulate a settle without sending it, for the attack panel. */
export async function simulateSettle(
  admin: Keypair,
  vaultContractId: string,
  to: string,
  amountStroops: bigint,
  customerId: string,
  customerBalanceStroops: bigint,
  proof: ContractProofStep[],
  rootHex: string,
  count: number,
): Promise<{ rejected: boolean; error?: string }> {
  const sim = await simulateContract(admin, vaultContractId, "settle", [
    new Address(to).toScVal(),
    nativeToScVal(amountStroops, { type: "i128" }),
    nativeToScVal(BigInt(customerId), { type: "u64" }),
    nativeToScVal(customerBalanceStroops, { type: "i128" }),
    proofToScVal(proof),
    nativeToScVal(Buffer.from(rootHex, "hex"), { type: "bytes" }),
    nativeToScVal(count, { type: "u32" }),
  ]);
  return { rejected: !sim.ok, error: sim.error };
}

/** Read the published liabilities snapshot from the contract. */
export async function readLiabilities(
  reader: Keypair,
  vaultContractId: string,
): Promise<OnChainLiabilities | null> {
  const sim = await simulateContract(reader, vaultContractId, "liabilities", []);
  if (!sim.ok) throw new Error(`liabilities simulation failed: ${sim.error}`);
  if (!sim.value) return null;
  const raw = sim.value as {
    root: Uint8Array;
    total: bigint;
    count: number;
    epoch: bigint;
    held: bigint;
  };
  return {
    root: Buffer.from(raw.root).toString("hex"),
    total: raw.total.toString(),
    count: Number(raw.count),
    epoch: Number(raw.epoch),
    held: raw.held.toString(),
  };
}

/**
 * Simulate a withdraw without sending it. Used by the attack
 * playground to show the contract solvency lock rejecting a drain
 * below the published liabilities total.
 */
export async function simulateWithdraw(
  admin: Keypair,
  vaultContractId: string,
  to: string,
  amountStroops: bigint,
): Promise<{ rejected: boolean; error?: string }> {
  const sim = await simulateContract(admin, vaultContractId, "withdraw", [
    new Address(to).toScVal(),
    nativeToScVal(amountStroops, { type: "i128" }),
  ]);
  return { rejected: !sim.ok, error: sim.error };
}

/**
 * Simulate publishing an inflated liabilities total. The contract
 * must reject a total above the pooled balance.
 */
export async function simulatePublishLiabilities(
  admin: Keypair,
  vaultContractId: string,
  rootHex: string,
  totalStroops: bigint,
  count: number,
): Promise<{ rejected: boolean; error?: string }> {
  const sim = await simulateContract(admin, vaultContractId, "publish_liabilities", [
    nativeToScVal(Buffer.from(rootHex, "hex"), { type: "bytes" }),
    nativeToScVal(totalStroops, { type: "i128" }),
    nativeToScVal(count, { type: "u32" }),
  ]);
  return { rejected: !sim.ok, error: sim.error };
}

export async function vaultBalanceAs(
  reader: Keypair,
  vaultContractId: string,
): Promise<bigint> {
  const server = rpcServer();
  const account = await server.getAccount(reader.publicKey());
  const contract = new Contract(vaultContractId);
  const tx = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(contract.call("balance"))
    .setTimeout(60)
    .build();
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) {
    throw new Error(`balance simulation failed: ${sim.error}`);
  }
  const retval = sim.result?.retval;
  if (!retval) throw new Error("balance simulation returned no value");
  return BigInt(scValToNative(retval).toString());
}

/**
 * Read SAC transfer events into the vault from the RPC, starting at
 * a ledger. Returns deposit events keyed by to_muxed_id. Events to
 * other destinations are ignored.
 */
export async function fetchVaultDeposits(
  vaultContractId: string,
  startLedger: number,
  sacId: string = nativeSacId(),
): Promise<DepositEvent[]> {
  const server = rpcServer();
  const deposits: DepositEvent[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 20; page++) {
    const filters: rpc.Api.EventFilter[] = [
      {
        type: "contract",
        contractIds: [sacId],
        // First topic is the symbol "transfer", base64 XDR.
        topics: [["AAAADwAAAAh0cmFuc2Zlcg==", "*", "*", "*"]],
      },
    ];
    const response = cursor
      ? await server.getEvents({ cursor, filters, limit: 200 })
      : await server.getEvents({ startLedger, filters, limit: 200 });
    for (const event of response.events) {
      const parsed = parseTransferEvent(event, vaultContractId);
      if (parsed) deposits.push(parsed);
    }
    if (!response.cursor || response.events.length === 0) break;
    cursor = response.cursor;
  }
  return deposits;
}

function parseTransferEvent(
  event: rpc.Api.EventResponse,
  vaultContractId: string,
): DepositEvent | null {
  try {
    const topics = event.topic.map((t) => scValToNative(t));
    // topics: ["transfer", from, to, asset]
    if (topics[0] !== "transfer") return null;
    const from = String(topics[1]);
    const to = String(topics[2]);
    if (to !== vaultContractId) return null;
    const data = scValToNative(event.value);
    let amount: bigint;
    let muxedId: string | null = null;
    if (typeof data === "object" && data !== null && "amount" in data) {
      amount = BigInt(String((data as { amount: unknown }).amount));
      const rawId = (data as { to_muxed_id?: unknown }).to_muxed_id;
      if (rawId !== undefined && rawId !== null) muxedId = String(rawId);
    } else {
      amount = BigInt(String(data));
    }
    const eventIndex = Number(event.id.split("-")[1] ?? 0);
    return {
      txHash: event.txHash,
      eventIndex,
      from,
      toContract: to,
      muxedId,
      amount: amount.toString(),
      ledger: event.ledger,
      closedAt: event.ledgerClosedAt,
    };
  } catch {
    return null;
  }
}

export async function latestLedger(): Promise<number> {
  const server = rpcServer();
  const health = await server.getHealth();
  return health.latestLedger;
}

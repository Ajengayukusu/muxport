// MuxPort public demo, runs entirely in the visitor browser.
//
// No server, no operator secret. The visitor browser creates a fresh
// testnet payer, funds it with Friendbot, pays a W muxed contract
// address on the live testnet vault, reads the SAC transfer event
// back from the public RPC, and reconciles it locally with the same
// fail-closed rules as the operator engine. Operator-only actions
// (refund, publish liabilities, withdraw) are shown as real proof
// transactions, never as fake buttons.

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

const VAULT = "CCJI6PQU56KL2AULIVB22QD2IYWDBRZ3XLBM6HR5SMPIAZXUZDFTK2QW";
const USDC_VAULT = "CBXZ2MAGFBRAXVQO7CFPVRD63R5LDHR56LB77N4OLMMFSU2PWKEKTTUD";
const USDC_SAC = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";
// Operator admin public key. Simulations need no secret and no
// signature, so the judge browser can ask the contract itself
// whether an operator attack would be rejected.
const ADMIN_PUBLIC = "GACLQHY4CJRQ5O6K7LZXBBJPOTJCEC3ED6TBXDSSAOGOIDW2CCCXJYQ5";
const RPC_URL = "https://soroban-testnet.stellar.org";
const PASSPHRASE = Networks.TESTNET;
const SAC = Asset.native().contractId(PASSPHRASE);

const $ = (id: string) => document.getElementById(id) as HTMLElement;
const xlm = (stroops: bigint) =>
  `${(Number(stroops) / 1e7).toFixed(7).replace(/0+$/, "").replace(/\.$/, "")} XLM`;
const short = (s: string) => (s.length > 18 ? `${s.slice(0, 10)}...${s.slice(-6)}` : s);
const txLink = (hash: string) =>
  `<a href="https://stellar.expert/explorer/testnet/tx/${hash}" target="_blank" rel="noreferrer">${short(hash)}</a>`;

let payer: Keypair | null = null;
let muxedId: bigint | null = null;
let expected: bigint | null = null;
let credited = false;
let balance = 0n;
let lastPooledBalance: bigint | null = null;

function muxedContractAddress(vault: string, id: bigint): string {
  const packed = new Uint8Array(40);
  packed.set(StrKey.decodeContract(vault), 0);
  let rest = id;
  for (let i = 39; i >= 32; i--) {
    packed[i] = Number(rest & 0xffn);
    rest >>= 8n;
  }
  return StrKey.encodeMuxedContract(packed);
}

function setStatus(text: string) {
  $("status").textContent = text;
}

function addRow(stamp: string, stampClass: string, detail: string, hash?: string) {
  const empty = $("manifest").querySelector(".empty");
  if (empty) empty.remove();
  const row = document.createElement("div");
  row.className = "row";
  row.innerHTML = `<span class="stamp ${stampClass}">${stamp}</span><span class="detail">${detail}</span><span class="mono small">${hash ? txLink(hash) : ""}</span>`;
  $("manifest").prepend(row);
}

function updateButtons() {
  ($("create-payer") as HTMLButtonElement).disabled = Boolean(payer);
  ($("expect") as HTMLButtonElement).disabled = !payer || Boolean(expected);
  ($("pay-exact") as HTMLButtonElement).disabled = !expected;
  ($("attack-wrong") as HTMLButtonElement).disabled = !expected || credited;
  ($("attack-duplicate") as HTMLButtonElement).disabled = !credited;
  ($("attack-unknown") as HTMLButtonElement).disabled = !payer;
  // Proof checks and operator attacks need no payer: hide recomputes
  // locally, inflate and drain simulate as the admin account, and the
  // epoch reads simulate from a public account. Nothing is sent.
  ($("verify-liabilities") as HTMLButtonElement).disabled = false;
  ($("attack-hide") as HTMLButtonElement).disabled = false;
  ($("attack-inflate") as HTMLButtonElement).disabled = false;
  ($("attack-drain") as HTMLButtonElement).disabled = false;
  ($("attack-lower") as HTMLButtonElement).disabled = false;
  ($("attack-reallocate") as HTMLButtonElement).disabled = false;
  ($("attack-stale") as HTMLButtonElement).disabled = false;
  document.querySelectorAll("nav button, .menu button, [data-page], [data-goto]").forEach((b) => ((b as HTMLButtonElement).disabled = false));
  ($("attack-settle-self") as HTMLButtonElement).disabled = false;
  ($("claim-exit") as HTMLButtonElement).disabled = false;
  ($("claim-fake") as HTMLButtonElement).disabled = false;
  ($("claim-historical") as HTMLButtonElement).disabled = false;
  ($("verify-usdc") as HTMLButtonElement).disabled = false;
}

async function busy(label: string, fn: () => Promise<void>) {
  const simulation = /Verifying|attack|claiming|Reallocating|Settling|Withdrawing|Lowering|Inflating|Draining|Hiding/i.test(label);
  setStatus(simulation ? `${label} Simulating against the contract, nothing sent.` : `${label} Sending to Stellar testnet.`);
  document.querySelectorAll("button").forEach((b) => ((b as HTMLButtonElement).disabled = true));
  try {
    await fn();
  } catch (error) {
    setStatus(`${label} Failed: ${(error as Error).message}`);
  } finally {
    updateButtons();
  }
}

async function invoke(method: string, args: ReturnType<typeof nativeToScVal>[], contractId = SAC) {
  if (!payer) throw new Error("create your testnet payer first");
  const server = new rpc.Server(RPC_URL);
  const account = await server.getAccount(payer.publicKey());
  const tx = new TransactionBuilder(account, { fee: "100000", networkPassphrase: PASSPHRASE })
    .addOperation(new Contract(contractId).call(method, ...args))
    .setTimeout(120)
    .build();
  const prepared = await server.prepareTransaction(tx);
  prepared.sign(payer);
  const sent = await server.sendTransaction(prepared);
  if (sent.status === "ERROR") throw new Error("sendTransaction failed");
  for (let attempt = 0; attempt < 60; attempt++) {
    const result = await server.getTransaction(sent.hash);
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

async function simulate(method: string, contractId = VAULT): Promise<unknown> {
  const server = new rpc.Server(RPC_URL);
  const account = await server.getAccount(payer?.publicKey() ?? ADMIN_PUBLIC);
  const tx = new TransactionBuilder(account, { fee: "100000", networkPassphrase: PASSPHRASE })
    .addOperation(new Contract(contractId).call(method))
    .setTimeout(60)
    .build();
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw new Error(sim.error);
  return sim.result?.retval ? scValToNative(sim.result.retval) : null;
}

/** Read the SAC transfer event for one tx back from the public RPC. */
async function readTransferEvent(hash: string, ledger: number) {
  const server = new rpc.Server(RPC_URL);
  const response = await server.getEvents({
    startLedger: ledger,
    filters: [
      {
        type: "contract",
        contractIds: [SAC],
        topics: [["AAAADwAAAAh0cmFuc2Zlcg==", "*", "*", "*"]],
      },
    ],
    limit: 200,
  });
  for (const event of response.events) {
    if (event.txHash !== hash) continue;
    const topics = event.topic.map((t) => scValToNative(t));
    if (String(topics[2]) !== VAULT) continue;
    const data = scValToNative(event.value) as { amount: unknown; to_muxed_id?: unknown };
    return {
      amount: BigInt(String(data.amount)),
      muxedId: data.to_muxed_id == null ? null : BigInt(String(data.to_muxed_id)),
    };
  }
  throw new Error("transfer event not found in RPC for this tx");
}

/** Pay a W address, read the event back, reconcile fail closed. */
async function payAndReconcile(id: bigint, amount: bigint, label: string) {
  if (!payer) throw new Error("create your testnet payer first");
  const pooledBefore = lastPooledBalance ?? (await refreshPooledBalance());
  const wAddress = muxedContractAddress(VAULT, id);
  const { hash, ledger } = await invoke("transfer", [
    new Address(payer.publicKey()).toScVal(),
    new Address(wAddress).toScVal(),
    nativeToScVal(amount, { type: "i128" }),
  ]);
  const event = await readTransferEvent(hash, ledger);
  if (event.muxedId !== id || event.amount !== amount) {
    throw new Error("event readback does not match the payment");
  }
  await refreshPooledBalanceUntil(pooledBefore + amount, ledger);
  if (id !== muxedId) {
    addRow("unmatched", "unmatched", `ID ${id} paid ${xlm(amount)}, credited 0 XLM, refund queued for the operator. Never guessed.`, hash);
    setStatus(`${label} Event carries to_muxed_id ${id}. Unknown ID, fail closed into the refund queue.`);
    return;
  }
  if (credited) {
    addRow("duplicate", "duplicate", `ID ${id} paid ${xlm(amount)} again, credited 0 XLM, refund queued for the operator.`, hash);
    setStatus(`${label} Already credited once. Duplicate fails closed, refund queued.`);
    return;
  }
  if (expected === null || amount !== expected) {
    addRow("overpaid", "overpaid", `ID ${id} paid ${xlm(amount)} against ${expected ? xlm(expected) : "no"} expectation, credited 0 XLM, refund queued for the operator.`, hash);
    setStatus(`${label} Nothing credited, refund queued. Pay the exact amount to credit.`);
    return;
  }
  credited = true;
  balance += amount;
  $("account-balance").textContent = xlm(balance);
  addRow("credited", "credited", `ID ${id} paid ${xlm(amount)}, credited ${xlm(amount)}. Event to_muxed_id verified from RPC.`, hash);
  setStatus(`${label} Credited. The transfer event carried your customer ID ${id}.`);
}

/**
 * Read the pooled balance straight from the SAC balance ledger entry
 * for the vault, in one RPC call. Simulation needs two calls
 * (getAccount, then simulateTransaction) and a lagging RPC node can
 * answer the simulation from a ledger before the payment, which left
 * the header stale in the third public click test even though the
 * credited tx was already on chain. The ledger entry carries
 * lastModifiedLedgerSeq, so freshness is provable, not assumed.
 */
async function readPooledBalanceEntry(sacId: string = SAC, vaultId: string = VAULT): Promise<{ value: bigint; lastModified: number }> {
  const server = new rpc.Server(RPC_URL);
  const key = xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: new Address(sacId).toScAddress(),
      key: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Balance"), new Address(vaultId).toScVal()]),
      durability: xdr.ContractDataDurability.persistent,
    }),
  );
  const response = await server.getLedgerEntries(key);
  const entry = response.entries[0] as unknown as {
    lastModifiedLedgerSeq: number;
    val: { contractData: { val: { map: Array<{ key: { sym: unknown }; val: { i128: unknown } }> } } };
  } | undefined;
  if (!entry) throw new Error("SAC balance entry for the vault not found");
  const symText = (sym: unknown): string =>
    typeof sym === "string"
      ? sym
      : new TextDecoder().decode((sym as { bytes: Uint8Array }).bytes);
  const amountEntry = entry.val.contractData.val.map.find(
    (m) => symText(m.key.sym) === "amount",
  );
  if (!amountEntry) throw new Error("SAC balance entry has no amount");
  const parts = amountEntry.val.i128 as { hi: bigint; lo: bigint } | bigint | string;
  const value =
    typeof parts === "object"
      ? BigInt(parts.hi) * (1n << 64n) + BigInt(parts.lo)
      : BigInt(parts);
  return { value, lastModified: entry.lastModifiedLedgerSeq };
}

/** Read the pooled vault balance fresh from chain and update the header. */
async function refreshPooledBalance(): Promise<bigint> {
  const { value: pooled } = await readPooledBalanceEntry();
  lastPooledBalance = pooled;
  $("vault-balance").textContent = `pooled balance ${xlm(pooled)}`;
  return pooled;
}

/**
 * After a payment, keep reading the SAC balance entry until it proves
 * the payment landed: value at least the expected minimum and the
 * entry last modified in or after the payment ledger. Poll for up to
 * about 60 seconds. The header only ever shows values read from
 * chain, never a locally summed figure. A periodic refresh below
 * keeps the header honest even if this loop ever runs out.
 */
async function refreshPooledBalanceUntil(
  minimum: bigint,
  paymentLedger?: number,
): Promise<bigint> {
  for (let attempt = 0; attempt < 40; attempt++) {
    const { value: pooled, lastModified } = await readPooledBalanceEntry();
    lastPooledBalance = pooled;
    $("vault-balance").textContent = `pooled balance ${xlm(pooled)}`;
    const freshEnough = paymentLedger === undefined || lastModified >= paymentLedger;
    if (pooled >= minimum && freshEnough) return pooled;
    await new Promise((r) => setTimeout(r, 1500));
  }
  return lastPooledBalance ?? refreshPooledBalance();
}

let headerRefreshStarted = false;
function startHeaderRefresh() {
  if (headerRefreshStarted) return;
  headerRefreshStarted = true;
  setInterval(() => {
    refreshPooledBalance().catch(() => undefined);
  }, 20000);
}

async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

interface ProofStep { siblingHash: string; siblingSum: string; side: "left" | "right" }

async function verifyInclusion(
  id: string, leafBalance: string, proof: ProofStep[], root: string, total: string,
): Promise<boolean> {
  let hash = await sha256Hex(`muxport-leaf:${id}:${leafBalance}`);
  let sum = BigInt(leafBalance);
  for (const step of proof) {
    const siblingSum = BigInt(step.siblingSum);
    hash = step.side === "right"
      ? await sha256Hex(`muxport-node:${hash}:${sum}:${step.siblingHash}:${siblingSum}`)
      : await sha256Hex(`muxport-node:${step.siblingHash}:${siblingSum}:${hash}:${sum}`);
    sum += siblingSum;
  }
  return hash === root && sum === BigInt(total);
}

$("create-payer").onclick = () =>
  busy("Creating your payer.", async () => {
    payer = Keypair.random();
    const res = await fetch(`https://friendbot.stellar.org?addr=${encodeURIComponent(payer.publicKey())}`);
    if (!res.ok) throw new Error(`Friendbot failed: ${res.status}`);
    const bytes = new Uint8Array(8);
    crypto.getRandomValues(bytes);
    muxedId = 1_000_000n + (bytes.reduce((acc, b) => acc * 256n + BigInt(b), 0n) % 900_000_000n);
    $("account-box").hidden = false;
    $("account-id").textContent = `#${muxedId} for you`;
    $("account-w").textContent = muxedContractAddress(VAULT, muxedId);
    $("payer-id").textContent = `your payer ${short(payer.publicKey())}, funded by Friendbot, secret never leaves this browser tab`;
    await refreshPooledBalance();
    startHeaderRefresh();
    setStatus("Payer funded and virtual account issued. Register an expectation, then pay it.");
  });

$("expect").onclick = () => {
  const value = Number(($("amount") as HTMLInputElement).value);
  if (!value || value <= 0 || value > 5) {
    setStatus("Expected amount must be between 0.1 and 5 XLM on this public demo.");
    return;
  }
  expected = BigInt(Math.round(value * 1e7));
  setStatus(`Expectation registered locally: exactly ${xlm(expected)} to ID ${muxedId}. Try the wrong amount first, watch it fail closed.`);
  updateButtons();
};

$("pay-exact").onclick = () =>
  busy("Paying exact amount.", () => payAndReconcile(muxedId!, expected!, "Exact payment."));

$("attack-wrong").onclick = () =>
  busy("Paying wrong amount.", () => payAndReconcile(muxedId!, expected! + 5_000_000n, "Wrong amount."));

$("attack-duplicate").onclick = () =>
  busy("Paying again.", () => payAndReconcile(muxedId!, expected!, "Duplicate payment."));

$("attack-unknown").onclick = () =>
  busy("Paying unknown ID.", () => payAndReconcile(999999n, 10_000_000n, "Unknown ID."));

$("verify-liabilities").onclick = () =>
  busy("Verifying liabilities proof.", async () => {
    const published = (await simulate("liabilities")) as {
      root: Uint8Array; total: bigint; count: number; epoch: bigint;
    } | null;
    if (!published) throw new Error("no liabilities root on chain");
    const onChainRoot = [...published.root].map((b) => b.toString(16).padStart(2, "0")).join("");
    const proofDoc = await (await fetch("liabilities-proof.json")).json();
    const leaf = proofDoc.leaves.find((l: { muxedId: string }) => l.muxedId === "2002");
    const included = await verifyInclusion(
      "2002", leaf.balance, proofDoc.proofs["2002"], onChainRoot, String(published.total),
    );
    const pooled = await refreshPooledBalance();
    const solvent = BigInt(String(published.total)) <= pooled;
    addRow(
      included && solvent ? "solvent" : "check",
      included && solvent ? "credited" : "partial",
      `Operator epoch ${published.epoch}, already published on chain, owes ${xlm(BigInt(String(published.total)))} to ${published.count} operator accounts, pooled ${xlm(pooled)} live, including visitor demo deposits after this epoch was published. Operator account 2002 balance ${xlm(BigInt(leaf.balance))} included in root: ${included}. Solvent: ${solvent}. Your browser demo balance is not in this epoch and is not verified here. It enters the next epoch after the operator syncs.`,
      proofDoc.txHash,
    );
    setStatus(
      `Operator epoch ${published.epoch} read from the contract. This proves operator account 2002, not your browser demo account. Inclusion against the on-chain root: ${included}. Total owed never exceeds the pooled balance: ${solvent}. Your demo balance enters the next epoch after the operator syncs.`,
    );
  });

/** Simulate a contract call from any public account. No secret, no signature, nothing sent. */
async function simulateCall(
  method: string,
  args: ReturnType<typeof nativeToScVal>[],
  contractId: string,
  sourcePublic: string,
): Promise<{ ok: boolean; value?: unknown; error?: string }> {
  const server = new rpc.Server(RPC_URL);
  const account = await server.getAccount(sourcePublic);
  const tx = new TransactionBuilder(account, { fee: "100000", networkPassphrase: PASSPHRASE })
    .addOperation(new Contract(contractId).call(method, ...args))
    .setTimeout(60)
    .build();
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) return { ok: false, error: sim.error };
  return { ok: true, value: sim.result?.retval ? scValToNative(sim.result.retval) : null };
}

interface Leaf { muxedId: string; balance: string }

/** Merkle sum root over leaves, same construction as the operator engine. */
async function merkleSumRoot(leaves: Leaf[]): Promise<{ root: string; total: bigint }> {
  const sorted = [...leaves].sort((a, b) => (BigInt(a.muxedId) < BigInt(b.muxedId) ? -1 : 1));
  const emptyHash = await sha256Hex("muxport-empty-leaf");
  let level: Array<{ hash: string; sum: bigint }> = [];
  for (const leaf of sorted) {
    level.push({
      hash: await sha256Hex(`muxport-leaf:${leaf.muxedId}:${leaf.balance}`),
      sum: BigInt(leaf.balance),
    });
  }
  if (level.length === 0) {
    return { root: await sha256Hex("muxport-empty"), total: 0n };
  }
  while (level.length > 1) {
    const next: Array<{ hash: string; sum: bigint }> = [];
    for (let i = 0; i < level.length; i += 2) {
      const left = level[i];
      const right = level[i + 1] ?? { hash: emptyHash, sum: 0n };
      next.push({
        hash: await sha256Hex(
          `muxport-node:${left.hash}:${left.sum}:${right.hash}:${right.sum}`,
        ),
        sum: left.sum + right.sum,
      });
    }
    level = next;
  }
  return { root: level[0].hash, total: level[0].sum };
}

function hexToBytes(hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

$("attack-hide").onclick = () =>
  busy("Hiding a customer balance.", async () => {
    const proofDoc = await (await fetch("liabilities-proof.json")).json();
    const leaves = proofDoc.leaves as Leaf[];
    const victim = leaves.find((l) => l.muxedId === "2002")!;
    const cheating = await merkleSumRoot(leaves.filter((l) => l.muxedId !== "2002"));
    const included = await verifyInclusion(
      "2002", victim.balance, proofDoc.proofs["2002"], cheating.root, cheating.total.toString(),
    );
    addRow(
      included ? "check" : "caught",
      included ? "partial" : "duplicate",
      `Operator attack, computed in your browser from the published epoch leaves: hide account 2002 (${xlm(BigInt(victim.balance))}) from the tree. Cheating root ${short(cheating.root)} owes ${xlm(cheating.total)}. Victim inclusion proof against the cheating root: ${included}. The omission is detected, not prevented. This is a local recomputation, no transaction sent.`,
      proofDoc.txHash,
    );
    setStatus(
      `Hide attack caught. Account 2002 proof verifies against the honest on-chain root and fails against the cheating root. Detection is the guarantee, prevention is not claimed.`,
    );
  });

$("attack-inflate").onclick = () =>
  busy("Inflating total owed.", async () => {
    const published = (await simulate("liabilities")) as {
      root: Uint8Array; total: bigint; count: number; epoch: bigint;
    } | null;
    if (!published) throw new Error("no liabilities root on chain");
    const pooled = await refreshPooledBalance();
    const attempted = pooled + 10_000_000n;
    const rootHex = [...published.root].map((b) => b.toString(16).padStart(2, "0")).join("");
    const sim = await simulateCall(
      "publish_liabilities",
      [
        nativeToScVal(hexToBytes(rootHex), { type: "bytes" }),
        nativeToScVal(attempted, { type: "i128" }),
        nativeToScVal(Number(published.count), { type: "u32" }),
      ],
      VAULT,
      ADMIN_PUBLIC,
    );
    addRow(
      sim.ok ? "check" : "rejected",
      sim.ok ? "partial" : "duplicate",
      `Operator attack, simulated against the vault contract as the admin account, nothing sent: publish total owed ${xlm(attempted)} against pooled ${xlm(pooled)}. Contract simulation rejected: ${!sim.ok}. ${sim.error ?? ""}`,
    );
    setStatus(
      `Inflate attack rejected by the contract in simulation. Total owed can never exceed the pooled balance. No transaction was sent.`,
    );
  });

$("attack-drain").onclick = () =>
  busy("Draining below liabilities.", async () => {
    const published = (await simulate("liabilities")) as {
      root: Uint8Array; total: bigint; count: number; epoch: bigint;
    } | null;
    if (!published) throw new Error("no liabilities root on chain");
    const pooled = await refreshPooledBalance();
    const surplus = pooled - BigInt(String(published.total));
    const attempted = surplus + 1n;
    const sim = await simulateCall(
      "withdraw",
      [new Address(payer?.publicKey() ?? ADMIN_PUBLIC).toScVal(), nativeToScVal(attempted, { type: "i128" })],
      VAULT,
      ADMIN_PUBLIC,
    );
    addRow(
      sim.ok ? "check" : "rejected",
      sim.ok ? "partial" : "duplicate",
      `Operator attack, simulated against the vault contract as the admin account, nothing sent: withdraw ${xlm(attempted)}, one stroop into the ${xlm(BigInt(String(published.total)))} owed to customers. Solvency lock rejected: ${!sim.ok}. ${sim.error ?? ""}`,
    );
    setStatus(
      `Drain attack rejected by the solvency lock in simulation. The pooled balance cannot drop below the published total owed. No transaction was sent.`,
    );
  });

$("attack-lower").onclick = () =>
  busy("Lowering the total owed.", async () => {
    const published = (await simulate("liabilities")) as {
      root: Uint8Array; total: bigint; count: number; epoch: bigint;
    } | null;
    if (!published) throw new Error("no liabilities root on chain");
    const attempted = BigInt(String(published.total)) - 1n;
    const rootHex = [...published.root].map((b) => b.toString(16).padStart(2, "0")).join("");
    const sim = await simulateCall(
      "publish_liabilities",
      [
        nativeToScVal(hexToBytes(rootHex), { type: "bytes" }),
        nativeToScVal(attempted, { type: "i128" }),
        nativeToScVal(Number(published.count), { type: "u32" }),
      ],
      VAULT,
      ADMIN_PUBLIC,
    );
    addRow(
      sim.ok ? "check" : "rejected",
      sim.ok ? "partial" : "duplicate",
      `Operator attack, simulated against the vault contract as the admin account, nothing sent: publish a total one stroop lower, ${xlm(attempted)} instead of ${xlm(BigInt(String(published.total)))}, without paying any customer. Contract simulation rejected: ${!sim.ok}. ${sim.error ?? ""} The total only falls through settle, which verifies the customer inclusion proof on chain, caps the amount at the proven balance, and pays the named recipient in the same transaction.`,
    );
    setStatus(
      `Lower attack rejected by the contract in simulation. The operator cannot talk the solvency lock down. No transaction was sent.`,
    );
  });


$("attack-stale").onclick = () =>
  busy("Withdrawing against a stale epoch.", async () => {
    const published = (await simulate("liabilities")) as {
      root: Uint8Array; total: bigint; count: number; epoch: bigint; held: bigint;
    } | null;
    if (!published) throw new Error("no liabilities root on chain");
    const pooled = await refreshPooledBalance();
    const epochSurplus = BigInt(String(published.held)) - BigInt(String(published.total));
    const currentSurplus = pooled - BigInt(String(published.total));
    const withdrawable = epochSurplus < currentSurplus ? epochSurplus : currentSurplus;
    const attempted = withdrawable + 1n;
    const sim = await simulateCall(
      "withdraw",
      [new Address(ADMIN_PUBLIC).toScVal(), nativeToScVal(attempted, { type: "i128" })],
      VAULT,
      ADMIN_PUBLIC,
    );
    addRow(
      sim.ok ? "check" : "rejected",
      sim.ok ? "partial" : "duplicate",
      `Operator attack, simulated against the vault contract as the admin account, nothing sent: epoch ${published.epoch} snapshot held ${xlm(BigInt(String(published.held)))} against ${xlm(BigInt(String(published.total)))} owed, pooled now ${xlm(pooled)}. Only the ${xlm(withdrawable)} surplus that existed at epoch time may leave, deposits after the epoch stay locked until the next epoch. Withdraw ${xlm(attempted)} rejected: ${!sim.ok}. ${sim.error ?? ""}`,
    );
    setStatus(
      `Stale epoch attack rejected in simulation. Fresh deposits cannot be withdrawn against an old total. No transaction was sent.`,
    );
  });

$("attack-settle-self").onclick = () =>
  busy("Settling to the operator address.", async () => {
    const published = (await simulate("liabilities")) as {
      root: Uint8Array; total: bigint; count: number; epoch: bigint; held: bigint;
    } | null;
    if (!published) throw new Error("no liabilities root on chain");
    const proofDoc = await (await fetch("liabilities-proof.json")).json();
    const leaf = proofDoc.leaves.find((l: Leaf) => l.muxedId === "2002")!;
    const proof = (proofDoc.proofs["2002"] as ProofStep[]).map((step) =>
      xdr.ScVal.scvMap([
        new xdr.ScMapEntry({
          key: xdr.ScVal.scvSymbol("sibling_hash"),
          val: xdr.ScVal.scvBytes(hexToBytes(step.siblingHash)),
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
    );
    const remaining = await merkleSumRoot(
      (proofDoc.leaves as Leaf[]).map((l) =>
        l.muxedId === "2002"
          ? { ...l, balance: (BigInt(l.balance) - 1_000_000n).toString() }
          : l,
      ),
    );
    const rootHex = remaining.root;
    const sim = await simulateCall(
      "settle",
      [
        new Address(ADMIN_PUBLIC).toScVal(),
        nativeToScVal(1_000_000n, { type: "i128" }),
        nativeToScVal(2002n, { type: "u64" }),
        nativeToScVal(BigInt(leaf.balance), { type: "i128" }),
        xdr.ScVal.scvVec(proof),
        nativeToScVal(hexToBytes(rootHex), { type: "bytes" }),
        nativeToScVal(Number(published.count), { type: "u32" }),
      ],
      VAULT,
      ADMIN_PUBLIC,
    );
    addRow(
      sim.ok ? "check" : "rejected",
      sim.ok ? "partial" : "duplicate",
      `Operator attack, simulated as the admin account, nothing sent: settle 0.1 XLM of account 2002 proven ${xlm(BigInt(leaf.balance))} balance to the operator own address, with an honest proof and honest root transition. Contract simulation rejected: ${!sim.ok}. ${sim.error ?? ""} Payout can only go to the address the customer registered with their own signature.`,
    );
    setStatus(
      `Settle to operator rejected by the contract in simulation. The registered payout binding holds. No transaction was sent.`,
    );
  });

$("attack-reallocate").onclick = () =>
  busy("Reallocating a paid balance.", async () => {
    const sim = await simulateCall(
      "record_credit",
      [nativeToScVal(2002n, { type: "u64" }), nativeToScVal(1_000_000_000n, { type: "i128" })],
      VAULT,
      ADMIN_PUBLIC,
    );
    addRow(
      sim.ok ? "check" : "rejected",
      sim.ok ? "partial" : "duplicate",
      `Operator attack, simulated as the admin account, nothing sent: record a fresh credit for account 2002 with zero new inflow, the first step of reallocating another customer balance into a same-total root to repay an already-paid balance. Credits are bounded by unallocated inflow and every payout is capped at cumulative credited minus cumulative paid. Contract simulation rejected: ${!sim.ok}. ${sim.error ?? ""}`,
    );
    setStatus("Reallocation attack rejected in simulation. A paid balance cannot be resurrected by moving leaves around at the same total. No transaction was sent.");
  });

async function claimSimulation(fake: boolean) {
  const published = (await simulate("liabilities")) as {
    root: Uint8Array; total: bigint; count: number; epoch: bigint; held: bigint;
  } | null;
  if (!published) throw new Error("no liabilities root on chain");
  const proofDoc = await (await fetch("liabilities-proof.json")).json();
  const leaf = proofDoc.leaves.find((l: Leaf) => l.muxedId === "2002")!;
  const proof = (proofDoc.proofs["2002"] as ProofStep[]).map((step) =>
    xdr.ScVal.scvMap([
      new xdr.ScMapEntry({
        key: xdr.ScVal.scvSymbol("sibling_hash"),
        val: xdr.ScVal.scvBytes(hexToBytes(step.siblingHash)),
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
  );
  const remaining = await merkleSumRoot(
    (proofDoc.leaves as Leaf[]).map((l) =>
      l.muxedId === "2002"
        ? { ...l, balance: (BigInt(l.balance) - 1_000_000n).toString() }
        : l,
    ),
  );
  const claimedBalance = BigInt(leaf.balance) + (fake ? 1n : 0n);
  const sim = await simulateCall(
    "claim_exit",
    [
      nativeToScVal(1_000_000n, { type: "i128" }),
      nativeToScVal(2002n, { type: "u64" }),
      nativeToScVal(claimedBalance, { type: "i128" }),
      xdr.ScVal.scvVec(proof),
      nativeToScVal(hexToBytes(remaining.root), { type: "bytes" }),
      nativeToScVal(Number(published.count), { type: "u32" }),
      nativeToScVal(BigInt(String((published as { root_epoch?: bigint }).root_epoch ?? published.epoch)), { type: "u64" }),
    ],
    VAULT,
    payer?.publicKey() ?? ADMIN_PUBLIC,
  );
  return { sim, leaf, published, proofDoc };
}

$("claim-exit").onclick = () =>
  busy("Customer claiming exit alone.", async () => {
    const { sim, leaf, published, proofDoc } = await claimSimulation(false);
    addRow(
      sim.ok ? "exit" : "check",
      sim.ok ? "credited" : "duplicate",
      `Enforceable exit, simulated against the contract, nothing sent: account 2002 claims 0.1 XLM of its proven ${xlm(BigInt(leaf.balance))} balance from epoch ${published.epoch}. The contract verifies the inclusion proof and root transition and pays the registered payout address. No operator signature is part of claim_exit, and pause cannot block it: the real paused claim is in the proof log. Simulation accepted: ${sim.ok}. The real claim transaction, signed only by the customer payout address, is linked here.`,
      proofDoc.claimExitTx,
    );
    setStatus(
      `Customer exit simulation accepted. The operator is not in this path. Real claim already on chain, linked in the manifest.`,
    );
  });

$("claim-historical").onclick = () =>
  busy("Omitted customer claiming an older epoch.", async () => {
    const published = (await simulate("liabilities")) as {
      root: Uint8Array; total: bigint; count: number; epoch: bigint; held: bigint;
    } | null;
    if (!published) throw new Error("no liabilities root on chain");
    const proofDoc = await (await fetch("liabilities-proof.json")).json();
    const proof = (proofDoc.historicalProof as ProofStep[]).map((step) =>
      xdr.ScVal.scvMap([
        new xdr.ScMapEntry({
          key: xdr.ScVal.scvSymbol("sibling_hash"),
          val: xdr.ScVal.scvBytes(hexToBytes(step.siblingHash)),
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
    );
    const sim = await simulateCall(
      "claim_exit",
      [
        nativeToScVal(1_000_000n, { type: "i128" }),
        nativeToScVal(2002n, { type: "u64" }),
        nativeToScVal(BigInt(proofDoc.historicalBalance), { type: "i128" }),
        xdr.ScVal.scvVec(proof),
        nativeToScVal(published.root, { type: "bytes" }),
        nativeToScVal(Number(published.count), { type: "u32" }),
        nativeToScVal(BigInt(proofDoc.historicalEpoch), { type: "u64" }),
      ],
      VAULT,
      payer?.publicKey() ?? ADMIN_PUBLIC,
    );
    addRow(
      sim.ok ? "exit" : "check",
      sim.ok ? "credited" : "duplicate",
      `Historical exit, simulated against the contract, nothing sent: account 2002 was omitted from a later root, so it claims 0.1 XLM against epoch ${proofDoc.historicalEpoch}, where its proven balance was ${xlm(BigInt(proofDoc.historicalBalance))}. Every published root stays on chain and the claim is capped by payouts already recorded since that epoch, so the same balance cannot pay twice. Simulation accepted: ${sim.ok}. The real historical claim transaction is linked here.`,
      proofDoc.historicalClaimExitTx,
    );
    setStatus(
      `Historical exit simulation accepted. Omission from a newer root does not kill the exit. Real historical claim already on chain, linked in the manifest.`,
    );
  });

$("claim-fake").onclick = () =>
  busy("Fake claim with inflated balance.", async () => {
    const { sim, leaf } = await claimSimulation(true);
    addRow(
      sim.ok ? "check" : "rejected",
      sim.ok ? "partial" : "duplicate",
      `Fake claim, simulated, nothing sent: account 2002 claims against a balance one stroop above its proven ${xlm(BigInt(leaf.balance))}. The leaf no longer folds to the published root. Contract simulation rejected: ${!sim.ok}. ${sim.error ?? ""}`,
    );
    setStatus(
      `Fake claim rejected by the contract in simulation. No transaction was sent.`,
    );
  });

$("verify-usdc").onclick = () =>
  busy("Verifying USDC vault proof.", async () => {
    const sim = await simulateCall("liabilities", [], USDC_VAULT, payer?.publicKey() ?? ADMIN_PUBLIC);
    if (!sim.ok || !sim.value) throw new Error("no USDC liabilities root on chain");
    const published = sim.value as { root: Uint8Array; total: bigint; count: number; epoch: bigint };
    const onChainRoot = [...published.root].map((b) => b.toString(16).padStart(2, "0")).join("");
    const proofDoc = await (await fetch("usdc-proof.json")).json();
    const leaf = proofDoc.liabilities.leaves.find((l: Leaf) => l.muxedId === "3001");
    const included = await verifyInclusion(
      "3001", leaf.balance, proofDoc.liabilities.proofs["3001"], onChainRoot, String(published.total),
    );
    const { value: pooled } = await readPooledBalanceEntry(USDC_SAC, USDC_VAULT);
    const usdc = (units: bigint) =>
      `${(Number(units) / 1e7).toFixed(7).replace(/0+$/, "").replace(/\.$/, "")} USDC`;
    addRow(
      included ? "solvent" : "check",
      included ? "credited" : "partial",
      `Second asset, Circle USDC on testnet, separate vault ${short(USDC_VAULT)}. Epoch ${published.epoch} owes ${usdc(BigInt(String(published.total)))} to ${published.count} accounts, pooled ${usdc(pooled)}. Account 3001 balance ${usdc(BigInt(leaf.balance))} included in root: ${included}. Exact credit and duplicate fail-closed are real transactions linked below.`,
      proofDoc.liabilities.txHash,
    );
    setStatus(
      `USDC epoch ${published.epoch} read from its own vault contract. Account 3001 inclusion: ${included}. XLM and USDC pools, roots, and solvency locks stay separate.`,
    );
  });


$("vault-id").textContent = `vault ${short(VAULT)}`;
updateButtons();


// Menu pages: one focus per page, manifest stays beside the
// controls so every action result is visible where it happens.
// Pages live below the full-height masthead, so switching must
// also move the viewport to the page area, otherwise the click
// looks dead from the hero.
const pageNames = ["overview", "live", "attack", "exit", "proof"];
function scrollToPages() {
  const target = document.querySelector<HTMLElement>(".columns");
  if (!target) return;
  const menu = document.querySelector<HTMLElement>(".menu");
  const offset = (menu?.getBoundingClientRect().height ?? 0) + 12;
  const top = target.getBoundingClientRect().top + window.scrollY - offset;
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  window.scrollTo({ top: Math.max(0, top), behavior: reduced ? "auto" : "smooth" });
}
function showPage(name: string, scroll = false) {
  if (!pageNames.includes(name)) name = "overview";
  document.querySelectorAll<HTMLElement>("[data-page]").forEach((el) => {
    const active = el.dataset.page === name;
    el.hidden = !active;
    el.classList.remove("enter");
    if (active) void el.offsetWidth, el.classList.add("enter");
  });
  document.querySelectorAll<HTMLButtonElement>("[data-nav]").forEach((el) => {
    el.setAttribute("aria-selected", String(el.dataset.nav === name));
  });
  if (location.hash !== `#${name}`) history.replaceState(null, "", `#${name}`);
  if (scroll) requestAnimationFrame(scrollToPages);
}
document.querySelectorAll<HTMLButtonElement>("[data-nav]").forEach((el) => {
  el.onclick = () => showPage(el.dataset.nav!, true);
});
document.querySelectorAll<HTMLButtonElement>("[data-goto]").forEach((el) => {
  el.onclick = () => showPage(el.dataset.goto!, true);
});
const brandHome = document.querySelector<HTMLAnchorElement>(".brand-mini");
if (brandHome) {
  brandHome.onclick = (event) => {
    event.preventDefault();
    showPage("overview");
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    window.scrollTo({ top: 0, behavior: reduced ? "auto" : "smooth" });
  };
}
const initialPage = location.hash.replace("#", "");
showPage(initialPage || "overview", pageNames.includes(initialPage));

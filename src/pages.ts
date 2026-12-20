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
} from "@stellar/stellar-sdk";

const VAULT = "CAB4JOFBSJR2HOVQ6AHYDJNKMYV54SR6A5HUCMG44CUTRSMQZ7GY4NAB";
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
  ($("attack-wrong") as HTMLButtonElement).disabled = !expected;
  ($("attack-duplicate") as HTMLButtonElement).disabled = !credited;
  ($("attack-unknown") as HTMLButtonElement).disabled = !payer;
  ($("verify-liabilities") as HTMLButtonElement).disabled = !payer;
}

async function busy(label: string, fn: () => Promise<void>) {
  setStatus(`${label} Sending to Stellar testnet.`);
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
  const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: PASSPHRASE })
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
  if (!payer) throw new Error("create your testnet payer first");
  const server = new rpc.Server(RPC_URL);
  const account = await server.getAccount(payer.publicKey());
  const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: PASSPHRASE })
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
  await refreshPooledBalanceUntil(pooledBefore + amount);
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

/** Read the pooled vault balance fresh from chain and update the header. */
async function refreshPooledBalance(): Promise<bigint> {
  const pooled = BigInt(String(await simulate("balance")));
  lastPooledBalance = pooled;
  $("vault-balance").textContent = `pooled balance ${xlm(pooled)}`;
  return pooled;
}

/**
 * After a payment, the simulation RPC can lag one ledger behind the
 * transfer event, so a single read shows the pre-payment balance.
 * Re-read from chain until the pooled balance reaches the expected
 * minimum, or a bounded number of attempts runs out. The header only
 * ever shows values read from chain, never a locally summed figure.
 */
async function refreshPooledBalanceUntil(minimum: bigint): Promise<bigint> {
  let pooled = await refreshPooledBalance();
  for (let attempt = 0; attempt < 12 && pooled < minimum; attempt++) {
    await new Promise((r) => setTimeout(r, 1500));
    pooled = await refreshPooledBalance();
  }
  return pooled;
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
    const leaf = proofDoc.leaves.find((l: { muxedId: string }) => l.muxedId === "2001");
    const included = await verifyInclusion(
      "2001", leaf.balance, proofDoc.proofs["2001"], onChainRoot, String(published.total),
    );
    const pooled = await refreshPooledBalance();
    const solvent = BigInt(String(published.total)) <= pooled;
    addRow(
      included && solvent ? "solvent" : "check",
      included && solvent ? "credited" : "partial",
      `Operator epoch ${published.epoch}, already published on chain, owes ${xlm(BigInt(String(published.total)))} to ${published.count} operator accounts, pooled ${xlm(pooled)}. Operator account 2001 balance ${xlm(BigInt(leaf.balance))} included in root: ${included}. Solvent: ${solvent}. Your browser demo balance is not in this epoch and is not verified here. It enters the next epoch after the operator syncs.`,
      proofDoc.txHash,
    );
    setStatus(
      `Operator epoch ${published.epoch} read from the contract. This proves operator account 2001, not your browser demo account. Inclusion against the on-chain root: ${included}. Total owed never exceeds the pooled balance: ${solvent}. Your demo balance enters the next epoch after the operator syncs.`,
    );
  });

$("vault-id").textContent = `vault ${short(VAULT)}`;
updateButtons();

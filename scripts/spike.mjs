// Kill gate spike: prove an SAC transfer to a W muxed contract
// address (CAP-84) lands in the vault and the transfer event
// carries to_muxed_id, read back from the public testnet RPC.
//
// Usage: VAULT_ID=C... PAYER_SECRET=S... node scripts/spike.mjs
// The payer secret is read from the environment only. Never commit it.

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

const vaultId = process.env.VAULT_ID;
const payerSecret = process.env.PAYER_SECRET;
const muxedId = BigInt(process.env.MUXED_ID ?? "1001");
const amount = BigInt(process.env.AMOUNT_STROOPS ?? "10000000"); // 1 XLM
if (!vaultId || !payerSecret) {
  console.error("Set VAULT_ID and PAYER_SECRET");
  process.exit(1);
}

function muxedContractAddress(contractId, id) {
  const packed = new Uint8Array(40);
  packed.set(StrKey.decodeContract(contractId), 0);
  let rest = id;
  for (let i = 39; i >= 32; i--) {
    packed[i] = Number(rest & 0xffn);
    rest >>= 8n;
  }
  return StrKey.encodeMuxedContract(packed);
}

const payer = Keypair.fromSecret(payerSecret);
const wAddress = muxedContractAddress(vaultId, muxedId);
console.log("vault:", vaultId);
console.log("muxed ID:", muxedId.toString());
console.log("W address:", wAddress);
console.log("parsed type:", new Address(wAddress).type);

const server = new rpc.Server("https://soroban-testnet.stellar.org");
const sacId = Asset.native().contractId(Networks.TESTNET);
const account = await server.getAccount(payer.publicKey());
const contract = new Contract(sacId);
const tx = new TransactionBuilder(account, {
  fee: BASE_FEE,
  networkPassphrase: Networks.TESTNET,
})
  .addOperation(
    contract.call(
      "transfer",
      new Address(payer.publicKey()).toScVal(),
      new Address(wAddress).toScVal(),
      nativeToScVal(amount, { type: "i128" }),
    ),
  )
  .setTimeout(120)
  .build();
const prepared = await server.prepareTransaction(tx);
prepared.sign(payer);
const sent = await server.sendTransaction(prepared);
console.log("sent:", sent.hash, sent.status);
if (sent.status === "ERROR") {
  console.error(JSON.stringify(sent.errorResult));
  process.exit(1);
}
let ledger;
for (let i = 0; i < 60; i++) {
  const result = await server.getTransaction(sent.hash);
  if (result.status === "SUCCESS") {
    ledger = result.ledger;
    break;
  }
  if (result.status === "FAILED") {
    console.error("transaction failed", sent.hash);
    process.exit(1);
  }
  await new Promise((r) => setTimeout(r, 1000));
}
console.log("confirmed ledger:", ledger);

// Read the event back from the RPC event stream.
const events = await server.getEvents({
  startLedger: ledger,
  filters: [
    {
      type: "contract",
      contractIds: [sacId],
      topics: [["AAAADwAAAAh0cmFuc2Zlcg==", "*", "*", "*"]],
    },
  ],
  limit: 50,
});
let found = false;
for (const event of events.events) {
  if (event.txHash !== sent.hash) continue;
  const topics = event.topic.map((t) => scValToNative(t));
  const data = scValToNative(event.value);
  console.log("event topics:", topics.map(String));
  console.log("event data:", JSON.stringify(data, (_, v) =>
    typeof v === "bigint" ? v.toString() : v,
  ));
  if (String(topics[2]) === vaultId && String(data.to_muxed_id) === muxedId.toString()) {
    found = true;
  }
}
console.log(found ? "KILL GATE PASSED: to_muxed_id read back from RPC event" : "KILL GATE FAILED: event not matched");
process.exit(found ? 0 : 1);

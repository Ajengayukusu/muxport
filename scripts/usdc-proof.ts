// Second-asset proof: Circle USDC on Stellar testnet.
//
// Buys testnet USDC on the SDEX with a path payment, pays a W muxed
// address on the USDC vault exact, pays again to prove duplicate
// fail-closed, publishes a USDC proof of liabilities, and simulates
// the inflate and drain attacks against the USDC vault contract.
// Writes docs/usdc-proof.json with every tx hash.

import { writeFileSync } from "node:fs";
import {
  Address,
  Asset,
  BASE_FEE,
  Contract,
  Horizon,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
  rpc,
  scValToNative,
} from "@stellar/stellar-sdk";
import { loadConfig } from "../src/config.js";
import { USDC_ASSET } from "../src/assets.js";
import { Engine, emptyState } from "../src/engine.js";
import { buildLiabilities, verifyInclusion } from "../src/liabilities.js";
import {
  fetchVaultDeposits,
  latestLedger,
  muxedContractAddress,
  payVirtualAccount,
  publishLiabilities,
  recordCredit,
  readLiabilities,
  simulatePublishLiabilities,
  simulateWithdraw,
  vaultBalanceAs,
} from "../src/stellar.js";

const config = loadConfig();
const admin = Keypair.fromSecret(config.adminSecret);
const payer = Keypair.fromSecret(config.payerSecret);
const horizon = new Horizon.Server("https://horizon-testnet.stellar.org");
const usdc = new Asset("USDC", USDC_ASSET.issuer!);
const out: Record<string, unknown> = {
  asset: "USDC",
  issuer: USDC_ASSET.issuer,
  sacId: USDC_ASSET.sacId,
  vaultId: USDC_ASSET.vaultId,
  deployTx: "6babfa95f83da2dfc4db106c3c3fc022f6f5abced5c7952f19355cbbd16d1067",
  initTx: "e259487e43a17c50b7ab4788372d0a9fdf955e0b8623846196cc7f9d99dd9d4c",
};

async function horizonTx(keypair: Keypair, op: ReturnType<typeof Operation.changeTrust>) {
  const account = await horizon.loadAccount(keypair.publicKey());
  const tx = new TransactionBuilder(account, {
    fee: "100000",
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(op)
    .setTimeout(120)
    .build();
  tx.sign(keypair);
  return horizon.submitTransaction(tx);
}

// 1. Trustline for the payer, then buy 20 USDC on the SDEX.
// Skip the buy when the payer already holds enough USDC, read
// through the SAC on RPC so a Horizon outage cannot block proof.
async function sacBalance(owner: string): Promise<bigint> {
  const server = new rpc.Server("https://soroban-testnet.stellar.org");
  const account = await server.getAccount(payer.publicKey());
  const tx = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(new Contract(USDC_ASSET.sacId).call("balance", new Address(owner).toScVal()))
    .setTimeout(60)
    .build();
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) return 0n;
  return BigInt(scValToNative(sim.result!.retval).toString());
}
const payerUsdc = await sacBalance(payer.publicKey());
out.payerUsdcBefore = payerUsdc.toString();
if (payerUsdc < 200_000_000n) {
  const payerAccount = await horizon.loadAccount(payer.publicKey());
  const hasTrustline = payerAccount.balances.some(
    (b) => b.asset_type !== "native" && "asset_code" in b && b.asset_code === "USDC",
  );
  if (!hasTrustline) {
    const trust = await horizonTx(payer, Operation.changeTrust({ asset: usdc }));
    out.trustlineTx = trust.hash;
    console.log("trustline", trust.hash);
  }
  const buy = await horizonTx(
    payer,
    Operation.pathPaymentStrictReceive({
      sendAsset: Asset.native(),
      sendMax: "50",
      destination: payer.publicKey(),
      destAsset: usdc,
      destAmount: "20",
      path: [],
    }),
  );
  out.buyUsdcTx = buy.hash;
  console.log("bought 20 USDC", buy.hash);
} else {
  console.log("payer already holds", payerUsdc.toString(), "USDC stroops, buy skipped");
}

// 2. Exact 5 USDC to virtual account 3001 on the USDC vault.
const startLedger = (await latestLedger()) - 5;
const engine = new Engine(emptyState("3001"));
const account = engine.createVirtualAccount("usdc-demo-customer", new Date(), "USDC");
engine.createVirtualAccount("usdc-demo-empty", new Date(), "USDC");
engine.expectPayment(account.muxedId, 50_000_000n, 3600);
const wAddress = muxedContractAddress(USDC_ASSET.vaultId, BigInt(account.muxedId));
out.muxedId = account.muxedId;
out.wAddress = wAddress;

const exact = await payVirtualAccount(payer, USDC_ASSET.vaultId, BigInt(account.muxedId), 50_000_000n, USDC_ASSET.sacId);
out.exactTx = exact.hash;
console.log("exact 5 USDC", exact.hash, wAddress);

// 3. Duplicate 5 USDC must fail closed.
const duplicate = await payVirtualAccount(payer, USDC_ASSET.vaultId, BigInt(account.muxedId), 50_000_000n, USDC_ASSET.sacId);
out.duplicateTx = duplicate.hash;
console.log("duplicate 5 USDC", duplicate.hash);

// 4. Reconcile from chain events alone.
const events = await fetchVaultDeposits(USDC_ASSET.vaultId, startLedger, USDC_ASSET.sacId);
for (const event of events) engine.applyDeposit({ ...event, asset: "USDC" });
const records = engine.state.deposits.map((d) => ({
  txHash: d.txHash,
  outcome: d.outcome,
  credited: d.creditedAmount,
  refundQueued: d.refundAmount,
}));
out.reconciled = records;
out.virtualBalanceUsdc = engine.balanceOf(account.muxedId, "USDC").toString();
console.log("reconciled", JSON.stringify(records));

// 5. Publish USDC proof of liabilities: 5 USDC owed, pooled 10 USDC.
const tree = buildLiabilities(
  engine.state.accounts.map((a) => ({
    muxedId: a.muxedId,
    balance: engine.balanceOf(a.muxedId, "USDC").toString(),
  })),
);
const credit = await recordCredit(admin, USDC_ASSET.vaultId, account.muxedId, 50_000_000n);
out.recordCreditTx = credit.hash;
const published = await publishLiabilities(admin, USDC_ASSET.vaultId, tree.root, BigInt(tree.total), tree.count);
const onChain = await readLiabilities(admin, USDC_ASSET.vaultId);
const pooled = await vaultBalanceAs(admin, USDC_ASSET.vaultId);
const included = verifyInclusion(
  account.muxedId,
  engine.balanceOf(account.muxedId, "USDC").toString(),
  tree.proofs[account.muxedId] ?? [],
  onChain!.root,
  onChain!.total,
);
out.liabilities = {
  txHash: published.hash,
  root: tree.root,
  total: tree.total,
  count: tree.count,
  epoch: onChain?.epoch,
  pooled: pooled.toString(),
  customerIncluded: included,
  leaves: engine.state.accounts.map((a) => ({
    muxedId: a.muxedId,
    balance: engine.balanceOf(a.muxedId, "USDC").toString(),
  })),
  proofs: tree.proofs,
};
console.log("liabilities", published.hash, "included", included, "pooled", pooled.toString());

// 6. Attacks simulated against the USDC vault contract.
const inflate = await simulatePublishLiabilities(admin, USDC_ASSET.vaultId, tree.root, pooled + 10_000_000n, tree.count);
const surplus = pooled - BigInt(onChain!.total);
const drain = await simulateWithdraw(admin, USDC_ASSET.vaultId, config.payerPublic, surplus + 1n);
out.attacks = {
  inflateRejected: inflate.rejected,
  inflateError: inflate.error ?? null,
  drainRejected: drain.rejected,
  drainError: drain.error ?? null,
};
console.log("attacks", JSON.stringify(out.attacks));

writeFileSync("docs/usdc-proof.json", JSON.stringify(out, null, 2) + "\n");
console.log("wrote docs/usdc-proof.json");

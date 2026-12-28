// Customer deposit page: the page a custodian, ramp, or community
// treasurer sends to one customer. The link carries the asset, the
// customer muxed ID, and the exact amount. The page derives the W
// address in the browser, shows it with a QR code, and watches the
// public testnet RPC for the SAC transfer event that carries this
// customer ID, so the customer sees their payment land without
// trusting the operator dashboard.

import QRCode from "qrcode";
import { Keypair } from "@stellar/stellar-sdk";
import { assetByCode } from "./assets.js";
import {
  fetchVaultDeposits,
  latestLedger,
  muxedContractAddress,
  readPayout,
} from "./stellar.js";

// Public reader account for payout_of simulation. Simulation needs
// an existing source account, never a signature or a secret.
const READER_PUBLIC = "GAECFNM7FN7MA24HWOKXF2ZO45XSZNJAX7T3FJ6V37HNBIBSZDMYAYZJ";

const params = new URLSearchParams(location.search);
const assetCode = (params.get("asset") ?? "XLM").toUpperCase();
const muxedId = params.get("id") ?? "2001";
const amountText = params.get("amount") ?? "2";
const label = params.get("label") ?? "";

const el = (id: string) => document.getElementById(id) as HTMLElement;
const stroops = (text: string): bigint => {
  const [whole, frac = ""] = text.split(".");
  return BigInt(whole) * 10_000_000n + BigInt((frac + "0000000").slice(0, 7));
};
const fmt = (value: bigint): string => {
  const whole = value / 10_000_000n;
  const frac = (value % 10_000_000n).toString().padStart(7, "0").replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : whole.toString();
};

async function main(): Promise<void> {
  const asset = assetByCode(assetCode);
  if (!/^\d+$/.test(muxedId)) throw new Error("customer ID must be a number");
  const expected = stroops(amountText);
  if (expected <= 0n) throw new Error("amount must be positive");
  const wAddress = muxedContractAddress(asset.vaultId, BigInt(muxedId));

  el("pay-title").textContent = label || `Deposit to account ${muxedId}`;
  el("pay-amount").textContent = `${fmt(expected)} ${asset.code}`;
  el("pay-id").textContent = muxedId;
  el("pay-address").textContent = "Checking payout registration";
  el("pay-vault").textContent = asset.vaultId;

  // Exit prerequisite gate: deposit instructions activate only
  // after the customer payout address is verified registered on
  // chain. Without it settle and claim_exit cannot pay out, so
  // this page refuses to present a payable address or QR. Two
  // failure states stay distinct: payout_of returning null means
  // no payout is registered; an RPC error means registration
  // could not be verified. QR and copy stay hidden in both.
  const canvas = document.getElementById("qr") as HTMLCanvasElement;
  const copyButton = el("copy-address") as HTMLButtonElement;
  const retryButton = el("retry-payout") as HTMLButtonElement;
  let activated = false;

  const showGateFailure = (kind: "unregistered" | "rpc") => {
    canvas.style.display = "none";
    copyButton.style.display = "none";
    copyButton.disabled = true;
    retryButton.style.display = "";
    retryButton.disabled = false;
    el("pay-address").textContent =
      kind === "unregistered" ? "Not active yet" : "Verification unavailable";
    el("pay-status").textContent =
      kind === "unregistered"
        ? "Do not pay yet. No payout address is registered on chain for this account, so the exit path is not ready. Ask the sender to register and verify the payout first, then try again."
        : "Do not pay yet. The chain could not be read, so payout registration is unverified. This does not mean the payout is missing. Check your connection and try again.";
    el("pay-status").className = "stamp overpaid";
  };

  const checkPayoutGate = async (): Promise<void> => {
    if (activated) return;
    canvas.style.display = "none";
    copyButton.style.display = "none";
    copyButton.disabled = true;
    retryButton.disabled = true;
    el("pay-address").textContent = "Checking payout registration";
    el("pay-status").textContent = "Reading payout registration from chain";
    el("pay-status").className = "stamp partial";
    let payout: string | null = null;
    let readFailed = false;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        payout = await readPayout(Keypair.fromPublicKey(READER_PUBLIC), asset.vaultId, muxedId);
        readFailed = false;
        break;
      } catch {
        readFailed = true;
        if (attempt < 2) await new Promise((r) => setTimeout(r, 1500));
      }
    }
    if (readFailed) {
      showGateFailure("rpc");
      return;
    }
    if (!payout) {
      showGateFailure("unregistered");
      return;
    }
    activated = true;
    retryButton.style.display = "none";
    el("pay-address").textContent = wAddress;
    canvas.style.display = "";
    await QRCode.toCanvas(canvas, wAddress, { width: 220, margin: 1 });
    copyButton.style.display = "";
    copyButton.disabled = false;
    copyButton.textContent = "Copy deposit address";
    await activateDepositPage();
  };
  retryButton.addEventListener("click", () => {
    void checkPayoutGate();
  });

  const activateDepositPage = async (): Promise<void> => {
  copyButton.addEventListener("click", async () => {
    await navigator.clipboard.writeText(wAddress);
    copyButton.textContent = "Address copied";
  });

  // Treasurer link builder: change the fields, copy the customer link.
  const buildLink = () => {
    const a = (document.getElementById("f-asset") as HTMLSelectElement).value;
    const id = (document.getElementById("f-id") as HTMLInputElement).value.trim();
    const amount = (document.getElementById("f-amount") as HTMLInputElement).value.trim();
    const name = (document.getElementById("f-label") as HTMLInputElement).value.trim();
    const url = new URL(location.pathname, location.origin);
    url.searchParams.set("asset", a);
    url.searchParams.set("id", id || "2001");
    url.searchParams.set("amount", amount || "2");
    if (name) url.searchParams.set("label", name);
    el("customer-link").textContent = url.toString();
    (el("open-link") as HTMLAnchorElement).href = url.toString();
  };
  for (const id of ["f-asset", "f-id", "f-amount", "f-label"]) {
    document.getElementById(id)?.addEventListener("input", buildLink);
  }
  (document.getElementById("f-asset") as HTMLSelectElement).value = asset.code;
  (document.getElementById("f-id") as HTMLInputElement).value = muxedId;
  (document.getElementById("f-amount") as HTMLInputElement).value = amountText;
  (document.getElementById("f-label") as HTMLInputElement).value = label;
  buildLink();
  el("copy-link").addEventListener("click", async () => {
    await navigator.clipboard.writeText(el("customer-link").textContent ?? "");
    el("copy-link").textContent = "Link copied";
  });

  // Live status: scan recent ledgers for this customer ID, then keep
  // watching. RPC event retention bounds the lookback, stated on page.
  const status = el("pay-status");
  const seen = new Set<string>();
  let paid = 0n;
  const render = () => {
    if (paid === 0n) {
      status.textContent = "Waiting for payment. This page watches the chain, refresh is automatic.";
      status.className = "stamp partial";
    } else if (paid < expected) {
      status.textContent = `Partial payment seen: ${fmt(paid)} of ${fmt(expected)} ${asset.code}. Pay the rest to the same address.`;
      status.className = "stamp partial";
    } else if (paid === expected) {
      status.textContent = `Paid in full: ${fmt(paid)} ${asset.code} seen on chain for account ${muxedId}.`;
      status.className = "stamp credited";
    } else {
      status.textContent = `Overpaid: ${fmt(paid)} ${asset.code} seen, expected ${fmt(expected)}. The excess goes to the refund queue, never to another customer.`;
      status.className = "stamp overpaid";
    }
  };
  render();

  let fromLedger = 1;
  try {
    fromLedger = Math.max(1, (await latestLedger()) - 17_000);
  } catch {
    status.textContent = "Chain read failed, retrying. Your address and amount above stay valid.";
  }
  const poll = async () => {
    try {
      const deposits = await fetchVaultDeposits(asset.vaultId, fromLedger, asset.sacId);
      for (const d of deposits) {
        const key = `${d.txHash}:${d.eventIndex}`;
        if (d.muxedId !== muxedId || seen.has(key)) continue;
        seen.add(key);
        paid += BigInt(d.amount);
        const row = document.createElement("div");
        row.className = "row";
        row.innerHTML = `<span class="stamp credited">seen</span><span class="detail">${fmt(BigInt(d.amount))} ${asset.code} to account ${muxedId}, ledger ${d.ledger}</span><span class="mono small"><a href="https://stellar.expert/explorer/testnet/tx/${d.txHash}" target="_blank" rel="noreferrer">${d.txHash.slice(0, 8)}...${d.txHash.slice(-5)}</a></span>`;
        el("pay-events").appendChild(row);
        el("pay-empty")?.remove();
      }
      render();
      try {
        fromLedger = Math.max(fromLedger, (await latestLedger()) - 120);
      } catch { /* keep the wider window next poll */ }
    } catch {
      status.textContent = "Chain read failed, retrying. Your address and amount above stay valid.";
    }
  };
  await poll();
  setInterval(poll, 6_000);
  };

  await checkPayoutGate();
}

main().catch((error: Error) => {
  el("pay-status").textContent = `This deposit link is not valid: ${error.message}. Ask the sender for a fresh link.`;
  el("pay-status").className = "stamp overpaid";
});

const $ = (id) => document.getElementById(id);
let account = null;
let expectation = null;
let state = null;

const xlm = (stroops) => `${(Number(BigInt(stroops)) / 1e7).toFixed(7).replace(/0+$/, "").replace(/\.$/, "")} XLM`;
const toStroops = (xlmValue) => String(Math.round(Number(xlmValue) * 1e7));
const short = (s) => (s && s.length > 18 ? `${s.slice(0, 10)}...${s.slice(-6)}` : s);
const txLink = (hash) =>
  `<a href="https://stellar.expert/explorer/testnet/tx/${hash}" target="_blank" rel="noreferrer">${short(hash)}</a>`;

async function api(path, body) {
  const res = await fetch(path, {
    method: body ? "POST" : "GET",
    headers: { "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? `request failed ${res.status}`);
  return data;
}

function setStatus(text) {
  $("status").textContent = text;
}

async function busy(label, fn) {
  setStatus(`${label} Sending to Stellar testnet.`);
  document.querySelectorAll("button").forEach((b) => (b.disabled = true));
  try {
    const result = await fn();
    if ($("status").textContent === `${label} Sending to Stellar testnet.`) {
      setStatus(`${label} Done.`);
    }
    return result;
  } catch (error) {
    setStatus(`${label} Failed: ${error.message}`);
    throw error;
  } finally {
    await refresh();
    updateButtons();
  }
}

function updateButtons() {
  $("create-account").disabled = false;
  $("attack-unknown").disabled = false;
  const hasAccount = Boolean(account);
  $("expect").disabled = !hasAccount;
  $("pay-exact").disabled = !expectation;
  $("attack-wrong").disabled = !expectation;
  $("attack-duplicate").disabled = !expectation;
  $("attack-expired").disabled = !hasAccount;
  const hasReceipt = state?.receipts?.some((r) => r.muxedId === account?.muxedId);
  $("attack-replay").disabled = !hasReceipt;
  $("publish-liabilities").disabled = false;
  $("verify-balance").disabled = !hasAccount;
  $("attack-hide").disabled = !hasAccount;
  $("attack-inflate").disabled = false;
  $("attack-drain").disabled = !state?.liabilities;
}

function renderRows(el, rows, emptyText) {
  el.innerHTML = rows.length ? rows.join("") : `<p class="empty">${emptyText}</p>`;
}

async function refresh() {
  state = await api("/api/state");
  $("vault-id").textContent = `vault ${short(state.vaultId)}`;
  $("vault-balance").textContent =
    state.vaultBalance === null
      ? "pooled balance unavailable"
      : `pooled balance ${xlm(state.vaultBalance)}`;
  if (account) {
    const fresh = state.accounts.find((a) => a.muxedId === account.muxedId);
    if (fresh) $("account-balance").textContent = xlm(fresh.balance);
  }
  renderRows(
    $("deposits"),
    [...state.deposits].reverse().map(
      (d) => `<div class="row">
        <span class="stamp ${d.outcome}">${d.outcome}</span>
        <span class="detail">ID ${d.muxedId ?? "none"} paid ${xlm(d.amount)}, credited ${xlm(d.creditedAmount)}${BigInt(d.refundAmount) > 0n ? `, refund ${xlm(d.refundAmount)} ${d.refundStatus}` : ""}</span>
        <span class="mono small">${txLink(d.txHash)}</span>
      </div>`,
    ),
    "No deposits yet. Issue an account and pay it.",
  );
  renderRows(
    $("refunds"),
    state.refundQueue.map(
      (d) => `<div class="row">
        <span class="stamp ${d.outcome}">queued</span>
        <span class="detail">${xlm(d.refundAmount)} back to ${short(d.from)} for ID ${d.muxedId ?? "none"}</span>
        <button data-refund="${d.txHash}:${d.eventIndex}">Refund now</button>
      </div>`,
    ),
    "Refund queue is empty.",
  );
  document.querySelectorAll("[data-refund]").forEach((button) => {
    button.onclick = () => {
      const [txHash, eventIndex] = button.dataset.refund.split(":");
      busy("Refund.", () => api("/api/refund", { txHash, eventIndex: Number(eventIndex) }));
    };
  });
  renderRows(
    $("receipts"),
    [...state.receipts].reverse().map(
      (r) => `<div class="row">
        <span class="stamp credited">signed</span>
        <span class="detail">${r.customer} credited ${xlm(r.amount)} on account ${r.muxedId}</span>
        <span class="mono small">${txLink(r.txHash)}</span>
      </div>`,
    ),
    "No receipts yet.",
  );
  renderRows(
    $("liabilities"),
    state.liabilities
      ? [`<div class="row">
          <span class="stamp credited">epoch ${state.liabilities.epoch}</span>
          <span class="detail">Owes ${xlm(state.liabilities.total)} to ${state.liabilities.count} accounts, root ${short(state.liabilities.root)}</span>
          <span class="mono small">${txLink(state.liabilities.txHash)}</span>
        </div>`]
      : [],
    "No liabilities root published yet. Publish one, then verify your balance.",
  );
  $("proof-links").innerHTML =
    `vault ${state.vaultId}` +
    (state.deployTx ? ` deploy tx ${txLink(state.deployTx)}` : "") +
    (state.initTx ? ` init tx ${txLink(state.initTx)}` : "");
  updateButtons();
}

$("create-account").onclick = () =>
  busy("Issuing account.", async () => {
    account = await api("/api/accounts", { customer: $("customer").value || "Customer" });
    expectation = null;
    $("account-box").hidden = false;
    $("account-id").textContent = `#${account.muxedId} for ${account.customer}`;
    $("account-w").textContent = account.wAddress;
  });

$("expect").onclick = () =>
  busy("Registering expectation.", async () => {
    expectation = await api("/api/expect", {
      muxedId: account.muxedId,
      amountStroops: toStroops($("amount").value),
      ttlSeconds: 3600,
    });
  });

$("pay-exact").onclick = () =>
  busy("Paying exact amount.", () =>
    api("/api/pay", { muxedId: account.muxedId, amountStroops: expectation.amount }),
  );

$("attack-wrong").onclick = () =>
  busy("Paying wrong amount.", () =>
    api("/api/pay", {
      muxedId: account.muxedId,
      amountStroops: String(BigInt(expectation.amount) + 5_000_000n),
    }),
  );

$("attack-duplicate").onclick = () =>
  busy("Paying again.", () =>
    api("/api/pay", { muxedId: account.muxedId, amountStroops: expectation.amount }),
  );

$("attack-expired").onclick = () =>
  busy("Paying expired expectation.", async () => {
    const expired = await api("/api/expect", {
      muxedId: account.muxedId,
      amountStroops: toStroops($("amount").value),
      ttlSeconds: 1,
    });
    await new Promise((r) => setTimeout(r, 2500));
    return api("/api/pay", { muxedId: account.muxedId, amountStroops: expired.amount });
  });

$("attack-unknown").onclick = () =>
  busy("Paying unknown ID.", () =>
    api("/api/pay", { muxedId: "999999", amountStroops: "10000000" }),
  );

$("attack-replay").onclick = () =>
  busy("Replaying receipt.", async () => {
    const receipt = [...state.receipts].reverse().find((r) => r.muxedId === account.muxedId);
    const first = await api("/api/verify-receipt", receipt);
    const tampered = await api("/api/verify-receipt", { ...receipt, amount: "99999999" });
    setStatus(
      `Receipt verifies: ${first.valid}. Tampered amount verifies: ${tampered.valid}. Replay credits nothing twice because deposits are keyed by tx hash.`,
    );
  });

$("publish-liabilities").onclick = () =>
  busy("Publishing liabilities root.", async () => {
    const result = await api("/api/publish-liabilities", {});
    setStatus(
      `Liabilities published. Epoch ${result.epoch}, owes ${xlm(result.total)} to ${result.count} accounts, root ${short(result.root)}, tx ${short(result.hash)}.`,
    );
  });

$("verify-balance").onclick = () =>
  busy("Verifying your balance.", async () => {
    const result = await api("/api/verify-balance", { muxedId: account.muxedId });
    setStatus(
      result.published
        ? `Account ${result.muxedId} balance ${xlm(result.balance)} included in on-chain root: ${result.included}. Total owed ${xlm(result.total)}, pooled ${xlm(result.vaultBalance)}, solvent: ${result.solvent}.${result.stale ? " Root is stale since balances changed. Publish liabilities again, then verify." : ""}`
        : "No liabilities root published yet. Publish one first.",
    );
  });

$("attack-hide").onclick = () =>
  busy("Simulating a cheating operator.", async () => {
    const result = await api("/api/attack-hide", { muxedId: account.muxedId });
    setStatus(
      `Operator hides account ${result.muxedId}. Root changes, your inclusion proof against the cheating root verifies: ${result.includedInCheatingTree}. Caught: ${result.caught}.`,
    );
  });

$("attack-inflate").onclick = () =>
  busy("Simulating inflated liabilities.", async () => {
    const result = await api("/api/attack-inflate", {});
    setStatus(
      `Operator claims to owe ${xlm(result.attemptedTotal)} while the vault holds ${xlm(result.vaultBalance)}. Contract simulation rejected: ${result.rejected}.`,
    );
  });

$("attack-drain").onclick = () =>
  busy("Simulating a drain below liabilities.", async () => {
    const result = await api("/api/attack-drain", {});
    setStatus(
      `Operator tries to withdraw ${xlm(result.attemptedWithdraw)}, one stroop into the ${xlm(result.liabilitiesTotal)} owed to customers. Contract solvency lock rejected: ${result.rejected}.`,
    );
  });

refresh().catch((error) => setStatus(`Load failed: ${error.message}`));

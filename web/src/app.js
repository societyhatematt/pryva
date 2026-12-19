// Pryva pay app, real wiring to PryvaPay on BSC testnet.
// Connect wallet -> claim handle -> mint+wrap test cUSDC -> approve ->
// encrypt in browser (Zama FHE) -> pay / payroll / claim / reveal / proof.
import { ethers } from "ethers";
import { CONFIG, txUrl } from "./config.js";
import { PRYVA_ABI, USDC_ABI, C_USDC_ABI } from "./abi.js";
import { encryptAmounts, decryptHandle, decryptBoolHandle, clearPermitCache } from "./fhe.js";
import { normalizeHandle, validHandle } from "./validation.js";

const $ = (id) => document.getElementById(id);
const readProvider = new ethers.JsonRpcProvider(CONFIG.rpcUrl);
const pryvaRead = new ethers.Contract(CONFIG.pryvaPay, PRYVA_ABI, readProvider);
const cusdcRead = new ethers.Contract(CONFIG.cUsdc, C_USDC_ABI, readProvider);

let provider = null; // BrowserProvider
let signer = null;
let account = null;
let busy = false;
let connectionSource = null; // "privy" | "metamask"
let privyLogin = null;
let privyLogout = null;
const privyConfigured = Boolean(CONFIG.privyAppId);

const fmt = (base) => ethers.formatUnits(base, CONFIG.tokenDecimals);
const parseAmt = (v) => ethers.parseUnits(String(v).trim(), CONFIG.tokenDecimals);
const short = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const memoHash = (note) => ethers.keccak256(ethers.toUtf8Bytes(note || "pryva payment"));

function toast(msg, isError = false) {
  const el = $("toast");
  el.textContent = msg;
  el.className = isError ? "show error" : "show";
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { el.className = ""; }, 5200);
}

function logActivity(html, isError = false) {
  const ul = $("activity-log");
  if (ul.querySelector(".fine")) ul.innerHTML = "";
  const li = document.createElement("li");
  const time = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  li.innerHTML = `<time>${time}</time><span class="${isError ? "err" : ""}">${html}</span>`;
  ul.prepend(li);
}

function friendlyError(e) {
  const m = e?.shortMessage || e?.reason || e?.message || String(e);
  if (/user rejected|denied/i.test(m)) return "You rejected the request in your wallet.";
  if (/HandleTaken/.test(m)) return "That handle is already claimed.";
  if (/AlreadyHasHandle/.test(m)) return "This wallet already has a handle.";
  if (/NothingPending/.test(m)) return "Nothing escrowed for your handle yet.";
  if (/EscrowRefundTooEarly/.test(m)) return "This escrow can be refunded after 30 days if the handle stays unclaimed.";
  if (/EscrowNotRefundable/.test(m)) return "This payment cannot be refunded. It may already be claimed or refunded.";
  if (/NotEscrowSender/.test(m)) return "Only the sender can refund this escrowed payment.";
  if (/NotPaymentParty/.test(m)) return "Only the sender or receiver can share this payslip.";
  if (/NotRunEmployer/.test(m)) return "Only the employer can share this payroll run total.";
  if (/not authorized/i.test(m)) return "Not authorized, only the sender and receiver can reveal this amount.";
  if (/insufficient funds/i.test(m)) return "Not enough tBNB for gas. Claim free tBNB in the faucet bar above.";
  return m.length > 220 ? `${m.slice(0, 220)}…` : m;
}

/** Run an async action with button spinner + elapsed timer (encrypt is slow). */
async function run(btn, label, fn) {
  if (busy) return;
  busy = true;
  const original = btn.innerHTML;
  const start = Date.now();
  const tick = () => {
    const s = Math.floor((Date.now() - start) / 1000);
    btn.innerHTML = `<span class="spinner"></span> ${label}${s >= 3 ? ` · ${s}s` : ""}`;
  };
  tick();
  const timer = setInterval(tick, 1000);
  btn.disabled = true;
  try {
    return await fn();
  } catch (e) {
    console.error(e);
    toast(friendlyError(e), true);
    logActivity(friendlyError(e), true);
    return undefined;
  } finally {
    clearInterval(timer);
    btn.innerHTML = original;
    btn.disabled = false;
    busy = false;
    refreshButtons();
  }
}

async function sendTx(label, txPromise) {
  const tx = await txPromise;
  logActivity(`${label} sent, <a href="${txUrl(tx.hash)}" target="_blank" rel="noreferrer">view tx</a>`);
  const receipt = await tx.wait();
  if (receipt.status !== 1) throw new Error(`${label} reverted onchain.`);
  logActivity(`${label} confirmed ✓ <a href="${txUrl(tx.hash)}" target="_blank" rel="noreferrer">BscScan</a>`);
  return receipt;
}

function setStep(name, done) {
  document.querySelector(`#steps [data-step="${name}"]`)?.classList.toggle("done", done);
}

function refreshButtons() {
  const on = !!account;
  for (const id of ["btn-register", "btn-claim", "btn-fund", "btn-operator", "btn-pay",
    "btn-payroll", "btn-reveal-payslip", "btn-reveal-run", "btn-proof",
    "btn-reveal-earned", "btn-reveal-balance", "btn-threshold-proof",
    "btn-reveal-threshold", "btn-share-payslip", "btn-share-run", "btn-refund"]) {
    $(id).disabled = !on || busy;
  }
  $("btn-connect").textContent = on ? short(account) : (privyConfigured ? "Sign up / Log in" : "Connect wallet");
  $("btn-metamask").hidden = !privyConfigured || on;
  $("demo-banner").classList.toggle("hidden", on);
}

/* ---------------- wallet ---------------- */

async function ensureChain(eip1193) {
  const switchChain = () => eip1193.request({
    method: "wallet_switchEthereumChain",
    params: [{ chainId: CONFIG.chainIdHex }],
  });
  try {
    await switchChain();
  } catch (e) {
    const msg = String(e?.message || e || "");
    const notAdded = e?.code === 4902 || /unrecognized chain|not added|unknown chain|chain.*not.*found/i.test(msg);
    if (!notAdded) {
      const current = await eip1193.request({ method: "eth_chainId" }).catch(() => null);
      if (current && parseInt(current, 16) === CONFIG.chainId) return;
      throw e;
    }
    await eip1193.request({
      method: "wallet_addEthereumChain",
      params: [{
        chainId: CONFIG.chainIdHex,
        chainName: CONFIG.chainName,
        nativeCurrency: CONFIG.nativeCurrency,
        rpcUrls: [CONFIG.rpcUrl],
        blockExplorerUrls: [CONFIG.explorerUrl],
      }],
    });
    await switchChain();
  }
}

async function connectWithProvider(eip1193, { source = "metamask", address = null, autoFaucet = false } = {}) {
  await ensureChain(eip1193);
  provider = new ethers.BrowserProvider(eip1193);
  let accounts = [];
  try { accounts = await provider.send("eth_requestAccounts", []); } catch { /* embedded wallets may only expose eth_accounts */ }
  if (!accounts?.length) accounts = await provider.send("eth_accounts", []).catch(() => []);
  account = ethers.getAddress(address || accounts[0]);
  signer = await provider.getSigner(account);
  connectionSource = source;
  clearPermitCache();
  $("wallet-address").textContent = short(account);
  $("wallet-address").title = account;
  $("input-faucet-address").value = account;
  setStep("connect", true);
  logActivity(`Connected ${short(account)} on BSC testnet${source === "privy" ? " with Privy" : ""}.`);
  toast(source === "privy" ? "Signed in, wallet ready" : "Wallet connected");
  await refreshWallet();
  refreshButtons();
  if (autoFaucet) await maybeAutoClaimFaucet();
}

async function connect() {
  if (!window.ethereum) {
    toast(privyConfigured ? "No MetaMask found. Sign up with email instead." : "No wallet found. Install MetaMask, then reload.", true);
    logActivity("No injected wallet (window.ethereum) found, demo mode.", true);
    return;
  }
  await connectWithProvider(window.ethereum, { source: "metamask" });
}

async function maybeAutoClaimFaucet() {
  if (!account) return;
  const guardKey = `pryva-autofaucet:${account.toLowerCase()}`;
  try {
    const tbnb = await readProvider.getBalance(account);
    if (Number(ethers.formatEther(tbnb)) >= 0.001) return;
    if (sessionStorage.getItem(guardKey)) return;
    sessionStorage.setItem(guardKey, "1");
    logActivity("New wallet has no gas. Claiming your sponsored 0.005 tBNB…");
    await claimFaucet(account, { auto: true });
  } catch (e) {
    // Cooldown or empty dispenser: the manual faucet bar still works.
    logActivity(`Auto gas claim skipped: ${friendlyError(e)}`, true);
  }
}

function toggleWalletMenu(force) {
  const menu = $("wallet-menu");
  const show = force !== undefined ? force : menu.hidden;
  menu.hidden = !show;
  $("btn-connect").setAttribute("aria-expanded", String(show));
  if (show && account) {
    $("wallet-menu-addr").textContent = account;
    $("menu-explorer").href = `${CONFIG.explorerUrl}/address/${account}`;
  }
}

async function disconnect() {
  const wasPrivy = connectionSource === "privy";
  account = null;
  connectionSource = null;
  signer = null;
  provider = null;
  clearPermitCache();
  toggleWalletMenu(false);
  $("wallet-address").textContent = "Not connected";
  $("wallet-tbnb").textContent = "-";
  $("wallet-handle").textContent = "-";
  $("wallet-balance").textContent = "••••";
  setStep("connect", false);
  refreshButtons();
  toast("Disconnected");
  logActivity("Wallet disconnected from Pryva.");
  if (wasPrivy && privyLogout) {
    try { await privyLogout(); } catch (e) { console.warn("Privy logout", e); }
  }
}

async function refreshWallet() {
  if (!account) return;
  try {
    const [tbnb, handleHash, isOp] = await Promise.all([
      readProvider.getBalance(account),
      pryvaRead.ownerHandle(account),
      cusdcRead.isOperator(account, CONFIG.pryvaPay),
    ]);
    $("wallet-tbnb").textContent = `${Number(ethers.formatEther(tbnb)).toFixed(4)} tBNB`;
    const hasHandle = handleHash !== ethers.ZeroHash;
    $("wallet-handle").textContent = hasHandle ? (localStorage.getItem(`pryva-handle:${account}`) || "claimed ✓") : "none yet";
    setStep("handle", hasHandle);
    setStep("operator", isOp);
    $("operator-status").textContent = isOp
      ? "Pryva is approved to pull your cUSDC when you pay."
      : "Approval lets Pryva move your confidential funds when you pay. It never reveals amounts.";
    if (Number(ethers.formatEther(tbnb)) < 0.001) {
      logActivity("Low tBNB, claim free test gas in the faucet bar above.", true);
    }
  } catch (e) {
    console.warn("refreshWallet", e);
  }
}

function contracts() {
  return {
    pryva: new ethers.Contract(CONFIG.pryvaPay, PRYVA_ABI, signer),
    usdc: new ethers.Contract(CONFIG.usdc, USDC_ABI, signer),
    cusdc: new ethers.Contract(CONFIG.cUsdc, C_USDC_ABI, signer),
  };
}

/* ---------------- actions ---------------- */

async function checkHandle(inputId, statusId) {
  const h = normalizeHandle($(inputId).value);
  const status = $(statusId);
  if (!h) { status.textContent = ""; return null; }
  if (!validHandle(h)) {
    status.textContent = "2–32 chars: letters, numbers, . _ -";
    status.className = "field-note warn";
    return null;
  }
  try {
    const owner = await pryvaRead.resolveHandle(h);
    if (owner === ethers.ZeroAddress) {
      status.textContent = `@${h} is unclaimed, payments to it escrow until claimed.`;
      status.className = "field-note";
    } else if (account && owner.toLowerCase() === account.toLowerCase()) {
      status.textContent = `@${h} is yours ✓`;
      status.className = "field-note ok";
    } else {
      status.textContent = `@${h} is claimed (${short(owner)}). Payments go straight to them.`;
      status.className = "field-note ok";
    }
  } catch { status.textContent = ""; }
  return h;
}

async function registerHandle() {
  const h = await checkHandle("input-handle", "handle-status");
  if (!h) throw new Error("Enter a valid handle first.");
  const { pryva } = contracts();
  await sendTx(`Claim @${h}`, pryva.registerHandle(h));
  localStorage.setItem(`pryva-handle:${account}`, `@${h}`);
  toast(`@${h} is yours`);
  await refreshWallet();
}

async function claimPending() {
  const { pryva } = contracts();
  await sendTx("Claim escrowed payments", pryva.claimPending());
  toast("Escrowed payments claimed, reveal your balance");
}

async function fund() {
  const amount = parseAmt($("input-fund-amount").value);
  if (amount <= 0n) throw new Error("Enter an amount above zero.");
  const { usdc, cusdc } = contracts();
  const bal = await usdc.balanceOf(account);
  if (bal < amount) await sendTx(`Mint ${fmt(amount)} test USDC`, usdc.mint(account, amount));
  await sendTx("Approve wrap", usdc.approve(CONFIG.cUsdc, amount));
  await sendTx(`Wrap into confidential cUSDC`, cusdc.wrap(account, amount));
  setStep("fund", true);
  toast("Confidential balance funded");
  $("wallet-balance").textContent = "••••";
}

async function approveOperator() {
  const { cusdc } = contracts();
  const until = Math.floor(Date.now() / 1000) + 7 * 24 * 3600;
  await sendTx("Approve Pryva (7 days)", cusdc.setOperator(CONFIG.pryvaPay, until));
  toast("Pryva approved");
  await refreshWallet();
}

async function requireOperator() {
  const ok = await cusdcRead.isOperator(account, CONFIG.pryvaPay);
  if (!ok) throw new Error("Approve Pryva first (step 4) so it can pull your cUSDC.");
}

function parsePaymentIds(receipt) {
  const iface = new ethers.Interface(PRYVA_ABI);
  const ids = [];
  let runId = null;
  for (const log of receipt.logs) {
    try {
      const ev = iface.parseLog(log);
      if (ev?.name === "PaymentSealed") ids.push(Number(ev.args.paymentId));
      if (ev?.name === "PayrollRunSealed") runId = Number(ev.args.runId);
    } catch { /* other contracts' logs */ }
  }
  return { ids, runId };
}

async function pay() {
  const handle = normalizeHandle($("input-pay-handle").value);
  if (!validHandle(handle)) throw new Error("Enter a valid @handle to pay.");
  const amount = parseAmt($("input-pay-amount").value || "0");
  if (amount <= 0n) throw new Error("Enter an amount above zero.");
  await requireOperator();

  logActivity(`Encrypting ${fmt(amount)} cUSDC for @${handle} in your browser…`);
  const enc = await encryptAmounts(readProvider, [amount], account);
  const { pryva } = contracts();
  const receipt = await sendTx(
    `Pay @${handle} (sealed)`,
    pryva.payHandle(handle, enc.encryptedValues[0], enc.inputProof, memoHash($("input-pay-note").value)),
  );
  const { ids } = parsePaymentIds(receipt);
  const paymentId = ids[0];
  setStep("pay", true);
  const box = $("pay-result");
  box.hidden = false;
  box.innerHTML = `<strong>Sealed and sent to @${handle}.</strong><br>
    Payment ID <strong>${paymentId}</strong> · <a href="${txUrl(receipt.hash)}" target="_blank" rel="noreferrer">view tx</a><br>
    <span class="fine">What the chain sees: ciphertext. What @${handle} sees: the amount, after they reveal it.</span>`;
  $("input-payment-id").value = paymentId;
  $("input-disclosure-payment-id").value = paymentId;
  $("input-refund-id").value = paymentId;
  toast(`Paid @${handle} privately`);
}

/* payroll rows */
function payrollRow(handle = "", amount = "") {
  const row = document.createElement("div");
  row.className = "payroll-row";
  row.innerHTML = `
    <label>Handle<div class="handle-input"><span>@</span><input class="pr-handle" type="text" placeholder="designer" value="${handle}" autocomplete="off"></div></label>
    <label>Salary (cUSDC)<input class="pr-amount" type="number" min="0" step="any" placeholder="300" value="${amount}"></label>
    <button type="button" class="row-remove" aria-label="Remove person">×</button>`;
  row.querySelector(".row-remove").addEventListener("click", () => { row.remove(); updatePayrollCount(); });
  return row;
}
function updatePayrollCount() {
  const n = document.querySelectorAll(".payroll-row").length;
  $("payroll-count").textContent = `${n} ${n === 1 ? "person" : "people"} · max 10 per run`;
  $("btn-add-row").disabled = n >= 10;
}

async function runPayroll() {
  const rows = [...document.querySelectorAll(".payroll-row")];
  const handles = rows.map((r) => normalizeHandle(r.querySelector(".pr-handle").value));
  const amounts = rows.map((r) => parseAmt(r.querySelector(".pr-amount").value || "0"));
  if (handles.length === 0 || handles.length > 10) throw new Error("Payroll needs 1–10 people.");
  if (handles.some((h) => !validHandle(h))) throw new Error("Every payroll row needs a valid @handle.");
  if (amounts.some((a) => a <= 0n)) throw new Error("Every salary must be above zero.");
  await requireOperator();

  logActivity(`Encrypting ${handles.length} salaries in your browser…`);
  const enc = await encryptAmounts(readProvider, amounts, account);
  const { pryva } = contracts();
  const receipt = await sendTx(
    `Payroll for ${handles.length} people (sealed)`,
    pryva.runPayroll(handles, enc.encryptedValues, enc.inputProof, memoHash("pryva payroll")),
  );
  const { ids, runId } = parsePaymentIds(receipt);
  const box = $("payroll-result");
  box.hidden = false;
  box.innerHTML = `<strong>Payroll run ${runId} sealed.</strong><br>
    ${handles.map((h, i) => `@${h} · payment ${ids[i]}`).join("<br>")}<br>
    <a href="${txUrl(receipt.hash)}" target="_blank" rel="noreferrer">view tx</a>
    <span class="fine">Each person can reveal only their own salary. You can reveal the run total.</span>`;
  if (runId) { $("input-run-id").value = runId; $("input-audit-run-id").value = runId; }
  toast("Payroll sent, salaries sealed");
}

/* reveals + proof */
async function revealBalance() {
  const handle = await cusdcRead.confidentialBalanceOf(account);
  const value = await decryptHandle(readProvider, signer, CONFIG.cUsdc, handle);
  $("wallet-balance").textContent = `${fmt(value)} ${CONFIG.tokenSymbol}`;
  logActivity(`Balance revealed to you only: ${fmt(value)} ${CONFIG.tokenSymbol}.`);
}

async function revealPayslip() {
  const id = $("input-payment-id").value;
  if (id === "") throw new Error("Enter a payment ID.");
  const handle = await pryvaRead.paymentAmount(BigInt(id));
  const value = await decryptHandle(readProvider, signer, CONFIG.pryvaPay, handle);
  const box = $("payslip-result");
  box.hidden = false;
  box.innerHTML = `Payment ${id} amount<br><span class="big-amount">${fmt(value)} ${CONFIG.tokenSymbol}</span>`;
}

async function revealRun() {
  const id = $("input-run-id").value;
  if (id === "") throw new Error("Enter a payroll run ID.");
  const handle = await pryvaRead.runTotal(BigInt(id));
  const value = await decryptHandle(readProvider, signer, CONFIG.pryvaPay, handle);
  const box = $("run-result");
  box.hidden = false;
  box.innerHTML = `Run ${id} total (employer only)<br><span class="big-amount">${fmt(value)} ${CONFIG.tokenSymbol}</span>`;
}

async function grantProof() {
  const auditor = $("input-auditor").value.trim();
  if (!ethers.isAddress(auditor)) throw new Error("Enter a valid auditor address (0x…).");
  const { pryva } = contracts();
  await sendTx(`Grant income proof to ${short(auditor)}`, pryva.grantIncomeProof(auditor));
  const box = $("proof-result");
  box.hidden = false;
  box.innerHTML = `<strong>Income proof granted</strong> to ${short(auditor)}. They can decrypt this snapshot of your lifetime earnings, nothing else, and not future earnings.`;
  toast("Income proof granted");
}

async function revealEarned() {
  const handle = await pryvaRead.lifetimeEarned(account);
  const value = await decryptHandle(readProvider, signer, CONFIG.pryvaPay, handle);
  const box = $("proof-result");
  box.hidden = false;
  box.innerHTML = `Your lifetime earnings on Pryva<br><span class="big-amount">${fmt(value)} ${CONFIG.tokenSymbol}</span>`;
}


function auditorAddress(inputId) {
  const auditor = $(inputId).value.trim();
  if (!ethers.isAddress(auditor)) throw new Error("Enter a valid auditor address (0x…).");
  return auditor;
}

async function sharePayslip() {
  const auditor = auditorAddress("input-disclosure-auditor");
  const id = $("input-disclosure-payment-id").value;
  if (id === "") throw new Error("Enter a payment ID.");
  const { pryva } = contracts();
  const receipt = await sendTx(`Share payment ${id} with ${short(auditor)}`, pryva.grantPaymentDisclosure(BigInt(id), auditor));
  const box = $("auditor-result");
  box.hidden = false;
  box.innerHTML = `<strong>Payslip shared.</strong> ${short(auditor)} can reveal payment ${id} only. No other payment or balance is exposed. <a href="${txUrl(receipt.hash)}" target="_blank" rel="noreferrer">View tx</a>`;
  toast("Payslip shared with auditor");
}

async function shareRunTotal() {
  const auditor = auditorAddress("input-disclosure-auditor");
  const id = $("input-audit-run-id").value;
  if (id === "") throw new Error("Enter a payroll run ID.");
  const { pryva } = contracts();
  const receipt = await sendTx(`Share run ${id} total with ${short(auditor)}`, pryva.grantRunAudit(BigInt(id), auditor));
  const box = $("auditor-result");
  box.hidden = false;
  box.innerHTML = `<strong>Run total shared.</strong> ${short(auditor)} can reveal the total for run ${id}. Individual salaries stay sealed. <a href="${txUrl(receipt.hash)}" target="_blank" rel="noreferrer">View tx</a>`;
  toast("Run total shared with auditor");
}

async function createThresholdProof() {
  const auditor = auditorAddress("input-auditor");
  const threshold = parseAmt($("input-threshold").value || "0");
  if (threshold < 0n) throw new Error("Enter a threshold of zero or more.");
  const { pryva } = contracts();
  const receipt = await sendTx(
    `Prove earnings of at least ${fmt(threshold)} to ${short(auditor)}`,
    pryva.proveIncomeAtLeast(threshold, auditor),
  );
  const iface = new ethers.Interface(PRYVA_ABI);
  let proofId = null;
  for (const log of receipt.logs) {
    try {
      const ev = iface.parseLog(log);
      if (ev?.name === "ThresholdProofCreated") proofId = Number(ev.args.proofId);
    } catch { /* other contracts' logs */ }
  }
  if (proofId !== null) $("input-proof-id").value = proofId;
  const box = $("proof-result");
  box.hidden = false;
  box.innerHTML = `<strong>Threshold proof ${proofId} created.</strong><br>
    ${short(auditor)} can reveal only whether you earned at least ${fmt(threshold)} ${CONFIG.tokenSymbol}. Your exact total stays hidden.
    <a href="${txUrl(receipt.hash)}" target="_blank" rel="noreferrer">View tx</a>`;
  toast("Threshold proof created");
}

async function revealThresholdProof() {
  const id = $("input-proof-id").value;
  if (id === "") throw new Error("Enter a threshold proof ID.");
  const [meta, handle] = await Promise.all([
    pryvaRead.thresholdProofs(BigInt(id)),
    pryvaRead.thresholdProofResult(BigInt(id)),
  ]);
  const result = await decryptBoolHandle(readProvider, signer, CONFIG.pryvaPay, handle);
  const box = $("proof-result");
  box.hidden = false;
  box.innerHTML = `Threshold proof ${id}: earned at least ${fmt(meta.threshold)} ${CONFIG.tokenSymbol}<br>
    <span class="big-amount">${result ? "True" : "False"}</span><br>
    <span class="fine">Earner ${short(meta.earner)}. Exact earnings were not revealed.</span>`;
}

async function refundEscrow() {
  const id = $("input-refund-id").value;
  if (id === "") throw new Error("Enter an escrow payment ID.");
  const { pryva } = contracts();
  const receipt = await sendTx(`Refund escrow payment ${id}`, pryva.refundEscrow(BigInt(id)));
  toast("Escrow refunded to your confidential balance");
  logActivity(`Escrow payment ${id} refunded, <a href="${txUrl(receipt.hash)}" target="_blank" rel="noreferrer">view tx</a>`);
}

/* ---------------- faucet ---------------- */

async function refreshFaucetStatus() {
  try {
    const info = await (await fetch("/api/faucet")).json();
    if (info.enabled) {
      $("faucet-status").textContent =
        `Claim 0.005 tBNB here, once per address per day. ${info.availableClaims} claims left. Enough to test Pryva.`;
    }
  } catch { /* local dev without server, keep default copy */ }
}

async function claimFaucet(addressOverride = null, { auto = false } = {}) {
  const address = (addressOverride || $("input-faucet-address").value.trim() || account || "");
  if (!ethers.isAddress(address)) throw new Error("Paste your wallet address first, or connect your wallet.");
  const res = await fetch("/api/faucet", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ address }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Faucet claim failed. Try again.");
  $("faucet-status").innerHTML =
    `Sent 0.005 tBNB to ${short(data.address)}. <a href="${data.explorerUrl}" target="_blank" rel="noreferrer">View tx</a>`;
  logActivity(`Faucet sent 0.005 tBNB to ${short(data.address)}, <a href="${data.explorerUrl}" target="_blank" rel="noreferrer">view tx</a>`);
  toast(auto ? "Gas sponsored, 0.005 tBNB sent" : "0.005 tBNB sent");
  refreshFaucetStatus();
  if (account) refreshWallet();
}

/* ---------------- init ---------------- */

export function initApp() {
  const rows = $("payroll-rows");
  rows.append(payrollRow("pryva-designer", "300"), payrollRow("pryva-editor", "200"), payrollRow("pryva-dev", "450"));
  updatePayrollCount();
  $("btn-add-row").addEventListener("click", () => { rows.append(payrollRow()); updatePayrollCount(); });

  $("btn-connect").addEventListener("click", (e) => {
    if (account) { toggleWalletMenu(); return; }
    if (privyConfigured) {
      if (privyLogin) privyLogin();
      else toast("Loading sign up, one second…");
      return;
    }
    run(e.currentTarget, "Connecting", connect);
  });
  $("btn-metamask").addEventListener("click", (e) => run(e.currentTarget, "Connecting", connect));
  if (privyConfigured) {
    $("demo-banner-text").innerHTML =
      "<strong>Sign up with email.</strong> Pryva creates your wallet and sponsors your test gas. " +
      "Everything below is test tokens, no real funds. Prefer your own wallet?";
    import("./privy.jsx")
      .then((m) => m.mountPrivy({
        connectWithProvider,
        register: ({ login, logout }) => { privyLogin = login; privyLogout = logout; refreshButtons(); },
        isConnectedTo: (addr) => Boolean(account && addr && account.toLowerCase() === addr.toLowerCase()),
        log: (msg, isError) => logActivity(msg, isError),
      }))
      .catch((e) => {
        console.error("Privy failed to load", e);
        logActivity("Email sign up failed to load. Use MetaMask below.", true);
      });
  }
  $("menu-copy").addEventListener("click", async () => {
    await navigator.clipboard.writeText(account);
    toast("Address copied");
    toggleWalletMenu(false);
  });
  $("menu-disconnect").addEventListener("click", disconnect);
  document.addEventListener("click", (e) => {
    if (!e.target.closest(".wallet-menu-wrap")) toggleWalletMenu(false);
  });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") toggleWalletMenu(false); });
  $("btn-faucet").addEventListener("click", (e) => run(e.currentTarget, "Claiming tBNB", claimFaucet));
  refreshFaucetStatus();
  $("btn-register").addEventListener("click", (e) => run(e.currentTarget, "Claiming handle", registerHandle));
  $("btn-claim").addEventListener("click", (e) => run(e.currentTarget, "Claiming escrow", claimPending));
  $("btn-fund").addEventListener("click", (e) => run(e.currentTarget, "Minting + wrapping", fund));
  $("btn-operator").addEventListener("click", (e) => run(e.currentTarget, "Approving", approveOperator));
  $("btn-pay").addEventListener("click", (e) => run(e.currentTarget, "Encrypting + sending", pay));
  $("btn-payroll").addEventListener("click", (e) => run(e.currentTarget, "Encrypting payroll", runPayroll));
  $("btn-reveal-balance").addEventListener("click", (e) => run(e.currentTarget, "Decrypting", revealBalance));
  $("btn-reveal-payslip").addEventListener("click", (e) => run(e.currentTarget, "Decrypting payslip", revealPayslip));
  $("btn-reveal-run").addEventListener("click", (e) => run(e.currentTarget, "Decrypting total", revealRun));
  $("btn-proof").addEventListener("click", (e) => run(e.currentTarget, "Granting proof", grantProof));
  $("btn-reveal-earned").addEventListener("click", (e) => run(e.currentTarget, "Decrypting", revealEarned));
  $("btn-threshold-proof").addEventListener("click", (e) => run(e.currentTarget, "Creating proof", createThresholdProof));
  $("btn-reveal-threshold").addEventListener("click", (e) => run(e.currentTarget, "Decrypting result", revealThresholdProof));
  $("btn-share-payslip").addEventListener("click", (e) => run(e.currentTarget, "Sharing payslip", sharePayslip));
  $("btn-share-run").addEventListener("click", (e) => run(e.currentTarget, "Sharing run total", shareRunTotal));
  $("btn-refund").addEventListener("click", (e) => run(e.currentTarget, "Refunding escrow", refundEscrow));

  let debounce;
  $("input-handle").addEventListener("input", () => {
    clearTimeout(debounce);
    debounce = setTimeout(() => checkHandle("input-handle", "handle-status"), 450);
  });
  $("input-pay-handle").addEventListener("input", () => {
    clearTimeout(debounce);
    debounce = setTimeout(() => checkHandle("input-pay-handle", "pay-target-status"), 450);
  });
  document.querySelectorAll("[data-quick]").forEach((b) =>
    b.addEventListener("click", () => { $("input-pay-amount").value = b.dataset.quick; }));

  if (window.ethereum) {
    window.ethereum.on?.("accountsChanged", () => location.reload());
    window.ethereum.on?.("chainChanged", () => location.reload());
    // Silent reconnect if already authorized. Skipped when Privy is on,
    // the Privy island restores its own session and would race this.
    if (!privyConfigured) window.ethereum.request({ method: "eth_accounts" })
      .then((accs) => { if (accs?.length) connect().catch(() => {}); })
      .catch(() => {});
  } else if (!privyConfigured) {
    logActivity("No wallet detected, demo mode. Install MetaMask to send real testnet payments.");
  }
  refreshButtons();
}

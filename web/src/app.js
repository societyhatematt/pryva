// Pryva pay app, real wiring to PryvaPay on BSC testnet.
// Connect wallet -> claim handle -> mint+wrap test cUSDC -> approve ->
// encrypt in browser (Zama FHE) -> pay / payroll / claim / reveal / proof.
import { ethers } from "ethers";
import { CONFIG, txUrl } from "./config.js";
import { PRYVA_ABI, USDC_ABI, C_USDC_ABI } from "./abi.js";
import { encryptAmounts, decryptHandle, decryptBoolHandle, clearPermitCache, prewarmFhe } from "./fhe.js";
import { normalizeHandle, validHandle } from "./validation.js";
import { track, trackPageview } from "./analytics.js";
import { clearChunkReloadGuard, reloadOnceForChunk } from "./chunk-retry.js";
import { shouldOpenOnboarding } from "./onboarding.js";
import { addChainAttempts, isUserRejection, manualNetworkFields } from "./wallet-chain.js";
import { dedupeHistoryEntries, mergeHistoryEntryLists, sameHistoryEntry, upsertHistoryEntry } from "./history.js";

const $ = (id) => document.getElementById(id);
// Fast reads: fallback across public endpoints, first answer wins.
// Receipt polling at 700ms instead of ethers default 4s, which alone
// added seconds of dead time after every transaction confirmed.
const readProvider = new ethers.FallbackProvider(
  (CONFIG.rpcUrls || [CONFIG.rpcUrl]).map((url, i) => ({
    provider: Object.assign(new ethers.JsonRpcProvider(url, CONFIG.chainId, { staticNetwork: true }), { pollingInterval: 700 }),
    priority: i + 1, stallTimeout: 900, weight: 1,
  })),
  CONFIG.chainId,
  { quorum: 1 },
);
// FallbackProvider pollingInterval is getter-only; per-provider set above.
const pryvaRead = new ethers.Contract(CONFIG.pryvaPay, PRYVA_ABI, readProvider);
const cusdcRead = new ethers.Contract(CONFIG.cUsdc, C_USDC_ABI, readProvider);
const usdcRead = new ethers.Contract(CONFIG.usdc, USDC_ABI, readProvider);

let provider = null; // BrowserProvider
let signer = null;
let account = null;
let busy = false;
let connectionSource = null; // "privy" | "metamask"
let privyLogin = null;
let privyLogout = null;
let privyAuthenticated = false;
let privyReady = false;
let walletHasHandle = false;
const privyConfigured = Boolean(CONFIG.privyAppId);

const fmt = (base) => ethers.formatUnits(base, CONFIG.tokenDecimals);
const parseAmt = (v) => ethers.parseUnits(String(v).trim(), CONFIG.tokenDecimals);
const short = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const memoHash = (note) => ethers.keccak256(ethers.toUtf8Bytes(note || "pryva payment"));

function validateAmountInput(input, { allowZero = false } = {}) {
  if (!input || input.dataset.amountValidated) return;
  input.dataset.amountValidated = "1";
  const check = () => {
    const v = input.value.trim();
    const n = Number(v);
    let msg = "";
    if (v && (!Number.isFinite(n) || n < 0)) msg = "Enter an amount of zero or more. Negative amounts are not accepted.";
    else if (v && !allowZero && n === 0) msg = "Enter an amount above zero.";
    input.setCustomValidity(msg);
    input.classList.toggle("invalid", Boolean(msg));
    input.title = msg;
    return !msg;
  };
  input.addEventListener("input", check);
  input.addEventListener("change", () => { if (!check()) input.reportValidity(); });
  check();
}

/* ---- time-to-sign caches ----
   The sign popup is late when ethers first asks the wallet provider
   for estimateGas, nonce and fee data, each a slow roundtrip through
   Privy. Preset gas per known call (measured onchain, padded), nonce
   and fee fetched from the fast read RPC in parallel with encryption,
   so tapping Pay goes encrypt, then straight to the sign popup. */
const GAS = {
  register: 110000n, mint: 90000n, approve: 80000n, wrap: 550000n,
  operator: 90000n, pay: 1150000n, claim: 800000n, disclosure: 150000n,
  runAudit: 140000n, threshold: 450000n, incomeProof: 180000n, refund: 800000n,
  payroll: (n) => 500000n + 700000n * BigInt(n),
};
let feeCache = { gasPrice: null, at: 0 };
async function refreshFeeData() {
  try {
    const fee = await readProvider.getFeeData();
    if (fee.gasPrice) feeCache = { gasPrice: fee.gasPrice, at: Date.now() };
  } catch { /* keep stale cache, wallet will fill fees if empty */ }
  return feeCache.gasPrice;
}
async function txOverrides(gasLimit, nonceOverride = null) {
  const [nonce, gasPrice] = await Promise.all([
    nonceOverride !== null ? nonceOverride
      : (account ? readProvider.getTransactionCount(account, "pending").catch(() => null) : null),
    feeCache.gasPrice && Date.now() - feeCache.at < 60000
      ? feeCache.gasPrice
      : refreshFeeData(),
  ]);
  const ov = { gasLimit };
  if (nonce !== null && nonce !== undefined) ov.nonce = nonce;
  // Pad cached gas price 50 percent so a small fee move does not stall
  // the tx. Testnet tBNB is free and sponsored, speed wins.
  if (gasPrice) ov.gasPrice = (gasPrice * 3n) / 2n;
  return ov;
}
const handleCache = new Map(); // handle -> {owner, at}
let operatorCache = { ok: null, at: 0, account: null };

function setTxStatus(text, isError = false) {
  const el = $("tx-status");
  if (!el) return;
  el.hidden = !text;
  el.textContent = text || "";
  el.classList.toggle("error", isError);
}

function toast(msg, isError = false) {
  const el = $("toast");
  el.textContent = msg;
  el.className = isError ? "show error" : "show";
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { el.className = ""; setTimeout(() => { if (!el.className) el.textContent = ""; }, 500); }, 5200);
}
function clearToast() {
  const el = $("toast");
  clearTimeout(toast._t);
  if (el) { el.className = ""; el.textContent = ""; }
}

/* ---- Privy modal open guard ----
   A double-click used to open then instantly close the modal: the
   second click landed on Privy's backdrop. Opening is idempotent
   while the modal is opening or open, and a short capture shield
   swallows the trailing click of a double-click. */
let privyOpeningUntil = 0;
let privyModalOpen = false;
function isVisibleEl(el) {
  if (!el) return false;
  const r = el.getBoundingClientRect();
  const cs = getComputedStyle(el);
  return r.width > 0 && r.height > 0 && cs.display !== "none" && cs.visibility !== "hidden";
}
const OUR_DIALOG_IDS = ["command-backdrop", "faucet-backdrop", "tx-sheet-backdrop"];
function isOurEl(el) {
  return OUR_DIALOG_IDS.some((id) => el.closest?.(`#${id}`));
}
// Privy renders in a Headless UI portal, but some screens (email code)
// swap panels inside it, so search the whole document, shadow roots
// and same-origin iframes instead of trusting one dialog node.
function deepQueryAll(selector, root = document, out = [], seen = new Set()) {
  if (!root || seen.has(root)) return out;
  seen.add(root);
  try { out.push(...root.querySelectorAll(selector)); } catch { return out; }
  let all = [];
  try { all = [...root.querySelectorAll("*")]; } catch { return out; }
  for (const el of all) {
    if (el.shadowRoot) deepQueryAll(selector, el.shadowRoot, out, seen);
    if (el.tagName === "IFRAME") {
      try { if (el.contentDocument) deepQueryAll(selector, el.contentDocument, out, seen); } catch { /* cross-origin */ }
    }
  }
  return out;
}
function findPrivyDialog() {
  // Cheap path first: Privy portal is in the main document. The deep
  // shadow/iframe walk on every mutation froze the tab while the
  // modal animated (style/class mutations fire continuously).
  const direct = [...document.querySelectorAll('[role="dialog"], [aria-modal="true"]')]
    .find((el) => isVisibleEl(el) && !isOurEl(el));
  if (direct) return direct;
  return deepQueryAll('[role="dialog"], [aria-modal="true"]')
    .find((el) => isVisibleEl(el) && !isOurEl(el)) || null;
}
function findPrivyCloseButton() {
  const candidates = deepQueryAll("button, [role='button']")
    .filter((el) => isVisibleEl(el) && !isOurEl(el));
  return candidates.find((b) => /^close modal$/i.test((b.getAttribute("aria-label") || "").trim()))
    || candidates.find((b) => /close/i.test(b.getAttribute("aria-label") || ""))
    || candidates.find((b) => /close/i.test(b.getAttribute("data-testid") || b.dataset?.testid || ""))
    || candidates.find((b) => ["\u00d7", "\u2715", "x"].includes((b.textContent || "").trim().toLowerCase()))
    || null;
}
function pressElement(el) {
  const view = el.ownerDocument?.defaultView || window;
  for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) {
    try {
      const Ctor = type.startsWith("pointer") && view.PointerEvent ? view.PointerEvent : view.MouseEvent;
      el.dispatchEvent(new Ctor(type, { bubbles: true, cancelable: true, composed: true, view }));
    } catch { /* fall through to click() below */ }
  }
}
function watchPrivyModal() {
  if (watchPrivyModal.done) return;
  watchPrivyModal.done = true;
  const sync = () => {
    const open = Boolean(findPrivyDialog());
    if (open) { privyModalOpen = true; privyOpeningUntil = Date.now() + 60000; }
    else if (privyModalOpen) {
      privyModalOpen = false;
      // Brief cooldown so the closing click cannot bounce it back open.
      privyOpeningUntil = Math.min(privyOpeningUntil, Date.now() + 350);
    }
  };
  // Coalesce bursts and ignore attribute churn: modal animations
  // mutate style/class every frame and sync() walks the document.
  let queued = false;
  const schedule = () => {
    if (queued) return;
    queued = true;
    setTimeout(() => { queued = false; sync(); }, 250);
  };
  new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true });
}
function shieldTrailingClicks(ms = 900) {
  const swallow = (e) => { e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation(); };
  for (const type of ["pointerdown", "mousedown", "click"]) {
    document.addEventListener(type, swallow, true);
  }
  setTimeout(() => {
    for (const type of ["pointerdown", "mousedown", "click"]) {
      document.removeEventListener(type, swallow, true);
    }
  }, ms);
}
function openPrivyLogin() {
  if (account) return true;
  const now = Date.now();
  if (privyModalOpen || findPrivyDialog() || now < privyOpeningUntil) return true; // already opening/open
  if (!privyLogin) { toast("Loading sign up, one second…"); return false; }
  privyOpeningUntil = now + 4000; // until the modal appears (observer extends it)
  shieldTrailingClicks();
  track("signup_open");
  if (privyAuthenticated) {
    // Session restored but wallet still connecting. Never logout here:
    // that destroyed valid sessions on fresh tabs and forced a new
    // email code. The bridge auto-connects the embedded wallet.
    privyOpeningUntil = 0;
    toast(privyReady ? "Restoring your session, one second…" : "Loading sign in, one second…");
    return true;
  }
  privyLogin();
  return true;
}
function maybeOpenSigninIntent() {
  let intent = false;
  try { intent = sessionStorage.getItem("pryva-open-signin") === "1"; } catch {}
  if (!intent || account) return;
  if (!privyLogin) return; // register callback retries when Privy loads
  try { sessionStorage.removeItem("pryva-open-signin"); } catch {}
  if (!privyAuthenticated) openPrivyLogin(); // authenticated: bridge restores wallet, no modal
}
function closePrivyModal() {
  const dialog = findPrivyDialog();
  // The X (aria-label "close modal") can sit outside the node that
  // carries role="dialog" on the confirmation-code screen, so look
  // for it document-wide first, then fall back to the backdrop.
  const close = findPrivyCloseButton();
  const backdrop = deepQueryAll("#privy-dialog-backdrop").find(isVisibleEl);
  if (!dialog && !close && !backdrop) return false;
  privyModalOpen = false;
  privyOpeningUntil = Date.now() + 350;
  if (close) { pressElement(close); return true; }
  if (backdrop) { pressElement(backdrop); return true; }
  // Last resort: hand Escape to the dialog itself (Headless UI
  // listens for it) and to whatever currently has focus.
  for (const target of [document.activeElement, dialog]) {
    try {
      target?.dispatchEvent(new KeyboardEvent("keydown", {
        key: "Escape", code: "Escape", keyCode: 27, which: 27,
        bubbles: true, cancelable: true, composed: true,
      }));
    } catch { /* ignore */ }
  }
  return true;
}

function logActivity(html, isError = false) {
  // Progress and info go to the status line. Only real transactions
  // become history rows, via sendTx and the faucet claim.
  setTxStatus(html.replace(/<[^>]*>/g, ""), isError);
}

/* ---------------- wallet history ----------------
   One row per transaction. Sent and confirmed update the same row.
   Persisted per wallet address in localStorage. Progress messages
   (encrypting, connected) go to the status line, never to history. */

let historyEntries = [];
let historyAccount = null;
let historyLoading = false;
const backfillDone = new Set();

const HISTORY_ICONS = {
  pay: "↑", receive: "↓", payroll: "☰", mint: "+", wrap: "◈",
  approve: "✓", claim: "↓", proof: "⛨", handle: "@", refund: "↩", tx: "•",
};

function historyKey(addr) { return `pryva-history:${addr.toLowerCase()}`; }

function loadHistory(addr) {
  historyAccount = addr || null;
  try {
    const raw = addr ? JSON.parse(localStorage.getItem(historyKey(addr)) || "[]") : [];
    historyEntries = dedupeHistoryEntries(Array.isArray(raw) ? raw.map(({ amountText, ...rest }) => rest) : []);
    // Persist the cleaned list so ghost Pending duplicates stay gone.
    if (addr && JSON.stringify(raw) !== JSON.stringify(historyEntries)) saveHistory();
  } catch { historyEntries = []; }
  renderHistory();
  syncShellSummary();
}

function saveHistory() {
  if (!historyAccount) return;
  try {
    historyEntries = dedupeHistoryEntries(historyEntries);
    localStorage.setItem(historyKey(historyAccount), JSON.stringify(historyEntries.map(({ amountText, ...rest }) => rest)));
    localStorage.setItem("pryva-history-last", historyAccount);
  } catch { /* storage full or blocked, history stays in memory */ }
}

function upsertHistory(entry) {
  historyEntries = upsertHistoryEntry(historyEntries, entry);
  saveHistory();
  renderHistory();
  syncShellSummary();
  return historyEntries.find((e) => sameHistoryEntry(e, entry));
}

function addHistoryFor(addr, entry) {
  // Faucet claims can happen before connecting: store under the
  // receiving address without switching the visible history.
  if (!addr || (historyAccount && addr.toLowerCase() === historyAccount.toLowerCase())) {
    if (!historyAccount && addr) loadHistory(addr);
    return upsertHistory(entry);
  }
  try {
    const list = JSON.parse(localStorage.getItem(historyKey(addr)) || "[]");
    const { amountText, ...stored } = entry;
    localStorage.setItem(historyKey(addr), JSON.stringify(upsertHistoryEntry(Array.isArray(list) ? list : [], stored)));
  } catch { /* ignore */ }
  return entry;
}

function dayLabel(ts) {
  const d = new Date(ts);
  const today = new Date();
  const yesterday = new Date(Date.now() - 86400000);
  const same = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  if (same(d, today)) return "Today";
  if (same(d, yesterday)) return "Yesterday";
  return d.toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" });
}

function escapeHtml(text) {
  return String(text ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function renderHistory() {
  const box = $("history-list");
  if (!box) return;
  if (!historyEntries.length) {
    box.innerHTML = `<div class="history-empty">
      <div class="history-empty-icon">☰</div>
      <strong>${historyLoading ? "Loading onchain history…" : "No transactions yet"}</strong>
      <p class="fine">${historyLoading ? "Checking PryvaPay events for this wallet." : "Payments, payroll and claims will show here. Amounts stay sealed."}</p>
    </div>`;
    return;
  }
  let html = historyLoading ? `<p class="history-loading">Loading onchain history…</p>` : "";
  let lastDay = null;
  for (const e of historyEntries) {
    const day = dayLabel(e.ts);
    if (day !== lastDay) { html += `<p class="history-day">${escapeHtml(day)}</p>`; lastDay = day; }
    const time = new Date(e.ts).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    const status = e.status === "pending" ? "Pending" : e.status === "failed" ? "Failed" : "Confirmed";
    const icon = e.kind === "pay" && e.to?.startsWith("@")
      ? escapeHtml(e.to.slice(1, 2).toUpperCase())
      : (HISTORY_ICONS[e.kind] || HISTORY_ICONS.tx);
    html += `<button type="button" class="history-row" data-history-id="${escapeHtml(e.hash || e.id)}">
      <span class="history-icon kind-${escapeHtml(e.kind || "tx")}">${icon}</span>
      <span class="history-main">
        <strong>${escapeHtml(e.title)}</strong>
        <small>${escapeHtml(e.subtitle || time)} · <span class="status-${["pending","failed","confirmed"].includes(e.status) ? e.status : "confirmed"}">${status}</span></small>
      </span>
      <span class="history-amount">${escapeHtml(e.amountText || "•••• cUSDC")}</span>
    </button>`;
  }
  box.innerHTML = html;
  box.querySelectorAll("[data-history-id]").forEach((row) =>
    row.addEventListener("click", () => openTxSheet(row.dataset.historyId)));
}

let sheetEntry = null;
function openTxSheet(id) {
  const e = historyEntries.find((x) => x.hash === id || x.id === id);
  if (!e) return;
  sheetEntry = e;
  $("tx-sheet-icon").textContent = e.kind === "pay" && e.to?.startsWith("@")
    ? e.to.slice(1, 2).toUpperCase() : (HISTORY_ICONS[e.kind] || HISTORY_ICONS.tx);
  $("tx-sheet-title").textContent = e.title;
  $("tx-sheet-date").textContent = new Date(e.ts).toLocaleString([], {
    month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit",
  });
  $("tx-sheet-amount").textContent = e.amountText || "•••• cUSDC (sealed)";
  const pill = $("tx-sheet-status");
  pill.textContent = e.status === "pending" ? "Pending" : e.status === "failed" ? "Failed" : "Confirmed";
  pill.className = `tx-status-pill status-${["pending","failed","confirmed"].includes(e.status) ? e.status : "confirmed"}`;
  const party = e.to || e.from;
  $("tx-sheet-to-row").hidden = !party;
  if (party) {
    $("tx-sheet-to-label").textContent = e.from && !e.to ? "From" : "To";
    $("tx-sheet-to").textContent = party.startsWith("0x") && party.length > 14 ? short(party) : party;
    $("tx-sheet-to").title = party;
  }
  $("tx-sheet-payment-row").hidden = e.paymentId === undefined || e.paymentId === null;
  if (e.paymentId !== undefined && e.paymentId !== null) $("tx-sheet-payment").textContent = e.paymentId;
  $("tx-sheet-hash-row").hidden = !e.hash;
  if (e.hash) {
    $("tx-sheet-hash").textContent = short(e.hash);
    $("tx-sheet-hash").title = e.hash;
    $("tx-sheet-explorer").href = txUrl(e.hash);
  }
  $("tx-sheet-backdrop").hidden = false;
  $("tx-sheet-close").focus();
}

function closeTxSheet() {
  $("tx-sheet-backdrop").hidden = true;
  sheetEntry = null;
}

function initHistory() {
loadHistory(account);
  $("tx-sheet-close").addEventListener("click", closeTxSheet);
  $("tx-sheet-backdrop").addEventListener("click", (e) => {
    if (e.target === e.currentTarget) closeTxSheet();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !$("tx-sheet-backdrop").hidden) closeTxSheet();
  });
  $("tx-sheet-copy").addEventListener("click", async () => {
    if (sheetEntry?.hash) { await navigator.clipboard.writeText(sheetEntry.hash); toast("Hash copied"); }
  });
}

function mergeHistoryEntries(incoming) {
  historyEntries = mergeHistoryEntryLists(historyEntries, incoming);
  saveHistory();
  renderHistory();
  syncShellSummary();
}

/* Onchain backfill: local history only knows transactions sent from
   this browser, so a returning wallet looked empty. Read PryvaPay
   events for the account and merge them in, amounts sealed. */
async function backfillHistory(addr) {
  if (!addr) return;
  const me = addr.toLowerCase();
  if (backfillDone.has(me)) return;
  backfillDone.add(me);
  historyLoading = true;
  renderHistory();
  try {
    const logsProvider = new ethers.JsonRpcProvider(CONFIG.logsRpcUrl || CONFIG.rpcUrl);
    const iface = new ethers.Interface(PRYVA_ABI);
    const latest = await logsProvider.getBlockNumber();
    // Always scan full contract history: a cached block from a
    // rate-limited empty scan permanently hid older transactions.
    const fromBlock = Math.max(0, latest - 400000);
    // Newest first, merged per batch below: recent payments show
    // even if older ranges rate-limit or the tab closes mid-scan.
    const ranges = [];
    for (let to = latest; to >= fromBlock; to -= 10000) {
      ranges.push([Math.max(fromBlock, to - 9999), to]);
    }
    const handleByHash = new Map();
    let failedRanges = 0;
    const fetchRange = async ([from, to]) => {
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          return await logsProvider.getLogs({ address: CONFIG.pryvaPay, fromBlock: from, toBlock: to });
        } catch {
          if (attempt === 2) { failedRanges++; return []; }
          await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
        }
      }
      return [];
    };
    // Batches of 2 with retries: 6 parallel ranges rate-limited the
    // public RPC and silently dropped older payments from history.
    const processRelevant = async (relevant) => {
    const mine = (a) => a && a.toLowerCase() === me;
    const picked = relevant.filter(({ ev }) => {
      const a = ev.args;
      switch (ev.name) {
        case "HandleRegistered": return mine(a.owner);
        case "PaymentSealed": return mine(a.sender) || mine(a.receiver);
        case "PayrollRunSealed": return mine(a.employer);
        case "PendingClaimed": return mine(a.receiver);
        case "DisclosureGranted": return mine(a.auditor);
        case "IncomeProofGranted": return mine(a.earner) || mine(a.auditor);
        case "RunAuditGranted": return mine(a.auditor);
        case "ThresholdProofCreated": return mine(a.earner) || mine(a.auditor);
        case "EscrowRefunded": return mine(a.sender);
        default: return false;
      }
    });
    // Block timestamps, fetched once per unique block.
    const blocks = [...new Set(picked.map(({ log }) => log.blockNumber))];
    const tsByBlock = new Map();
    for (let i = 0; i < blocks.length; i += 5) {
      await Promise.all(blocks.slice(i, i + 5).map(async (bn) => {
        const block = await logsProvider.getBlock(bn).catch(() => null);
        if (block) tsByBlock.set(bn, block.timestamp * 1000);
      }));
    }
    const entries = [];
    for (const { ev, log } of picked) {
      const a = ev.args;
      const base = {
        id: log.transactionHash, hash: log.transactionHash,
        ts: tsByBlock.get(log.blockNumber) || Date.now(),
        status: "confirmed", source: "onchain",
      };
      const handle = a.handleHash ? handleByHash.get(a.handleHash) : null;
      if (ev.name === "HandleRegistered") {
        entries.push({ ...base, kind: "handle", title: `Claimed @${a.handle}`, to: `@${a.handle}` });
        try {
          localStorage.setItem(`pryva-handle:${addr}`, `@${a.handle}`);
          localStorage.setItem(`pryva-handle:${me}`, `@${a.handle}`);
        } catch { /* ignore */ }
        if (account && account.toLowerCase() === me) { $("wallet-handle").textContent = `@${a.handle}`; lockHandleUI(`@${a.handle}`); syncShellSummary(); }
      } else if (ev.name === "PaymentSealed") {
        if (mine(a.sender) && a.runId !== 0n) continue; // payroll row covers it
        if (mine(a.sender)) {
          entries.push({ ...base, kind: "pay", paymentId: Number(a.paymentId),
            title: handle ? `Paid @${handle}` : "Paid sealed",
            to: handle ? `@${handle}` : (a.receiver !== ethers.ZeroAddress ? a.receiver : "escrow") });
        } else {
          entries.push({ ...base, kind: "receive", paymentId: Number(a.paymentId),
            title: a.runId !== 0n ? "Received salary" : "Received payment", from: a.sender });
        }
      } else if (ev.name === "PayrollRunSealed") {
        entries.push({ ...base, kind: "payroll",
          title: `Payroll · ${a.headcount} ${a.headcount === 1n ? "person" : "people"}`,
          to: `${a.headcount} people`, subtitle: `Run ${a.runId}` });
      } else if (ev.name === "PendingClaimed") {
        entries.push({ ...base, kind: "claim", title: "Claimed escrowed payments" });
      } else if (ev.name === "DisclosureGranted") {
        entries.push({ ...base, kind: "proof", title: "Payslip shared with you", paymentId: Number(a.paymentId) });
      } else if (ev.name === "IncomeProofGranted") {
        entries.push(mine(a.earner)
          ? { ...base, kind: "proof", title: "Shared income proof", to: a.auditor }
          : { ...base, kind: "proof", title: "Income proof shared with you", from: a.earner });
      } else if (ev.name === "RunAuditGranted") {
        entries.push({ ...base, kind: "proof", title: "Payroll total shared with you", subtitle: `Run ${a.runId}` });
      } else if (ev.name === "ThresholdProofCreated") {
        entries.push(mine(a.earner)
          ? { ...base, kind: "proof", title: "Created threshold proof", to: a.auditor, amountText: `≥ ${fmt(a.threshold)} cUSDC` }
          : { ...base, kind: "proof", title: "Threshold proof shared with you", from: a.earner, amountText: `≥ ${fmt(a.threshold)} cUSDC` });
      } else if (ev.name === "EscrowRefunded") {
        entries.push({ ...base, kind: "refund", title: `Refunded escrow ${a.paymentId}`, paymentId: Number(a.paymentId) });
      }
    }
    if (historyAccount && historyAccount.toLowerCase() === me) {
      mergeHistoryEntries(entries);
    }
    };
    for (let i = 0; i < ranges.length; i += 2) {
      const batch = ranges.slice(i, i + 2);
      const results = await Promise.all(batch.map(fetchRange));
      const relevant = [];
      for (const logs of results) {
        for (const log of logs) {
          let ev;
          try { ev = iface.parseLog(log); } catch { continue; }
          if (!ev) continue;
          if (ev.name === "HandleRegistered") {
            handleByHash.set(ev.args.handleHash, ev.args.handle);
          }
          relevant.push({ ev, log });
        }
      }
      await processRelevant(relevant);
    }
    if (failedRanges) backfillDone.delete(me); // retry next History visit
    try { localStorage.setItem(`pryva-history-block:${me}`, String(latest)); } catch { /* ignore */ }
  } catch (e) {
    console.warn("history backfill", e); // local history still shows
    backfillDone.delete(me);
  } finally {
    historyLoading = false;
    renderHistory();
  }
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
  if (/insufficient funds/i.test(m)) return "Not enough tBNB for gas. Claim free tBNB from the Faucet.";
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
    setTxStatus(`${label}${s >= 3 ? ` · ${s}s` : ""}…`);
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
    // Clear the busy status line so Decrypting/Encrypting does not
    // linger after success. A confirmed/error status set inside fn
    // has different text and stays.
    const statusEl = $("tx-status");
    if (statusEl && statusEl.textContent.startsWith(label)) setTxStatus("");
    btn.innerHTML = original;
    btn.disabled = false;
    busy = false;
    refreshButtons();
  }
}

async function sendTx(label, txPromise, meta = {}) {
  const base = {
    id: meta.id || `local-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    ts: Date.now(),
    kind: meta.kind || "tx",
    title: meta.title || label,
    amountText: meta.amountText || null,
    to: meta.to || null,
    from: meta.from || null,
    paymentId: meta.paymentId ?? null,
    status: "pending",
  };
  // Optimistic row at tap time, before encrypt or sign.
  if (meta.optimistic) upsertHistory({ ...base, subtitle: meta.subtitle || "Preparing…" });
  let tx;
  try {
    tx = await (typeof txPromise === "function"
      ? txPromise(meta.gas ? await txOverrides(meta.gas, meta.nonce ?? null) : {})
      : txPromise);
  } catch (e) {
    upsertHistory({ ...base, status: "failed", subtitle: null });
    throw e;
  }
  const entry = upsertHistory({ ...base, hash: tx.hash, subtitle: null });
  setTxStatus(`${base.title} sent, waiting for confirmation…`);
  try {
    const receipt = await tx.wait(1);
    if (receipt.status !== 1) throw new Error(`${label} reverted onchain.`);
    upsertHistory({ ...entry, status: "confirmed" });
    setTxStatus(meta.confirmedText || `${base.title} confirmed ✓`);
    return receipt;
  } catch (e) {
    upsertHistory({ ...entry, status: "failed", subtitle: null });
    throw e;
  }
}

function setStep(name, done) {
  document.querySelector(`#steps [data-step="${name}"]`)?.classList.toggle("done", done);
  syncShellSummary();
}

function refreshButtons() {
  const on = !!account;
  for (const id of ["btn-register", "btn-claim", "btn-fund", "btn-operator", "btn-pay",
    "btn-payroll", "btn-reveal-payslip", "btn-reveal-run", "btn-proof",
    "btn-reveal-earned", "btn-reveal-balance", "btn-refresh-balance", "btn-threshold-proof",
    "btn-reveal-threshold", "btn-share-payslip", "btn-share-run", "btn-refund"]) {
    $(id).disabled = !on || busy;
  }
  document.querySelectorAll(".signin-hint").forEach((el) => { el.hidden = on; });
  if (walletHasHandle) $("btn-register").disabled = true;
  $("btn-connect").textContent = on ? short(account)
    : privyConfigured ? (privyReady ? "Sign up / Log in" : "Restoring session…") : "Connect wallet";
  document.getElementById("view-pay")?.classList.toggle("logged-out", !on);
  $("btn-metamask").hidden = !privyConfigured || on;
  $("demo-banner").classList.toggle("hidden", on);
  updateFaucetValidation();
}

/* ---------------- wallet ---------------- */

function openManualNetwork(reason) {
  const backdrop = $("network-backdrop");
  if (!backdrop) return;
  const list = $("network-fields");
  list.innerHTML = "";
  for (const [label, value] of manualNetworkFields(CONFIG)) {
    const row = document.createElement("div");
    row.className = "network-field";
    const name = document.createElement("span"); name.textContent = label;
    const code = document.createElement("code"); code.textContent = value;
    const btn = document.createElement("button");
    btn.type = "button"; btn.className = "icon-btn"; btn.textContent = "Copy";
    btn.addEventListener("click", async () => {
      try { await navigator.clipboard.writeText(value); btn.textContent = "Copied"; }
      catch { btn.textContent = "Select + copy"; }
      setTimeout(() => { btn.textContent = "Copy"; }, 1600);
    });
    row.append(name, code, btn);
    list.append(row);
  }
  if (reason) $("network-reason").textContent = reason;
  backdrop.hidden = false;
  $("btn-network-close")?.focus();
}

function closeManualNetwork() {
  const backdrop = $("network-backdrop");
  if (backdrop) backdrop.hidden = true;
}

async function ensureChain(eip1193) {
  const onChain = async () => {
    const current = await eip1193.request({ method: "eth_chainId" }).catch(() => null);
    return Boolean(current && parseInt(current, 16) === CONFIG.chainId);
  };
  if (await onChain()) return;
  const switchChain = () => eip1193.request({
    method: "wallet_switchEthereumChain",
    params: [{ chainId: CONFIG.chainIdHex }],
  });
  try {
    await switchChain();
    if (await onChain()) return;
  } catch (e) {
    if (await onChain()) return;
    if (isUserRejection(e)) throw e;
    // Rabby and others do not always return 4902 for a missing chain,
    // so any non-rejection switch failure falls through to add-chain.
  }
  let lastError = null;
  for (const params of addChainAttempts(CONFIG)) {
    try {
      await eip1193.request({ method: "wallet_addEthereumChain", params: [params] });
      await switchChain().catch(() => {});
      if (await onChain()) return;
    } catch (e) {
      if (await onChain()) return;
      if (isUserRejection(e)) throw e;
      lastError = e;
    }
  }
  openManualNetwork("Your wallet would not add BSC testnet automatically. In Rabby: Settings, then Add Custom Network, and paste these exact values. If the first RPC is rejected, use the backup RPC URL.");
  throw lastError || new Error("Wallet could not add BSC testnet. Use the manual network settings shown.");
}

async function connectWithProvider(eip1193, { source = "metamask", address = null, autoFaucet = false } = {}) {
  await ensureChain(eip1193);
  provider = new ethers.BrowserProvider(eip1193);
  provider.pollingInterval = 700;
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
  loadHistory(account);
  track("wallet_connected", { method: source });
  toast(source === "privy" ? "Signed in, wallet ready" : "Wallet connected");
  const setupState = await refreshWallet();
  refreshButtons();
  // Smart landing: Setup until handle, funds and approval are done,
  // then Pay. An explicit ?tab= link or a tab the user picked wins.
  if (!tabFromHash() && !userPickedTab) {
    selectTab(setupState?.complete ? "pay" : "setup", { updateHash: false });
  }
  // Warm everything the next tap needs, in the background.
  prewarmFhe(readProvider);
  refreshFeeData();
  setTimeout(() => backfillHistory(account), 800);
  if (autoFaucet) {
    const seenKey = `pryva-onboarding:${account.toLowerCase()}`;
    const seen = Boolean(localStorage.getItem(seenKey));
    if (shouldOpenOnboarding({ source, hasHandle: setupState?.hasHandle, hasFunds: setupState?.hasFunds, lowGas: setupState?.lowGas, seen })) {
      // First-time signup: open the gas + cUSDC steps instantly, before
      // claim handle. Manual claim in the modal is the claim, so the
      // silent auto-claim is suppressed here to avoid a double claim.
      selectTab("setup", { updateHash: false });
      openFaucet({ onboarding: true, lowGas: setupState?.lowGas, hasFunds: setupState?.hasFunds });
    } else {
      await maybeAutoClaimFaucet();
    }
  }
}

function injectedWallet() {
  const eth = window.ethereum;
  if (!eth) return null;
  // With several extensions installed, window.ethereum.providers holds
  // each one. Prefer Rabby when present, since its users reported the
  // add-chain failure and MetaMask may be shadowing it as the default.
  const providers = Array.isArray(eth.providers) ? eth.providers : [];
  return providers.find((p) => p?.isRabby) || eth;
}

async function connect() {
  const wallet = injectedWallet();
  if (!wallet) {
    toast(privyConfigured ? "No browser wallet found. Sign up with email instead." : "No wallet found. Install MetaMask or Rabby, then reload.", true);
    logActivity(privyConfigured ? "No browser wallet in this browser. Sign up with email above instead." : "No wallet in this browser. Install MetaMask or Rabby, then reload.", true);
    setTimeout(() => { const el = $("tx-status"); if (el && /browser wallet|No wallet/.test(el.textContent)) { el.hidden = true; el.textContent = ""; } }, 6000);
    return;
  }
  await connectWithProvider(wallet, { source: "metamask" });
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
    // Cooldown or empty dispenser: the manual Faucet still works.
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
  walletHasHandle = false;
  $("input-handle").disabled = false; $("input-handle").value = "";
  $("btn-register").textContent = "Claim handle"; $("handle-status").textContent = "";
  balanceCache = { value: null, account: null, at: 0 };
  historyEntries = []; historyAccount = null; renderHistory();
  payslipCache.clear();
  hideBalance();
  hidePayslip();
  for (const step of ["connect", "handle", "fund", "operator", "pay"]) setStep(step, false);
  lastSetupComplete = false;
  refreshButtons();
  toast("Disconnected");
  logActivity("Wallet disconnected from Pryva.");
  if (wasPrivy && privyLogout) {
    try { await privyLogout(); } catch (e) { console.warn("Privy logout", e); }
  }
}

function lockHandleUI(name) {
  walletHasHandle = true;
  const input = $("input-handle"), btn = $("btn-register");
  if (name) input.value = name.replace(/^@/, "");
  input.disabled = true;
  btn.disabled = true;
  btn.textContent = name ? `Handle claimed ${name.startsWith("@") ? name : "@" + name}` : "Handle claimed ✓";
  $("handle-status").textContent = "This wallet already has a handle. People can pay you by it.";
}

// The contract stores only the handle hash; the string lives in the
// HandleRegistered event. A wallet that claimed in another browser
// has no localStorage name, so read it back from logs (owner topic
// filter, newest ranges first, usually 1-2 queries).
async function fetchHandleName(addr) {
  const logsProvider = new ethers.JsonRpcProvider(CONFIG.logsRpcUrl || CONFIG.rpcUrl);
  const iface = new ethers.Interface(PRYVA_ABI);
  const topic = iface.getEvent("HandleRegistered").topicHash;
  const ownerTopic = ethers.zeroPadValue(addr, 32);
  const latest = await logsProvider.getBlockNumber();
  const ranges = [];
  for (let to = latest; to > latest - 400000; to -= 10000) ranges.push(to);
  // Parallel batches: sequential ranges timed out before reaching
  // handles claimed ~180k blocks ago.
  for (let i = 0; i < ranges.length; i += 5) {
    const results = await Promise.all(ranges.slice(i, i + 5).map((to) =>
      logsProvider.getLogs({
        address: CONFIG.pryvaPay, fromBlock: Math.max(0, to - 9999), toBlock: to,
        topics: [topic, null, ownerTopic],
      }).catch(() => [])));
    for (const logs of results) {
      if (logs.length) {
        const name = iface.parseLog(logs[0])?.args?.handle;
        if (name) return `@${name}`;
      }
    }
  }
  return null;
}

async function refreshWallet() {
  if (!account) return;
  try {
    const [tbnb, handleHash, isOp, confBalance, usdcBalance] = await Promise.all([
      readProvider.getBalance(account),
      pryvaRead.ownerHandle(account),
      cusdcRead.isOperator(account, CONFIG.pryvaPay),
      cusdcRead.confidentialBalanceOf(account).catch(() => ethers.ZeroHash),
      usdcRead.balanceOf(account).catch(() => 0n),
    ]);
    $("wallet-tbnb").textContent = `${Number(ethers.formatEther(tbnb)).toFixed(4)} tBNB`;
    const hasHandle = handleHash !== ethers.ZeroHash;
    let knownHandle = localStorage.getItem(`pryva-handle:${account}`)
      || localStorage.getItem(`pryva-handle:${account.toLowerCase()}`);
    if (hasHandle && !knownHandle) {
      knownHandle = await Promise.race([
        fetchHandleName(account).catch(() => null),
        new Promise((r) => setTimeout(() => r(null), 8000)),
      ]);
      if (knownHandle) {
        try {
          localStorage.setItem(`pryva-handle:${account}`, knownHandle);
          localStorage.setItem(`pryva-handle:${account.toLowerCase()}`, knownHandle);
        } catch { /* ignore */ }
      }
    }
    $("wallet-handle").textContent = hasHandle ? (knownHandle || "claimed ✓") : "none yet";
    if (hasHandle) lockHandleUI(knownHandle);
    syncShellSummary();
    operatorCache = { ok: isOp, at: Date.now(), account };
    const hasFunds = confBalance !== ethers.ZeroHash || usdcBalance > 0n;
    setStep("handle", hasHandle);
    setStep("fund", hasFunds);
    setStep("operator", isOp);
    lastSetupComplete = hasHandle && hasFunds && isOp;
    $("operator-status").textContent = isOp
      ? "Pryva is approved to pull your cUSDC when you pay."
      : "Approval lets Pryva move your confidential funds when you pay. It never reveals amounts.";
    if (Number(ethers.formatEther(tbnb)) < 0.001) {
      logActivity("Low tBNB, claim free test gas from the Faucet.", true);
    }
    return { complete: lastSetupComplete, hasHandle, hasFunds, isOp, lowGas: Number(ethers.formatEther(tbnb)) < 0.001 };
  } catch (e) {
    console.warn("refreshWallet", e);
    return { complete: false };
  }
}

let setupCompleteTrackedFor = null;
function maybeAdvanceFromSetup() {
  if (lastSetupComplete && setupCompleteTrackedFor !== account) {
    setupCompleteTrackedFor = account;
    track("setup_complete");
  }
  if (lastSetupComplete && currentTab === "setup") {
    selectTab("pay");
    toast("Setup complete, you can pay privately now");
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
  const inputEl = typeof inputId === "string" ? $(inputId) : inputId;
  const h = normalizeHandle(inputEl.value);
  const status = typeof statusId === "string" ? $(statusId) : statusId;
  const isSetup = statusId === "handle-status";
  if (!h) { status.textContent = ""; return null; }
  if (!validHandle(h)) {
    status.textContent = "2–32 chars: letters, numbers, . _ -";
    status.className = "field-note warn";
    return null;
  }
  try {
    const cached = handleCache.get(h);
    const owner = cached && Date.now() - cached.at < 60000
      ? cached.owner
      : await pryvaRead.resolveHandle(h).then((o) => { handleCache.set(h, { owner: o, at: Date.now() }); return o; });
    if (owner === ethers.ZeroAddress) {
      status.textContent = isSetup ? `@${h} is available.` : `@${h} is unclaimed, payments to it escrow until claimed.`;
      status.className = "field-note";
    } else if (account && owner.toLowerCase() === account.toLowerCase()) {
      status.textContent = `@${h} is yours ✓`;
      status.className = "field-note ok";
    } else {
      if (isSetup) {
        status.textContent = `@${h} is taken. Choose another handle.`;
        status.className = "field-note warn";
      } else {
        status.textContent = `@${h} is claimed (${short(owner)}). Payments go straight to them.`;
        status.className = "field-note ok";
      }
    }
  } catch { status.textContent = ""; }
  return h;
}

async function registerHandle() {
  const h = await checkHandle("input-handle", "handle-status");
  if (!h) throw new Error("Enter a valid handle first.");
  const { pryva } = contracts();
  await sendTx(`Claim @${h}`, (ov) => pryva.registerHandle(h, ov), { kind: "handle", title: `Claimed @${h}`, to: `@${h}`, gas: GAS.register, optimistic: true });
  handleCache.set(h, { owner: account, at: Date.now() });
  localStorage.setItem(`pryva-handle:${account}`, `@${h}`);
  localStorage.setItem(`pryva-handle:${account.toLowerCase()}`, `@${h}`);
  track("handle_claimed");
  toast(`@${h} is yours`);
  await refreshWallet();
  maybeAdvanceFromSetup();
}

async function claimPending() {
  const { pryva } = contracts();
  await sendTx("Claim escrowed payments", (ov) => pryva.claimPending(ov), { kind: "claim", title: "Claimed escrowed payments", gas: GAS.claim, optimistic: true });
  toast("Escrowed payments claimed, reveal your balance");
}

async function fund(amountInputId = "input-fund-amount") {
  const amount = parseAmt($(amountInputId).value);
  if (amount <= 0n) throw new Error("Enter an amount above zero.");
  const { usdc, cusdc } = contracts();
  // Balance, nonce and fees in parallel from the fast read RPC, then
  // sign prompts back to back with explicit nonces. Receipts wait in
  // parallel at the end instead of blocking between every step.
  const [bal, startNonce] = await Promise.all([
    usdcRead.balanceOf(account).catch(() => 0n),
    readProvider.getTransactionCount(account, "pending"),
    refreshFeeData(),
  ]);
  const steps = [];
  if (bal < amount) steps.push({ label: "Minted test USDC", kind: "mint", amountText: `+${fmt(amount)} USDC`, gas: GAS.mint, call: (ov) => usdc.mint(account, amount, ov) });
  steps.push({ label: "Approved wrap", kind: "approve", gas: GAS.approve, call: (ov) => usdc.approve(CONFIG.cUsdc, amount, ov) });
  steps.push({ label: "Wrapped to cUSDC", kind: "wrap", amountText: `${fmt(amount)} cUSDC`, gas: GAS.wrap, call: (ov) => cusdc.wrap(account, amount, ov) });
  const sent = [];
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    setTxStatus(`${step.label}: confirm in your wallet (${i + 1} of ${steps.length})…`);
    const ov = await txOverrides(step.gas, startNonce + i);
    let tx;
    try {
      tx = await step.call(ov);
    } catch (e) {
      // Later nonces would gap if an earlier sign was rejected, stop here.
      upsertHistory({ id: `local-${Date.now()}-${i}`, ts: Date.now(), kind: step.kind, title: step.label, amountText: step.amountText || null, status: "failed" });
      throw e;
    }
    const entry = upsertHistory({ id: tx.hash, hash: tx.hash, ts: Date.now(), kind: step.kind, title: step.label, amountText: step.amountText || null, status: "pending" });
    sent.push({ step, tx, entry });
    if (step.kind === "wrap") setStep("fund", true); // optimistic, confirmed below
  }
  setTxStatus("Setup transactions sent, waiting for confirmation…");
  const receipts = await Promise.all(sent.map(({ tx }) => tx.wait(1)));
  receipts.forEach((receipt, i) => {
    upsertHistory({ ...sent[i].entry, status: receipt.status === 1 ? "confirmed" : "failed" });
    if (receipt.status !== 1) throw new Error(`${sent[i].step.label} reverted onchain.`);
  });
  toast("Confidential balance funded");
  balanceCache = { value: null, account: null, at: 0 };
  hideBalance();
  await refreshWallet();
  maybeAdvanceFromSetup();
  setTxStatus("Confidential balance funded ✓");
  if (onboardingOpen) markOnboardFundDone();
}

async function approveOperator() {
  const { cusdc } = contracts();
  const until = Math.floor(Date.now() / 1000) + 7 * 24 * 3600;
  await sendTx("Approve Pryva (7 days)", (ov) => cusdc.setOperator(CONFIG.pryvaPay, until, ov), { kind: "approve", title: "Approved Pryva", gas: GAS.operator, optimistic: true });
  operatorCache = { ok: true, at: Date.now(), account };
  toast("Pryva approved");
  await refreshWallet();
  maybeAdvanceFromSetup();
}

async function requireOperator() {
  if (operatorCache.account === account && operatorCache.ok !== null
      && Date.now() - operatorCache.at < 120000) {
    if (!operatorCache.ok) throw new Error("Approve Pryva first in the Setup tab so it can pull your cUSDC.");
    return;
  }
  const ok = await cusdcRead.isOperator(account, CONFIG.pryvaPay);
  operatorCache = { ok, at: Date.now(), account };
  if (!ok) throw new Error("Approve Pryva first in the Setup tab so it can pull your cUSDC.");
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
  const pendingId = `local-${Date.now()}-pay`;
  upsertHistory({ id: pendingId, ts: Date.now(), kind: "pay", title: `Paid @${handle}`,
    amountText: `-${fmt(amount)} cUSDC`, to: `@${handle}`, status: "pending", subtitle: "Encrypting…" });
  logActivity(`Encrypting ${fmt(amount)} cUSDC for @${handle} in your browser…`);
  let enc;
  try {
    [enc] = await Promise.all([
      encryptAmounts(readProvider, [amount], account),
      requireOperator(),
      refreshFeeData(),
    ]);
  } catch (e) {
    upsertHistory({ id: pendingId, ts: Date.now(), kind: "pay", title: `Paid @${handle}`, status: "failed", subtitle: null });
    throw e;
  }
  const { pryva } = contracts();
  setTxStatus("Encrypted. Confirm in your wallet…");
  const receipt = await sendTx(
    `Pay @${handle} (sealed)`,
    (ov) => pryva.payHandle(handle, enc.encryptedValues[0], enc.inputProof, memoHash($("input-pay-note").value), ov),
    { id: pendingId, kind: "pay", title: `Paid @${handle}`, amountText: `-${fmt(amount)} cUSDC`, to: `@${handle}`, gas: GAS.pay },
  );
  const { ids } = parsePaymentIds(receipt);
  const paymentId = ids[0];
  if (paymentId !== undefined) {
    const row = historyEntries.find((e) => e.hash === receipt.hash);
    if (row) upsertHistory({ ...row, paymentId });
  }
  setStep("pay", true);
  const box = $("pay-result");
  box.hidden = false;
  box.innerHTML = `<strong>Sealed and sent to @${handle}.</strong><br>
    Payment ID <strong>${paymentId}</strong> · <a href="${txUrl(receipt.hash)}" target="_blank" rel="noreferrer">view tx</a><br>
    <span class="fine">What the chain sees: ciphertext. What @${handle} sees: the amount, after they reveal it.</span>`;
  $("input-payment-id").value = paymentId;
  $("input-disclosure-payment-id").value = paymentId;
  $("input-refund-id").value = paymentId;
  track("payment_sent");
  invalidateBalance();
  toast(`Paid @${handle} privately`);
}

/* payroll rows */
function payrollRow(handle = "", amount = "") {
  const row = document.createElement("div");
  row.className = "payroll-row";
  row.innerHTML = `
    <label>Handle<div class="handle-input"><span>@</span><input class="pr-handle" type="text" placeholder="designer" value="${escapeHtml(handle)}" autocomplete="off"></div></label>
    <label>Salary (cUSDC)<input class="pr-amount" type="number" min="0" step="any" placeholder="300" value="${escapeHtml(amount)}"></label>
    <button type="button" class="row-remove" aria-label="Remove person">×</button>
    <p class="field-note pr-status" aria-live="polite"></p>`;
  row.querySelector(".row-remove").addEventListener("click", () => { row.remove(); updatePayrollCount(); });
  let rowDebounce;
  const handleInput = row.querySelector(".pr-handle");
  const statusEl = row.querySelector(".pr-status");
  handleInput.addEventListener("input", () => {
    clearTimeout(rowDebounce);
    rowDebounce = setTimeout(() => checkHandle(handleInput, statusEl), 450);
  });
  if (handle) checkHandle(handleInput, statusEl);
  validateAmountInput(row.querySelector(".pr-amount"));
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
  const pendingId = `local-${Date.now()}-payroll`;
  const total = amounts.reduce((a, b) => a + b, 0n);
  upsertHistory({ id: pendingId, ts: Date.now(), kind: "payroll",
    title: `Payroll · ${handles.length} ${handles.length === 1 ? "person" : "people"}`,
    amountText: `-${fmt(total)} cUSDC`, to: handles.map((h) => `@${h}`).join(", "),
    status: "pending", subtitle: "Encrypting…" });
  logActivity(`Encrypting ${handles.length} salaries in your browser…`);
  let enc;
  try {
    [enc] = await Promise.all([
      encryptAmounts(readProvider, amounts, account),
      requireOperator(),
      refreshFeeData(),
    ]);
  } catch (e) {
    upsertHistory({ id: pendingId, ts: Date.now(), kind: "payroll", title: "Payroll", status: "failed", subtitle: null });
    throw e;
  }
  const { pryva } = contracts();
  setTxStatus("Encrypted. Confirm in your wallet…");
  const receipt = await sendTx(
    `Payroll for ${handles.length} people (sealed)`,
    (ov) => pryva.runPayroll(handles, enc.encryptedValues, enc.inputProof, memoHash("pryva payroll"), ov),
    { id: pendingId, kind: "payroll", title: `Payroll · ${handles.length} ${handles.length === 1 ? "person" : "people"}`,
      amountText: `-${fmt(total)} cUSDC`, to: handles.map((h) => `@${h}`).join(", "), gas: GAS.payroll(handles.length) },
  );
  const { ids, runId } = parsePaymentIds(receipt);
  const box = $("payroll-result");
  box.hidden = false;
  box.innerHTML = `<strong>Payroll run ${runId} sealed.</strong><br>
    ${handles.map((h, i) => `@${h} · payment ${ids[i]}`).join("<br>")}<br>
    <a href="${txUrl(receipt.hash)}" target="_blank" rel="noreferrer">view tx</a>
    <span class="fine">Each person can reveal only their own salary. You can reveal the run total.</span>`;
  if (runId) { $("input-run-id").value = runId; $("input-audit-run-id").value = runId; }
  track("payroll_sent");
  invalidateBalance();
  toast("Payroll sent, salaries sealed");
}

/* reveals + proof */
let balanceCache = { value: null, account: null, at: 0 };
let balanceShown = false;
function hideBalance() {
  balanceShown = false;
  $("wallet-balance").textContent = "••••";
  $("wallet-balance").classList.add("blurred-soft");
  $("btn-reveal-balance").textContent = "Reveal balance";
  const refresh = $("btn-refresh-balance");
  if (refresh) refresh.hidden = true;
  setTxStatus("Balance hidden.");
}
function invalidateBalance() {
  balanceCache = { value: null, account: null, at: 0 };
  refreshWallet().catch(() => {});
  // If the balance is on screen, re-decrypt it so it never sits stale
  // after a payment or payroll. Hidden balances just lose the cache.
  if (balanceShown) revealBalance({ force: true }).catch(() => {});
}

async function revealBalance({ force = false } = {}) {
  if (balanceShown && !force) { hideBalance(); return; }
  if (!force && balanceCache.account === account && balanceCache.value !== null
      && Date.now() - balanceCache.at < 120000) {
    // Instant re-reveal from cache, no relayer roundtrip.
  } else {
    const handle = await cusdcRead.confidentialBalanceOf(account);
    const value = await decryptHandle(readProvider, signer, CONFIG.cUsdc, handle);
    balanceCache = { value, account, at: Date.now() };
  }
  balanceShown = true;
  $("wallet-balance").textContent = `${fmt(balanceCache.value)} ${CONFIG.tokenSymbol}`;
  $("wallet-balance").classList.remove("blurred-soft");
  $("btn-reveal-balance").textContent = "Hide balance";
  const refresh = $("btn-refresh-balance");
  if (refresh) refresh.hidden = false;
  logActivity("Balance revealed to you only. Tap Hide balance to blur it again.");
}

const payslipCache = new Map();
let payslipShownId = null;
function hidePayslip() {
  payslipShownId = null;
  const box = $("payslip-result");
  box.innerHTML = "";
  box.hidden = true;
  $("btn-reveal-payslip").textContent = "Reveal amount";
  setTxStatus("Payslip hidden.");
}
async function revealPayslip() {
  const id = $("input-payment-id").value;
  if (id === "") throw new Error("Enter a payment ID.");
  if (payslipShownId === String(id)) { hidePayslip(); return; }
  let value = payslipCache.get(`${account}:${id}`);
  if (value === undefined) {
    const handle = await pryvaRead.paymentAmount(BigInt(id));
    value = await decryptHandle(readProvider, signer, CONFIG.pryvaPay, handle);
    payslipCache.set(`${account}:${id}`, value);
  }
  payslipShownId = String(id);
  const box = $("payslip-result");
  box.hidden = false;
  box.innerHTML = `Payment ${id} amount<br><span class="big-amount">${fmt(value)} ${CONFIG.tokenSymbol}</span><br><span class="fine">Tap Hide amount to clear it from the screen.</span>`;
  $("btn-reveal-payslip").textContent = "Hide amount";
  track("payslip_revealed");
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
  await sendTx(`Grant income proof to ${short(auditor)}`, (ov) => pryva.grantIncomeProof(auditor, ov), { kind: "proof", title: "Shared income proof", to: auditor, gas: GAS.incomeProof, optimistic: true });
  const box = $("proof-result");
  box.hidden = false;
  box.innerHTML = `<strong>Income proof granted</strong> to ${short(auditor)}. They can decrypt this snapshot of your total received through Pryva, nothing else, and not future earnings.`;
  track("proof_created");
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
  const receipt = await sendTx(`Share payment ${id} with ${short(auditor)}`, (ov) => pryva.grantPaymentDisclosure(BigInt(id), auditor, ov), { kind: "proof", title: `Shared payslip ${id}`, to: auditor, paymentId: Number(id), gas: GAS.disclosure, optimistic: true });
  const box = $("auditor-result");
  box.hidden = false;
  box.innerHTML = `<strong>Payslip shared.</strong> ${short(auditor)} can reveal payment ${id} only. No other payment or balance is exposed. <a href="${txUrl(receipt.hash)}" target="_blank" rel="noreferrer">View tx</a>`;
  toast("Payslip shared with auditor");
}

async function shareRunTotal() {
  const auditor = auditorAddress("input-run-auditor");
  const id = $("input-audit-run-id").value;
  if (id === "") throw new Error("Enter a payroll run ID.");
  const { pryva } = contracts();
  const receipt = await sendTx(`Share run ${id} total with ${short(auditor)}`, (ov) => pryva.grantRunAudit(BigInt(id), auditor, ov), { kind: "proof", title: `Shared run ${id} total`, to: auditor, gas: GAS.runAudit, optimistic: true });
  const box = $("run-auditor-result");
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
    "Create threshold proof",
    (ov) => pryva.proveIncomeAtLeast(threshold, auditor, ov),
    { kind: "proof", title: "Threshold proof created", to: auditor, gas: GAS.threshold, optimistic: true, confirmedText: "Threshold proof created. Reveal it to see the result." },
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
    ${short(auditor)} can reveal only whether you received at least ${fmt(threshold)} ${CONFIG.tokenSymbol}. Your exact total stays hidden.
    <a href="${txUrl(receipt.hash)}" target="_blank" rel="noreferrer">View tx</a>`;
  track("proof_created");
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
  box.innerHTML = `Threshold proof ${id}: did they receive at least ${fmt(meta.threshold)} ${CONFIG.tokenSymbol}?<br>
    <span class="big-amount">${result ? "True" : "False"}</span><br>
    <span class="fine">${result ? "Earnings meet the threshold." : "Earnings are below the threshold."} Earner ${short(meta.earner)}. Exact earnings were not revealed.</span>`;
}

async function refundEscrow() {
  const id = $("input-refund-id").value;
  if (id === "") throw new Error("Enter an escrow payment ID.");
  const { pryva } = contracts();
  const receipt = await sendTx(`Refund escrow payment ${id}`, (ov) => pryva.refundEscrow(BigInt(id), ov), { kind: "refund", title: `Refunded escrow ${id}`, paymentId: Number(id), gas: GAS.refund, optimistic: true });
  toast("Escrow refunded to your confidential balance");
  logActivity(`Escrow payment ${id} refunded ✓`);
}

/* ---------------- faucet ---------------- */

async function refreshFaucetStatus() {
  try {
    const info = await (await fetch("/api/faucet")).json();
    if (info.enabled && !$("faucet-bar").classList.contains("claimed")
        && !$("onboard-step-gas").classList.contains("done")) {
      $("faucet-status").textContent =
        `0.005 tBNB daily. ${info.availableClaims} left.`;
    }
  } catch { /* local dev without server, keep default copy */ }
}

function updateFaucetValidation() {
  const input = $("input-faucet-address"), btn = $("btn-faucet"), note = $("faucet-validation");
  if (!input || !btn) return;
  if ($("faucet-bar")?.classList.contains("claimed")) { btn.disabled = true; if (note) note.hidden = true; return; }
  const value = input.value.trim() || account || "";
  const valid = ethers.isAddress(value);
  btn.disabled = !valid || busy;
  if (note) {
    note.hidden = valid;
    // Clear stale error text and the description link when valid, so
    // assistive tech never reads an invalid message for a good address.
    note.textContent = valid ? "" : (!value
      ? "Paste a wallet address to claim."
      : "That address does not look valid. Paste a full 0x wallet address.");
  }
  input.setAttribute("aria-invalid", String(Boolean(value) && !valid));
  if (valid) input.removeAttribute("aria-describedby");
  else input.setAttribute("aria-describedby", "faucet-validation");
  input.classList.toggle("invalid", Boolean(value) && !valid);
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
  const safeExplorer = /^https:\/\/testnet\.bscscan\.com\/tx\/0x[0-9a-fA-F]{64}$/.test(data.explorerUrl || "") ? data.explorerUrl : null;
  $("faucet-status").innerHTML =
    `Sent 0.005 tBNB to ${short(data.address)}.${safeExplorer ? ` <a href="${safeExplorer}" target="_blank" rel="noreferrer">View tx</a>` : ""}`;
  $("faucet-bar").classList.add("claimed");
  $("btn-faucet-open")?.classList.add("claimed");
  try { sessionStorage.setItem(`pryva-autofaucet:${data.address.toLowerCase()}`, "1"); } catch {}
  if (onboardingOpen) markOnboardGasDone();
  const faucetHash = (data.explorerUrl || "").match(/0x[0-9a-fA-F]{64}/)?.[0] || null;
  addHistoryFor(data.address, {
    id: faucetHash || `faucet-${Date.now()}`, hash: faucetHash, ts: Date.now(),
    kind: "receive", title: "Received test gas", amountText: "+0.005 tBNB",
    from: "Pryva faucet", status: "confirmed",
  });
  track("faucet_claimed");
  logActivity(`Faucet sent 0.005 tBNB to ${short(data.address)}`);
  toast(auto ? "Gas sponsored, 0.005 tBNB sent" : "0.005 tBNB sent");
  refreshFaucetStatus();
  if (account) refreshWallet();
}


/* ---------------- app tabs ---------------- */

const APP_TABS = ["setup", "pay", "payroll", "history", "proof"];
let currentTab = "setup";
let userPickedTab = false;
let lastSetupComplete = false;

function tabFromHash() {
  const legacy = location.hash.match(/[?&]tab=([a-z]+)/)?.[1];
  if (legacy && APP_TABS.includes(legacy)) return legacy;
  const m = location.hash.match(/^#\/(setup|pay|payroll|history|proof)(?:[?/]|$)/);
  return m ? m[1] : null;
}
function isAppHash() { return Boolean(tabFromHash()); }

function selectTab(name, { focus = false, updateHash = true, user = false } = {}) {
  name = String(name || "").trim().toLowerCase();
  if (!APP_TABS.includes(name)) name = "setup";
  if (user) { userPickedTab = true; window.scrollTo({ top: 0, left: 0, behavior: "instant" }); }
  currentTab = name;
  trackPageview(`/${name}`);
  if (name === "history" && account) { backfillDone.delete(account.toLowerCase()); backfillHistory(account); }
  if ((name === "pay" || name === "payroll") && account) {
    // Prefetch what the sign path needs before the tap.
    prewarmFhe(readProvider);
    refreshFeeData();
    if (operatorCache.account !== account || Date.now() - operatorCache.at > 30000) {
      cusdcRead.isOperator(account, CONFIG.pryvaPay)
        .then((ok) => { operatorCache = { ok, at: Date.now(), account }; })
        .catch(() => {});
    }
  }
  for (const tab of APP_TABS) {
    const btn = $(`tab-btn-${tab}`);
    const panel = $(`panel-${tab}`);
    const active = tab === name;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-selected", String(active));
    btn.tabIndex = active ? 0 : -1;
    panel.hidden = !active;
    if (active && focus) btn.focus();
  }
  if (updateHash) {
    const next = `#/${name}`;
    if (location.hash !== next) {
      if (user) history.pushState(null, "", next);
      else history.replaceState(null, "", next);
    }
  }
}

function initTabs() {
  const buttons = APP_TABS.map((t) => $(`tab-btn-${t}`));
  buttons.forEach((btn, i) => {
    btn.addEventListener("click", () => selectTab(btn.dataset.appTab, { user: true }));
    btn.addEventListener("keydown", (e) => {
      let next = null;
      if (e.key === "ArrowRight") next = buttons[(i + 1) % buttons.length];
      else if (e.key === "ArrowLeft") next = buttons[(i - 1 + buttons.length) % buttons.length];
      else if (e.key === "Home") next = buttons[0];
      else if (e.key === "End") next = buttons[buttons.length - 1];
      if (next) { e.preventDefault(); selectTab(next.dataset.appTab, { focus: true, user: true }); }
    });
  });
  const onHash = () => {
    if (!isAppHash()) return;
    const explicit = tabFromHash();
    if (explicit) { userPickedTab = true; selectTab(explicit, { updateHash: false }); }
  };
  window.addEventListener("hashchange", onHash);
  window.addEventListener("popstate", onHash);
  selectTab(tabFromHash() || "setup", { updateHash: false });
}


/* ---------------- Markets-style shell ---------------- */
function syncShellSummary() {
  const balance = $("wallet-balance")?.textContent?.trim() || "••••";
  const handle = $("wallet-handle")?.textContent?.trim();
  const gas = $("wallet-tbnb")?.textContent?.trim();
  if ($("readiness-balance")) $("readiness-balance").textContent = balance;
  if ($("readiness-handle")) $("readiness-handle").textContent = handle && handle !== "-" ? handle : (account ? short(account) : "Sign in to load your handle");
  if ($("readiness-gas")) $("readiness-gas").textContent = gas && gas !== "-" ? `${gas.replace(/\s*tBNB$/i, "")} tBNB` : "Sponsored";
  // Setup is connect + handle + funds + approval. Paying privately is
  // the outcome, not a setup requirement, so it never holds the badge.
  if (historyEntries.some((e) => ["pay", "payroll"].includes(e.kind) && e.status === "confirmed")) {
    document.querySelector('#steps [data-step="pay"]')?.classList.add("done");
  }
  const required = ["connect", "handle", "fund", "operator"];
  const done = required.filter((name) =>
    document.querySelector(`#steps [data-step="${name}"]`)?.classList.contains("done")).length;
  const complete = done >= required.length;
  if ($("readiness-setup")) $("readiness-setup").textContent = complete ? "Complete" : `${done} of ${required.length} done`;
  if ($("workspace-setup")) $("workspace-setup").textContent = complete ? "Workspace ready" : "Finish your workspace";
  const setupBadge = $("badge-setup");
  if (setupBadge) { setupBadge.textContent = String(Math.max(0, required.length - done)); setupBadge.hidden = complete; }
  const intro = $("setup-intro");
  if (intro) {
    intro.innerHTML = complete
      ? "<strong>Setup complete.</strong> Your handle, test cUSDC and approval are ready. Pay anyone by handle."
      : "<strong>Setup first.</strong> Connect, claim your handle, get test cUSDC and approve Pryva. Then pay anyone by handle.";
  }
  const historyBadge = $("badge-history");
  if (historyBadge) { historyBadge.textContent = String(historyEntries.length); historyBadge.hidden = !historyEntries.length; }
}

const KNOWN_CLAIMED_HANDLES = ["matt", "mattdreams", "pryva"];
let searchLookup = null; // {handle, owner} from onchain resolve
function commandItems(query = "") {
  const actions = [
    ["Pay", "Send to a handle, amount sealed", "↗"],
    ["Payroll", "Run one sealed team payroll", "▦"],
    ["Proof", "Create a threshold income proof", "◆"],
    ["Setup", "Handle, test money and approval", "✓"],
    ["History", "Payslips and escrow claims", "◷"],
  ].map(([title, sub, icon]) => ({ group: "Actions", title, sub, icon, tab: title.toLowerCase() }));
  const handles = new Map(KNOWN_CLAIMED_HANDLES.map((h) => [h, `@${h}`]));
  const own = $("wallet-handle")?.textContent?.trim();
  if (own?.startsWith("@")) handles.set(own.toLowerCase(), own);
  document.querySelectorAll(".pr-handle").forEach((input) => {
    const value = input.value.trim().replace(/^@/, "");
    if (value) handles.set(value.toLowerCase(), `@${value}`);
  });
  for (const entry of historyEntries) {
    for (const value of [entry.to, entry.from, entry.handle]) {
      if (typeof value === "string" && value.startsWith("@")) handles.set(value.toLowerCase(), value);
    }
  }
  const handleItems = [...handles.values()].slice(0, 12).map((handle) => ({
    group: "Handles", title: handle,
    sub: KNOWN_CLAIMED_HANDLES.includes(handle.slice(1).toLowerCase())
      ? "Claimed handle · Pay privately" : "Pay this handle privately",
    icon: "@", tab: "pay", handle: handle.slice(1),
  }));
  if (searchLookup && normalizeHandle(query) === searchLookup.handle && !handles.has(searchLookup.handle)) {
    handleItems.push({
      group: "Handles", title: `@${searchLookup.handle}`,
      sub: searchLookup.owner && searchLookup.owner !== ethers.ZeroAddress
        ? "Claimed handle · Pay privately" : "Unclaimed · Payment escrows until claimed",
      icon: "@", tab: "pay", handle: searchLookup.handle,
    });
  }
  const historyItems = historyEntries.slice(0, 8).map((entry) => ({
    group: "History", title: entry.title || "Pryva payment", sub: entry.status || "Sealed amount", icon: "◷", tab: "history",
  }));
  return [...actions, ...handleItems, ...historyItems];
}

function initShell() {
  document.querySelectorAll("[data-jump-tab]").forEach((button) => {
    button.addEventListener("click", () => selectTab(button.dataset.jumpTab, { user: true }));
  });
  $("btn-new-payroll")?.addEventListener("click", () => {
    const rowsBox = $("payroll-rows");
    const current = [...rowsBox.querySelectorAll(".payroll-row")].map((r) => [
      r.querySelector(".pr-handle").value.trim(), r.querySelector(".pr-amount").value.trim(),
    ]);
    const defaults = [["pryva-designer", "300"], ["pryva-editor", "200"], ["pryva-dev", "450"]];
    const edited = JSON.stringify(current) !== JSON.stringify(defaults)
      && current.some(([h, a]) => h || a);
    if (edited && !window.confirm("Start a fresh payroll? Your current rows will be cleared.")) {
      selectTab("payroll", { user: true });
      return;
    }
    rowsBox.innerHTML = "";
    rowsBox.append(payrollRow(), payrollRow(), payrollRow());
    updatePayrollCount();
    const result = $("payroll-result"); if (result) { result.hidden = true; result.innerHTML = ""; }
    selectTab("payroll", { user: true });
    rowsBox.querySelector(".pr-handle")?.focus();
  });

  const backdrop = $("command-backdrop");
  const input = $("command-input");
  const results = $("command-results");
  let visible = [];
  let activeIndex = 0;

  const close = () => { backdrop.hidden = true; };
  const choose = (item) => {
    if (!item) return;
    close();
    selectTab(String(item.tab || "").toLowerCase(), { user: true });
    if (item.handle) {
      $("input-pay-handle").value = item.handle;
      $("input-pay-handle").dispatchEvent(new Event("input", { bubbles: true }));
      setTimeout(() => $("input-pay-amount")?.focus(), 50);
    }
  };
  const render = () => {
    const query = input.value.trim().toLowerCase();
    const qHandle = normalizeHandle(query);
    if (!qHandle || searchLookup?.handle !== qHandle) searchLookup = null;
    visible = commandItems(query).filter((item) => !query || `${item.group} ${item.title} ${item.sub}`.toLowerCase().includes(query));
    activeIndex = Math.min(activeIndex, Math.max(0, visible.length - 1));
    let lastGroup = "";
    if (qHandle && validHandle(qHandle) && !KNOWN_CLAIMED_HANDLES.includes(qHandle)
        && searchLookup?.handle !== qHandle && !visible.some((i) => i.handle === qHandle)) {
      searchLookup = { handle: qHandle, owner: null, pending: true };
      pryvaRead.resolveHandle(qHandle)
        .then((owner) => {
          handleCache.set(qHandle, { owner, at: Date.now() });
          if (normalizeHandle(input.value.trim().toLowerCase()) !== qHandle) return;
          searchLookup = { handle: qHandle, owner };
          if (!backdrop.hidden) render();
        })
        .catch(() => {
          if (normalizeHandle(input.value.trim().toLowerCase()) === qHandle) {
            searchLookup = { handle: qHandle, owner: null };
          }
        });
    }
    results.innerHTML = visible.length ? visible.map((item, index) => {
      const group = item.group !== lastGroup ? `<div class="command-group">${item.group}</div>` : "";
      lastGroup = item.group;
      return `${group}<button type="button" class="command-item${index === activeIndex ? " active" : ""}" role="option" aria-selected="${index === activeIndex}" data-command-index="${index}"><span>${item.icon}</span><div><strong>${escapeHtml(item.title)}</strong><small>${escapeHtml(item.sub)}</small></div><span>↵</span></button>`;
    }).join("") : `<p class="command-hint">Checking that handle onchain…</p>`;
    results.querySelectorAll("[data-command-index]").forEach((button) => {
      button.addEventListener("click", () => choose(visible[Number(button.dataset.commandIndex)]));
    });
  };
  const open = () => {
    backdrop.hidden = false;
    input.value = "";
    searchLookup = null;
    activeIndex = 0;
    render();
    setTimeout(() => input.focus(), 30);
  };
  $("btn-command")?.addEventListener("click", open);
  backdrop?.addEventListener("click", (event) => { if (event.target === backdrop) close(); });
  input?.addEventListener("input", () => { activeIndex = 0; render(); });
  document.addEventListener("keydown", (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k" && isAppHash()) {
      event.preventDefault();
      backdrop.hidden ? open() : close();
      return;
    }
    if (backdrop.hidden) return;
    if (event.key === "Escape") close();
    else if (event.key === "ArrowDown") { event.preventDefault(); activeIndex = Math.min(visible.length - 1, activeIndex + 1); render(); }
    else if (event.key === "ArrowUp") { event.preventDefault(); activeIndex = Math.max(0, activeIndex - 1); render(); }
    else if (event.key === "Enter") { event.preventDefault(); choose(visible[activeIndex]); }
  });

  let shellQueued = false;
  const observer = new MutationObserver(() => {
    if (shellQueued) return;
    shellQueued = true;
    requestAnimationFrame(() => { shellQueued = false; syncShellSummary(); });
  });
  ["wallet-balance", "wallet-handle", "wallet-tbnb", "steps", "history-list"].forEach((id) => {
    const el = $(id);
    if (el) observer.observe(el, { childList: true, subtree: true, characterData: true });
  });
  syncShellSummary();
}

/* ---------------- init ---------------- */

function placeFaucet() {
  // Single Faucet button: pinned at the bottom of the side rail above
  // Docs/Home on desktop (rail-bottom is margin-top:auto, far below the
  // Proof nav item), in-flow above the panels on mobile.
  const btn = $("btn-faucet-open");
  const mobileSlot = $("mobile-faucet-slot");
  const railBottom = document.querySelector(".rail-bottom");
  if (!btn || !mobileSlot || !railBottom) return;
  if (window.matchMedia("(max-width: 760px)").matches) {
    if (btn.parentElement !== mobileSlot) mobileSlot.append(btn);
  } else if (btn.parentElement !== railBottom) {
    railBottom.prepend(btn);
  }
}

let faucetReturnFocus = null;
let onboardingOpen = false;
function markOnboardGasDone() {
  $("onboard-step-gas").classList.add("done");
  $("btn-onboard-fund").disabled = false;
  updateOnboardContinue();
}
function markOnboardFundDone() {
  $("onboard-step-fund").classList.add("done");
  $("onboard-fund-status").textContent = "cUSDC ready. Your balance is sealed.";
  $("btn-onboard-fund").disabled = true;
  updateOnboardContinue();
}
function updateOnboardContinue() {
  const gasDone = $("onboard-step-gas").classList.contains("done");
  const fundDone = $("onboard-step-fund").classList.contains("done");
  const btn = $("btn-onboard-continue");
  // Handle claim needs gas, so skipping the faucet dead-ends a fresh
  // wallet. Continue unlocks only once gas is in the wallet.
  btn.disabled = !gasDone;
  btn.textContent = !gasDone
    ? "Claim gas first, then your name"
    : fundDone ? "Continue, claim my name" : "Skip cUSDC for now, claim my name";
}
function openFaucet({ onboarding = false, lowGas = true, hasFunds = false } = {}) {
  onboardingOpen = onboarding;
  faucetReturnFocus = document.activeElement;
  $("faucet-backdrop").hidden = false;
  $("faucet-title").innerHTML = onboarding
    ? '<span aria-hidden="true">◍</span> Welcome to Pryva'
    : '<span aria-hidden="true">◍</span> Faucet';
  $("faucet-subtitle").hidden = !(onboarding || !account);
  $("faucet-subtitle").textContent = onboarding
    ? "Two quick steps, then claim your name."
    : "Two quick steps: claim gas, then get test cUSDC after sign in.";
  $("onboard-step-fund").hidden = false;
  $("btn-onboard-continue").hidden = !onboarding;
  if (!account) {
    $("btn-onboard-fund").disabled = true;
    $("onboard-fund-status").textContent = "Sign in first, then mint and wrap test cUSDC here.";
  } else if (!onboarding) {
    $("btn-onboard-fund").disabled = false;
    $("onboard-fund-status").textContent = "Mint test USDC and wrap it into confidential cUSDC.";
  }
  if (onboarding) {
    $("onboard-step-gas").classList.toggle("done", !lowGas);
    if (!lowGas) $("faucet-status").textContent = "Gas ready. You already hold tBNB.";
    $("btn-onboard-fund").disabled = lowGas && !$("faucet-bar").classList.contains("claimed");
    if (hasFunds) markOnboardFundDone(); updateOnboardContinue();
  }
  refreshFaucetStatus();
  const input = $("input-faucet-address");
  if (account && !input.value) input.value = account;
  updateFaucetValidation();
  const first = onboarding && !lowGas ? $("btn-onboard-fund") : input;
  (first.offsetParent && !first.disabled ? first : $("btn-faucet-close")).focus();
}
function closeFaucet() {
  const wasOnboarding = onboardingOpen;
  onboardingOpen = false;
  $("faucet-backdrop").hidden = true;
  if (wasOnboarding && account) {
    // Claim or skip: never auto-open again for this address.
    try { localStorage.setItem(`pryva-onboarding:${account.toLowerCase()}`, "done"); } catch {}
    selectTab("setup", { updateHash: false });
    $("input-handle")?.focus();
    return;
  }
  faucetReturnFocus?.focus?.();
}

export function initApp() {
  window.__pryvaAppReady = true;
  placeFaucet();
  window.matchMedia("(max-width: 760px)").addEventListener?.("change", placeFaucet);
  initTabs();
  initHistory();
  initShell();
  const rows = $("payroll-rows");
  rows.append(payrollRow("pryva-designer", "300"), payrollRow("pryva-editor", "200"), payrollRow("pryva-dev", "450"));
  updatePayrollCount();
  $("btn-add-row").addEventListener("click", () => { rows.append(payrollRow()); updatePayrollCount(); });

  watchPrivyModal();
  $("btn-connect").addEventListener("click", (e) => {
    if (account) { toggleWalletMenu(); return; }
    if (privyConfigured) { openPrivyLogin(); return; }
    run(e.currentTarget, "Connecting", connect);
  });
  maybeOpenSigninIntent();
  $("btn-metamask").addEventListener("click", (e) => run(e.currentTarget, "Connecting", connect));
  $("btn-network-manual")?.addEventListener("click", () => openManualNetwork());
  $("btn-network-close")?.addEventListener("click", closeManualNetwork);
  $("network-backdrop")?.addEventListener("click", (e) => { if (e.target === e.currentTarget) closeManualNetwork(); });
  if (privyConfigured) {
    $("demo-banner-text").innerHTML =
      "<strong>Sign up with email.</strong> Pryva creates your wallet and sponsors your test gas. " +
      "Everything below is test tokens, no real funds. Prefer your own wallet?";
    import("./privy.jsx")
      .then((m) => {
        clearChunkReloadGuard("privy");
        m.mountPrivy({
          connectWithProvider,
          register: ({ login, logout, authenticated, ready }) => { privyLogin = login; privyLogout = logout; privyAuthenticated = Boolean(authenticated); privyReady = Boolean(ready); refreshButtons(); maybeOpenSigninIntent(); },
          isConnectedTo: (addr) => Boolean(account && addr && account.toLowerCase() === addr.toLowerCase()),
          log: (msg, isError) => logActivity(msg, isError),
        });
      })
      .catch((e) => {
        // Stale cached index after a deploy: reload once for fresh chunks.
        if (reloadOnceForChunk(e, "privy")) return;
        console.error("Privy failed to load", e);
        logActivity("Email sign up failed to load. Refresh the page, or use a browser wallet below.", true);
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
  // Privy modal (including email code screen): Esc closes via its
  // own X. Listen on window in capture phase for both keydown and
  // keyup, since the code inputs autofocus and can swallow one of
  // them; dedupe so the pair acts once. Visibility is by rect:
  // fixed-position dialogs have no offsetParent.
  let lastEscCloseAt = 0;
  const onEscape = (e) => {
    if (e.key !== "Escape" && e.code !== "Escape") return;
    toggleWalletMenu(false);
    if (Date.now() - lastEscCloseAt < 400) return;
    if (closePrivyModal()) {
      lastEscCloseAt = Date.now();
      e.preventDefault(); e.stopPropagation();
    }
  };
  window.addEventListener("keydown", onEscape, true);
  window.addEventListener("keyup", onEscape, true);
  // Leaving the app (Home / landing) clears any app toast.
  const clearOnLeave = () => { if (!isAppHash()) clearToast(); };
  window.addEventListener("hashchange", clearOnLeave);
  window.addEventListener("popstate", clearOnLeave);
  $("input-faucet-address").addEventListener("input", updateFaucetValidation);
  updateFaucetValidation();
  validateAmountInput($("input-pay-amount"));
  validateAmountInput($("input-fund-amount"));
  validateAmountInput($("input-onboard-fund-amount"));
  validateAmountInput($("input-threshold"), { allowZero: true });
  $("btn-faucet").addEventListener("click", (e) => run(e.currentTarget, "Claiming tBNB", claimFaucet));
  $("btn-faucet-open").addEventListener("click", () => openFaucet());
  $("btn-faucet-close").addEventListener("click", closeFaucet);
  $("btn-onboard-continue").addEventListener("click", closeFaucet);
  $("btn-onboard-fund").addEventListener("click", (e) => run(e.currentTarget, "Minting + wrapping", () => fund("input-onboard-fund-amount")));
  $("faucet-backdrop").addEventListener("click", (e) => { if (e.target === e.currentTarget) closeFaucet(); });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !$("faucet-backdrop").hidden) closeFaucet();
  });
  refreshFaucetStatus();
  $("btn-register").addEventListener("click", (e) => run(e.currentTarget, "Claiming handle", registerHandle));
  $("btn-claim").addEventListener("click", (e) => run(e.currentTarget, "Claiming escrow", claimPending));
  $("btn-fund").addEventListener("click", (e) => run(e.currentTarget, "Minting + wrapping", fund));
  $("btn-operator").addEventListener("click", (e) => run(e.currentTarget, "Approving", approveOperator));
  $("btn-pay").addEventListener("click", (e) => run(e.currentTarget, "Encrypting + sending", pay));
  $("btn-payroll").addEventListener("click", (e) => run(e.currentTarget, "Encrypting payroll", runPayroll));
  $("btn-reveal-balance").addEventListener("click", (e) => {
    if (balanceShown) { hideBalance(); return; }
    run(e.currentTarget, "Decrypting", () => revealBalance())
      .then(() => { $("btn-reveal-balance").textContent = balanceShown ? "Hide balance" : "Reveal balance"; });
  });
  $("btn-refresh-balance")?.addEventListener("click", (e) =>
    run(e.currentTarget, "Refreshing", () => revealBalance({ force: true })));
  // Prewarm FHE while the user reads the page, not on their first tap.
  const idle = window.requestIdleCallback || ((fn) => setTimeout(fn, 600));
  idle(() => { prewarmFhe(readProvider); refreshFeeData(); });
  $("btn-reveal-payslip").addEventListener("click", (e) => {
    if (payslipShownId !== null && payslipShownId === String($("input-payment-id").value)) { hidePayslip(); return; }
    run(e.currentTarget, "Decrypting payslip", revealPayslip)
      .then(() => { $("btn-reveal-payslip").textContent = payslipShownId ? "Hide amount" : "Reveal amount"; });
  });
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
    logActivity("No wallet detected yet. Sign up with email, or install MetaMask or Rabby to use your own wallet.");
  }
  refreshButtons();
}

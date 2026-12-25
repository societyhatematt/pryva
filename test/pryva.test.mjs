import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { normalizeHandle, validHandle } from "../web/src/validation.js";
import { FaucetRateLimiter } from "../web/faucet-rate-limit.mjs";
import { PRYVA_ABI } from "../web/src/abi.js";
import { shouldOpenOnboarding } from "../web/src/onboarding.js";
import { addChainAttempts, isUserRejection, manualNetworkFields, privyLoginMethods } from "../web/src/wallet-chain.js";
import { dedupeHistoryEntries, mergeHistoryEntryLists, upsertHistoryEntry } from "../web/src/history.js";

const artifact = JSON.parse(readFileSync("artifacts/PryvaPay.json", "utf8"));
const abiNames = new Set(artifact.abi.map((x) => x.name).filter(Boolean));
const config = readFileSync("web/src/config.js", "utf8");
const contractSource = readFileSync("contracts/PryvaPay.sol", "utf8");

test("handle validation normalizes and rejects bad handles", () => {
  assert.equal(normalizeHandle("  @@MattDreams "), "mattdreams");
  assert.equal(validHandle("mattdreams"), true);
  assert.equal(validHandle("a"), false);
  assert.equal(validHandle("bad handle"), false);
  assert.equal(validHandle("-starts-bad"), false);
});

test("compiled ABI exposes v2 auditor, threshold and refund surface", () => {
  for (const name of [
    "grantPaymentDisclosure", "grantRunAudit", "proveIncomeAtLeast",
    "thresholdProofResult", "thresholdProofs", "refundEscrow",
    "ThresholdProofCreated", "EscrowRefunded", "ESCROW_REFUND_DELAY",
  ]) assert.equal(abiNames.has(name), true, name);
});

test("frontend ABI matches the v2 functions it calls", () => {
  const joined = PRYVA_ABI.join("\n");
  for (const name of ["grantPaymentDisclosure", "grantRunAudit", "proveIncomeAtLeast", "refundEscrow", "thresholdProofResult"]) {
    assert.match(joined, new RegExp(name));
  }
});

test("threshold proof uses encrypted comparison, not exact disclosure", () => {
  assert.match(contractSource, /FHE\.ge\(total, threshold\)/);
  assert.match(contractSource, /ebool result/);
});

test("claimPending grants receiver rights on escrowed payslips", () => {
  assert.match(contractSource, /FHE\.allow\(p\.amount, msg\.sender\)/);
  assert.match(contractSource, /p\.escrowClaimed = true/);
});

test("config points at BSC testnet and a PryvaPay address", () => {
  assert.match(config, /chainId: 97/);
  assert.match(config, /pryvaPay: "0x[0-9a-fA-F]{40}"/);
});

test("faucet rate limiter reserves atomically, caps IP and global", () => {
  const limiter = new FaucetRateLimiter(1000, { ipDailyCap: 2, globalDailyCap: 3 });
  assert.equal(limiter.reserve("0xABC", "1.2.3.4", 100).ok, true);
  assert.equal(limiter.reserve("0xabc", "9.9.9.9", 200).reason, "address");
  assert.equal(limiter.reserve("0xDEF", "1.2.3.4", 200).ok, true);
  assert.equal(limiter.reserve("0x123", "1.2.3.4", 200).reason, "ip");
  assert.equal(limiter.check("0xABC", "1.2.3.4", 1200).ok, true);
});

test("first-time onboarding opens once, returning users never", () => {
  const fresh = { source: "privy", hasHandle: false, hasFunds: false, lowGas: true, seen: false };
  assert.equal(shouldOpenOnboarding(fresh), true);
  assert.equal(shouldOpenOnboarding({ ...fresh, lowGas: false }), true); // cUSDC still missing
  assert.equal(shouldOpenOnboarding({ ...fresh, hasFunds: true, lowGas: false }), false);
  assert.equal(shouldOpenOnboarding({ ...fresh, hasHandle: true }), false);
  assert.equal(shouldOpenOnboarding({ ...fresh, seen: true }), false);
  assert.equal(shouldOpenOnboarding({ ...fresh, source: "metamask" }), false);
});


test("Rabby add-chain tries every RPC separately, then all together", () => {
  const cfg = {
    chainId: 97, chainIdHex: "0x61", chainName: "BNB Smart Chain Testnet",
    nativeCurrency: { name: "BNB", symbol: "tBNB", decimals: 18 },
    rpcUrl: "https://a.example", rpcUrls: ["https://a.example", "https://b.example", "https://a.example"],
    explorerUrl: "https://testnet.bscscan.com",
  };
  const attempts = addChainAttempts(cfg);
  assert.deepEqual(attempts.map((a) => a.rpcUrls), [["https://a.example"], ["https://b.example"], ["https://a.example", "https://b.example"]]);
  assert.equal(attempts[0].chainId, "0x61");
  assert.equal(attempts[0].nativeCurrency.symbol, "tBNB");
  assert.deepEqual(manualNetworkFields(cfg).slice(2, 5), [["Backup RPC URL", "https://b.example"], ["Chain ID", "97"], ["Currency symbol", "tBNB"]]);
  assert.equal(isUserRejection({ code: 4001 }), true);
  assert.equal(isUserRejection(new Error("RPC unavailable")), false);
});

test("Google login only offered when Privy dashboard enables it", () => {
  assert.deepEqual(privyLoginMethods({ email_auth: true, google_oauth: false, wallet_auth: true }), ["email", "wallet"]);
  assert.deepEqual(privyLoginMethods({ email_auth: true, google_oauth: true, wallet_auth: true }), ["email", "google", "wallet"]);
  assert.deepEqual(privyLoginMethods(null), ["email", "wallet"]);
});

test("history optimistic pending row is replaced by its confirmed twin", () => {
  let rows = upsertHistoryEntry([], {
    id: "local-1-proof", ts: 100, kind: "proof", title: "Created threshold proof",
    status: "pending", subtitle: "Preparing…",
  });
  rows = upsertHistoryEntry(rows, {
    id: "local-1-proof", hash: "0xabc", ts: 100, kind: "proof",
    title: "Created threshold proof", status: "pending", subtitle: null,
  });
  rows = upsertHistoryEntry(rows, {
    id: "local-1-proof", hash: "0xabc", ts: 100, kind: "proof",
    title: "Created threshold proof", status: "confirmed", subtitle: null,
  });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].status, "confirmed");
  assert.equal(rows[0].hash, "0xabc");
  assert.equal(rows[0].subtitle, null);
});

test("history dedupes stored ghost duplicates and onchain merges", () => {
  const stored = [
    { id: "local-2-payroll", ts: 200, kind: "payroll", title: "Payroll", status: "pending", subtitle: "Encrypting…" },
    { id: "local-2-payroll", hash: "0xdef", ts: 200, kind: "payroll", title: "Payroll", status: "confirmed", subtitle: null },
    { id: "local-3-share", ts: 300, kind: "proof", title: "Shared payslip", status: "pending", subtitle: "Preparing…" },
    { id: "0x123", hash: "0x123", ts: 300, kind: "proof", title: "Shared payslip", status: "confirmed" },
  ];
  // The share ghost has no shared id/hash yet, so it survives load
  // dedupe until the onchain row carrying its local id merges in.
  assert.equal(dedupeHistoryEntries(stored).length, 3);
  const merged = mergeHistoryEntryLists(dedupeHistoryEntries(stored), [
    { id: "0xdef", hash: "0xdef", ts: 201, kind: "payroll", title: "Payroll · 1 person", status: "confirmed" },
  ]);
  assert.equal(merged.filter((e) => e.hash === "0xdef").length, 1);
  assert.equal(merged.find((e) => e.hash === "0xdef").status, "confirmed");
  assert.equal(merged.find((e) => e.hash === "0xdef").subtitle, null);
});

test("backfill merge keeps payment 9 alongside local 10-12", () => {
  const local = [12, 11, 10].map((id) => ({
    id: `0xhash${id}`, hash: `0xhash${id}`, ts: id * 1000,
    kind: "pay", paymentId: id, title: "Paid @mattdreams", status: "confirmed",
  }));
  const backfill = [9, 10, 11, 12].map((id) => ({
    id: `0xhash${id}`, hash: `0xhash${id}`, ts: id * 1000,
    kind: "pay", paymentId: id, title: "Paid sealed", status: "confirmed", source: "onchain",
  }));
  const merged = mergeHistoryEntryLists(local, backfill);
  assert.deepEqual(merged.map((e) => e.paymentId), [12, 11, 10, 9]);
});

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { normalizeHandle, validHandle } from "../web/src/validation.js";
import { FaucetRateLimiter } from "../web/faucet-rate-limit.mjs";
import { PRYVA_ABI } from "../web/src/abi.js";
import { shouldOpenOnboarding } from "../web/src/onboarding.js";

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

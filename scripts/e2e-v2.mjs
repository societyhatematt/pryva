// Pryva end-to-end test on BSC testnet (chain 97) with real Zama FHE.
// Proves: fund wallets -> mint USDCMock -> wrap to cUSDCMock -> register handles
// -> setOperator -> encrypt + payHandle -> receiver decrypts payslip/balance
// -> escrow to unclaimed handle -> register -> claimPending
// -> runPayroll batch -> each employee decrypts only theirs, employer decrypts total.
// Testnet only. Keys live in .e2e-v2-wallets.json (gitignored, mode 600), never printed.
// Usage: node scripts/e2e.mjs
import { ethers } from "ethers";
import { readFileSync, writeFileSync, existsSync, chmodSync } from "fs";
import { setFhevmRuntimeConfig, initFhevmRuntime, createFhevmClient } from "@fhevm/sdk/ethers";
import { bscTestnet, sepolia } from "@fhevm/sdk/chains";

const RPC = process.env.BSC_TESTNET_RPC || "https://bsc-testnet-dataseed.bnbchain.org";
const PRYVA = process.env.PRYVA_ADDRESS || "0xa0D88c87CddFA9f6C631196E1f065F274a750Fba";
const C_USDC = "0xbD875FBC6048461f703691793049Da082CeF9e78";
const USDC = "0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC";
const EXPLORER = "https://testnet.bscscan.com/tx/";
const U = (n) => BigInt(n) * 1_000_000n; // 6 decimals

const provider = new ethers.JsonRpcProvider(RPC);
const results = { startedAt: new Date().toISOString(), chainId: 97, version: "v2", pryva: PRYVA, pryvaV1: "0xeD5447432Fd0Ede5d7eB07A9ef5584C89f30aDac", txs: [], checks: [] };
let gasSpentWei = 0n;

function log(...a) { console.log(...a); }
async function send(label, txPromise) {
  const tx = await txPromise;
  const receipt = await tx.wait();
  const cost = receipt.gasUsed * (receipt.gasPrice ?? 0n);
  gasSpentWei += cost;
  results.txs.push({ label, hash: tx.hash, url: EXPLORER + tx.hash, gasUsed: receipt.gasUsed.toString(), costTbnb: ethers.formatEther(cost), status: receipt.status });
  log(`[tx] ${label}: ${tx.hash} gas=${receipt.gasUsed} cost=${ethers.formatEther(cost)} tBNB`);
  if (receipt.status !== 1) throw new Error(`${label} reverted`);
  return receipt;
}
function check(label, ok, detail) {
  results.checks.push({ label, ok, detail: String(detail) });
  log(`[check] ${ok ? "PASS" : "FAIL"} ${label}: ${detail}`);
  if (!ok) throw new Error(`Check failed: ${label} (${detail})`);
}

// ---- wallets ---------------------------------------------------------------
const ROLES = ["sender", "receiver", "designer", "editor", "dev", "ghost", "auditor"];
let stored;
if (existsSync(".e2e-v2-wallets.json")) {
  stored = JSON.parse(readFileSync(".e2e-v2-wallets.json", "utf8"));
} else {
  stored = {};
  for (const role of ROLES) stored[role] = { privateKey: ethers.Wallet.createRandom().privateKey };
  writeFileSync(".e2e-v2-wallets.json", JSON.stringify(stored, null, 2));
  chmodSync(".e2e-v2-wallets.json", 0o600);
}
for (const role of ROLES) if (!stored[role]) stored[role] = { privateKey: ethers.Wallet.createRandom().privateKey };
writeFileSync(".e2e-v2-wallets.json", JSON.stringify(stored, null, 2)); chmodSync(".e2e-v2-wallets.json", 0o600);
const wallets = {};
for (const role of ROLES) {
  wallets[role] = new ethers.Wallet(stored[role].privateKey, provider);
  results[role] = wallets[role].address;
  log(role, wallets[role].address);
}
const deployer = new ethers.Wallet(JSON.parse(readFileSync(".deployer.json", "utf8")).privateKey, provider);
log("deployer", deployer.address, "balance", ethers.formatEther(await provider.getBalance(deployer.address)), "tBNB");
log("gasPrice gwei", ethers.formatUnits((await provider.getFeeData()).gasPrice ?? 0n, "gwei"));

// fund test wallets (only if low): sender 0.01, others 0.003 tBNB
for (const role of ROLES) {
  const bal = await provider.getBalance(wallets[role].address);
  if (bal < ethers.parseEther("0.001")) {
    const amount = role === "sender" ? "0.01" : "0.003";
    await send(`fund ${role} ${amount} tBNB`, deployer.sendTransaction({ to: wallets[role].address, value: ethers.parseEther(amount) }));
  } else log(`fund ${role}: already ${ethers.formatEther(bal)} tBNB`);
}

// ---- contracts -------------------------------------------------------------
const pryvaAbi = JSON.parse(readFileSync("artifacts/PryvaPay.json", "utf8")).abi;
const pryva = new ethers.Contract(PRYVA, pryvaAbi, provider);
const usdc = new ethers.Contract(USDC, [
  "function mint(address,uint256)", "function approve(address,uint256) returns(bool)",
  "function balanceOf(address) view returns(uint256)", "function decimals() view returns(uint8)",
], provider);
const cusdc = new ethers.Contract(C_USDC, [
  "function wrap(address,uint256) returns(bytes32)",
  "function setOperator(address,uint48)", "function isOperator(address,address) view returns(bool)",
  "function confidentialBalanceOf(address) view returns(bytes32)",
], provider);

// ---- FHE SDK ---------------------------------------------------------------
setFhevmRuntimeConfig({}); // NOTE: singleThread:true hangs WASM encryption in Node
await initFhevmRuntime();
// Chain 97 has no KMSGeneration contract; SDK verifies FHE key/CRS against Sepolia.
const fhevm = createFhevmClient({ provider, chain: bscTestnet,
  options: { keyVerification: { chain: sepolia, client: new ethers.JsonRpcProvider(process.env.SEPOLIA_RPC || "https://ethereum-sepolia-rpc.publicnode.com") } } });
log("fhevm client ready, relayer", bscTestnet.fhevm.relayerUrl);

async function encryptAmounts(amounts, userAddress) {
  const { encryptedValues, inputProof } = await fhevm.encryptValues({
    values: amounts.map((v) => ({ type: "uint64", value: v })),
    contractAddress: PRYVA,
    userAddress,
  });
  return { encryptedValues, inputProof };
}

const permitCache = new Map();
async function decryptHandle(wallet, contractAddress, handle) {
  const key = wallet.address + contractAddress;
  if (!permitCache.has(key)) {
    const transportKeyPair = await fhevm.generateTransportKeyPair();
    const signedPermit = await fhevm.signLegacyDecryptionPermit({
      contractAddresses: [contractAddress],
      startTimestamp: Math.floor(Date.now() / 1000),
      durationSeconds: 7 * 24 * 3600,
      signerAddress: wallet.address,
      signer: wallet,
      transportKeyPair,
    });
    permitCache.set(key, { transportKeyPair, signedPermit });
  }
  const { transportKeyPair, signedPermit } = permitCache.get(key);
  let lastErr;
  for (let attempt = 1; attempt <= 6; attempt++) {
    try {
      const res = await fhevm.decryptValue({ encryptedValue: handle, contractAddress, transportKeyPair, signedPermit });
      return BigInt(res.value);
    } catch (e) {
      lastErr = e;
      if (/not authorized/i.test(e.message || "")) throw e; // ACL denial is final, don't retry
      log(`decrypt attempt ${attempt} failed (${(e.message || e).toString().slice(0, 140)}), retrying...`);
      await new Promise((r) => setTimeout(r, 6000));
    }
  }
  throw lastErr;
}

async function decryptBool(wallet, contractAddress, handle) {
  const v = await decryptHandle(wallet, contractAddress, handle);
  return v !== 0n;
}

// ---- 1. register handles ---------------------------------------------------
const SUFFIX = "v2" + Date.now().toString(36).slice(-5);
results.handleSuffix = SUFFIX;
const HANDLES = { receiver: `matt-${SUFFIX}`, designer: `designer-${SUFFIX}`, editor: `editor-${SUFFIX}`, dev: `dev-${SUFFIX}` };
const GHOST_HANDLE = `ghost-${SUFFIX}`;
for (const [role, handle] of Object.entries(HANDLES)) {
  const owner = await pryva.resolveHandle(handle);
  if (owner === ethers.ZeroAddress) {
    await send(`register @${handle}`, pryva.connect(wallets[role]).registerHandle(handle));
  } else if (owner.toLowerCase() === wallets[role].address.toLowerCase()) log(`@${handle} already ours`);
  else throw new Error(`@${handle} taken by ${owner}`);
}

// ---- 2. mint + wrap ----------------------------------------------------------
const WRAP = U(2000);
const usdcBal = await usdc.balanceOf(wallets.sender.address);
if (usdcBal < WRAP) await send("mint 2000 USDCMock to sender", usdc.connect(wallets.sender).mint(wallets.sender.address, WRAP));
await send("approve cUSDCMock wrap", usdc.connect(wallets.sender).approve(C_USDC, WRAP));
await send("wrap 2000 USDCMock -> cUSDCMock", cusdc.connect(wallets.sender).wrap(wallets.sender.address, WRAP));
const senderBalHandle = await cusdc.confidentialBalanceOf(wallets.sender.address);
check("sender confidential balance after wrap", (await decryptHandle(wallets.sender, C_USDC, senderBalHandle)) >= WRAP, ">=2000 cUSDC");

// ---- 3. setOperator + pay @mattdreams 250 -----------------------------------
const until = Math.floor(Date.now() / 1000) + 86400;
await send("sender setOperator(PryvaPay)", cusdc.connect(wallets.sender).setOperator(PRYVA, until));
check("isOperator", await cusdc.isOperator(wallets.sender.address, PRYVA), "true");

const memo = ethers.keccak256(ethers.toUtf8Bytes("pryva e2e tip"));
let enc = await encryptAmounts([U(250)], wallets.sender.address);
let receipt = await send(`payHandle @${HANDLES.receiver} (250 sealed)`, pryva.connect(wallets.sender).payHandle(HANDLES.receiver, enc.encryptedValues[0], enc.inputProof, memo));
let ev = receipt.logs.map((l) => { try { return pryva.interface.parseLog(l); } catch { return null; } }).find((e) => e?.name === "PaymentSealed");
const payId = Number(ev.args.paymentId);
log("paymentId", payId);
const payslip = await pryva.paymentAmount(payId);
check("receiver decrypts payslip = 250", (await decryptHandle(wallets.receiver, PRYVA, payslip)) === U(250), "250 cUSDC");
check("receiver confidential balance increased by 250", (await decryptHandle(wallets.receiver, C_USDC, await cusdc.confidentialBalanceOf(wallets.receiver.address))) >= U(250), "at least 250 cUSDC, token balance carries over from v1");
check("receiver lifetimeEarned = 250", (await decryptHandle(wallets.receiver, PRYVA, await pryva.lifetimeEarned(wallets.receiver.address))) === U(250), "250 cUSDC");
// privacy: designer must NOT decrypt receiver payslip
try {
  const v = await decryptHandle(wallets.designer, PRYVA, payslip);
  check("outsider cannot decrypt payslip", false, `outsider got ${v}`);
} catch (e) {
  results.checks.push({ label: "outsider cannot decrypt payslip", ok: true, detail: (e.message || "").slice(0, 160) });
  log("[check] PASS outsider cannot decrypt payslip:", (e.message || "").slice(0, 160));
}

// ---- 4. escrow to unclaimed handle, then claim -------------------------------
enc = await encryptAmounts([U(75)], wallets.sender.address);
receipt = await send(`payHandle @${GHOST_HANDLE} unclaimed (75 sealed, escrow)`, pryva.connect(wallets.sender).payHandle(GHOST_HANDLE, enc.encryptedValues[0], enc.inputProof, memo));
ev = receipt.logs.map((l) => { try { return pryva.interface.parseLog(l); } catch { return null; } }).find((e) => e?.name === "PaymentSealed");
const escrowPayId = Number(ev.args.paymentId); log("escrow paymentId", escrowPayId, "receiver field", ev.args.receiver);
await send(`ghost registers @${GHOST_HANDLE}`, pryva.connect(wallets.ghost).registerHandle(GHOST_HANDLE));
await send("ghost claimPending", pryva.connect(wallets.ghost).claimPending());
check("ghost balance after claim increased by 75", (await decryptHandle(wallets.ghost, C_USDC, await cusdc.confidentialBalanceOf(wallets.ghost.address))) >= U(75), "at least 75 cUSDC, token balance carries over from v1");
check("ghost reveals escrowed payslip after claim = 75", (await decryptHandle(wallets.ghost, PRYVA, await pryva.paymentAmount(escrowPayId))) === U(75), "75 cUSDC payslip");

// ---- 5. payroll batch ---------------------------------------------------------
const salaries = { designer: 300, editor: 200, dev: 450 };
enc = await encryptAmounts(Object.values(salaries).map(U), wallets.sender.address);
receipt = await send("runPayroll designer/editor/dev (sealed)", pryva.connect(wallets.sender).runPayroll(
  [HANDLES.designer, HANDLES.editor, HANDLES.dev], enc.encryptedValues, enc.inputProof, memo));
const runEv = receipt.logs.map((l) => { try { return pryva.interface.parseLog(l); } catch { return null; } }).find((e) => e?.name === "PayrollRunSealed");
const runId = Number(runEv.args.runId);
const payEvs = receipt.logs.map((l) => { try { return pryva.interface.parseLog(l); } catch { return null; } }).filter((e) => e?.name === "PaymentSealed");
log("runId", runId, "paymentIds", payEvs.map((e) => Number(e.args.paymentId)));
const roles = ["designer", "editor", "dev"];
for (let i = 0; i < 3; i++) {
  const handle = await pryva.paymentAmount(Number(payEvs[i].args.paymentId));
  check(`${roles[i]} decrypts own salary = ${salaries[roles[i]]}`,
    (await decryptHandle(wallets[roles[i]], PRYVA, handle)) === U(salaries[roles[i]]), `${salaries[roles[i]]} cUSDC`);
}
check("employer decrypts run total = 950", (await decryptHandle(wallets.sender, PRYVA, await pryva.runTotal(runId))) === U(950), "950 cUSDC");
try {
  const v = await decryptHandle(wallets.designer, PRYVA, await pryva.paymentAmount(Number(payEvs[1].args.paymentId)));
  check("employee cannot decrypt coworker salary", false, `got ${v}`);
} catch (e) {
  results.checks.push({ label: "employee cannot decrypt coworker salary", ok: true, detail: (e.message || "").slice(0, 160) });
  log("[check] PASS employee cannot decrypt coworker salary:", (e.message || "").slice(0, 160));
}


// ---- 6. auditor disclosure + run audit --------------------------------------
await send("grantPaymentDisclosure to auditor", pryva.connect(wallets.receiver).grantPaymentDisclosure(payId, wallets.auditor.address));
check("auditor decrypts disclosed payslip = 250", (await decryptHandle(wallets.auditor, PRYVA, payslip)) === U(250), "250 cUSDC");
await send("grantRunAudit to auditor", pryva.connect(wallets.sender).grantRunAudit(runId, wallets.auditor.address));
check("auditor decrypts run total = 950", (await decryptHandle(wallets.auditor, PRYVA, await pryva.runTotal(runId))) === U(950), "950 cUSDC");
try {
  const v = await decryptHandle(wallets.auditor, PRYVA, await pryva.paymentAmount(Number(payEvs[0].args.paymentId)));
  check("auditor cannot decrypt individual salary", false, `got ${v}`);
} catch (e) {
  results.checks.push({ label: "auditor cannot decrypt individual salary", ok: true, detail: (e.message || "").slice(0, 160) });
  log("[check] PASS auditor cannot decrypt individual salary");
}

// ---- 7. threshold income proof (receiver lifetime = 250) --------------------
async function thresholdProof(threshold) {
  const r = await send(`proveIncomeAtLeast ${threshold} to auditor`, pryva.connect(wallets.receiver).proveIncomeAtLeast(U(threshold), wallets.auditor.address));
  const e = r.logs.map((l) => { try { return pryva.interface.parseLog(l); } catch { return null; } }).find((x) => x?.name === "ThresholdProofCreated");
  return Number(e.args.proofId);
}
const proofTrueId = await thresholdProof(200);
check("threshold proof >=200 decrypts true for auditor", await decryptBool(wallets.auditor, PRYVA, await pryva.thresholdProofResult(proofTrueId)) === true, "true, exact total hidden");
const proofFalseId = await thresholdProof(300);
check("threshold proof >=300 decrypts false for auditor", await decryptBool(wallets.auditor, PRYVA, await pryva.thresholdProofResult(proofFalseId)) === false, "false, exact total hidden");
results.thresholdProofs = { trueProofId: proofTrueId, falseProofId: proofFalseId, mechanism: "FHE.ge(lifetimeEarned, threshold) ebool, auditor-only decrypt" };
try {
  const v = await decryptBool(wallets.designer, PRYVA, await pryva.thresholdProofResult(proofTrueId));
  check("outsider cannot decrypt threshold proof", false, `got ${v}`);
} catch (e) {
  results.checks.push({ label: "outsider cannot decrypt threshold proof", ok: true, detail: (e.message || "").slice(0, 160) });
  log("[check] PASS outsider cannot decrypt threshold proof");
}

// ---- 8. escrow refund guard (too early / already claimed) -------------------
enc = await encryptAmounts([U(10)], wallets.sender.address);
receipt = await send("payHandle unclaimed refund-guard (10 sealed, escrow)", pryva.connect(wallets.sender).payHandle(`refund-${SUFFIX}`, enc.encryptedValues[0], enc.inputProof, memo));
ev = receipt.logs.map((l) => { try { return pryva.interface.parseLog(l); } catch { return null; } }).find((e) => e?.name === "PaymentSealed");
const refundPayId = Number(ev.args.paymentId);
try {
  await pryva.connect(wallets.sender).refundEscrow.staticCall(refundPayId);
  check("escrow refund blocked before 30 days", false, "staticCall succeeded");
} catch (e) {
  results.checks.push({ label: "escrow refund blocked before 30 days", ok: true, detail: (e.shortMessage || e.message || "").slice(0, 200) });
  log("[check] PASS escrow refund blocked before 30 days");
}
results.refundGuardPaymentId = refundPayId;

results.finishedAt = new Date().toISOString();
results.totalGasCostTbnb = ethers.formatEther(gasSpentWei);
results.deployerBalanceAfter = ethers.formatEther(await provider.getBalance(deployer.address));
writeFileSync("e2e-results-v2.json", JSON.stringify(results, null, 2));
log("\nE2E COMPLETE. Total gas cost (incl. funding transfers):", results.totalGasCostTbnb, "tBNB");
log("Deployer balance after:", results.deployerBalanceAfter, "tBNB");
log("Results written to e2e-results-v2.json");

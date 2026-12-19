// Zama FHE client wrapper. Lazily loaded so the landing page stays light;
// the SDK + WASM only download when someone actually pays or reveals.
//
// Lessons from the Node E2E (scripts/e2e.mjs, SPIKE-REPORT.md):
// - setFhevmRuntimeConfig({}) before init; never singleThread (hangs WASM).
// - Chain 97 has no KMSGeneration contract: pass keyVerification pointing
//   at Sepolia or client creation throws.
// - Encrypt takes ~10-30s (key fetch + relayer input-proof job).
// - Decryption permits are per contract address: payslips decrypt under
//   PryvaPay, balances under cUSDCMock. Cache one permit per contract.
import { ethers } from "ethers";
import { CONFIG } from "./config.js";

let clientPromise = null;
let fheReadyAt = 0;
const permitCache = new Map();
const keyPairCache = new Map();

export function getFhevmClient(readProvider) {
  if (!clientPromise) {
    clientPromise = (async () => {
      const [{ setFhevmRuntimeConfig, initFhevmRuntime, createFhevmClient }, { bscTestnet, sepolia }] =
        await Promise.all([import("@fhevm/sdk/ethers"), import("@fhevm/sdk/chains")]);
      setFhevmRuntimeConfig({});
      await initFhevmRuntime();
      return createFhevmClient({
        provider: readProvider,
        chain: bscTestnet,
        options: {
          keyVerification: {
            chain: sepolia,
            client: new ethers.JsonRpcProvider(CONFIG.sepoliaRpcUrl),
          },
        },
      });
    })();
    clientPromise.then(() => { fheReadyAt = Date.now(); }).catch(() => {});
    // Allow a retry if init fails (flaky RPC / relayer).
    clientPromise.catch(() => { clientPromise = null; });
  }
  return clientPromise;
}

/**
 * Prewarm: download SDK + WASM, init runtime, fetch FHE keys, and
 * pre-generate a transport key pair, all before the user taps Pay or
 * Reveal. Without this, first encrypt pays init + key fetch on top of
 * the relayer input-proof job, and the sign popup appears late.
 * Safe to call repeatedly; failures are swallowed and retried on use.
 */
export function prewarmFhe(readProvider) {
  const started = Date.now();
  return getFhevmClient(readProvider)
    .then(async (fhevm) => {
      if (!keyPairCache.has("shared")) {
        keyPairCache.set("shared", await fhevm.generateTransportKeyPair().catch(() => null));
      }
      return { ready: true, ms: Date.now() - started };
    })
    .catch(() => ({ ready: false, ms: Date.now() - started }));
}

export function fheIsReady() { return fheReadyAt > 0; }

/** Encrypt uint64 amounts (BigInt, token base units) for PryvaPay. */
export async function encryptAmounts(readProvider, amounts, userAddress) {
  const fhevm = await getFhevmClient(readProvider);
  const { encryptedValues, inputProof } = await fhevm.encryptValues({
    values: amounts.map((value) => ({ type: "uint64", value })),
    contractAddress: CONFIG.pryvaPay,
    userAddress,
  });
  return { encryptedValues, inputProof };
}

/**
 * Decrypt one ciphertext handle as the connected wallet.
 * `contractAddress` is the contract the ACL grant lives under
 * (PryvaPay for payslips/totals, cUSDCMock for balances).
 */
export async function decryptHandle(readProvider, signer, contractAddress, handle) {
  if (!handle || handle === ethers.ZeroHash) return 0n;
  const fhevm = await getFhevmClient(readProvider);
  const signerAddress = await signer.getAddress();
  const cacheKey = `${signerAddress.toLowerCase()}:${contractAddress.toLowerCase()}`;

  if (!permitCache.has(cacheKey)) {
    const transportKeyPair = keyPairCache.get("shared") || await fhevm.generateTransportKeyPair();
    keyPairCache.delete("shared");
    // Pre-generate the next pair in the background for the next reveal.
    fhevm.generateTransportKeyPair().then((kp) => keyPairCache.set("shared", kp)).catch(() => {});
    const signedPermit = await fhevm.signLegacyDecryptionPermit({
      contractAddresses: [contractAddress],
      startTimestamp: Math.floor(Date.now() / 1000),
      durationSeconds: 7 * 24 * 3600,
      signerAddress,
      signer,
      transportKeyPair,
    });
    permitCache.set(cacheKey, { transportKeyPair, signedPermit });
  }
  const { transportKeyPair, signedPermit } = permitCache.get(cacheKey);

  let lastErr;
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const res = await fhevm.decryptValue({
        encryptedValue: handle,
        contractAddress,
        transportKeyPair,
        signedPermit,
      });
      return BigInt(res.value);
    } catch (e) {
      lastErr = e;
      if (/not authorized/i.test(e?.message || "")) throw e; // ACL denial is final
      await new Promise((r) => setTimeout(r, 1500 * attempt));
    }
  }
  throw lastErr;
}

/** Decrypt an ebool handle. Only true or false comes back, nothing else. */
export async function decryptBoolHandle(readProvider, signer, contractAddress, handle) {
  const value = await decryptHandle(readProvider, signer, contractAddress, handle);
  return value !== 0n;
}

export function clearPermitCache() {
  permitCache.clear();
}

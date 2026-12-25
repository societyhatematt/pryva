// Pryva tBNB faucet as a Vercel Node serverless function.
// Port of ../server.mjs faucet logic (keep the two in sync). Testnet only.
// The faucet key comes from FAUCET_PRIVATE_KEY env, never the repo.
//
// Serverless caveats, accepted for a small testnet demo faucet:
// - Rate limits and the nonce-serializing send queue are module-level
//   in-memory state: they reset on cold start and do not coordinate across
//   concurrent instances, so parallel claims on different instances could
//   collide on nonce (one send fails, its reservation is released).
// - Run only ONE live faucet per dispenser key: disable the Railway faucet
//   (or fund a second dispenser) before enabling this one, same reason.
import { ethers } from "ethers";
import { FaucetRateLimiter } from "../faucet-rate-limit.mjs";

// tx.wait() on BSC testnet can take a while; give the function room.
export const maxDuration = 60;
export const config = { api: { bodyParser: false } };

const rpcUrl = process.env.BSC_TESTNET_RPC || "https://bsc-testnet-dataseed.bnbchain.org";
const explorerUrl = "https://testnet.bscscan.com";
const claimWei = ethers.parseEther("0.005");
const cooldownMs = 24 * 60 * 60 * 1000;
// Comma-separated origin allowlist. Set ALLOWED_ORIGINS to the Vercel
// production domain (and custom domain when added) at cutover. Same-host
// origins are always allowed, so the deployed domain works even before
// ALLOWED_ORIGINS is set; preview domains are same-host too.
const allowedOrigins = (process.env.ALLOWED_ORIGINS ||
  "https://pryva-production.up.railway.app,http://localhost,https://localhost")
  .split(",").map((o) => o.trim().replace(/\/$/, "")).filter(Boolean);

function originAllowed(req, origin) {
  if (!origin) return false;
  if (allowedOrigins.includes(origin)) return true;
  try {
    const url = new URL(origin);
    if (url.host === req.headers.host) return true;
    // A localhost entry allows any local port (dev/preview servers).
    return url.hostname === "localhost" &&
      allowedOrigins.some((o) => { try { return new URL(o).hostname === "localhost"; } catch { return false; } });
  } catch { return false; }
}

const provider = new ethers.JsonRpcProvider(rpcUrl);
const faucetKey = process.env.FAUCET_PRIVATE_KEY;
const dispenser = faucetKey ? new ethers.Wallet(faucetKey, provider) : null;

const rateLimiter = new FaucetRateLimiter(cooldownMs);
let sendQueue = Promise.resolve();
let infoCache = { at: 0, body: null };

function sendJson(res, status, body) {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "strict-origin-when-cross-origin" });
  res.end(JSON.stringify(body));
}

function clientIp(req) {
  const forwarded = req.headers["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded) return forwarded.split(",")[0].trim();
  return req.socket?.remoteAddress || "unknown";
}

async function faucetInfo() {
  if (!dispenser) return { enabled: false, amount: "0.005", cooldownHours: 24 };
  const balance = await provider.getBalance(dispenser.address);
  const availableClaims = Number(balance / claimWei);
  return {
    enabled: true,
    dispenser: dispenser.address,
    balance: ethers.formatEther(balance),
    amount: "0.005",
    cooldownHours: 24,
    availableClaims,
    explorerUrl: `${explorerUrl}/address/${dispenser.address}`,
  };
}

async function handlePost(req, res) {
  if (!dispenser) return sendJson(res, 503, { error: "Faucet is not configured on this server." });
  if (!originAllowed(req, req.headers.origin)) {
    return sendJson(res, 403, { error: "Origin not allowed." });
  }

  let raw = "";
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 4096) return sendJson(res, 413, { error: "Request too large." });
  }
  let address;
  try {
    address = JSON.parse(raw || "{}").address;
  } catch {
    return sendJson(res, 400, { error: "Send JSON with an address field." });
  }
  if (!ethers.isAddress(address || "")) {
    return sendJson(res, 400, { error: "Enter a valid wallet address (0x...)." });
  }
  address = ethers.getAddress(address);
  const ip = clientIp(req);
  const now = Date.now();

  const limit = rateLimiter.reserve(address, ip, now);
  if (!limit.ok) {
    const who = limit.reason === "address" ? "This address" : limit.reason === "global" ? "The faucet" : "This network";
    return sendJson(res, 429, { error: `${who} already claimed. Try again in about ${limit.retryHours}h.` });
  }

  // Serialize sends within this instance so concurrent claims cannot reuse
  // a nonce. Cross-instance collisions remain possible (see header note).
  const job = sendQueue.then(async () => {
    const network = await provider.getNetwork();
    if (Number(network.chainId) !== 97) throw new Error("Faucet is on the wrong network.");
    const balance = await provider.getBalance(dispenser.address);
    if (balance < claimWei) throw new Error("Faucet is empty right now. Use the BNB Chain faucet instead.");
    const tx = await dispenser.sendTransaction({ to: address, value: claimWei });
    const receipt = await tx.wait();
    if (receipt.status !== 1) throw new Error("Faucet transaction reverted. Try again.");
    return tx.hash;
  });
  sendQueue = job.catch(() => {});

  try {
    const hash = await job;
    return sendJson(res, 200, {
      ok: true,
      address,
      amount: "0.005",
      txHash: hash,
      explorerUrl: `${explorerUrl}/tx/${hash}`,
    });
  } catch (e) {
    rateLimiter.release(address, ip, limit.reservedAt);
    return sendJson(res, 502, { error: "Faucet send failed. Try again." });
  }
}

export default async function handler(req, res) {
  try {
    if (req.method === "GET") {
      if (Date.now() - infoCache.at > 15000) infoCache = { at: Date.now(), body: await faucetInfo() };
      return sendJson(res, 200, infoCache.body);
    }
    if (req.method === "POST") return await handlePost(req, res);
    return sendJson(res, 405, { error: "Method not allowed." });
  } catch (e) {
    return sendJson(res, 502, { error: "Faucet unavailable." });
  }
}

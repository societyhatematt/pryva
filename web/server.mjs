// Pryva production server: static site + in-app tBNB faucet.
// Testnet only. The faucet key comes from FAUCET_PRIVATE_KEY env, never the repo.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { ethers } from "ethers";
import { FaucetRateLimiter } from "./faucet-rate-limit.mjs";

const root = join(fileURLToPath(new URL(".", import.meta.url)), "dist");
const port = Number(process.env.PORT || 4173);
const rpcUrl = process.env.BSC_TESTNET_RPC || "https://bsc-testnet-dataseed.bnbchain.org";
const explorerUrl = "https://testnet.bscscan.com";
const claimWei = ethers.parseEther("0.005");
const cooldownMs = 24 * 60 * 60 * 1000;
// Faucet origin allowlist, comma-separated. Set ALLOWED_ORIGINS to the
// Vercel (or custom) domain at cutover; Railway + localhost by default
// so the current deploy keeps working unchanged. The Vercel port of this
// logic lives in api/faucet.js; keep the two in sync.
const allowedOrigins = (process.env.ALLOWED_ORIGINS ||
  "https://pryva-production.up.railway.app,http://localhost,https://localhost")
  .split(",").map((o) => o.trim().replace(/\/$/, "")).filter(Boolean);

function originAllowed(origin) {
  if (allowedOrigins.includes(origin)) return true;
  try {
    // A localhost entry allows any local port (dev/preview servers).
    return new URL(origin).hostname === "localhost" &&
      allowedOrigins.some((o) => { try { return new URL(o).hostname === "localhost"; } catch { return false; } });
  } catch { return false; }
}

const provider = new ethers.JsonRpcProvider(rpcUrl);
const faucetKey = process.env.FAUCET_PRIVATE_KEY;
const dispenser = faucetKey ? new ethers.Wallet(faucetKey, provider) : null;

// In-memory rate limits. They reset when the server restarts, which is
// acceptable for a testnet demo faucet holding a small balance.
const rateLimiter = new FaucetRateLimiter(cooldownMs);
let sendQueue = Promise.resolve();
let infoCache = { at: 0, body: null };

const mime = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".wasm": "application/wasm",
  ".woff2": "font/woff2",
};

function sendJson(res, status, body) {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "strict-origin-when-cross-origin" });
  res.end(JSON.stringify(body));
}

// index.html must never be cached: it names the hashed chunks, and a stale
// copy after a deploy requests chunks that no longer exist, which broke
// Privy email signup loading. Hashed /assets files are immutable. Unhashed
// public files (logo) revalidate so a same-name replacement shows up.
function cacheControl(pathname) {
  if (pathname.startsWith("/assets/")) return "public, max-age=31536000, immutable";
  if (pathname.endsWith(".html") || pathname === "/") return "no-store";
  return "no-cache, must-revalidate";
}

function clientIp(req) {
  const forwarded = req.headers["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded) return forwarded.split(",")[0].trim();
  return req.socket.remoteAddress || "unknown";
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

async function handleFaucetPost(req, res) {
  if (!dispenser) return sendJson(res, 503, { error: "Faucet is not configured on this server." });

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

  const origin = req.headers.origin;
  if (origin && !originAllowed(origin)) {
    return sendJson(res, 403, { error: "Origin not allowed." });
  }
  const limit = rateLimiter.reserve(address, ip, now);
  if (!limit.ok) {
    const who = limit.reason === "address" ? "This address" : limit.reason === "global" ? "The faucet" : "This network";
    return sendJson(res, 429, { error: `${who} already claimed. Try again in about ${limit.retryHours}h.` });
  }

  // Serialize sends so concurrent claims cannot reuse a nonce.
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

const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);

  if (url.pathname === "/api/faucet") {
    try {
      if (req.method === "GET") {
        if (Date.now() - infoCache.at > 15000) infoCache = { at: Date.now(), body: await faucetInfo() };
        return sendJson(res, 200, infoCache.body);
      }
      if (req.method === "POST") return await handleFaucetPost(req, res);
      return sendJson(res, 405, { error: "Method not allowed." });
    } catch (e) {
      return sendJson(res, 502, { error: "Faucet unavailable." });
    }
  }

  // No COEP header: Privy's embedded wallet iframe (auth.privy.io) sends
  // no CORP/COEP of its own, so COEP require-corp or credentialless blocks
  // it and email wallet creation fails. The FHE SDK degrades to
  // single-threaded WASM without cross-origin isolation, which works.
  // COOP allow-popups keeps the Google OAuth popup working.
  let path = normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, "");
  if (path === "/" || path === "\\") path = "/index.html";
  const file = join(root, path);
  const headers = {
    "Cross-Origin-Opener-Policy": "same-origin-allow-popups",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
  };
  try {
    const body = await readFile(file);
    res.writeHead(200, { ...headers, "cache-control": cacheControl(url.pathname), "content-type": mime[extname(file)] || "application/octet-stream" });
    res.end(body);
  } catch {
    // Missing hashed assets must 404, never fall back to index.html: serving
    // HTML for a stale .js chunk request fails the dynamic import with a
    // MIME error and hides the real stale-cache problem.
    if (url.pathname.startsWith("/assets/") || extname(url.pathname)) {
      res.writeHead(404, { ...headers, "cache-control": "no-store", "content-type": "text/plain; charset=utf-8" });
      res.end("Not found.");
      return;
    }
    // SPA fallback for extensionless routes.
    try {
      const body = await readFile(join(root, "index.html"));
      res.writeHead(200, { ...headers, "cache-control": "no-store", "content-type": mime[".html"] });
      res.end(body);
    } catch {
      res.writeHead(404, headers);
      res.end("Not found. Run npm run build first.");
    }
  }
});

server.listen(port, "0.0.0.0", () => {
  console.log(`Pryva server on port ${port}, faucet ${dispenser ? dispenser.address : "not configured"}`);
});

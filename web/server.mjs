// Pryva production server: static site + in-app tBNB faucet.
// Testnet only. The faucet key comes from FAUCET_PRIVATE_KEY env, never the repo.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { ethers } from "ethers";

const root = join(fileURLToPath(new URL(".", import.meta.url)), "dist");
const port = Number(process.env.PORT || 4173);
const rpcUrl = process.env.BSC_TESTNET_RPC || "https://bsc-testnet-dataseed.bnbchain.org";
const explorerUrl = "https://testnet.bscscan.com";
const claimWei = ethers.parseEther("0.005");
const cooldownMs = 24 * 60 * 60 * 1000;

const provider = new ethers.JsonRpcProvider(rpcUrl);
const faucetKey = process.env.FAUCET_PRIVATE_KEY;
const dispenser = faucetKey ? new ethers.Wallet(faucetKey, provider) : null;

// In-memory rate limits. They reset when the server restarts, which is
// acceptable for a testnet demo faucet holding a small balance.
const byAddress = new Map();
const byIp = new Map();
let sendQueue = Promise.resolve();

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
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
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

  const lastAddress = byAddress.get(address.toLowerCase());
  if (lastAddress && now - lastAddress < cooldownMs) {
    const hours = Math.ceil((cooldownMs - (now - lastAddress)) / 3600000);
    return sendJson(res, 429, { error: `This address already claimed. Try again in about ${hours}h.` });
  }
  const lastIp = byIp.get(ip);
  if (lastIp && now - lastIp < cooldownMs) {
    const hours = Math.ceil((cooldownMs - (now - lastIp)) / 3600000);
    return sendJson(res, 429, { error: `This network already claimed. Try again in about ${hours}h.` });
  }

  // Serialize sends so concurrent claims cannot reuse a nonce.
  const job = sendQueue.then(async () => {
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
    byAddress.set(address.toLowerCase(), now);
    byIp.set(ip, now);
    return sendJson(res, 200, {
      ok: true,
      address,
      amount: "0.005",
      txHash: hash,
      explorerUrl: `${explorerUrl}/tx/${hash}`,
    });
  } catch (e) {
    return sendJson(res, 502, { error: e.message || "Faucet send failed. Try again." });
  }
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);

  if (url.pathname === "/api/faucet") {
    try {
      if (req.method === "GET") return sendJson(res, 200, await faucetInfo());
      if (req.method === "POST") return await handleFaucetPost(req, res);
      return sendJson(res, 405, { error: "Method not allowed." });
    } catch (e) {
      return sendJson(res, 502, { error: e.message || "Faucet unavailable." });
    }
  }

  // Static files with cross-origin isolation for the FHE WASM runtime.
  let path = normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, "");
  if (path === "/" || path === "\\") path = "/index.html";
  const file = join(root, path);
  const headers = {
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Embedder-Policy": "require-corp",
  };
  try {
    const body = await readFile(file);
    res.writeHead(200, { ...headers, "content-type": mime[extname(file)] || "application/octet-stream" });
    res.end(body);
  } catch {
    // SPA fallback.
    try {
      const body = await readFile(join(root, "index.html"));
      res.writeHead(200, { ...headers, "content-type": mime[".html"] });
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

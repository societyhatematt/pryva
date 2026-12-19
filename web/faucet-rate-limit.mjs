// Pure in-memory faucet rate limiter, shared by server.mjs and unit tests.
export class FaucetRateLimiter {
  constructor(cooldownMs = 24 * 60 * 60 * 1000) {
    this.cooldownMs = cooldownMs;
    this.byAddress = new Map();
    this.byIp = new Map();
  }
  check(address, ip, now = Date.now()) {
    const lastAddress = this.byAddress.get(String(address).toLowerCase());
    if (lastAddress && now - lastAddress < this.cooldownMs) {
      return { ok: false, reason: "address", retryHours: Math.ceil((this.cooldownMs - (now - lastAddress)) / 3600000) };
    }
    const lastIp = this.byIp.get(ip);
    if (lastIp && now - lastIp < this.cooldownMs) {
      return { ok: false, reason: "ip", retryHours: Math.ceil((this.cooldownMs - (now - lastIp)) / 3600000) };
    }
    return { ok: true };
  }
  record(address, ip, now = Date.now()) {
    this.byAddress.set(String(address).toLowerCase(), now);
    this.byIp.set(ip, now);
  }
}

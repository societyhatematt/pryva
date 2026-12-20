// Pure in-memory faucet rate limiter, shared by server.mjs and unit tests.
export class FaucetRateLimiter {
  constructor(cooldownMs = 24 * 60 * 60 * 1000, { ipDailyCap = 20, globalDailyCap = 200 } = {}) {
    this.cooldownMs = cooldownMs; this.ipDailyCap = ipDailyCap; this.globalDailyCap = globalDailyCap;
    this.byAddress = new Map(); this.byIp = new Map(); this.global = [];
  }
  prune(now) {
    this.global = this.global.filter((t) => now - t < this.cooldownMs);
    for (const [ip, list] of this.byIp) { const kept = list.filter((t) => now - t < this.cooldownMs); kept.length ? this.byIp.set(ip, kept) : this.byIp.delete(ip); }
  }
  check(address, ip, now = Date.now()) {
    this.prune(now);
    const last = this.byAddress.get(String(address).toLowerCase());
    if (last && now - last < this.cooldownMs) return { ok: false, reason: "address", retryHours: Math.ceil((this.cooldownMs - (now - last)) / 3600000) };
    if ((this.byIp.get(ip) || []).length >= this.ipDailyCap) return { ok: false, reason: "ip", retryHours: 24 };
    if (this.global.length >= this.globalDailyCap) return { ok: false, reason: "global", retryHours: 24 };
    return { ok: true };
  }
  reserve(address, ip, now = Date.now()) {
    const limit = this.check(address, ip, now);
    if (!limit.ok) return limit;
    this.byAddress.set(String(address).toLowerCase(), now);
    this.byIp.set(ip, [...(this.byIp.get(ip) || []), now]);
    this.global.push(now);
    return { ok: true, reservedAt: now };
  }
  release(address, ip, reservedAt) {
    if (this.byAddress.get(String(address).toLowerCase()) === reservedAt) this.byAddress.delete(String(address).toLowerCase());
    const list = (this.byIp.get(ip) || []).filter((t) => t !== reservedAt); list.length ? this.byIp.set(ip, list) : this.byIp.delete(ip);
    const i = this.global.indexOf(reservedAt); if (i >= 0) this.global.splice(i, 1);
  }
  record(address, ip, now = Date.now()) { return this.reserve(address, ip, now); }
}

// Pure wallet-history identity and merge rules.
//
// An optimistic row starts with a local id and no hash. When the
// transaction is sent, the same row gains a hash. Those are one row,
// not two: identity matches on id OR hash, in either direction.
// Stored duplicates from older builds collapse on load, with the
// confirmed/failed row winning over its ghost Pending twin.

const STATUS_RANK = { pending: 0, failed: 1, confirmed: 2 };

export function sameHistoryEntry(a, b) {
  if (!a || !b) return false;
  if (a.id && b.id && a.id === b.id) return true;
  if (a.hash && b.hash && a.hash === b.hash) return true;
  if (a.id && b.hash && a.id === b.hash) return true;
  if (a.hash && b.id && a.hash === b.id) return true;
  return false;
}

function mergePair(a, b) {
  const rank = (e) => STATUS_RANK[e.status] ?? 2;
  const [low, high] = rank(a) <= rank(b) ? [a, b] : [b, a];
  const merged = { ...low };
  for (const [key, value] of Object.entries(high)) {
    if (value !== null && value !== undefined) merged[key] = value;
  }
  // Keep whichever identity fields exist so future updates still match.
  merged.id = high.id || low.id || high.hash || low.hash;
  merged.hash = high.hash || low.hash || null;
  merged.amountText = high.amountText || low.amountText || null;
  merged.paymentId = high.paymentId ?? low.paymentId ?? null;
  merged.to = high.to || low.to || null;
  merged.from = high.from || low.from || null;
  // A settled row never keeps its Preparing/Encrypting subtitle.
  merged.subtitle = merged.status === "pending" ? (high.subtitle || low.subtitle || null) : null;
  merged.ts = Math.min(low.ts || Infinity, high.ts || Infinity);
  if (!Number.isFinite(merged.ts)) merged.ts = Date.now();
  return merged;
}

export function dedupeHistoryEntries(entries) {
  const out = [];
  for (const entry of Array.isArray(entries) ? entries : []) {
    if (!entry || typeof entry !== "object") continue;
    const i = out.findIndex((e) => sameHistoryEntry(e, entry));
    if (i >= 0) out[i] = mergePair(out[i], entry);
    else out.push({ ...entry });
  }
  return out.sort((a, b) => (b.ts || 0) - (a.ts || 0)).slice(0, 100);
}

export function upsertHistoryEntry(entries, entry) {
  return dedupeHistoryEntries([entry, ...(entries || [])]);
}

export function mergeHistoryEntryLists(entries, incoming) {
  return dedupeHistoryEntries([...(incoming || []), ...(entries || [])]);
}

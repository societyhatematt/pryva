export const normalizeHandle = (v) => String(v).trim().toLowerCase().replace(/^@+/, "");
export const validHandle = (h) => /^[a-z0-9][a-z0-9._-]{1,31}$/.test(h);

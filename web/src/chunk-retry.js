// After a deploy, a browser holding a stale index.html can request hashed
// chunks that no longer exist. One guarded reload per chunk stage fetches
// the fresh index; separate guards stop the app chunk clearing the Privy
// guard before Privy itself has loaded, which would loop.
const guardKey = (stage) => `pryva:chunk-reload:${stage}`;

export function isChunkLoadError(error) {
  const text = `${error?.name || ""} ${error?.message || error || ""}`;
  return /ChunkLoadError|Loading chunk|Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|Failed to load module script|dynamically imported module/i.test(text);
}

export function reloadOnceForChunk(error, stage = "app") {
  if (!isChunkLoadError(error)) return false;
  try {
    if (sessionStorage.getItem(guardKey(stage))) return false;
    sessionStorage.setItem(guardKey(stage), String(Date.now()));
  } catch {
    return false;
  }
  window.location.reload();
  return true;
}

export function clearChunkReloadGuard(stage = "app") {
  try { sessionStorage.removeItem(guardKey(stage)); } catch { /* private mode */ }
}

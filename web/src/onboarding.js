// First-time signup gate: Privy auth, no handle yet, and gas or cUSDC
// still missing, and this address has not seen/skipped the flow before.
// Returning users (handle claimed, or flow already seen) never auto-open.
export function shouldOpenOnboarding({ source, hasHandle, hasFunds, lowGas, seen }) {
  if (source !== "privy") return false;
  if (hasHandle || seen) return false;
  return Boolean(lowGas || !hasFunds);
}

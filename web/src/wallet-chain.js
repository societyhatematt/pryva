// Browser-wallet chain helpers. Rabby validates an added network against
// the RPC it is given, and some public endpoints are blocked or slow from
// some regions, so Pryva tries each healthy BSC testnet RPC on its own
// before giving up and showing copyable manual settings.

export function addChainAttempts(config) {
  const rpcUrls = [...new Set(config.rpcUrls || [config.rpcUrl])].filter(Boolean);
  const base = {
    chainId: config.chainIdHex,
    chainName: config.chainName,
    nativeCurrency: config.nativeCurrency,
    blockExplorerUrls: [config.explorerUrl],
  };
  // One RPC per attempt first: wallets that validate only the first URL
  // (Rabby included) then get a real chance on every endpoint. The final
  // all-URLs attempt covers wallets that prefer a list.
  return [
    ...rpcUrls.map((url) => ({ ...base, rpcUrls: [url] })),
    { ...base, rpcUrls },
  ];
}

export function isUserRejection(error) {
  return error?.code === 4001 || /user rejected|user denied|rejected the request/i.test(String(error?.message || error || ""));
}

export function manualNetworkFields(config) {
  return [
    ["Network name", config.chainName],
    ["RPC URL", (config.rpcUrls || [config.rpcUrl])[0]],
    ["Backup RPC URL", (config.rpcUrls || [])[1] || config.rpcUrl],
    ["Chain ID", String(config.chainId)],
    ["Currency symbol", config.nativeCurrency.symbol],
    ["Block explorer URL", config.explorerUrl],
  ];
}

export function privyLoginMethods(appConfig) {
  // loginMethods in code only works when the same method is enabled in
  // the Privy dashboard. Google is currently off there (google_oauth:
  // false), which made the button fail with "not allowed". Only offer
  // Google when the dashboard says it is on; flipping the dashboard
  // toggle then enables it with no redeploy.
  const methods = [];
  if (!appConfig || appConfig.email_auth !== false) methods.push("email");
  if (appConfig?.google_oauth === true) methods.push("google");
  if (!appConfig || appConfig.wallet_auth !== false) methods.push("wallet");
  return methods.length ? methods : ["email", "wallet"];
}

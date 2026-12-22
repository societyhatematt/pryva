// Pryva network + contract config. Single source of truth for the frontend.
// Testnet only, no real funds. No private keys anywhere in this app.

export const CONFIG = {
  chainId: 97,
  chainIdHex: "0x61",
  chainName: "BNB Smart Chain Testnet",
  // Canonical viem/chainlist values. Rabby can reject an added network
  // when the native currency name does not match what it expects.
  nativeCurrency: { name: "BNB", symbol: "tBNB", decimals: 18 },
  rpcUrl: "https://bsc-testnet-dataseed.bnbchain.org",
  // Read fallbacks, fastest first in 2026-12-19 bench (dataseed ~70ms
  // eth_call, s2 seed ~78ms, publicnode ~76ms but slower blocks).
  // All four answered eth_chainId 0x61 when rechecked 2026-12-22; the
  // wallet add-chain flow tries each one separately for Rabby users
  // whose region or wallet rejects the first endpoint.
  rpcUrls: [
    "https://bsc-testnet-dataseed.bnbchain.org",
    "https://data-seed-prebsc-1-s1.bnbchain.org:8545",
    "https://data-seed-prebsc-1-s2.bnbchain.org:8545",
    "https://bsc-testnet-rpc.publicnode.com",
  ],
  // The dataseed RPC rejects eth_getLogs, publicnode serves them.
  // Used only for onchain history backfill.
  logsRpcUrl: "https://bsc-testnet-rpc.publicnode.com",
  explorerUrl: "https://testnet.bscscan.com",
  // Chain 97 has no KMSGeneration contract, so the Zama SDK verifies the
  // FHE key/CRS against Sepolia. Read-only; no funds or signing there.
  sepoliaRpcUrl: "https://ethereum-sepolia-rpc.publicnode.com",

  pryvaPay: "0xa0D88c87CddFA9f6C631196E1f065F274a750Fba",
  // Zama ERC-7984 confidential token mock (settlement token, 6 decimals)
  cUsdc: "0xbD875FBC6048461f703691793049Da082CeF9e78",
  // Plain ERC-20 mock you mint + wrap into cUsdc
  usdc: "0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC",

  tokenDecimals: 6,
  tokenSymbol: "cUSDC (test)",
  faucetUrl: "https://www.bnbchain.org/en/testnet-faucet",
  // Public Privy App ID, baked in at build time. Empty means Privy login
  // is off and the app falls back to direct MetaMask connect.
  privyAppId: import.meta.env?.VITE_PRIVY_APP_ID || "",
  // Public Umami Website ID, baked in at build time. Empty means
  // analytics is off and no script loads.
  umamiWebsiteId: import.meta.env?.VITE_UMAMI_WEBSITE_ID || "",
};

export const txUrl = (hash) => `${CONFIG.explorerUrl}/tx/${hash}`;
export const addressUrl = (addr) => `${CONFIG.explorerUrl}/address/${addr}`;

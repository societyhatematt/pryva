// Privy island: email / Google / wallet login with an embedded wallet.
// Mounted lazily from app.js only when VITE_PRIVY_APP_ID is set at build
// time, so the MetaMask-only build never downloads React or Privy.
// The embedded wallet EIP-1193 provider is bridged into the existing
// vanilla app.js connect flow, so every Pryva feature works unchanged.
import React, { useEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import { PrivyProvider, usePrivy, useWallets } from "@privy-io/react-auth";
import { bscTestnet } from "viem/chains";
import { CONFIG } from "./config.js";

const pryvaChain = {
  ...bscTestnet,
  rpcUrls: { default: { http: [CONFIG.rpcUrl] } },
  blockExplorers: { default: { name: "BscScan", url: CONFIG.explorerUrl } },
};

function Bridge({ bridge }) {
  const { ready, authenticated, login, logout, createWallet } = usePrivy();
  const { wallets } = useWallets();
  const connectingRef = useRef(null);
  const creatingRef = useRef(false);

  useEffect(() => {
    bridge.register({ login, logout });
  }, [bridge, login, logout]);

  useEffect(() => {
    if (!ready || !authenticated) return;
    const wallet =
      wallets.find((w) => w.walletClientType === "privy") || wallets[0];

    if (!wallet) {
      // createOnLogin normally handles this; belt and braces for users
      // who linked an external wallet first.
      if (!creatingRef.current) {
        creatingRef.current = true;
        createWallet()
          .catch((e) => bridge.log(`Wallet creation failed: ${e?.message || e}`, true))
          .finally(() => { creatingRef.current = false; });
      }
      return;
    }
    if (bridge.isConnectedTo(wallet.address)) return;
    if (connectingRef.current === wallet.address) return;
    connectingRef.current = wallet.address;

    (async () => {
      try {
        try { await wallet.switchChain(CONFIG.chainId); } catch { /* already on chain, or provider switch below */ }
        const eip1193 = await wallet.getEthereumProvider();
        await bridge.connectWithProvider(eip1193, {
          source: "privy",
          address: wallet.address,
          autoFaucet: true,
        });
      } catch (e) {
        bridge.log(`Privy wallet connect failed: ${e?.message || e}`, true);
      } finally {
        connectingRef.current = null;
      }
    })();
  }, [ready, authenticated, wallets, bridge, createWallet]);

  return null;
}

export function mountPrivy(bridge) {
  const el = document.getElementById("privy-root");
  if (!el || el.dataset.mounted) return;
  el.dataset.mounted = "1";
  createRoot(el).render(
    <PrivyProvider
      appId={CONFIG.privyAppId}
      config={{
        loginMethods: ["email", "google", "wallet"],
        appearance: {
          theme: "dark",
          accentColor: "#b6f34a",
          logo: `${window.location.origin}/pryva-mark.png`,
          landingHeader: "Log in or sign up",
          loginMessage: "Pay @anyone. Nobody sees amounts.",
          showWalletLoginFirst: false,
          walletChainType: "ethereum-only",
        },
        embeddedWallets: {
          ethereum: { createOnLogin: "users-without-wallets" },
          solana: { createOnLogin: "off" },
        },
        defaultChain: pryvaChain,
        supportedChains: [pryvaChain],
      }}
    >
      <Bridge bridge={bridge} />
    </PrivyProvider>,
  );
}

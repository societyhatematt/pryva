// Privy island: email / Google / wallet login with an embedded wallet.
// Mounted lazily from app.js only when VITE_PRIVY_APP_ID is set at build
// time, so the MetaMask-only build never downloads React or Privy.
// The embedded wallet EIP-1193 provider is bridged into the existing
// vanilla app.js connect flow, so every Pryva feature works unchanged.
import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { PrivyProvider, usePrivy, useWallets, useLogin } from "@privy-io/react-auth";
import { bscTestnet } from "viem/chains";
import { CONFIG } from "./config.js";
import { privyLoginMethods } from "./wallet-chain.js";

const pryvaChain = {
  ...bscTestnet,
  rpcUrls: { default: { http: [CONFIG.rpcUrl] } },
  blockExplorers: { default: { name: "BscScan", url: CONFIG.explorerUrl } },
};

function Bridge({ bridge }) {
  const { ready, authenticated, user, logout, createWallet } = usePrivy();
  const { login } = useLogin({ onError: (e) => {
    const msg = String(e?.message || e);
    if (/exited_auth_flow/i.test(msg)) return;
    if (/google|oauth|not allowed|not enabled/i.test(msg)) {
      bridge.log("Google sign in is not enabled for Pryva yet. Use email sign in instead.", true);
      return;
    }
    bridge.log(`Sign in failed: ${msg}`, true);
  } });
  const { wallets, ready: walletsReady } = useWallets();
  const connectingRef = useRef(null);
  const connectAttemptRef = useRef({ address: null, at: 0 });
  // One create attempt per authenticated session, ever. Reset only on logout.
  const createAttemptedForRef = useRef(null);
  const [retryTick, setRetryTick] = useState(0);

  useEffect(() => {
    bridge.register({ login, logout, authenticated, ready });
  }, [bridge, login, logout, authenticated, ready]);

  useEffect(() => {
    if (!ready) return;
    if (!authenticated) {
      createAttemptedForRef.current = null;
      connectAttemptRef.current = { address: null, at: 0 };
      return;
    }
    // Returning users: the embedded wallet is on the Privy user record
    // immediately, but useWallets() can lag a beat behind on session
    // restore. Never call createWallet while a linked embedded wallet
    // exists, that is what produced the repeated
    // "User already has an embedded wallet" toast. Just wait for
    // useWallets() to surface it, then auto-connect it below.
    const linkedEmbedded = (user?.linkedAccounts || []).find(
      (a) =>
        a?.type === "wallet" &&
        (a.walletClientType === "privy" || a.connectorType === "embedded"),
    );
    const wallet =
      wallets.find((w) => w.walletClientType === "privy") ||
      (linkedEmbedded
        ? wallets.find(
            (w) => w.address?.toLowerCase() === linkedEmbedded.address?.toLowerCase(),
          )
        : wallets[0]);

    if (!wallet) {
      if (linkedEmbedded || !walletsReady) return; // existing wallet still loading
      // Genuinely no wallet yet. createOnLogin normally handles this;
      // belt and braces for users who linked an external wallet first.
      // Wait briefly in case wallets are still hydrating, and attempt
      // creation at most once per user session.
      const sessionKey = user?.id || "session";
      if (createAttemptedForRef.current === sessionKey) return;
      const timer = setTimeout(() => {
        if (createAttemptedForRef.current === sessionKey) return;
        createAttemptedForRef.current = sessionKey;
        createWallet().catch((e) => {
          const msg = String(e?.message || e);
          // Already has one is the success path, not an error: the
          // wallet will appear via useWallets() and auto-connect.
          if (/already has an embedded wallet/i.test(msg)) return;
          bridge.log(`Wallet creation failed: ${msg}`, true);
        });
      }, 2500);
      return () => clearTimeout(timer);
    }
    if (bridge.isConnectedTo(wallet.address)) return;
    if (connectingRef.current === wallet.address) return;
    // Do not retry a failed connect in a loop as wallets re-render.
    const last = connectAttemptRef.current;
    if (last.address === wallet.address && Date.now() - last.at < 15000) return;
    connectAttemptRef.current = { address: wallet.address, at: Date.now() };
    connectingRef.current = wallet.address;

    (async () => {
      try {
        // Prewarm the embedded wallet provider immediately on session
        // restore so the first sign popup is not paying iframe/provider
        // startup. Skip switchChain entirely when already on BSC testnet.
        const eip1193 = await wallet.getEthereumProvider();
        const chainHex = await eip1193.request({ method: "eth_chainId" }).catch(() => null);
        if (!chainHex || parseInt(chainHex, 16) !== CONFIG.chainId) {
          try { await wallet.switchChain(CONFIG.chainId); } catch { /* provider switch below */ }
        }
        // Warm the signing path with a harmless read.
        eip1193.request({ method: "eth_accounts" }).catch(() => {});
        await bridge.connectWithProvider(eip1193, {
          source: "privy",
          address: wallet.address,
          autoFaucet: true,
        });
      } catch (e) {
        bridge.log(`Privy wallet connect failed: ${e?.message || e}`, true);
        // Session restore can race provider startup on fresh tabs.
        // Retry instead of sitting signed out until reload.
        connectAttemptRef.current = { address: null, at: 0 };
        setTimeout(() => setRetryTick((n) => n + 1), 3000);
      } finally {
        connectingRef.current = null;
      }
    })();
  }, [ready, authenticated, user, wallets, walletsReady, bridge, createWallet, retryTick]);

  return null;
}

async function fetchPrivyAppConfig() {
  // Public app config, no secret involved. Tells us which login methods
  // the dashboard actually enabled, so we never offer a Google button
  // that fails with "not allowed".
  try {
    const res = await fetch(`https://auth.privy.io/api/v1/apps/${CONFIG.privyAppId}`, {
      headers: { "privy-app-id": CONFIG.privyAppId },
      signal: AbortSignal.timeout(3500),
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

export async function mountPrivy(bridge) {
  const el = document.getElementById("privy-root");
  if (!el || el.dataset.mounted) return;
  el.dataset.mounted = "1";
  const loginMethods = privyLoginMethods(await fetchPrivyAppConfig());
  createRoot(el).render(
    <PrivyProvider
      appId={CONFIG.privyAppId}
      config={{
        loginMethods,
        appearance: {
          theme: "light",
          accentColor: "#211F26",
          logo: `${window.location.origin}/pryva-mark.png`,
          landingHeader: "Log in or sign up",
          loginMessage: "Pay @anyone. Nobody else sees amounts.",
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

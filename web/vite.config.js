import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// No COEP: it blocks Privy's embedded wallet iframe (auth.privy.io sends
// no CORP/COEP), breaking email wallet creation. FHE WASM falls back to
// single-threaded without isolation. COOP allow-popups for Google OAuth.
const isolationHeaders = {
  "Cross-Origin-Opener-Policy": "same-origin-allow-popups",
};

export default defineConfig({
  plugins: [react()],
  base: "./",
  server: { headers: isolationHeaders },
  preview: { headers: isolationHeaders, allowedHosts: true },
  build: {
    target: "es2022",
    chunkSizeWarningLimit: 4000,
  },
  optimizeDeps: {
    exclude: ["@fhevm/sdk"],
  },
});

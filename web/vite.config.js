import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Cross-origin isolation headers help the FHE WASM runtime use threads.
// On static hosting, set the same two headers for the site (see README).
const isolationHeaders = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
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

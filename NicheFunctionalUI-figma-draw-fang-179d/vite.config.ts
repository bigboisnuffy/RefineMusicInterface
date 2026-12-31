import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    allowedHosts: true,
    proxy: { "/api": "http://127.0.0.1:8765" },
    // Pre-transform the entry modules at server start so the first page load
    // doesn't pay for compiling every module on demand.
    warmup: {
      clientFiles: ["./src/main.tsx", "./src/App.tsx", "./src/Project.tsx", "./src/*.tsx", "./src/*.ts", "./src/styles.css", "./src/workbench.css"],
    },
  },
  optimizeDeps: {
    exclude: ["signalsmith-stretch"],
  },
});

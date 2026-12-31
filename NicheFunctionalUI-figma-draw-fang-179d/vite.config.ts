import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const ANALYSIS_PORT = 8765;

/** Run the Python analysis server alongside `npm run dev`. The app's import
    flow silently produced a blank chart whenever :8765 was not listening, so
    the backend is now the dev server's responsibility: it is started here if
    nothing answers yet and stopped when this process exits. A server that is
    already running (started by hand, or left over from an earlier session) is
    left alone — this never restarts or kills one it did not start. */
function analysisServer(): Plugin {
  let child: ChildProcess | null = null;
  const stop = () => {
    if (!child) return;
    child.kill();
    child = null;
  };
  return {
    name: "practice-room:analysis-server",
    configureServer(server) {
      const root = server.config.root;
      const python = join(root, process.platform === "win32" ? ".venv/Scripts/python.exe" : ".venv/bin/python");
      if (!existsSync(python)) {
        server.config.logger.warn(`analysis server not started: no virtualenv at ${python} — see analysis/requirements.txt`);
        return;
      }
      // Runs on every normal exit path, including Vite's own Ctrl+C handling.
      process.once("exit", stop);
      fetch(`http://127.0.0.1:${ANALYSIS_PORT}/api/health`, { signal: AbortSignal.timeout(1500) })
        .then((r) => { if (!r.ok) throw new Error(String(r.status)); })
        .then(() => server.config.logger.info(`analysis server already running on http://127.0.0.1:${ANALYSIS_PORT}`))
        .catch(() => {
          if (child) return;
          child = spawn(python, ["analysis/server.py"], { cwd: root, stdio: "ignore", windowsHide: true });
          // If the backend dies it is started again the next time the dev server
          // does; until one answers the app shows "waiting for the analysis engine".
          child.on("exit", () => { child = null; });
          child.on("error", () => { child = null; });
          server.config.logger.info(`analysis server starting on http://127.0.0.1:${ANALYSIS_PORT}`);
        });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), analysisServer()],
  server: {
    allowedHosts: true,
    proxy: { "/api": `http://127.0.0.1:${ANALYSIS_PORT}` },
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

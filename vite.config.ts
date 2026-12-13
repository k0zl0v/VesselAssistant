import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";

// `vite preview` (the Playwright e2e server) sends the same CSP the Tauri host applies, so e2e
// runs the bundle under it. Source of truth: src-tauri/tauri.conf.json app.security.csp.
const tauriCsp = (
  JSON.parse(readFileSync(new URL("./src-tauri/tauri.conf.json", import.meta.url), "utf8")) as {
    app: { security: { csp: Record<string, string> } };
  }
).app.security.csp;
const cspHeader = Object.entries(tauriCsp)
  .map(([directive, sources]) => `${directive} ${sources}`)
  .join("; ");

// @ts-expect-error process is a nodejs global
const host = process.env.TAURI_DEV_HOST;

// The commit the About screen shows (PROJ-0021/08): `VITE_GIT_SHA` from the release workflow,
// else the checkout's HEAD, else empty (a build from a tarball).
function gitSha(): string {
  // @ts-expect-error process is a nodejs global
  const fromEnv = process.env.VITE_GIT_SHA as string | undefined;
  if (fromEnv) return fromEnv;
  try {
    return execSync("git rev-parse HEAD", { stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
  } catch {
    return "";
  }
}

// https://vite.dev/config/
export default defineConfig(async () => ({
  plugins: [react()],
  define: {
    "import.meta.env.VITE_GIT_SHA": JSON.stringify(gitSha()),
  },

  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  //
  // 1. prevent Vite from obscuring rust errors
  clearScreen: false,
  // 2. tauri expects a fixed port, fail if that port is not available
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      // 3. tell Vite to ignore watching `src-tauri`
      ignored: ["**/src-tauri/**"],
    },
  },
  preview: {
    headers: { "Content-Security-Policy": cspHeader },
  },
}));

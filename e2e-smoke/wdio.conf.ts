import { spawn, type ChildProcess } from 'node:child_process';
import { connect } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

/** `npm run tauri build -- --debug --no-bundle` output; Windows-only runner, hence the `.exe`. */
const APPLICATION_PATH = path.resolve(here, '../src-tauri/target/debug/vessel-assistant.exe');

const TAURI_DRIVER_PORT = 4444;

interface TauriCapabilities extends WebdriverIO.Capabilities {
  'tauri:options': { application: string };
}

// WebdriverIO 9 opens a WebDriver BiDi session by default; through tauri-driver and
// msedgedriver that session is bound to an about:blank target instead of the app page.
const capabilities: TauriCapabilities = {
  browserName: 'wry',
  'tauri:options': { application: APPLICATION_PATH },
  'wdio:enforceWebDriverClassic': true,
};

let tauriDriver: ChildProcess | undefined;

/**
 * `tauri-driver` proxies WebDriver calls to `msedgedriver` (Windows WebView2) and forwards
 * them to the built app's window; one instance per wdio run, matching maxInstances: 1.
 */
function portOpen(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host: '127.0.0.1', port }, () => {
      socket.destroy();
      resolve(true);
    });
    socket.on('error', () => resolve(false));
  });
}

/**
 * Starts `tauri-driver` and waits until it listens. wdio's session request gives up after about
 * 1.5 s of ECONNREFUSED; in run 49158760285 port 4444 refused every attempt and the driver printed
 * nothing — the session request did not wait for the driver.
 */
async function onPrepare(): Promise<void> {
  tauriDriver = spawn('tauri-driver', ['--port', String(TAURI_DRIVER_PORT)], {
    stdio: [null, process.stdout, process.stderr],
  });
  let exited: string | null = null;
  tauriDriver.on('error', (e) => (exited = `tauri-driver failed to start: ${e.message}`));
  tauriDriver.on('exit', (code) => (exited = `tauri-driver exited with ${code} before listening`));
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (exited) throw new Error(exited);
    if (await portOpen(TAURI_DRIVER_PORT)) return;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`tauri-driver did not listen on ${TAURI_DRIVER_PORT} within 60 s`);
}

function onComplete(): void {
  tauriDriver?.kill();
}

export const config: WebdriverIO.Config = {
  runner: 'local',
  hostname: '127.0.0.1',
  port: TAURI_DRIVER_PORT,
  specs: ['./specs/**/*.spec.ts'],
  maxInstances: 1,
  capabilities: [capabilities],
  logLevel: 'info',
  framework: 'mocha',
  reporters: ['spec'],
  mochaOpts: {
    ui: 'bdd',
    timeout: 120_000,
  },
  onPrepare,
  onComplete,
};

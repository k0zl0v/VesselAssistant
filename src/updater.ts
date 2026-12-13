import { invoke } from '@tauri-apps/api/core';
import { check } from '@tauri-apps/plugin-updater';
import { checkForUpdate, type CheckOutcome, type UpdaterHost } from './services/UpdateService';

/** A captive or very slow network ends as «offline» instead of a check that never returns. */
export const CHECK_TIMEOUT_MS = 20_000;

/** `tauri-plugin-updater`: endpoint and public key are `plugins.updater` of `tauri.conf.json` (ADR-0016). */
export const tauriUpdater: UpdaterHost = {
  async check() {
    const update = await check({ timeout: CHECK_TIMEOUT_MS });
    if (!update) return null;
    return {
      version: update.version,
      currentVersion: update.currentVersion,
      notes: update.body ?? null,
      date: update.date ?? null,
      downloadAndInstall: (onEvent) => update.downloadAndInstall(onEvent),
    };
  },
  // `restart_app` (src-tauri/src/lib.rs): macOS has replaced the bundle and needs a new process.
  relaunch: () => invoke('restart_app'),
};

let startup: Promise<CheckOutcome> | null = null;

/** The one check of this launch; the start-up notice and the About screen share its outcome. */
export function startupUpdateCheck(host: UpdaterHost = tauriUpdater): Promise<CheckOutcome> {
  startup ??= checkForUpdate(host);
  return startup;
}

import { invoke } from '@tauri-apps/api/core';
import { version } from '../package.json';
import { getAppMode, type AppMode } from './appMode';

/** Reply of the `app_info` command (`src-tauri/src/diagnostics.rs`). */
export interface HostInfo {
  version: string;
  identifier: string;
  os: string;
  arch: string;
  db_path: string;
  demo_db_path: string;
  backups_dir: string;
  logs_dir: string;
}

/** Everything the About screen shows. */
export interface AppInfo {
  /** Version the bundle was built with (`package.json`, kept equal to Cargo.toml and tauri.conf.json). */
  version: string;
  /** Short commit SHA of the build, `null` when the build had no git. */
  commit: string | null;
  mode: AppMode;
  host: HostInfo;
}

export const ISSUES_URL = 'https://github.com/k0zl0v/VesselAssistant/issues/new?template=feedback.md';

export function buildCommit(): string | null {
  const sha = import.meta.env.VITE_GIT_SHA?.trim();
  return sha ? sha.slice(0, 12) : null;
}

export async function loadAppInfo(): Promise<AppInfo> {
  const host = await invoke<HostInfo>('app_info');
  return { version, commit: buildCommit(), mode: getAppMode(), host };
}

/**
 * Opens the native save dialog in the host and writes the diagnostics ZIP there.
 * Returns the saved path, or `null` when the dialog was cancelled.
 */
export async function collectDiagnostics(dbUrl: string, summary: string, fileName: string): Promise<string | null> {
  return await invoke<string | null>('collect_diagnostics', { db: dbUrl, summary, fileName });
}

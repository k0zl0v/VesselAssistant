/**
 * Update check and install (S-23, ADR-0016). The host is `tauri-plugin-updater` (`src/updater.ts`):
 * it reads `latest.json` of the latest GitHub release, verifies the minisign signature of the
 * package with the public key in `tauri.conf.json` and installs it. This module decides what the
 * operator sees: no connection is a calm state of a ship without internet, not a failure.
 */

/** Download events of `Update.downloadAndInstall` (`@tauri-apps/plugin-updater`). */
export type DownloadEvent =
  | { event: 'Started'; data: { contentLength?: number } }
  | { event: 'Progress'; data: { chunkLength: number } }
  | { event: 'Finished' };

export interface PendingUpdate {
  version: string;
  currentVersion: string;
  /** Release notes from `latest.json`. */
  notes: string | null;
  date: string | null;
  downloadAndInstall(onEvent: (e: DownloadEvent) => void): Promise<void>;
}

export interface UpdaterHost {
  /** `null` — the published version is not newer than the installed one. */
  check(): Promise<PendingUpdate | null>;
  /** macOS replaces the bundle in place and needs a restart; the Windows installer exits the app itself. */
  relaunch(): Promise<void>;
}

/** `offline` — no connection; `unavailable` — nothing published for this platform; `failed` — a real fault. */
export type UpdateProblem = 'offline' | 'unavailable' | 'failed';

export type CheckOutcome =
  | { kind: 'up_to_date' }
  | { kind: 'available'; update: PendingUpdate }
  | { kind: UpdateProblem; details: string };

export type InstallOutcome = { kind: 'installed' } | { kind: UpdateProblem; details: string };

export interface DownloadProgress {
  downloaded: number;
  /** `null` when the server sent no `Content-Length`. */
  total: number | null;
}

/**
 * Texts of the transport errors `reqwest` gives `tauri-plugin-updater` 2.14 (`Error::Reqwest`,
 * `Error::Network`): DNS, refused or reset connections, timeouts, a body cut off or replaced by a
 * captive portal page.
 */
const OFFLINE = [
  'error sending request',
  'dns error',
  'failed to lookup address',
  'connect error',
  'connection refused',
  'connection reset',
  'timed out',
  'network is unreachable',
  'no route to host',
  'error decoding response body',
];

/** `Error::ReleaseNotFound` (no `latest.json`, e.g. a 404) and `TargetNotFound`/`TargetsNotFound`. */
const UNAVAILABLE = ['could not fetch a valid release json', 'was not found in the response', 'were found in the response'];

export function classifyUpdateError(e: unknown): UpdateProblem {
  const text = (e instanceof Error ? e.message : String(e)).toLowerCase();
  if (OFFLINE.some((s) => text.includes(s))) return 'offline';
  if (UNAVAILABLE.some((s) => text.includes(s))) return 'unavailable';
  return 'failed';
}

function problem(e: unknown): { kind: UpdateProblem; details: string } {
  return { kind: classifyUpdateError(e), details: String(e) };
}

export async function checkForUpdate(host: UpdaterHost): Promise<CheckOutcome> {
  try {
    const update = await host.check();
    return update ? { kind: 'available', update } : { kind: 'up_to_date' };
  } catch (e) {
    return problem(e);
  }
}

export function progressAfter(p: DownloadProgress, e: DownloadEvent): DownloadProgress {
  switch (e.event) {
    case 'Started':
      return { downloaded: 0, total: e.data.contentLength ?? null };
    case 'Progress':
      return { ...p, downloaded: p.downloaded + e.data.chunkLength };
    default:
      return p;
  }
}

/** Whole percent, at most 100; `null` without a known size. */
export function progressPercent(p: DownloadProgress): number | null {
  if (!p.total) return null;
  return Math.min(100, Math.floor((p.downloaded * 100) / p.total));
}

/** Downloads, verifies and installs, then restarts; the app keeps running when anything fails. */
export async function installUpdate(
  host: UpdaterHost,
  update: PendingUpdate,
  onProgress: (p: DownloadProgress) => void,
): Promise<InstallOutcome> {
  let progress: DownloadProgress = { downloaded: 0, total: null };
  try {
    await update.downloadAndInstall((e) => {
      progress = progressAfter(progress, e);
      onProgress(progress);
    });
  } catch (e) {
    return problem(e);
  }
  await host.relaunch();
  return { kind: 'installed' };
}

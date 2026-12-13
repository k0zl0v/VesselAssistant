import { describe, expect, it, vi } from 'vitest';
import {
  checkForUpdate,
  classifyUpdateError,
  installUpdate,
  progressAfter,
  progressPercent,
  type DownloadEvent,
  type PendingUpdate,
  type UpdaterHost,
} from '../UpdateService';

// S-23 (PROJ-0021/09, ADR-0016): the app checks latest.json of the latest GitHub release; a new
// version is shown with its notes and installs on request; no connection is a calm state, not a
// failure. The host is the updater plugin in the app and a fake here.

function pending(overrides: Partial<PendingUpdate> = {}): PendingUpdate {
  return {
    version: '0.3.1',
    currentVersion: '0.3.0',
    notes: 'Fixes the SOF export.',
    date: '2027-01-10T09:00:00Z',
    downloadAndInstall: vi.fn(async () => undefined),
    ...overrides,
  };
}

function host(overrides: Partial<UpdaterHost> = {}): UpdaterHost & { relaunch: ReturnType<typeof vi.fn> } {
  return {
    check: async () => null,
    relaunch: vi.fn(async () => undefined),
    ...overrides,
  } as UpdaterHost & { relaunch: ReturnType<typeof vi.fn> };
}

/** Messages of tauri-plugin-updater 2.14 as the webview receives them (the error's Display text). */
const OFFLINE = [
  'error sending request for url (https://github.com/k0zl0v/VesselAssistant/releases/latest/download/latest.json)',
  'error sending request',
  'dns error: failed to lookup address information: nodename nor servname provided, or not known',
  'tcp connect error: Connection refused (os error 61)',
  'operation timed out',
  'Network is unreachable (os error 51)',
  'No route to host (os error 65)',
  'connection reset by peer',
  'error decoding response body',
];
const UNAVAILABLE = [
  'Could not fetch a valid release JSON from the remote',
  'the platform `darwin-aarch64` was not found in the response `platforms` object',
  'None of the fallback platforms `["windows-x86_64-nsis", "windows-x86_64"]` were found in the response `platforms` object',
];
const FAILED = [
  'signature verification failed',
  'The update was signed for version 0.3.1 but the update endpoint announced version 0.3.2.',
  'invalid updater binary format',
];

describe('update check: states the About screen and the start-up notice show (S-23)', () => {
  it('S-23: given a newer version in latest.json, when the check runs, then it is available with its version, the installed version and the notes', async () => {
    const update = pending();
    const outcome = await checkForUpdate(host({ check: async () => update }));
    expect(outcome).toEqual({ kind: 'available', update });
  });

  it('S-23: given latest.json of the installed version, when the check runs, then it is up to date', async () => {
    expect(await checkForUpdate(host())).toEqual({ kind: 'up_to_date' });
  });

  it.each(OFFLINE)('S-23: given no connection (%s), when the check runs, then the outcome is offline, not a failure', async (message) => {
    const outcome = await checkForUpdate(host({ check: async () => Promise.reject(message) }));
    expect(outcome).toEqual({ kind: 'offline', details: message });
  });

  it.each(UNAVAILABLE)('given no update information for this platform (%s), when the check runs, then it is unavailable, not a failure', async (message) => {
    const outcome = await checkForUpdate(host({ check: async () => Promise.reject(new Error(message)) }));
    expect(outcome).toEqual({ kind: 'unavailable', details: `Error: ${message}` });
  });

  it.each(FAILED)('given a broken update (%s), when the check runs, then it failed and carries the details', async (message) => {
    const outcome = await checkForUpdate(host({ check: async () => Promise.reject(message) }));
    expect(outcome).toEqual({ kind: 'failed', details: message });
  });

  it('given an error that is not a string, when it is classified, then its text decides and anything unknown is a failure', () => {
    expect(classifyUpdateError(new Error('Error sending request for URL'))).toBe('offline');
    expect(classifyUpdateError({ message: 'x' })).toBe('failed');
    expect(classifyUpdateError(undefined)).toBe('failed');
  });
});

describe('download progress (S-23)', () => {
  const started = (contentLength?: number): DownloadEvent => ({ event: 'Started', data: { contentLength } });
  const chunk = (chunkLength: number): DownloadEvent => ({ event: 'Progress', data: { chunkLength } });

  it('S-23: given the size from Started, when chunks arrive, then the percent grows to 100 and never beyond', () => {
    let p = progressAfter({ downloaded: 0, total: null }, started(1000));
    expect(p).toEqual({ downloaded: 0, total: 1000 });
    expect(progressPercent(p)).toBe(0);
    p = progressAfter(p, chunk(333));
    expect(progressPercent(p)).toBe(33);
    p = progressAfter(p, chunk(667));
    expect(p).toEqual({ downloaded: 1000, total: 1000 });
    expect(progressPercent(p)).toBe(100);
    p = progressAfter(p, chunk(10));
    expect(progressPercent(p)).toBe(100);
    expect(progressAfter(p, { event: 'Finished' })).toEqual(p);
  });

  it('given no size from the server, when chunks arrive, then bytes are counted and no percent is invented', () => {
    let p = progressAfter({ downloaded: 0, total: null }, started(undefined));
    p = progressAfter(p, chunk(2_500_000));
    expect(p).toEqual({ downloaded: 2_500_000, total: null });
    expect(progressPercent(p)).toBeNull();
    expect(progressPercent({ downloaded: 5, total: 0 })).toBeNull();
  });
});

describe('install (S-23)', () => {
  it('S-23: given an available update, when it is installed, then progress is reported, the update installs and the app restarts', async () => {
    const seen: number[] = [];
    const update = pending({
      downloadAndInstall: vi.fn(async (onEvent: (e: DownloadEvent) => void) => {
        onEvent({ event: 'Started', data: { contentLength: 200 } });
        onEvent({ event: 'Progress', data: { chunkLength: 100 } });
        onEvent({ event: 'Progress', data: { chunkLength: 100 } });
        onEvent({ event: 'Finished' });
      }),
    });
    const h = host();

    const result = await installUpdate(h, update, (p) => seen.push(p.downloaded));

    expect(result).toEqual({ kind: 'installed' });
    expect(seen).toEqual([0, 100, 200, 200]);
    expect(h.relaunch).toHaveBeenCalledTimes(1);
    expect((update.downloadAndInstall as ReturnType<typeof vi.fn>).mock.invocationCallOrder[0]).toBeLessThan(
      h.relaunch.mock.invocationCallOrder[0]!,
    );
  });

  it('S-23: given the connection drops during the download, when it is installed, then the outcome is offline and the app does not restart', async () => {
    const h = host();
    const update = pending({ downloadAndInstall: async () => Promise.reject('error sending request for url (x)') });
    expect(await installUpdate(h, update, () => undefined)).toEqual({ kind: 'offline', details: 'error sending request for url (x)' });
    expect(h.relaunch).not.toHaveBeenCalled();
  });

  it('given chunks without a Started event, when it is installed, then the bytes still count from zero', async () => {
    const seen: (number | null)[][] = [];
    const update = pending({
      downloadAndInstall: async (onEvent: (e: DownloadEvent) => void) => {
        onEvent({ event: 'Progress', data: { chunkLength: 7 } });
      },
    });
    await installUpdate(host(), update, (p) => seen.push([p.downloaded, p.total]));
    expect(seen).toEqual([[7, null]]);
  });

  it('given a signature that does not verify, when it is installed, then it failed and the app does not restart', async () => {
    const h = host();
    const update = pending({ downloadAndInstall: async () => Promise.reject('signature verification failed') });
    expect(await installUpdate(h, update, () => undefined)).toEqual({ kind: 'failed', details: 'signature verification failed' });
    expect(h.relaunch).not.toHaveBeenCalled();
  });
});

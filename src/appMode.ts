/**
 * Working database or demo sandbox (PROJ-0021/08). The demo voyage lives in its own SQLite file,
 * `vessel_assistant_demo.db` beside the working one (both registered with the same migrations in
 * `src-tauri/src/lib.rs`), so trying the app never adds a demo vessel, voyage or audit row to the
 * operator's data. The mode is per machine (localStorage) and switching it reloads the window:
 * every service, the session and the auto-backup timer start again on the other file.
 */
export type AppMode = 'work' | 'demo';

export const MODE_KEY = 'vessel-assistant.mode';
/** Set when the sandbox is entered; the first screen after sign-in seeds the demo voyage. */
export const DEMO_SEED_KEY = 'vessel-assistant.demo-seed-pending';

export const WORK_DB_URL = 'sqlite:vessel_assistant.db';
export const DEMO_DB_URL = 'sqlite:vessel_assistant_demo.db';

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export function getAppMode(): AppMode {
  return storage()?.getItem(MODE_KEY) === 'demo' ? 'demo' : 'work';
}

export function dbUrlFor(mode: AppMode): string {
  return mode === 'demo' ? DEMO_DB_URL : WORK_DB_URL;
}

/** Automatic snapshots of the sandbox go to their own folder: they never rotate the working ones. */
export function backupDirFor(mode: AppMode): string {
  return mode === 'demo' ? 'backups/demo' : 'backups';
}

export interface ModeSwitch {
  reload: () => void;
}

const defaultSwitch: ModeSwitch = { reload: () => window.location.reload() };

export function enterDemo(sw: ModeSwitch = defaultSwitch): void {
  storage()?.setItem(MODE_KEY, 'demo');
  storage()?.setItem(DEMO_SEED_KEY, '1');
  sw.reload();
}

export function leaveDemo(sw: ModeSwitch = defaultSwitch): void {
  storage()?.removeItem(MODE_KEY);
  storage()?.removeItem(DEMO_SEED_KEY);
  sw.reload();
}

/** True once per entry into the sandbox; clears the flag. */
export function takeDemoSeedRequest(): boolean {
  const s = storage();
  if (s?.getItem(DEMO_SEED_KEY) !== '1') return false;
  s.removeItem(DEMO_SEED_KEY);
  return true;
}

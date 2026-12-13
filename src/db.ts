import { TauriDb } from './services/db-tauri';
import type { Db } from './services/db';
import { dbUrlFor, getAppMode } from './appMode';

let cached: Promise<Db> | null = null;

/** Lazy singleton — opens the SQLite connection on first call: the working file or the demo sandbox. */
export function getDb(): Promise<Db> {
  if (!cached) {
    cached = TauriDb.open(dbUrlFor(getAppMode()));
  }
  return cached;
}

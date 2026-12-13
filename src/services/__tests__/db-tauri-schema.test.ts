import { beforeEach, describe, expect, it, vi } from 'vitest';

const host = vi.hoisted(() => ({
  invoke: vi.fn(),
  load: vi.fn(),
}));
vi.mock('@tauri-apps/api/core', () => ({ invoke: host.invoke }));
vi.mock('@tauri-apps/plugin-sql', () => ({ default: { load: host.load } }));

import { TauriDb } from '../db-tauri';
import { isAppError } from '../errors';

describe('TauriDb.open asks the host about the schema before plugin-sql migrates (S-22)', () => {
  beforeEach(() => {
    host.invoke.mockReset();
    host.load.mockReset();
    host.load.mockResolvedValue({});
  });

  it('S-22: given a database written by a newer build, when the app opens it, then plugin-sql never loads it and db.schema_newer is thrown', async () => {
    host.invoke.mockResolvedValue({ state: 'newer', applied: 18, known: 17 });

    const opened = TauriDb.open('sqlite:vessel_assistant.db');

    await expect(opened).rejects.toSatisfy((e) => isAppError(e) && e.code === 'db.schema_newer');
    expect(host.invoke).toHaveBeenCalledWith('db_schema_check', { db: 'sqlite:vessel_assistant.db' });
    expect(host.load).not.toHaveBeenCalled();
  });

  it('given a database this build knows, when the app opens it, then the check comes first and plugin-sql loads the same URL', async () => {
    host.invoke.mockResolvedValue({ state: 'known', applied: 17, known: 17 });

    const db = await TauriDb.open('sqlite:vessel_assistant_demo.db');

    expect(host.invoke).toHaveBeenCalledWith('db_schema_check', { db: 'sqlite:vessel_assistant_demo.db' });
    expect(host.load).toHaveBeenCalledWith('sqlite:vessel_assistant_demo.db');
    expect(host.invoke.mock.invocationCallOrder[0]).toBeLessThan(host.load.mock.invocationCallOrder[0]!);
    expect(db.url).toBe('sqlite:vessel_assistant_demo.db');
  });
});

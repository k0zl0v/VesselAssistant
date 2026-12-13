import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { en } from '../i18n/en';
import { describeError } from '../i18n/errors';
import { __resetForTests, setLang } from '../i18n/index';
import { ru } from '../i18n/ru';
import { AppError, type AppErrorCode } from '../services/errors';
import { CraneShiftService } from '../services/CraneShiftService';
import { OgvVesselService } from '../services/OgvVesselService';
import { openTestDb } from '../services/__tests__/helpers';

vi.mock('../errorReporting', () => ({ reportError: vi.fn(async () => undefined) }));

// Static gate on the error contract (PROJ-0021/04, Research/05 P2-1): a service rejects user
// input with an `AppError` whose code has a translation, never a bare `Error` the UI can only
// show as «Непредвиденная ошибка»; the UI never renders `String(e)`.
const SRC = join(__dirname, '..');
const read = (rel: string): string => readFileSync(join(SRC, rel), 'utf8');

/**
 * The bare `Error`s left on purpose, with the reason. A new one fails the test; removing one
 * from the code must remove it here too.
 */
const ALLOWED_BARE_ERRORS: Record<string, { count: number; why: string }> = {
  'CargoLotService.ts': { count: 1, why: '`OVERLOAD:<json>` — a programmatic marker AddLotForm turns into the overload panel' },
  'db-tauri.ts': { count: 3, why: 'wraps a plugin-sql failure; a database error is not user input and stays error.unexpected + log' },
  'DocumentEngine.ts': { count: 3, why: 'task 02 owns the file (being changed in parallel); voyage/vessel missing and the no-formula invariant' },
  'BackupService.ts': { count: 2, why: 'task 02 owns the file (being changed in parallel); a foreign schema_version and a broken envelope' },
};

function bareErrors(file: string): number {
  return (read(join('services', file)).match(/new Error\(/g) ?? []).length;
}

describe('error contract: services throw AppError, the UI shows describeError', () => {
  const services = readdirSync(join(SRC, 'services')).filter((f) => f.endsWith('.ts'));

  it('no service throws a bare Error outside the listed exceptions', () => {
    const found = Object.fromEntries(services.map((f) => [f, bareErrors(f)]).filter(([, n]) => (n as number) > 0));
    const allowed = Object.fromEntries(Object.entries(ALLOWED_BARE_ERRORS).map(([f, a]) => [f, a.count]));
    expect(found).toEqual(allowed);
  });

  it('every AppError code has an error.<code> text', () => {
    const codes = [...read('services/errors.ts').matchAll(/\|\s*'([a-z_]+\.[a-z_]+)'/g)].map((m) => m[1]!);
    expect(codes.length).toBeGreaterThan(40);
    const missing = codes.filter((c) => !(`error.${c}` in en));
    expect(missing).toEqual([]);
  });

  it('no UI file sets an error message from String(e) or e.message', () => {
    const offenders: string[] = [];
    const walk = (dir: string): void => {
      for (const entry of readdirSync(join(SRC, dir), { withFileTypes: true })) {
        const rel = join(dir, entry.name);
        if (entry.isDirectory()) {
          if (entry.name !== '__tests__') walk(rel);
        } else if (/\.tsx?$/.test(entry.name)) {
          read(rel)
            .split('\n')
            .forEach((line, i) => {
              // `details:` is the collapsed technical line under ErrorState; `technical()` feeds it.
              if (/details:|const technical/.test(line)) return;
              if (/set\w*\(\s*(String\(e|e instanceof Error \? e\.message)|message:\s*(String\(|e\.message|err\.message)/.test(line)) {
                offenders.push(`${rel}:${i + 1}`);
              }
            });
        }
      }
    };
    for (const dir of ['components', 'pages', 'shell']) walk(dir);
    expect(offenders).toEqual([]);
  });

  it('the input errors of task 04 reach the operator in Russian, never as «Непредвиденная ошибка»', async () => {
    setLang('ru');
    const db = await openTestDb();
    try {
      const barge = await new OgvVesselService(db)
        .addBargeReceipt({ voyage_id: 'v', ogv_hold_id: 'h', source_name: 'B', tons: 0 })
        .catch((e: unknown) => e);
      expect(describeError(barge)).toBe(ru['error.ogv.receipt_tons_invalid']);
      const date = await new CraneShiftService(db)
        .addMeasurement({ crane_id: 'c', mode: 'direct', measured_on: '2025-13-45', coefficient: 1.1 })
        .catch((e: unknown) => e);
      expect(describeError(date)).toBe(ru['error.crane.date_invalid'].replace('{value}', '2025-13-45'));
      const codes: AppErrorCode[] = ['sof.time_invalid', 'sof.date_invalid', 'discharge.tons_invalid', 'port.name_required', 'ogv.name_required'];
      for (const code of codes) expect(describeError(new AppError(code, { value: 'x' }))).not.toBe(ru['error.unexpected']);
    } finally {
      db.close();
      __resetForTests();
    }
  });
});

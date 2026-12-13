import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { browser, expect } from '@wdio/globals';
import { KAVKAZ_IV_HOLDS, KAVKAZ_IV_VESSEL_NAME } from '../../src/fixtures/kavkaz-iv';
import { en } from '../../src/i18n/en';
import { invokeIpc, readTextFileViaIpc, writeTextFileViaIpc } from '../tauri-ipc';

const DB = 'sqlite:vessel_assistant.db';
/** `@tauri-apps/api/path`'s `BaseDirectory.AppData` ordinal — see `tauri-ipc.ts`. */
const APP_DATA = 14;

const here = path.dirname(fileURLToPath(import.meta.url));
/** The identifier names the log folder; read from the config the app was built with (PROJ-0021/08). */
const IDENTIFIER = (
  JSON.parse(readFileSync(path.resolve(here, '../../src-tauri/tauri.conf.json'), 'utf8')) as { identifier: string }
).identifier;
const IMPORT_FIXTURE = path.resolve(here, '../../src/services/__tests__/fixtures/import/appendix-c-load-plan.xlsx');

/**
 * User-file targets outside `$HOME`, set by ci.yml: a folder on the runner's second volume
 * (`D:`, stands in for a USB drive such as `E:`) and a loopback SMB share (`\\localhost\...`).
 * Neither is in any static fs scope, so only plugin-dialog's runtime grant can open them.
 */
function targetDir(name: 'VA_SMOKE_LOCAL_DIR' | 'VA_SMOKE_SHARE_DIR'): string {
  const dir = process.env[name];
  if (!dir) throw new Error(`${name} is not set; ci.yml windows-smoke prepares it`);
  mkdirSync(dir, { recursive: true });
  return dir;
}

/** Answers the native file dialog the click just opened (e2e-smoke/native-dialog.ps1). */
function answerDialog(title: string, filePath: string): void {
  const out = execFileSync(
    'powershell.exe',
    ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.resolve(here, '../native-dialog.ps1'), '-Title', title, '-Path', filePath],
    { encoding: 'utf8', timeout: 60_000 },
  );
  console.log(out.trim());
}

async function rejection(p: Promise<unknown>): Promise<string> {
  return p.then(
    () => 'resolved',
    (e: unknown) => String(e),
  );
}

describe('Windows smoke: real Tauri host behind a wdio + tauri-driver session', () => {
  it('step 1: the window opens and migrations have run before the app renders', async () => {
    // `session.title` only paints once `SessionService.current()` resolved a SELECT against
    // `app_session` — impossible unless every migration up to 0005 already applied. A fresh
    // profile has no saved language, so the UI starts in English (src/i18n/index.ts).
    const heading = await browser.$(`h2=${en['session.title']}`);
    try {
      await heading.waitForExist({ timeout: 30_000 });
    } catch (error) {
      throw new Error(`session.title never rendered; window URL is ${await browser.getUrl()}: ${String(error)}`);
    }
  });

  it('step 2: _sqlx_migrations records exactly versions 1..N, one per file in src-tauri/migrations', async () => {
    const files = readdirSync(path.resolve(here, '../../src-tauri/migrations')).filter((f) => /^\d{4}_.+\.sql$/.test(f));
    const rows = await invokeIpc<{ version: number }[]>('plugin:sql|select', {
      db: DB,
      query: 'SELECT version FROM _sqlx_migrations ORDER BY version',
      values: [],
    });
    expect(rows.map((r) => r.version)).toEqual(files.map((_, i) => i + 1));
  });

  it('step 3 (hypothesis 10): write_text_file / read_text_file round-trip under $APPDATA/backups', async () => {
    await invokeIpc('plugin:fs|mkdir', { path: 'backups', options: { baseDir: APP_DATA, recursive: true } });
    const marker = `smoke-${Date.now()}`;
    await writeTextFileViaIpc('backups/smoke-test.txt', marker, APP_DATA);
    await expect(readTextFileViaIpc('backups/smoke-test.txt', APP_DATA)).resolves.toBe(marker);
  });

  it('step 4: execute_batch on the real pool rolls back an FK failure entirely', async () => {
    const vesselId = await browser.execute(() => crypto.randomUUID());
    await invokeIpc('plugin:sql|execute', {
      db: DB,
      query: 'INSERT INTO vessels (id, name) VALUES (?, ?)',
      values: [vesselId, KAVKAZ_IV_VESSEL_NAME],
    });
    const seeded = await invokeIpc<{ id: string }[]>('plugin:sql|select', {
      db: DB,
      query: 'SELECT id FROM vessels WHERE id = ?',
      values: [vesselId],
    });
    expect(seeded).toEqual([{ id: vesselId }]);

    const hold = KAVKAZ_IV_HOLDS[0];
    const holdId = await browser.execute(() => crypto.randomUUID());
    // Second statement references a voyage/cargo id that does not exist — the whole
    // batch, including the otherwise-valid `holds` insert, must roll back.
    await expect(
      invokeIpc('execute_batch', {
        db: DB,
        batch: [
          {
            sql: 'INSERT INTO holds (id, vessel_id, hold_no, volume_m3) VALUES (?, ?, ?, ?)',
            params: [holdId, vesselId, hold.hold_no, hold.volume_m3],
            expect_rows_affected: null,
          },
          {
            sql:
              'INSERT INTO hold_cargo_parameters (id, voyage_id, vessel_id, hold_id, cargo_id, sf) ' +
              'VALUES (?, ?, ?, ?, ?, ?)',
            params: [crypto.randomUUID(), 'missing-voyage', vesselId, holdId, 'missing-cargo', hold.sf],
            expect_rows_affected: null,
          },
        ],
      }),
    ).rejects.toBeTruthy();

    const holds = await invokeIpc<{ id: string }[]>('plugin:sql|select', {
      db: DB,
      query: 'SELECT id FROM holds WHERE vessel_id = ?',
      values: [vesselId],
    });
    expect(holds).toEqual([]);
  });

  it('step 5: plugin:log|log writes to the file target that app_info reports', async () => {
    const marker = `smoke-log-${Date.now()}`;
    await invokeIpc('plugin:log|log', { level: 3, message: marker });
    const logsDir = path.join(process.env.LOCALAPPDATA ?? '', IDENTIFIER, 'logs');
    const info = await invokeIpc<{ logs_dir: string; identifier: string }>('app_info', {});
    expect(info.identifier).toBe(IDENTIFIER);
    expect(path.normalize(info.logs_dir).toLowerCase()).toBe(path.normalize(logsDir).toLowerCase());
    const logPath = path.join(logsDir, 'vessel-assistant.log');
    await browser.waitUntil(
      async () => existsSync(logPath) && readFileSync(logPath, 'utf8').includes(marker),
      { timeout: 10_000, timeoutMsg: `log file at ${logPath} never contained marker ${marker}` },
    );
  });

  it('step 6: the CSP from tauri.conf.json refuses an inline script in the real webview', async () => {
    const outcome = await browser.execute(
      () =>
        new Promise<{ ran: boolean; violated: string | null }>((resolve) => {
          let violated: string | null = null;
          document.addEventListener('securitypolicyviolation', (e) => {
            violated = e.effectiveDirective;
          });
          const s = document.createElement('script');
          s.textContent = 'window.__cspInlineRan = true;';
          document.body.appendChild(s);
          setTimeout(() => resolve({ ran: (window as unknown as { __cspInlineRan?: boolean }).__cspInlineRan === true, violated }), 300);
        }),
    );
    expect(outcome).toEqual({ ran: false, violated: 'script-src-elem' });
  });

  it('step 7: the fs scope refuses a $HOME path no dialog has granted', async () => {
    const unpicked = path.join(os.homedir(), `va-smoke-unpicked-${Date.now()}.txt`);
    const writeErr = await rejection(
      browser.execute(async (target) => {
        const internals = (window as unknown as { __TAURI_INTERNALS__: { invoke: (c: string, a: unknown, o: unknown) => Promise<unknown> } }).__TAURI_INTERNALS__;
        await internals.invoke('plugin:fs|write_text_file', new TextEncoder().encode('x'), {
          headers: { path: encodeURIComponent(target), options: JSON.stringify({}) },
        });
      }, unpicked),
    );
    expect(writeErr).toMatch(/forbidden|not allowed/i);
    expect(existsSync(unpicked)).toBe(false);

    const secret = path.join(os.homedir(), `va-smoke-secret-${Date.now()}.txt`);
    writeFileSync(secret, 'not for the webview');
    try {
      const readErr = await rejection(invokeIpc('plugin:fs|read_text_file', { path: secret, options: {} }));
      expect(readErr).toMatch(/forbidden|not allowed/i);
    } finally {
      rmSync(secret, { force: true });
    }
  });

  it('step 8: an operator signs in through SessionGate', async () => {
    await (await browser.$('input.input')).setValue('Smoke Operator');
    await (await browser.$(`button=${en['session.start']}`)).click();
    await (await browser.$('[data-testid="nav-tools"]')).waitForExist({ timeout: 15_000 });
  });

  it('step 9: XLSX import reads a file picked on the SMB share (read_file via dialog scope)', async () => {
    const source = path.join(targetDir('VA_SMOKE_SHARE_DIR'), `import-${Date.now()}.xlsx`);
    copyFileSync(IMPORT_FIXTURE, source);
    await (await browser.$('[data-testid="nav-tools"]')).click();
    await (await browser.$('[data-testid="import-pick"]')).click();
    answerDialog(en['import.pick_dialog_title'], source);
    await (await browser.$('[data-testid="import-preview"]')).waitForExist({ timeout: 30_000 });
    await (await browser.$('[data-testid="import-apply"]')).click();
    await (await browser.$('[data-testid="import-applied"]')).waitForExist({ timeout: 30_000 });
  });

  it('step 10: the Load Plan export writes to the second volume (write_file via dialog scope)', async () => {
    const target = path.join(targetDir('VA_SMOKE_LOCAL_DIR'), `load-plan-${Date.now()}.xlsx`);
    await (await browser.$('[data-testid="nav-documents"]')).click();
    const generate = await browser.$('[data-testid="documents-generate"]');
    await generate.waitForEnabled({ timeout: 30_000 });
    await generate.click();
    answerDialog(en['export.dialog.title'], target);
    await (await browser.$('[data-testid="documents-revision"]')).waitForExist({ timeout: 30_000 });
    await browser.waitUntil(() => existsSync(target), { timeout: 10_000, timeoutMsg: `${target} was not written` });
    expect(readFileSync(target).subarray(0, 2).toString('latin1')).toBe('PK');
  });

  it('step 11: backup export writes to the SMB share, restore reads it back from the second volume', async () => {
    const saved = path.join(targetDir('VA_SMOKE_SHARE_DIR'), `backup-${Date.now()}.json`);
    await (await browser.$('[data-testid="nav-tools"]')).click();
    await (await browser.$('[data-testid="backup-export"]')).click();
    answerDialog(en['backup.dialog.save_title'], saved);
    await (await browser.$('[data-testid="backup-saved"]')).waitForExist({ timeout: 30_000 });
    const envelope = JSON.parse(readFileSync(saved, 'utf8')) as { tables?: Record<string, unknown[]> };
    expect(envelope.tables?.voyages?.length).toBeGreaterThan(0);

    const local = path.join(targetDir('VA_SMOKE_LOCAL_DIR'), path.basename(saved));
    copyFileSync(saved, local);
    await (await browser.$('[data-testid="backup-restore"]')).click();
    answerDialog(en['backup.dialog.open_title'], local);
    await (await browser.$('[data-testid="backup-confirm-confirm"]')).waitForExist({ timeout: 30_000 });
    await (await browser.$('[data-testid="backup-confirm-confirm"]')).click();
    await (await browser.$('[data-testid="backup-restored"]')).waitForExist({ timeout: 30_000 });
  });
});

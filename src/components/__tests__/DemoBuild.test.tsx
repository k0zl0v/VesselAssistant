/** @vitest-environment jsdom */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from '../../App';
import { DEMO_SEED_KEY, MODE_KEY } from '../../appMode';
import type { AppInfo } from '../../appInfo';
import { __resetForTests, getLang, setLang } from '../../i18n';
import { ru } from '../../i18n/ru';
import { AboutPage, type AboutHost } from '../../pages/AboutPage';
import { dumpAllTables } from '../../services/BackupService';
import { ReferenceService } from '../../services/ReferenceService';
import { openTestDb } from '../../services/__tests__/helpers';
import type { NodeDb } from '../../services/db-node';
import { DemoBanner, resetDemoSeedForTests } from '../../shell/DemoBanner';
import { ONBOARDING_KEY } from '../../shell/FirstRunWizard';
import { NavigationProvider } from '../../shell/navigation';
import { NewVoyageDialog } from '../../shell/NewVoyageDialog';
import { VoyageProvider } from '../../shell/VoyageContext';
import { SessionGate } from '../SessionGate';

const env = vi.hoisted(() => ({ db: null as unknown }));
vi.mock('../../db', () => ({ getDb: async () => env.db }));
vi.mock('../../autoBackup', () => ({ getAutoBackup: async () => ({ snapshot: async () => undefined }) }));

const FIXED = new Date('2026-12-13T16:42:33Z');

/** Node 26 has its own empty global `localStorage`; the WebView has a real one. */
function memoryStorage(): Storage {
  const items = new Map<string, string>();
  return {
    get length() {
      return items.size;
    },
    clear: () => items.clear(),
    getItem: (k) => items.get(k) ?? null,
    key: (i) => [...items.keys()][i] ?? null,
    removeItem: (k) => void items.delete(k),
    setItem: (k, v) => void items.set(k, String(v)),
  };
}

let db: NodeDb;

beforeAll(() => {
  vi.stubGlobal('localStorage', memoryStorage());
});

beforeEach(async () => {
  localStorage.clear();
  resetDemoSeedForTests();
  db = await openTestDb();
  env.db = db;
  setLang('ru');
});

afterEach(() => {
  cleanup();
  __resetForTests();
  db.close();
});

function shell(children: React.ReactNode) {
  return (
    <VoyageProvider>
      <NavigationProvider value={{ screen: 'load-plan', navigate: () => undefined }}>{children}</NavigationProvider>
    </VoyageProvider>
  );
}

describe('demo data live in a sandbox, not in the working database (PROJ-0021/08)', () => {
  it('S-20: given the working database, when the operator asks for the demo data, then the sandbox opens and the working database is unchanged', async () => {
    const vessel = await new ReferenceService(db).createVessel({ name: 'WORK VESSEL' });
    await new ReferenceService(db).createHold({ vessel_id: vessel.id, hold_no: 1, volume_m3: 1000 });
    const before = await dumpAllTables(db, FIXED);
    const onEnterDemo = vi.fn();
    const user = userEvent.setup();
    render(shell(<NewVoyageDialog onClose={() => undefined} mode="work" onEnterDemo={onEnterDemo} />));

    await user.click(await screen.findByTestId('voyage-open-demo'));

    expect(onEnterDemo).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('voyage-seed-demo')).toBeNull();
    expect(await dumpAllTables(db, FIXED)).toBe(before);
  });

  it('S-20: given the sandbox was just entered, when the shell mounts, then the demo voyage is loaded into the sandbox once and the banner offers the way back', async () => {
    localStorage.setItem(MODE_KEY, 'demo');
    localStorage.setItem(DEMO_SEED_KEY, '1');
    const onLeave = vi.fn();
    const user = userEvent.setup();
    render(shell(<DemoBanner mode="demo" onLeave={onLeave} />));

    expect(await screen.findByTestId('demo-banner')).toBeTruthy();
    await waitFor(async () => expect(await db.select(`SELECT voyage_no FROM voyages`)).toEqual([{ voyage_no: 'DEMO-001' }]));
    expect(localStorage.getItem(DEMO_SEED_KEY)).toBeNull();
    await waitFor(() => expect(screen.getByTestId('demo-banner').textContent).toContain(ru['demo.banner.text']));

    await user.click(screen.getByTestId('demo-leave'));
    expect(onLeave).toHaveBeenCalledTimes(1);
  });

  it('S-20: given the working database, when the shell mounts, then no demo banner is shown', async () => {
    render(shell(<DemoBanner mode="work" />));
    await waitFor(() => expect(screen.queryByTestId('demo-banner')).toBeNull());
  });
});

describe('first-run wizard: vessel → holds → cargoes → voyage (PROJ-0021/08)', () => {
  it('S-20: given an empty working database, when the operator walks vessel → holds → cargoes → voyage, then all four are created and the Load Plan of the voyage opens', async () => {
    const user = userEvent.setup();
    render(<App />);

    const wizard = await screen.findByTestId('first-run-wizard');
    await user.type(within(wizard).getByTestId('wizard-vessel-name'), 'MV NEW STORAGE');
    await user.click(within(wizard).getByTestId('wizard-next'));

    const count = within(wizard).getByTestId('wizard-hold-count');
    await user.clear(count);
    await user.type(count, '2');
    expect(within(wizard).getByTestId('wizard-next')).toHaveProperty('disabled', true);
    await user.type(within(wizard).getByTestId('wizard-hold-volume-1'), '8 000,5');
    await user.type(within(wizard).getByTestId('wizard-hold-volume-2'), '9000');
    await user.click(within(wizard).getByTestId('wizard-next'));

    await user.type(within(wizard).getByTestId('wizard-cargo-name-1'), 'WHEAT');
    await user.click(within(wizard).getByTestId('wizard-cargo-wheat-1'));
    await user.click(within(wizard).getByTestId('wizard-next'));

    expect(within(wizard).getByTestId('wizard-summary').textContent).toBe('MV NEW STORAGE: трюмов — 2, грузов — 1.');
    await user.type(within(wizard).getByTestId('wizard-voyage-no'), 'V-1');
    await user.click(within(wizard).getByTestId('wizard-finish'));

    await waitFor(() => expect(screen.queryByTestId('first-run-wizard')).toBeNull());
    expect(await db.select(`SELECT hold_no, volume_m3 FROM holds ORDER BY hold_no`)).toEqual([
      { hold_no: 1, volume_m3: 8000.5 },
      { hold_no: 2, volume_m3: 9000 },
    ]);
    expect(await db.select(`SELECT name, is_wheat FROM cargoes`)).toEqual([{ name: 'WHEAT', is_wheat: 1 }]);
    expect((await screen.findByTestId('voyage-heading')).textContent).toBe('Рейс V-1');
    expect(localStorage.getItem(ONBOARDING_KEY)).toBe('done');
  });

  it('S-20: given the wizard is open, when the operator skips it, then nothing is written and it does not come back', async () => {
    const user = userEvent.setup();
    const before = await dumpAllTables(db, FIXED);
    render(<App />);

    await user.click(await screen.findByTestId('wizard-skip'));

    expect(screen.queryByTestId('first-run-wizard')).toBeNull();
    expect(localStorage.getItem(ONBOARDING_KEY)).toBe('done');
    expect(await dumpAllTables(db, FIXED)).toBe(before);
  });

  it('S-20: given the wizard was done on this machine, when the app starts on an empty database, then the empty state is shown instead', async () => {
    localStorage.setItem(ONBOARDING_KEY, 'done');
    render(<App />);
    expect(await screen.findByTestId('voyage-empty-hint')).toBeTruthy();
    expect(screen.queryByTestId('first-run-wizard')).toBeNull();
  });

  it('S-20: given the sign-in screen, when the operator picks a language, then it applies before sign-in', async () => {
    const empty = await openTestDb({ session: null });
    const user = userEvent.setup();
    render(
      <SessionGate openDb={async () => empty}>
        <p>inside</p>
      </SessionGate>,
    );
    await screen.findByRole('heading', { name: ru['session.title'] });
    await user.click(screen.getByRole('button', { name: 'EN' }));
    expect(getLang()).toBe('en');
    expect(screen.queryByText('inside')).toBeNull();
    empty.close();
  });
});

const INFO: AppInfo = {
  version: '0.2.0',
  commit: '0123456789ab',
  mode: 'work',
  host: {
    version: '0.2.0',
    identifier: 'io.github.k0zl0v.vesselassistant',
    os: 'macos',
    arch: 'aarch64',
    db_path: '/Users/t/Library/Application Support/io.github.k0zl0v.vesselassistant/vessel_assistant.db',
    demo_db_path: '/Users/t/Library/Application Support/io.github.k0zl0v.vesselassistant/vessel_assistant_demo.db',
    backups_dir: '/Users/t/Library/Application Support/io.github.k0zl0v.vesselassistant/backups',
    logs_dir: '/Users/t/Library/Logs/io.github.k0zl0v.vesselassistant',
  },
};

function aboutHost(overrides: Partial<AboutHost> = {}): AboutHost & { collect: ReturnType<typeof vi.fn> } {
  return {
    loadInfo: async () => INFO,
    openDb: async () => db,
    revealDir: vi.fn(async () => undefined),
    collect: vi.fn(async () => '/Users/t/Desktop/diag.zip'),
    copy: vi.fn(async () => undefined),
    now: () => FIXED,
    ...overrides,
  } as AboutHost & { collect: ReturnType<typeof vi.fn> };
}

describe('About screen: version, commit, paths, diagnostics, report a problem (PROJ-0021/08)', () => {
  it('S-21: given the About screen, when it opens, then version, commit and the database, backup and log folders are shown, and the logs folder opens', async () => {
    const host = aboutHost();
    const user = userEvent.setup();
    render(<AboutPage host={host} />);

    expect((await screen.findByTestId('about-version')).textContent).toBe('0.2.0');
    expect(screen.getByTestId('about-commit').textContent).toBe('0123456789ab');
    expect(screen.getByTestId('about-db-path').textContent).toBe(INFO.host.db_path);
    expect(screen.getByTestId('about-backups-path').textContent).toBe(INFO.host.backups_dir);
    expect(screen.getByTestId('about-logs-path').textContent).toBe(INFO.host.logs_dir);
    await user.click(screen.getByTestId('about-open-logs'));
    expect(host.revealDir).toHaveBeenCalledWith(INFO.host.logs_dir);
  });

  it('S-21: given the demo sandbox, when About opens, then the sandbox database file is shown', async () => {
    render(<AboutPage host={aboutHost({ loadInfo: async () => ({ ...INFO, mode: 'demo' }) })} />);
    expect((await screen.findByTestId('about-db-path')).textContent).toBe(INFO.host.demo_db_path);
    expect(screen.getByTestId('about-mode').textContent).toBe(ru['about.mode.demo']);
  });

  it('S-21: given the About screen, when «Собрать диагностику» is pressed, then the host gets the database URL, a summary with the integrity check and a dated ZIP name', async () => {
    const host = aboutHost();
    const user = userEvent.setup();
    render(<AboutPage host={host} />);

    await user.click(await screen.findByTestId('about-collect'));

    await screen.findByTestId('about-collected');
    expect(host.collect).toHaveBeenCalledTimes(1);
    const [url, summary, fileName] = host.collect.mock.calls[0]!;
    expect(url).toBe('sqlite:vessel_assistant.db');
    expect(summary).toContain('VesselAssistant 0.2.0 (0123456789ab)');
    expect(summary).toContain('Integrity check: ok');
    expect(summary).toContain(`Database: working — ${INFO.host.db_path}`);
    expect(fileName).toBe('vesselassistant-diagnostics-0.2.0-20261213T164233Z.zip');
    expect(screen.getByTestId('about-collected').textContent).toContain('/Users/t/Desktop/diag.zip');
  });

  it('S-21: given the About screen, when «Сообщить о проблеме» is pressed, then the summary is copied and the issues address is shown as text', async () => {
    const host = aboutHost();
    const user = userEvent.setup();
    render(<AboutPage host={host} />);

    await user.click(await screen.findByTestId('about-report'));

    const result = await screen.findByTestId('about-report-result');
    expect(host.copy).toHaveBeenCalledWith(expect.stringContaining('Integrity check: ok'));
    expect(result.textContent).toContain(ru['about.report.copied']);
    expect(screen.getByTestId('about-issues-url').textContent).toBe(
      'https://github.com/k0zl0v/VesselAssistant/issues/new?template=feedback.md',
    );
    expect((screen.getByTestId('about-summary') as HTMLTextAreaElement).value).toContain('VesselAssistant 0.2.0');
  });

  it('S-21: given the clipboard refuses, when «Сообщить о проблеме» is pressed, then the summary stays on screen for a manual copy', async () => {
    const user = userEvent.setup();
    render(<AboutPage host={aboutHost({ copy: async () => Promise.reject(new Error('NotAllowedError')) })} />);

    await user.click(await screen.findByTestId('about-report'));

    expect((await screen.findByTestId('about-report-result')).textContent).toContain(ru['about.report.copy_failed']);
  });
});

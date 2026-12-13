/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { __resetForTests, setLang } from '../../i18n';
import { ru } from '../../i18n/ru';
import { THIN_NBSP } from '../../calc/round';
import { AppError } from '../../services/errors';
import type { ParsedLoadPlan } from '../../services/ImportService';
import { AutoBackupService } from '../../services/AutoBackupService';
import { MemoryBackupStore } from '../../services/BackupStore';
import { dumpAllTables } from '../../services/BackupService';
import { VoyageService } from '../../services/VoyageService';
import { NOOP_AUTO_BACKUP, openTestDb, seedReferenceData } from '../../services/__tests__/helpers';
import type { NodeDb } from '../../services/db-node';

const h = vi.hoisted(() => ({
  db: null as unknown,
  store: null as unknown,
  autoBackup: null as unknown,
  reload: vi.fn(async (_id?: string | null) => {}),
  navigate: vi.fn(),
  open: vi.fn(),
  save: vi.fn(),
  confirm: vi.fn(),
  readTextFile: vi.fn(),
  writeTextFile: vi.fn(),
  readFile: vi.fn(),
  parse: vi.fn(),
  apply: vi.fn(),
  voyageData: undefined as unknown,
}));

vi.mock('../../db', () => ({ getDb: async () => h.db }));
vi.mock('../../autoBackup', () => ({ getAutoBackup: async () => h.autoBackup ?? NOOP_AUTO_BACKUP }));
vi.mock('../../backupStore', () => ({
  TauriBackupStore: class {
    list = () => (h.store as MemoryBackupStore).list();
  },
}));
vi.mock('../../shell/VoyageContext', () => ({ useVoyage: () => ({ reload: h.reload, voyages: [], data: h.voyageData, isViewer: false }) }));
vi.mock('../../shell/navigation', () => ({ useNavigation: () => ({ screen: 'tools', navigate: h.navigate }) }));
// ExcelJS inside jsdom trips over cross-realm ArrayBuffers; the parser has its own tests in services/.
vi.mock('../../services/ImportService', () => ({
  ImportService: class {
    parseLoadPlan = h.parse;
    applyImport = h.apply;
  },
}));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: h.open, save: h.save, confirm: h.confirm, ask: h.confirm, message: h.confirm }));
vi.mock('@tauri-apps/plugin-fs', () => ({
  readTextFile: h.readTextFile,
  writeTextFile: h.writeTextFile,
  readFile: h.readFile,
}));

const { BackupPanel } = await import('../BackupPanel');
const { ImportPanel } = await import('../ImportPanel');
const { AuditLogPanel } = await import('../AuditLogPanel');
const { ProjectFilePanel } = await import('../ProjectFilePanel');
const { BackupService } = await import('../../services/BackupService');

let db: NodeDb;

beforeEach(async () => {
  db = await openTestDb();
  h.db = db;
  h.store = new MemoryBackupStore();
  h.autoBackup = null;
  h.voyageData = undefined;
  setLang('ru');
});

afterEach(() => {
  vi.clearAllMocks();
  __resetForTests();
  db.close();
});

describe('BackupPanel', () => {
  it('asks inline, with the numbers of the file, and restores without a native dialog or app reload', async () => {
    await seedReferenceData(db, { vesselName: 'SOURCE', holdNos: [1] });
    const json = await dumpAllTables(db, new Date('2026-09-24T12:00:00Z'));
    await (h.store as MemoryBackupStore).write('auto-2026-09-27T10-00-00-000Z-timer.json', '{}');
    h.open.mockResolvedValue('/backups/b.json');
    h.readTextFile.mockResolvedValue(json);
    const user = userEvent.setup();
    render(<BackupPanel />);

    expect(await screen.findByTestId('auto-backup-count')).toHaveTextContent('1 из 10 по таймеру, 0 перед действиями');
    await user.click(screen.getByTestId('backup-restore'));
    const panel = await screen.findByTestId('backup-confirm');
    expect(panel).toHaveTextContent('«b.json»');
    expect(panel).toHaveTextContent('рейсов 0, партий 0, операций 0');
    expect(panel).toHaveTextContent(ru['tools.backup.confirm.safety']);

    await user.click(screen.getByTestId('backup-confirm-confirm'));
    expect(await screen.findByTestId('backup-restored')).toBeInTheDocument();
    expect(h.reload).toHaveBeenCalledTimes(1);
    expect(h.confirm).not.toHaveBeenCalled();
    const vessels = await db.select<{ name: string }>(`SELECT name FROM vessels`);
    expect(vessels.map((v) => v.name)).toEqual(['SOURCE']);
  });

  it('cancelling the confirmation changes nothing', async () => {
    h.open.mockResolvedValue('/b.json');
    h.readTextFile.mockResolvedValue(await dumpAllTables(db));
    const user = userEvent.setup();
    render(<BackupPanel />);
    await user.click(screen.getByTestId('backup-restore'));
    await user.click(await screen.findByTestId('backup-confirm-cancel'));
    expect(screen.queryByTestId('backup-confirm')).toBeNull();
    expect(h.reload).not.toHaveBeenCalled();
  });

  it('a non-backup file is refused before any confirmation, in words, not String(e)', async () => {
    h.open.mockResolvedValue('/x.json');
    h.readTextFile.mockResolvedValue('{"hello": 1}');
    const user = userEvent.setup();
    render(<BackupPanel />);
    await user.click(screen.getByTestId('backup-restore'));
    const err = await screen.findByTestId('backup-error');
    expect(err).toHaveTextContent(ru['tools.backup.error.not_backup']);
    expect(screen.queryByTestId('backup-confirm')).toBeNull();
  });

  it('S-11: restoring the backup of another database through the panel takes the auto-copy of the current one, then replaces it', async () => {
    const source = await openTestDb();
    const fromA = await seedReferenceData(source, { vesselName: 'NORD STAR', holdNos: [1] });
    await new VoyageService(source, NOOP_AUTO_BACKUP).create({ vessel_id: fromA.vesselId, voyage_no: 'NS-S5' });
    const backupOfA = await dumpAllTables(source, new Date('2026-05-10T00:00:00Z'));
    source.close();

    const own = await seedReferenceData(db, { vesselName: 'OTHER SHIP', holdNos: [1] });
    await new VoyageService(db, NOOP_AUTO_BACKUP).create({ vessel_id: own.vesselId, voyage_no: 'OTHER-1' });
    const store = h.store as MemoryBackupStore;
    h.autoBackup = new AutoBackupService(db, store);
    h.open.mockResolvedValue('/backups/pc-a.json');
    h.readTextFile.mockResolvedValue(backupOfA);
    const user = userEvent.setup();
    render(<BackupPanel />);
    expect(await screen.findByTestId('auto-backup-count')).toHaveTextContent('0 из 10 по таймеру, 0 перед действиями');

    await user.click(screen.getByTestId('backup-restore'));
    expect(await screen.findByTestId('backup-confirm')).toHaveTextContent('рейсов 1, партий 0, операций 0');
    expect(await store.list()).toEqual([]);
    await user.click(screen.getByTestId('backup-confirm-confirm'));
    expect(await screen.findByTestId('backup-restored')).toHaveTextContent('pc-a.json');

    const names = (await store.list()).map((f) => f.name);
    expect(names).toHaveLength(1);
    expect(names[0]).toMatch(/^auto-.+-restore\.json$/);
    const autoCopy = JSON.parse(store.files.get(names[0]!)!) as { tables: { vessels: { name: string }[]; voyages: { voyage_no: string }[] } };
    expect(autoCopy.tables.vessels.map((v) => v.name)).toEqual(['OTHER SHIP']);
    expect(autoCopy.tables.voyages.map((v) => v.voyage_no)).toEqual(['OTHER-1']);
    expect((await db.select<{ name: string }>(`SELECT name FROM vessels`)).map((v) => v.name)).toEqual(['NORD STAR']);
    expect((await db.select<{ voyage_no: string }>(`SELECT voyage_no FROM voyages`)).map((v) => v.voyage_no)).toEqual(['NS-S5']);
    await waitFor(() => expect(screen.getByTestId('auto-backup-count')).toHaveTextContent('0 из 10 по таймеру, 1 перед действиями'));
    expect(h.reload).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['a file that is not a backup', '{"hello": 1}'],
    ['a backup file cut in the middle', '{"schema_version": 3, "exported_at": "2026-05-10T00:00:00.000Z", "tables": {"vessels": [{"id": "v-1", "na'],
  ])('S-11: %s is refused before any confirmation; no auto-copy, the database stays unchanged by dump', async (_name, content) => {
    await seedReferenceData(db, { vesselName: 'OTHER SHIP', holdNos: [1] });
    const at = new Date('2026-05-10T00:00:00Z');
    const before = await dumpAllTables(db, at);
    const store = h.store as MemoryBackupStore;
    h.autoBackup = new AutoBackupService(db, store);
    h.open.mockResolvedValue('/backups/broken.json');
    h.readTextFile.mockResolvedValue(content);
    const user = userEvent.setup();
    render(<BackupPanel />);

    await user.click(screen.getByTestId('backup-restore'));
    expect(await screen.findByTestId('backup-error')).toHaveTextContent(ru['tools.backup.error.not_backup']);
    expect(screen.queryByTestId('backup-confirm')).toBeNull();
    expect(screen.queryByTestId('backup-restored')).toBeNull();
    expect(await store.list()).toEqual([]);
    expect(await dumpAllTables(db, at)).toBe(before);
    expect(h.reload).not.toHaveBeenCalled();
  });

  it('export writes the envelope to the picked path', async () => {
    h.save.mockResolvedValue('/out/b.json');
    const user = userEvent.setup();
    render(<BackupPanel />);
    await user.click(screen.getByTestId('backup-export'));
    expect(await screen.findByTestId('backup-saved')).toHaveTextContent('/out/b.json');
    expect(h.writeTextFile).toHaveBeenCalledWith('/out/b.json', expect.stringContaining('"schema_version"'));
  });
});

describe('ImportPanel', () => {
  const parsed: ParsedLoadPlan = {
    sheet_name: 'PLAN',
    vessel_name: 'TEST VESSEL',
    voyage_no: 'IMP-1',
    loading_port: 'NOVO',
    discharging_port: null,
    holds: [
      { hold_no: 1, volume_m3: 10340.5, sf: 1.44, cargo_name: 'SFM', loaded_tons: 4082, discharged_tons: 0, protein_percent: null, protein_cell: 'T4', lots: [] },
      { hold_no: 2, volume_m3: 11187.3, sf: 1.226, cargo_name: 'WHEAT', loaded_tons: 7073, discharged_tons: 0, protein_percent: 12.0, protein_cell: 'T5', lots: [] },
    ],
    sheets: [
      { name: 'SOF', kind: 'sof', rows: 31 },
      { name: 'PLAN', kind: 'load_plan', rows: 38 },
      { name: 'NOTES', kind: 'other', rows: 2 },
    ],
    sof: {
      sheet_name: 'SOF',
      events: [],
      time_sheet: { shipping_company: null, cargo_description: null, charter_party: null },
      rejected: [{ sheet: 'SOF', cell: 'D24', hold_no: null, error: new AppError('import.sof_row_invalid', { value: '25:99' }) }],
    },
    ogv: null,
    crane: null,
  };

  it('previews the holds, warns about the row FR-19 rejects, applies and points the shell at the new voyage', async () => {
    h.open.mockResolvedValue('/in/plan.xlsx');
    h.readFile.mockResolvedValue(new Uint8Array([1]));
    h.parse.mockResolvedValue(parsed);
    h.apply.mockResolvedValue({
      voyage_id: 'v-1',
      rejected: [
        { sheet: 'PLAN', cell: 'T5', hold_no: 2, error: new AppError('protein.invalid', { value: 12 }) },
        { sheet: 'SOF', cell: 'D24', hold_no: null, error: new AppError('import.sof_row_invalid', { value: '25:99' }) },
      ],
      warnings: [{ sheet: 'PLAN', cell: 'K25', hold_no: 1, error: new AppError('import.source_unknown', { hold_no: 1 }) }],
      counts: { lots: 1, discharges: 0, sof_events: 0, ogv_receipts: 0, crane_measurements: 0, crane_shifts: 0 },
    });
    const user = userEvent.setup();
    render(<ImportPanel />);

    await user.click(screen.getByTestId('import-pick'));
    expect(await screen.findByTestId('import-preview')).toBeInTheDocument();
    expect(screen.getByTestId('import-hold-1').textContent).toContain(`4${THIN_NBSP}082.000`);
    expect(screen.getByTestId('import-hold-2')).toHaveClass('tools-row-rejected');
    expect(screen.getByTestId('import-will-reject')).toHaveTextContent('T5');
    // S-12: the preview counts the rows of each sheet it reads and the rows it cannot use.
    expect(screen.getByTestId('import-sheet-rows')).toHaveTextContent('SOF: 31 · PLAN: 38');
    expect(screen.getByTestId('import-sheet-rows')).not.toHaveTextContent('NOTES');
    expect(screen.getByTestId('import-unreadable')).toHaveTextContent(ru['import.preview.parse_errors'].replace('{count}', '1'));
    expect(screen.getByText('plan.xlsx')).toBeInTheDocument();

    await user.click(screen.getByTestId('import-apply'));
    await waitFor(() => expect(h.reload).toHaveBeenCalledWith('v-1'));
    expect(await screen.findByTestId('import-applied')).toHaveTextContent('IMP-1');
    const [holdRow, sofRow] = screen.getAllByTestId('import-rejected');
    expect(holdRow).toHaveTextContent('12');
    // S-12: the import log names the sheet, the cell and the reason.
    expect(holdRow).toHaveTextContent(
      ru['import.rejected_row']
        .replace('{sheet}', 'PLAN')
        .replace('{cell}', 'T5')
        .replace('{hold_no}', '2')
        .replace('{reason}', ru['error.protein.invalid'].replace('{value}', '12')),
    );
    // A SOF row belongs to no hold: sheet and cell only.
    expect(sofRow).toHaveTextContent(
      ru['import.rejected_cell']
        .replace('{sheet}', 'SOF')
        .replace('{cell}', 'D24')
        .replace('{reason}', ru['error.import.sof_row_invalid'].replace('{value}', '25:99')),
    );
    // P1-6: a hold imported without lot rows says so instead of passing silently.
    expect(screen.getByTestId('import-warning')).toHaveTextContent(
      ru['import.warning_row']
        .replace('{sheet}', 'PLAN')
        .replace('{cell}', 'K25')
        .replace('{hold_no}', '1')
        .replace('{reason}', ru['error.import.source_unknown'].replace('{hold_no}', '1')),
    );
    await user.click(screen.getByTestId('import-open-voyage'));
    expect(h.navigate).toHaveBeenCalledWith('load-plan');
  });

  it('an unreadable file shows an error card with collapsed details', async () => {
    h.open.mockResolvedValue('/in/broken.xlsx');
    h.readFile.mockResolvedValue(new Uint8Array([1, 2, 3]));
    h.parse.mockRejectedValue(new Error('Corrupted zip'));
    const user = userEvent.setup();
    render(<ImportPanel />);
    await user.click(screen.getByTestId('import-pick'));
    const err = await screen.findByTestId('import-error');
    expect(err).toHaveTextContent(ru['tools.import.error.read']);
    expect(err).toHaveTextContent(ru['error.unexpected']);
    expect(err.querySelector('details pre')).toHaveTextContent('Corrupted zip');
  });
});

describe('AuditLogPanel', () => {
  it('renders rows with action chips and filters by entity', async () => {
    await seedReferenceData(db, { vesselName: 'AUDITED', holdNos: [1] });
    await db.execute(
      `INSERT INTO voyages (id, vessel_id, voyage_no, status, created_at, updated_at)
       SELECT '11111111-2222-3333-4444-555555555555', id, 'AU-1', 'open', '2026-09-27', '2026-09-27' FROM vessels`,
    );
    await db.execute(`UPDATE voyages SET voyage_no = 'AU-2'`);
    const user = userEvent.setup();
    render(<AuditLogPanel />);

    const rows = await screen.findAllByTestId('audit-row');
    // Two voyage rows on top of the vessel, cargo and hold the seed inserted (audited since 0010).
    expect(rows).toHaveLength(5);
    expect(rows[0]).toHaveTextContent(ru['audit.action.update']);
    expect(rows[0]).toHaveTextContent('AU-1→AU-2');
    expect(rows[0]).toHaveTextContent('11111111');
    expect(rows[0]).toHaveTextContent('test-operator');

    await user.selectOptions(screen.getByTestId('audit-entity-filter'), 'voyages');
    expect(await screen.findAllByTestId('audit-row')).toHaveLength(2);
  });

  it('shows the empty state on a fresh database', async () => {
    render(<AuditLogPanel />);
    expect(await screen.findByTestId('audit-empty')).toHaveTextContent(ru['audit.empty.title']);
  });
});

describe('ProjectFilePanel (FR-15, S-10)', () => {
  async function seedVoyage(target: NodeDb, no: string) {
    const ref = await seedReferenceData(target, { vesselName: 'NORD STAR', holdNos: [1] });
    return new VoyageService(target, NOOP_AUTO_BACKUP).create({ vessel_id: ref.vesselId, voyage_no: no });
  }

  it('exports the selected voyage to the file the operator picks', async () => {
    const voyage = await seedVoyage(db, 'NS-9');
    h.voyageData = { voyage, vessel: { name: 'NORD STAR' } };
    h.save.mockResolvedValue('/out/voyage.json');
    const user = userEvent.setup();
    render(<ProjectFilePanel />);
    expect(screen.getByTestId('project-export')).toHaveTextContent(ru['tools.project.export'].replace('{voyage_no}', 'NS-9'));
    await user.click(screen.getByTestId('project-export'));
    expect(await screen.findByTestId('project-saved')).toHaveTextContent('/out/voyage.json');
    expect(h.save).toHaveBeenCalledWith(expect.objectContaining({ defaultPath: 'voyage-NORD_STAR-NS-9.json' }));
    const written = JSON.parse(h.writeTextFile.mock.calls[0]![1] as string);
    expect([written.kind, written.voyage.voyage_no, written.tables.voyages.length]).toEqual(['vessel-assistant/voyage', 'NS-9', 1]);
  });

  it('imports a voyage file after a confirmation that names the voyage, then opens it', async () => {
    const source = await openTestDb();
    try {
      const voyage = await seedVoyage(source, 'NS-7');
      const json = await new BackupService(source, NOOP_AUTO_BACKUP).exportVoyageToJson(voyage.id);
      h.open.mockResolvedValue('/in/ns-7.json');
      h.readTextFile.mockResolvedValue(json);
      const user = userEvent.setup();
      render(<ProjectFilePanel />);
      await user.click(screen.getByTestId('project-import'));
      expect(await screen.findByTestId('project-confirm')).toHaveTextContent('NS-7');
      expect(await db.select(`SELECT COUNT(*) AS n FROM voyages`)).toEqual([{ n: 0 }]);
      await user.click(screen.getByRole('button', { name: ru['tools.project.confirm.submit'] }));
      expect(await screen.findByTestId('project-imported')).toHaveTextContent('NS-7');
      expect(h.reload).toHaveBeenCalledWith(voyage.id);
      expect(await db.select(`SELECT voyage_no FROM voyages`)).toEqual([{ voyage_no: 'NS-7' }]);
    } finally {
      source.close();
    }
  });

  it('a full database backup picked as a voyage file is refused before anything happens', async () => {
    await seedVoyage(db, 'NS-1');
    h.open.mockResolvedValue('/in/backup.json');
    h.readTextFile.mockResolvedValue(await new BackupService(db, NOOP_AUTO_BACKUP).exportToJson());
    const user = userEvent.setup();
    render(<ProjectFilePanel />);
    await user.click(screen.getByTestId('project-import'));
    expect(await screen.findByTestId('project-error')).toHaveTextContent(ru['error.project.invalid']);
    expect(screen.queryByTestId('project-confirm')).toBeNull();
  });
});

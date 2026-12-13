/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ExcelJS from 'exceljs';
import { KAVKAZ_IV_HOLDS } from '../../../fixtures/kavkaz-iv';
import { __resetForTests, setLang, t } from '../../../i18n';
import { CargoLotService } from '../../../services/CargoLotService';
import type { DocumentRevision } from '../../../services/DocumentRevisionService';
import { OgvService } from '../../../services/OgvService';
import { VoyageService } from '../../../services/VoyageService';
import { NOOP_AUTO_BACKUP, openTestDb, TEST_SESSION } from '../../../services/__tests__/helpers';
import type { NodeDb } from '../../../services/db-node';
import { formatRevisionTime } from '../RevisionHistory';

const h = vi.hoisted(() => ({
  db: null as unknown,
  save: vi.fn(),
  writeFile: vi.fn(),
  reveal: vi.fn(),
}));

vi.mock('../../../db', () => ({ getDb: async () => h.db }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ save: h.save }));
vi.mock('@tauri-apps/plugin-fs', () => ({ writeFile: h.writeFile }));
vi.mock('@tauri-apps/plugin-opener', () => ({ revealItemInDir: h.reveal }));

const { DocumentsPage } = await import('../../../pages/DocumentsPage');
const { VoyageProvider } = await import('../../../shell/VoyageContext');

const EXPORT_DIR = '/exports/2026-05-03';
const EXPORT_FILE = 'Load Plan NORD STAR NS-01.xlsx';
// An export runs ExcelJS or pdf-lib + fontkit inside the jsdom worker. The PDF of the four
// documents takes ~0.7 s on an idle Apple-silicon Mac and 1.1-1.5 s on a GitHub ubuntu runner or a
// loaded machine, past Testing Library's default 1 s wait: CI runs 49135526775 and 49135992265 failed
// on it, and the same commit passed or failed by load alone. Every wait that spans an export
// uses EXPORT_WAIT; the suite timeout leaves room for two exports in one test.
const EXPORT_WAIT = { timeout: 15_000 };


/** End of S-4: NORD STAR, Appendix C holds 1–5 with one lot each, 1177 t out of hold 3 and 824 t out of hold 5. */
async function seedNordStarDischarged(db: NodeDb): Promise<string> {
  const vesselId = crypto.randomUUID();
  await db.execute(`INSERT INTO vessels (id, name) VALUES (?, 'NORD STAR')`, [vesselId]);
  const cargoIds = { SFM: crypto.randomUUID(), WHEAT: crypto.randomUUID() };
  for (const [name, id] of Object.entries(cargoIds)) {
    await db.execute(`INSERT INTO cargoes (id, name) VALUES (?, ?)`, [id, name]);
  }
  const voyage = await new VoyageService(db, NOOP_AUTO_BACKUP).create({ vessel_id: vesselId, voyage_no: 'NS-01' });
  for (const h of KAVKAZ_IV_HOLDS) {
    const holdId = crypto.randomUUID();
    await db.execute(`INSERT INTO holds (id, vessel_id, hold_no, volume_m3) VALUES (?, ?, ?, ?)`, [
      holdId, vesselId, h.hold_no, h.volume_m3,
    ]);
    await new CargoLotService(db).add({
      voyage_id: voyage.id,
      hold_id: holdId,
      cargo_id: cargoIds[h.cargo],
      source_vessel: `BARGE ${h.hold_no}`,
      sf: h.sf,
      planned_tons: h.loaded_tons,
      loaded_tons: h.loaded_tons,
      protein_percent: h.cargo === 'WHEAT' ? 12.5 : null,
    });
    if (h.discharged_tons > 0) {
      await new OgvService(db).discharge({ voyage_id: voyage.id, hold_id: holdId, tons: h.discharged_tons, event_date: '2026-05-03' });
    }
  }
  return voyage.id;
}

describe('Documents screen — export and revision history (S-9)', { timeout: 40_000 }, () => {
  let db: NodeDb;
  let voyageId: string;

  const documentRows = () => db.select<DocumentRevision>(`SELECT * FROM documents WHERE voyage_id = ?`, [voyageId]);

  async function openScreen(): Promise<ReturnType<typeof userEvent.setup>> {
    const user = userEvent.setup();
    render(
      <VoyageProvider>
        <DocumentsPage />
      </VoyageProvider>,
    );
    await screen.findByText(t('documents.revisions.empty.title'));
    expect(screen.queryAllByTestId('documents-revision')).toEqual([]);
    return user;
  }

  beforeEach(async () => {
    db = await openTestDb();
    h.db = db;
    voyageId = await seedNordStarDischarged(db);
    setLang('ru');
  });

  afterEach(() => {
    vi.clearAllMocks();
    __resetForTests();
    db.close();
  });

  it('S-9: the XLSX export saves the file and the history shows the revision — number, time, operator, path and size', async () => {
    h.save.mockResolvedValue(`${EXPORT_DIR}/${EXPORT_FILE}`);
    const user = await openScreen();

    await user.click(screen.getByTestId('documents-generate'));
    const item = await screen.findByTestId('documents-revision', {}, EXPORT_WAIT);

    expect(h.save).toHaveBeenCalledTimes(1);
    expect(h.save.mock.calls[0]![0]).toMatchObject({ defaultPath: EXPORT_FILE });
    expect(h.writeFile).toHaveBeenCalledTimes(1);
    const [path, bytes] = h.writeFile.mock.calls[0]! as [string, Uint8Array];
    expect(path).toBe(`${EXPORT_DIR}/${EXPORT_FILE}`);

    // The saved file is the S-9 workbook of this voyage.
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
    expect(wb.worksheets.map((s) => s.name)).toEqual(['NORD STAR', 'SOF', 'OGV', 'CRANE CORR.']);
    expect(wb.worksheets[0]!.getRow(7 + KAVKAZ_IV_HOLDS.length).getCell(7).value).toBeCloseTo(23683.955, 3);

    const rows = await documentRows();
    expect(rows).toHaveLength(1);
    const row = rows[0]!;
    expect(row).toMatchObject({
      revision: 1,
      document_type: 'load_plan',
      local_file_path: `${EXPORT_DIR}/${EXPORT_FILE}`,
      byte_size: bytes.byteLength,
      created_by: TEST_SESSION.operator_name,
    });

    expect(screen.getAllByTestId('documents-revision')).toHaveLength(1);
    expect(within(item).getByTestId('documents-revision-no')).toHaveTextContent('rev 1');
    expect(item).toHaveTextContent(formatRevisionTime(row.generated_at));
    expect(formatRevisionTime(row.generated_at)).toMatch(/^\d{2}\.\d{2}\.\d{4} \d{2}:\d{2}$/);
    expect(item).toHaveTextContent(t('documents.revisions.by', { name: TEST_SESSION.operator_name }));
    const file = within(item).getByTestId('documents-revision-file');
    expect(file).toHaveAttribute('title', `${EXPORT_DIR}/${EXPORT_FILE}`);
    expect(file).toHaveTextContent(EXPORT_FILE);
    expect(file).toHaveTextContent(EXPORT_DIR);
    expect(bytes.byteLength).toBeGreaterThan(1024);
    expect(item).toHaveTextContent(t('documents.revisions.size_kb', { n: Math.round(bytes.byteLength / 1024) }));
    expect(screen.queryByTestId('documents-export-error')).toBeNull();
  });

  it('S-9: a second export of the same voyage becomes rev 2 above rev 1', async () => {
    h.save.mockResolvedValueOnce(`${EXPORT_DIR}/first.xlsx`).mockResolvedValueOnce(`${EXPORT_DIR}/second.xlsx`);
    const user = await openScreen();

    await user.click(screen.getByTestId('documents-generate'));
    await screen.findByTestId('documents-revision', {}, EXPORT_WAIT);
    await waitFor(() => expect(screen.getByTestId('documents-generate')).toBeEnabled(), EXPORT_WAIT);
    await user.click(screen.getByTestId('documents-generate'));
    await waitFor(() => expect(screen.getAllByTestId('documents-revision')).toHaveLength(2), EXPORT_WAIT);

    const items = screen.getAllByTestId('documents-revision');
    expect(items.map((i) => within(i).getByTestId('documents-revision-no').textContent)).toEqual(['rev 2', 'rev 1']);
    expect(items.map((i) => within(i).getByTestId('documents-revision-file').getAttribute('title'))).toEqual([
      `${EXPORT_DIR}/second.xlsx`,
      `${EXPORT_DIR}/first.xlsx`,
    ]);
  });

  it('S-9: a save dialog closed without a file creates no file and records no revision', async () => {
    h.save.mockResolvedValue(null);
    const user = await openScreen();

    await user.click(screen.getByTestId('documents-generate'));
    await waitFor(() => expect(h.save).toHaveBeenCalledTimes(1), EXPORT_WAIT);
    await waitFor(() => expect(screen.getByTestId('documents-generate')).toBeEnabled(), EXPORT_WAIT);

    expect(h.writeFile).not.toHaveBeenCalled();
    expect(await documentRows()).toEqual([]);
    expect(screen.queryAllByTestId('documents-revision')).toEqual([]);
    expect(screen.getByText(t('documents.revisions.empty.title'))).toBeInTheDocument();
    expect(screen.queryByTestId('documents-export-error')).toBeNull();
  });

  it('S-9: the PDF export saves the four documents in one PDF file and records a documents_pdf revision', async () => {
    h.save.mockResolvedValue(`${EXPORT_DIR}/Documents NORD STAR NS-01.pdf`);
    const user = await openScreen();

    await user.click(screen.getByTestId('documents-export-documents_pdf'));
    const item = await screen.findByTestId('documents-revision', {}, EXPORT_WAIT);

    expect(h.save.mock.calls[0]![0]).toMatchObject({
      defaultPath: 'Documents NORD STAR NS-01.pdf',
      filters: [{ name: 'PDF', extensions: ['pdf'] }],
    });
    const [, bytes] = h.writeFile.mock.calls[0]! as [string, Uint8Array];
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe('%PDF-');
    const [row] = await documentRows();
    expect(row).toMatchObject({ revision: 1, document_type: 'documents_pdf', byte_size: bytes.byteLength });
    expect(item).toHaveTextContent(t('documents.revisions.kind.documents_pdf'));
    expect(within(item).getByTestId('documents-revision-file')).toHaveAttribute('title', `${EXPORT_DIR}/Documents NORD STAR NS-01.pdf`);
  });

  it('S-9: the SOF PDF for signature and the cargo origin report are their own revision kinds', async () => {
    h.save
      .mockResolvedValueOnce(`${EXPORT_DIR}/SOF NORD STAR NS-01.pdf`)
      .mockResolvedValueOnce(`${EXPORT_DIR}/Cargo Origin NORD STAR NS-01.xlsx`);
    const user = await openScreen();

    await user.click(screen.getByTestId('documents-export-sof_pdf'));
    await screen.findByTestId('documents-revision', {}, EXPORT_WAIT);
    await user.click(screen.getByTestId('documents-export-cargo_origin_xlsx'));
    await waitFor(() => expect(screen.getAllByTestId('documents-revision')).toHaveLength(2), EXPORT_WAIT);

    expect(h.save.mock.calls.map((c) => (c[0] as { defaultPath: string }).defaultPath)).toEqual([
      'SOF NORD STAR NS-01.pdf',
      'Cargo Origin NORD STAR NS-01.xlsx',
    ]);
    expect((await documentRows()).map((r) => r.document_type).sort()).toEqual(['cargo_origin_xlsx', 'sof_pdf']);
  });

  it('NFR-13: the document language starts as the UI language; the picker switches the workbook to English', async () => {
    h.save.mockResolvedValueOnce(`${EXPORT_DIR}/ru.xlsx`).mockResolvedValueOnce(`${EXPORT_DIR}/en.xlsx`);
    const user = await openScreen();
    expect(screen.getByTestId('doc-lang-ru')).toHaveAttribute('aria-pressed', 'true');

    const headerOf = async (call: number): Promise<unknown> => {
      const bytes = h.writeFile.mock.calls[call]![1] as Uint8Array;
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
      return wb.worksheets[0]!.getCell('A6').value;
    };

    await user.click(screen.getByTestId('documents-generate'));
    await screen.findByTestId('documents-revision', {}, EXPORT_WAIT);
    expect(await headerOf(0)).toBe('Трюм');

    await user.click(screen.getByTestId('doc-lang-en'));
    expect(screen.getByTestId('doc-lang-en')).toHaveAttribute('aria-pressed', 'true');
    await waitFor(() => expect(screen.getByTestId('documents-generate')).toBeEnabled(), EXPORT_WAIT);
    await user.click(screen.getByTestId('documents-generate'));
    await waitFor(() => expect(h.writeFile).toHaveBeenCalledTimes(2), EXPORT_WAIT);
    expect(await headerOf(1)).toBe('Hold');
  });

  it('FR-11: given the Documents screen in Russian, when the audit log is exported, then it is Russian; after the picker switches to English, the next one is English', async () => {
    h.save.mockResolvedValueOnce(`${EXPORT_DIR}/audit-ru.xlsx`).mockResolvedValueOnce(`${EXPORT_DIR}/audit-en.xlsx`);
    const user = await openScreen();

    const sheetOf = async (call: number): Promise<ExcelJS.Worksheet> => {
      const bytes = h.writeFile.mock.calls[call]![1] as Uint8Array;
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
      return wb.worksheets[0]!;
    };

    await user.click(screen.getByTestId('audit-export'));
    await waitFor(() => expect(h.writeFile).toHaveBeenCalledTimes(1), EXPORT_WAIT);
    const ruSheet = await sheetOf(0);
    expect(ruSheet.name).toBe('ЖУРНАЛ АУДИТА');
    expect(ruSheet.getCell('A1').value).toBe('Журнал аудита — т/х NORD STAR, рейс № NS-01');
    expect(ruSheet.getCell('D4').value).toBe('Действие');
    expect(ruSheet.getCell('D5').value).toBe('создание');

    await user.click(screen.getByTestId('doc-lang-en'));
    await waitFor(() => expect(screen.getByTestId('audit-export')).toBeEnabled(), EXPORT_WAIT);
    await user.click(screen.getByTestId('audit-export'));
    await waitFor(() => expect(h.writeFile).toHaveBeenCalledTimes(2), EXPORT_WAIT);
    const enSheet = await sheetOf(1);
    expect(enSheet.name).toBe('AUDIT LOG');
    expect(enSheet.getCell('D4').value).toBe('Action');
    expect(enSheet.getCell('D5').value).toBe('created');
    expect((await documentRows()).map((r) => r.document_type)).toEqual(['audit_log', 'audit_log']);
  });
});

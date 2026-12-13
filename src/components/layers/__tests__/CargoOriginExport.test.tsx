/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ExcelJS from 'exceljs';
import { __resetForTests, setLang } from '../../../i18n';
import { CargoLotService } from '../../../services/CargoLotService';
import type { DocumentRevision } from '../../../services/DocumentRevisionService';
import { OgvService } from '../../../services/OgvService';
import { VoyageService } from '../../../services/VoyageService';
import { NOOP_AUTO_BACKUP, openTestDb, seedReferenceData } from '../../../services/__tests__/helpers';
import type { NodeDb } from '../../../services/db-node';

const h = vi.hoisted(() => ({ db: null as unknown, save: vi.fn(), writeFile: vi.fn() }));
vi.mock('../../../db', () => ({ getDb: async () => h.db }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ save: h.save }));
vi.mock('@tauri-apps/plugin-fs', () => ({ writeFile: h.writeFile }));

const { CargoOriginExport } = await import('../CargoOriginExport');

// The export runs ExcelJS or pdf-lib + fontkit inside the jsdom worker: the PDF took 0.92-0.97 s
// on a loaded Mac, at the edge of Testing Library's default 1 s wait (the same wait failed the PDF
// test of RevisionHistory.test.tsx on CI). Every wait that spans an export uses EXPORT_WAIT.
const EXPORT_WAIT = { timeout: 15_000 };

describe('S-6 step 3: the cargo origin report is exported from the layers screen', { timeout: 30_000 }, () => {
  let db: NodeDb;
  let voyageId: string;

  /** End of S-5: DIANA MARIA 1600 t, VELES 1200 t on top; discharges of 500 t and 900 t. */
  beforeEach(async () => {
    db = await openTestDb();
    h.db = db;
    const seed = await seedReferenceData(db, { vesselName: 'NORD STAR', holdNos: [1], cargoName: 'WHEAT' });
    voyageId = (await new VoyageService(db, NOOP_AUTO_BACKUP).create({ vessel_id: seed.vesselId, voyage_no: 'NS-S6' })).id;
    for (const [source_vessel, tons] of [['DIANA MARIA', 1600], ['VELES', 1200]] as const) {
      await new CargoLotService(db).add({
        voyage_id: voyageId, hold_id: seed.holdIds[0]!, cargo_id: seed.cargoId, source_vessel,
        protein_percent: 12.5, sf: 1.25, planned_tons: tons, loaded_tons: tons,
      });
    }
    await new OgvService(db).discharge({ voyage_id: voyageId, hold_id: seed.holdIds[0]!, tons: 500, event_date: '2026-05-01' });
    await new OgvService(db).discharge({ voyage_id: voyageId, hold_id: seed.holdIds[0]!, tons: 900, event_date: '2026-05-02' });
  });

  afterEach(() => {
    vi.clearAllMocks();
    __resetForTests();
    db.close();
  });

  it('S-6: XLSX in the UI language with the screen values — DIANA MARIA 1400.000, VELES 0.000', async () => {
    setLang('ru');
    h.save.mockResolvedValue('/exports/origin.xlsx');
    const user = userEvent.setup();
    render(<CargoOriginExport voyage_id={voyageId} voyage_no="NS-S6" vessel_name="NORD STAR" />);

    await user.click(screen.getByTestId('layers-origin-xlsx'));
    await waitFor(() => expect(h.writeFile).toHaveBeenCalledTimes(1), EXPORT_WAIT);

    expect(h.save.mock.calls[0]![0]).toMatchObject({ defaultPath: 'Cargo Origin NORD STAR NS-S6.xlsx' });
    const bytes = h.writeFile.mock.calls[0]![1] as Uint8Array;
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
    const sheet = wb.worksheets[0]!;
    expect(sheet.getCell('A1').value).toBe('ОТЧЁТ О ПРОИСХОЖДЕНИИ ГРУЗА');
    const remains: unknown[][] = [];
    sheet.eachRow((row) => {
      if (row.getCell(1).value === 'DIANA MARIA' || row.getCell(1).value === 'VELES') remains.push([row.getCell(1).value, row.getCell(5).value]);
    });
    expect(remains).toEqual([
      ['DIANA MARIA', 1400],
      ['VELES', 0],
    ]);
    await waitFor(async () =>
      expect((await db.select<DocumentRevision>(`SELECT * FROM documents`)).map((r) => r.document_type)).toEqual(['cargo_origin_xlsx']),
      EXPORT_WAIT,
    );
  });

  it('S-6: PDF of the same report', async () => {
    h.save.mockResolvedValue('/exports/origin.pdf');
    const user = userEvent.setup();
    render(<CargoOriginExport voyage_id={voyageId} voyage_no="NS-S6" vessel_name="NORD STAR" />);

    await user.click(screen.getByTestId('layers-origin-pdf'));
    await waitFor(() => expect(h.writeFile).toHaveBeenCalledTimes(1), EXPORT_WAIT);
    expect(h.save.mock.calls[0]![0]).toMatchObject({ filters: [{ name: 'PDF', extensions: ['pdf'] }] });
    const bytes = h.writeFile.mock.calls[0]![1] as Uint8Array;
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe('%PDF-');
    expect(screen.queryByTestId('layers-origin-error')).toBeNull();
  });
});

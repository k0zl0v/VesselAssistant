import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import ExcelJS from 'exceljs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { localDateTime } from '../../calc/timeZone';
import { KAVKAZ_IV_TOTALS, KAVKAZ_IV_VESSEL_NAME } from '../../fixtures/kavkaz-iv';
import { CalculationService } from '../CalculationService';
import { CraneShiftService } from '../CraneShiftService';
import type { NodeDb } from '../db-node';
import { isAppError } from '../errors';
import { ImportService, type ImportResult } from '../ImportService';
import { OgvVesselService } from '../OgvVesselService';
import { machineTimeZone } from '../PortService';
import { SofService } from '../SofService';
import { declaredUnpackedBytes, IMPORT_MAX_SHEET_ROWS } from '../xlsxLimits';
import { FIXTURE_OGV, FIXTURE_SOF_EVENTS } from './fixtures/import/build-load-plan';
import { NOOP_AUTO_BACKUP, openTestDb } from './helpers';

const SOURCE_FILE = fileURLToPath(new URL('./fixtures/import/appendix-c-load-plan.xlsx', import.meta.url));
const NOW = new Date('2026-05-10T09:00:00Z');
const TODAY = localDateTime(NOW, machineTimeZone()).date;

function fixture(): Uint8Array {
  const buf = readFileSync(SOURCE_FILE);
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
}

/** The committed fixture after `edit` on its sheets, by name. */
async function edited(edit: (sheet: (name: string) => ExcelJS.Worksheet, wb: ExcelJS.Workbook) => void): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  const src = fixture();
  await wb.xlsx.load(src.buffer.slice(src.byteOffset, src.byteOffset + src.byteLength) as ArrayBuffer);
  edit((name) => wb.getWorksheet(name)!, wb);
  return new Uint8Array((await wb.xlsx.writeBuffer()) as ArrayBuffer);
}

const codes = (rows: ImportResult['rejected']) => rows.map((r) => [r.sheet, r.cell, r.hold_no, isAppError(r.error) && r.error.code]);

describe('FR-12, S-12: every sheet of the working file is imported', () => {
  let db: NodeDb;
  let importer: ImportService;
  beforeEach(async () => {
    db = await openTestDb();
    importer = new ImportService(db, NOOP_AUTO_BACKUP);
  });
  afterEach(() => db.close());

  const run = async (bytes: Uint8Array = fixture()) => importer.applyImport(await importer.parseLoadPlan(bytes), NOW);

  it('S-12: the preview counts the rows of each sheet', async () => {
    const parsed = await importer.parseLoadPlan(fixture());
    expect(parsed.sheets.map((s) => [s.name, s.kind])).toEqual([
      ['SOF', 'sof'], [KAVKAZ_IV_VESSEL_NAME, 'load_plan'], ['OGV', 'ogv'], ['CRANE CORR.', 'crane'],
    ]);
    expect(parsed.sheets.every((s) => s.rows > 0)).toBe(true);
    expect(parsed.sof!.events).toHaveLength(FIXTURE_SOF_EVENTS.length);
    expect(parsed.ogv!.discharges).toHaveLength(2);
    expect(parsed.crane!.shifts).toHaveLength(8);
  });

  it('S-12: on board 23683.955, discharged 2001.000, TotalEmpty98 15881.924; the log has no rejected row; wheat without protein is imported and said so', async () => {
    const result = await run();
    expect(result.rejected).toEqual([]);
    // The working file gives no protein for the wheat (holds 2 and 4): imported without a value.
    expect(codes(result.warnings)).toEqual([
      [KAVKAZ_IV_VESSEL_NAME, 'T5', 2, 'import.protein_missing'],
      [KAVKAZ_IV_VESSEL_NAME, 'T7', 4, 'import.protein_missing'],
    ]);
    expect(await db.select(`SELECT DISTINCT protein_percent FROM cargo_lots`)).toEqual([{ protein_percent: null }]);
    const { totals } = await new CalculationService(db).calculate(result.voyage_id);
    expect(totals.on_board).toBeCloseTo(KAVKAZ_IV_TOTALS.on_board, 3);
    expect(totals.total_discharged).toBeCloseTo(2001, 3);
    expect(totals.total_empty_98).toBeCloseTo(KAVKAZ_IV_TOTALS.total_empty_98, 3);
    expect(result.counts).toEqual({ lots: 10, discharges: 2, sof_events: 8, ogv_receipts: 8, crane_measurements: 38, crane_shifts: 8 });
  });

  it('S-12: the discharges 1177.000 (hold 3) and 824.000 (hold 5) carry the date of the OGV sheet, not the import day, and name their OGV hold', async () => {
    const result = await run();
    expect(
      await db.select(
        `SELECT h.hold_no, o.tons, o.event_date, o.time_from, oh.hold_no AS ogv_hold_no
           FROM operations o JOIN holds h ON h.id = o.source_hold
           JOIN ogv_receipts r ON r.operation_id = o.id JOIN ogv_holds oh ON oh.id = r.ogv_hold_id
          WHERE o.voyage_id = ? AND o.type = 'discharge' ORDER BY h.hold_no`,
        [result.voyage_id],
      ),
    ).toEqual([
      { hold_no: 3, tons: 1177, event_date: '2026-05-01', time_from: '12:05', ogv_hold_no: 2 },
      { hold_no: 5, tons: 824, event_date: '2026-05-01', time_from: '12:05', ogv_hold_no: 5 },
    ]);
    // Each lot is recorded with its loading operation (FR-04).
    expect(await db.select(`SELECT COUNT(*) AS n FROM operations WHERE type = 'loading' AND voyage_id = ?`, [result.voyage_id])).toEqual([{ n: 10 }]);
  });

  it('S-12: the OGV AAI PRELUDE gets its cargo plan, the barge receipts and the main-hold receipts — 58754.045 of 69000.000 loaded', async () => {
    const result = await run();
    const summary = (await new OgvVesselService(db).summary(result.voyage_id))!;
    expect(summary.vessel.name).toBe(FIXTURE_OGV.name);
    expect(summary.holds.map((h) => [h.hold_no, h.planned_tons])).toEqual(
      [7, 6, 5, 4, 3, 2, 1].map((n) => [n, FIXTURE_OGV.plan_tons[n]]),
    );
    expect(summary.totals.planned_tons).toBeCloseTo(69000, 3);
    expect(summary.totals.barge_tons).toBeCloseTo(56753.045, 3);
    expect(summary.totals.main_hold_tons).toBeCloseTo(2001, 3);
    expect(summary.totals.loaded_tons).toBeCloseTo(58754.045, 3);
    expect(summary.totals.remain_tons).toBeCloseTo(10245.955, 3);
    expect(summary.holds.find((h) => h.hold_no === 5)!.loaded_tons).toBeCloseTo(7762.661, 3);
    expect(summary.totals.over_plan_hold_nos.sort()).toEqual([1, 4]);
  });

  it('S-12: the SOF rows of the file become the events of the voyage, dates carried down, 24:00, 20.10 and an end of 00:00 read', async () => {
    const result = await run();
    const events = await new SofService(db).list(result.voyage_id);
    expect(events.map(({ event_date, time_from, time_to, description }) => ({ event_date, time_from, time_to, description }))).toEqual(FIXTURE_SOF_EVENTS);
    expect(await db.select(`SELECT shipping_company, cargo_description, charter_party FROM sof_time_sheets`)).toEqual([
      { shipping_company: 'SHIPPING CO.', cargo_description: 'WHEAT IN BULK', charter_party: 'N/A' },
    ]);
  });

  it('S-12: CRANE CORR. — measurements with their vessels, red ones excluded, the coefficient in work and the shift sheet 8835.000 → 8405.971', async () => {
    const result = await run();
    const crane = new CraneShiftService(db);
    const measurements = await crane.listMeasurements();
    expect(measurements).toHaveLength(38);
    expect(measurements.filter((m) => m.excluded).map((m) => [m.mode, m.vessel_name, m.measured_on, m.coefficient]).sort()).toEqual([
      ['direct', 'I. VIKULOV', '2025-10-19', 1.39],
      ['into_own_starboard', 'Beta', '2025-08-05', 1.25],
    ]);
    const totals = await crane.totals(result.voyage_id);
    expect(totals.count).toBe(8);
    expect(totals.scale_tons).toBeCloseTo(8835, 3);
    expect(totals.corrected_tons).toBeCloseTo(8405.971, 3);
    expect((await crane.listShiftRecords(result.voyage_id)).every((r) => r.shift_date === '2026-05-01')).toBe(true);
    // A second import of the same file adds no duplicate measurement of the shared history.
    const again = await importer.applyImport(
      { ...(await importer.parseLoadPlan(fixture())), voyage_no: 'SECOND' },
      NOW,
    );
    expect(again.counts.crane_measurements).toBe(0);
    expect(await crane.listMeasurements()).toHaveLength(38);
  });

  it('a discharge the OGV sheet leaves undated is recorded on the import day and said so; without an OGV sheet the load plan row is used', async () => {
    const undated = await run(await edited((sheet) => { sheet('OGV').getCell('I32').value = null; }));
    expect(codes(undated.warnings).filter((w) => w[3] === 'import.discharge_date_missing')).toEqual([['OGV', 'P32', 3, 'import.discharge_date_missing']]);
    expect(await db.select(`SELECT event_date FROM operations o JOIN holds h ON h.id = o.source_hold WHERE o.type = 'discharge' AND h.hold_no = 3`)).toEqual([{ event_date: TODAY }]);

    const db2 = await openTestDb();
    try {
      const imp2 = new ImportService(db2, NOOP_AUTO_BACKUP);
      const noOgv = await imp2.applyImport(await imp2.parseLoadPlan(await edited((_s, wb) => wb.removeWorksheet(wb.getWorksheet('OGV')!.id))), NOW);
      expect(codes(noOgv.warnings).filter((w) => w[3] === 'import.discharge_date_missing').map((w) => w[1])).toEqual(['G26', 'C26']);
      expect(codes(noOgv.warnings).filter((w) => w[3] === 'import.crane_date_missing')).toHaveLength(1);
      const { totals } = await new CalculationService(db2).calculate(noOgv.voyage_id);
      expect(totals.total_discharged).toBeCloseTo(2001, 3);
    } finally {
      db2.close();
    }
  });

  it('FR-12: a loaded hold with SF 0, without a cargo, or whose OGV discharges do not add up is rejected with its cell, not skipped', async () => {
    const result = await run(await edited((sheet) => {
      const lp = sheet(KAVKAZ_IV_VESSEL_NAME);
      lp.getCell('O6').value = 0; // hold 3
      lp.getCell('T4').value = null; // hold 1
      sheet('OGV').getCell('M45').value = 800; // hold 5: 800 on the OGV sheet, 824 on the plan
    }));
    expect(codes(result.rejected)).toEqual([
      [KAVKAZ_IV_VESSEL_NAME, 'T4', 1, 'import.no_cargo'],
      [KAVKAZ_IV_VESSEL_NAME, 'O6', 3, 'import.no_sf'],
      [KAVKAZ_IV_VESSEL_NAME, 'C26', 5, 'import.discharge_mismatch'],
    ]);
    expect(isAppError(result.rejected[2]!.error) && result.rejected[2]!.error.params).toEqual({ hold_no: 5, ogv_tons: 800, plan_tons: 824 });
    expect(await db.select(`SELECT DISTINCT h.hold_no FROM cargo_lots l JOIN holds h ON h.id = l.hold_id ORDER BY 1`)).toEqual([{ hold_no: 2 }, { hold_no: 4 }]);
  });

  it('FR-12: SOF rows with an unreadable date or time, or ending before they start, are rejected with their cell; the others import', async () => {
    const result = await run(await edited((sheet) => {
      const sof = sheet('SOF');
      sof.getCell('D24').value = '25:99';
      sof.getCell('E25').value = '15:00';
      sof.getCell('B28').value = '32.13.2026';
    }));
    expect(codes(result.rejected)).toEqual([
      ['SOF', 'D24', null, 'import.sof_row_invalid'],
      ['SOF', 'D25', null, 'import.sof_row_invalid'],
      ['SOF', 'B28', null, 'import.sof_row_invalid'],
      // Row 28's date is unreadable: rows 29–31 carry no date of their own and are refused too.
      ['SOF', 'B29', null, 'import.sof_row_invalid'],
      ['SOF', 'B30', null, 'import.sof_row_invalid'],
      ['SOF', 'B31', null, 'import.sof_row_invalid'],
    ]);
    expect((await new SofService(db).list(result.voyage_id)).map((e) => e.description)).toEqual(['ARRIVED AT ANCHORAGE', 'AWAITING CUSTOM FORMALITIES']);
  });

  it('FR-12: a sheet over the row limit is refused before anything is read', async () => {
    const bytes = await edited((sheet) => {
      const sof = sheet('SOF');
      for (let r = 100; r < 100 + IMPORT_MAX_SHEET_ROWS; r++) sof.getCell(`A${r}`).value = 1;
    });
    const e = await importer.parseLoadPlan(bytes).catch((x: unknown) => x);
    expect(isAppError(e) && [e.code, e.params.sheet, e.params.limit]).toEqual(['import.too_many_rows', 'SOF', IMPORT_MAX_SHEET_ROWS]);
  });

  it('FR-12: an archive that declares more unpacked bytes than the limit (a zip bomb) is refused before ExcelJS inflates it', async () => {
    const bytes = fixture();
    expect(declaredUnpackedBytes(bytes)).toBeGreaterThan(0);
    expect(declaredUnpackedBytes(bytes)).toBeLessThan(1024 * 1024);
    // Patch the declared size of the first central-directory entry to 3 GB.
    const bomb = new Uint8Array(bytes);
    const view = new DataView(bomb.buffer);
    let cd = -1;
    for (let i = bomb.length - 22; i >= 0; i--) if (view.getUint32(i, true) === 0x06054b50) { cd = view.getUint32(i + 16, true); break; }
    view.setUint32(cd + 24, 3_000_000_000, true);
    expect(declaredUnpackedBytes(bomb)).toBeGreaterThan(3_000_000_000);
    const e = await importer.parseLoadPlan(bomb).catch((x: unknown) => x);
    expect(isAppError(e) && e.code).toBe('import.too_large');
    expect(declaredUnpackedBytes(new Uint8Array([1, 2, 3]))).toBe(Infinity);
  });
});

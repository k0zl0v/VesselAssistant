import ExcelJS from 'exceljs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CalculationService } from '../CalculationService';
import { CargoLotService } from '../CargoLotService';
import { CraneShiftService } from '../CraneShiftService';
import { DocumentEngine } from '../DocumentEngine';
import { OgvService } from '../OgvService';
import { SofService } from '../SofService';
import { VoyageService } from '../VoyageService';
import { KAVKAZ_IV_HOLDS, KAVKAZ_IV_TOTALS, KAVKAZ_IV_VESSEL_NAME } from '../../fixtures/kavkaz-iv';
import { NOOP_AUTO_BACKUP, openTestDb, seedReferenceData } from './helpers';
import type { NodeDb } from '../db-node';

async function loadXlsx(bytes: Uint8Array): Promise<ExcelJS.Workbook> {
  const wb = new ExcelJS.Workbook();
  // ExcelJS expects ArrayBuffer (or buffer-like).
  await wb.xlsx.load(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
  return wb;
}

/**
 * Appendix C on a vessel of the given name: holds 1–5, one lot per hold, then the two
 * discharges (1177 t from hold 3, 824 t from hold 5) — the state at the end of S-4.
 */
async function seedAppendixCVoyage(
  db: NodeDb,
  opts: { vesselName: string; voyageNo: string; sourceVessel: (holdNo: number) => string; dischargeDate: string },
): Promise<{ vesselId: string; voyageId: string }> {
  const vesselId = crypto.randomUUID();
  await db.execute(`INSERT INTO vessels (id, name, flag) VALUES (?, ?, ?)`, [vesselId, opts.vesselName, 'PANAMA']);

  const cargoIds: Record<string, string> = {};
  for (const c of ['SFM', 'WHEAT']) {
    const id = crypto.randomUUID();
    cargoIds[c] = id;
    await db.execute(`INSERT INTO cargoes (id, name) VALUES (?, ?)`, [id, c]);
  }

  const holdIds: Record<number, string> = {};
  for (const h of KAVKAZ_IV_HOLDS) {
    const id = crypto.randomUUID();
    holdIds[h.hold_no] = id;
    await db.execute(`INSERT INTO holds (id, vessel_id, hold_no, volume_m3) VALUES (?, ?, ?, ?)`, [
      id, vesselId, h.hold_no, h.volume_m3,
    ]);
  }

  const voyage = await new VoyageService(db, NOOP_AUTO_BACKUP).create({ vessel_id: vesselId, voyage_no: opts.voyageNo });
  const lots = new CargoLotService(db);
  const ogv = new OgvService(db);
  for (const h of KAVKAZ_IV_HOLDS) {
    await lots.add({
      voyage_id: voyage.id,
      source_vessel: opts.sourceVessel(h.hold_no),
      cargo_id: cargoIds[h.cargo]!,
      hold_id: holdIds[h.hold_no]!,
      sf: h.sf,
      planned_tons: h.loaded_tons,
      loaded_tons: h.loaded_tons,
    });
    if (h.discharged_tons > 0) {
      await ogv.discharge({
        voyage_id: voyage.id,
        hold_id: holdIds[h.hold_no]!,
        tons: h.discharged_tons,
        event_date: opts.dischargeDate,
      });
    }
  }
  return { vesselId, voyageId: voyage.id };
}

/** Two SOF events with quantities, so the SOF sheet carries numeric cells. */
async function seedSofWithQuantities(db: NodeDb, voyageId: string): Promise<void> {
  const sof = new SofService(db);
  await sof.create({
    voyage_id: voyageId, event_date: '2026-05-01', time_from: '22:00', time_to: '24:00',
    category: 'loading_commenced', description: 'Loading operations commenced', daily_qty: 1177, total_qty: 1177,
  });
  await sof.create({
    voyage_id: voyageId, event_date: '2026-05-02', time_from: '00:00', time_to: '04:00',
    category: 'loading_commenced', description: 'Loading operations commenced', daily_qty: 824, total_qty: 2001,
  });
}

/** Two cranes with a working coefficient, a measurement and one shift line each. */
async function seedCraneShift(db: NodeDb, voyageId: string): Promise<void> {
  const c1 = crypto.randomUUID();
  const c2 = crypto.randomUUID();
  await db.execute(`INSERT INTO cranes (id, name) VALUES (?, 'CRANE # 1'), (?, 'CRANE # 2')`, [c1, c2]);
  const cranes = new CraneShiftService(db);
  await cranes.setWorkingCoefficient({ crane_id: c1, mode: 'direct', coefficient: 1.13, valid_from: '2025-10-19' });
  await cranes.setWorkingCoefficient({ crane_id: c2, mode: 'from_own', coefficient: 0.96, valid_from: '2025-11-17' });
  await cranes.addMeasurement({ crane_id: c1, mode: 'direct', vessel_name: 'LYDIA V', measured_on: '2025-08-28', coefficient: 1.13 });
  await cranes.recordShift({
    voyage_id: voyageId,
    shift_date: '2026-05-03',
    entries: [
      { crane_id: c2, mode: 'from_own', scale_tons: 824 },
      { crane_id: c1, mode: 'direct', scale_tons: 2154 },
    ],
  });
}

const EMPTY_VOL_PERCENT_COLUMN = 10;
const OGV_HOLD_NO_COLUMN = 5;

/**
 * The number-format rule of the export, cell by cell: `0.000` everywhere, except
 * «Empty Vol %» of the load plan sheet (first sheet, column J — `0.0`) and
 * «Hold #» of the OGV sheet (column E — `0`).
 */
function auditNumberFormats(wb: ExcelJS.Workbook): {
  violations: string[];
  exceptions: Record<string, string[]>;
  numericCells: Record<string, number>;
} {
  const violations: string[] = [];
  const exceptions: Record<string, string[]> = {};
  const numericCells: Record<string, number> = {};
  wb.worksheets.forEach((sheet, sheetIndex) => {
    numericCells[sheet.name] = 0;
    sheet.eachRow((row) => {
      row.eachCell((cell, col) => {
        if (typeof cell.value !== 'number') return;
        numericCells[sheet.name]! += 1;
        const expected =
          sheetIndex === 0 && col === EMPTY_VOL_PERCENT_COLUMN ? '0.0'
          : sheet.name === 'OGV' && col === OGV_HOLD_NO_COLUMN ? '0'
          : '0.000';
        const address = `${sheet.name}!${cell.address}`;
        if (cell.numFmt !== expected) violations.push(`${address}: ${cell.numFmt}, expected ${expected}`);
        else if (expected !== '0.000') (exceptions[expected] ??= []).push(address);
      });
    });
  });
  return { violations, exceptions, numericCells };
}

/** Every cell of every sheet as `Sheet!A1 → text`. */
function allCellTexts(wb: ExcelJS.Workbook): string[] {
  const out: string[] = [];
  wb.eachSheet((sheet) => {
    sheet.eachRow((row) => {
      row.eachCell((cell) => {
        out.push(`${sheet.name}!${cell.address} → ${String(cell.value)}`);
      });
    });
  });
  return out;
}

function formulaCells(wb: ExcelJS.Workbook): string[] {
  const out: string[] = [];
  wb.eachSheet((sheet) => {
    sheet.eachRow((row) => {
      row.eachCell((cell) => {
        if (cell.value !== null && typeof cell.value === 'object' && 'formula' in cell.value) {
          out.push(`${sheet.name}!${cell.address}`);
        }
      });
    });
  });
  return out;
}

describe('DocumentEngine — Load Plan XLSX export', () => {
  let db: NodeDb;
  let voyageId: string;
  let vesselId: string;

  beforeEach(async () => {
    db = await openTestDb();
    ({ vesselId, voyageId } = await seedAppendixCVoyage(db, {
      vesselName: KAVKAZ_IV_VESSEL_NAME,
      voyageNo: 'EXPORT-001',
      sourceVessel: () => 'AGG',
      dischargeDate: '2026-05-01',
    }));
  });

  afterEach(() => {
    db.close();
  });

  it('produces a valid XLSX byte stream', async () => {
    const bytes = await new DocumentEngine(db).generateLoadPlan(voyageId);
    expect(bytes.length).toBeGreaterThan(2000);
    // PK ZIP magic — every XLSX file is a ZIP.
    expect(bytes[0]).toBe(0x50);
    expect(bytes[1]).toBe(0x4b);
  });

  it('contains all four sheets in the original template order', async () => {
    const bytes = await new DocumentEngine(db).generateLoadPlan(voyageId);
    const wb = await loadXlsx(bytes);
    expect(wb.worksheets).toHaveLength(4);
    // Load plan first so a default-open shows the data, not an empty SOF.
    expect(wb.worksheets.map((s) => s.name)).toEqual([
      KAVKAZ_IV_VESSEL_NAME,
      'SOF',
      'OGV',
      'CRANE CORR.',
    ]);
  });

  it('uses the actual vessel name for the load plan sheet, never hard-coded', async () => {
    // Load plan is the FIRST sheet so the default-open view in Excel /
    // Numbers lands on the data, not on a possibly-empty SOF.
    const before = await loadXlsx(await new DocumentEngine(db).generateLoadPlan(voyageId));
    expect(before.worksheets[0]!.name).toBe(KAVKAZ_IV_VESSEL_NAME);
    expect(before.worksheets[0]!.getCell('A1').value).toBe(`m/v ${KAVKAZ_IV_VESSEL_NAME}`);

    // A hard-coded name would survive the rename; the name read from `vessels.name` follows it.
    await db.execute(`UPDATE vessels SET name = 'NORD STAR' WHERE id = ?`, [vesselId]);
    const after = await loadXlsx(await new DocumentEngine(db).generateLoadPlan(voyageId));
    expect(after.worksheets.map((s) => s.name)).toEqual(['NORD STAR', 'SOF', 'OGV', 'CRANE CORR.']);
    expect(after.worksheets[0]!.getCell('A1').value).toBe('m/v NORD STAR');
    expect(allCellTexts(after).filter((c) => c.includes(KAVKAZ_IV_VESSEL_NAME))).toEqual([]);
  });

  it('writes the per-hold values from CalculationService', async () => {
    const bytes = await new DocumentEngine(db).generateLoadPlan(voyageId);
    const wb = await loadXlsx(bytes);
    const sheet = wb.getWorksheet(KAVKAZ_IV_VESSEL_NAME)!;
    const calc = await new CalculationService(db).calculate(voyageId);

    // Header row at row 6, hold rows start at 7.
    for (let i = 0; i < KAVKAZ_IV_HOLDS.length; i++) {
      const expected = calc.holds[i]!;
      const actualRow = sheet.getRow(7 + i);
      expect(actualRow.getCell(1).value).toBe(`№${expected.hold_no}`);
      expect(actualRow.getCell(3).value).toBeCloseTo(expected.sf!, 3);
      expect(actualRow.getCell(4).value).toBeCloseTo(expected.volume_m3, 3);
      expect(actualRow.getCell(5).value).toBeCloseTo(expected.loaded_tons, 3);
      expect(actualRow.getCell(7).value).toBeCloseTo(expected.remain_tons, 3);
      expect(actualRow.getCell(8).value).toBeCloseTo(expected.capacity_tons_98!, 3);
      expect(actualRow.getCell(9).value).toBeCloseTo(expected.empty_space_98!, 3);
    }
  });

  it('totals row matches Appendix C aggregates', async () => {
    const bytes = await new DocumentEngine(db).generateLoadPlan(voyageId);
    const wb = await loadXlsx(bytes);
    const sheet = wb.getWorksheet(KAVKAZ_IV_VESSEL_NAME)!;
    const totalsRowNum = 7 + KAVKAZ_IV_HOLDS.length;
    const totalsRow = sheet.getRow(totalsRowNum);

    expect(totalsRow.getCell(1).value).toBe('TOTAL');
    expect(totalsRow.getCell(5).value).toBeCloseTo(KAVKAZ_IV_TOTALS.total_loaded, 3);
    expect(totalsRow.getCell(6).value).toBeCloseTo(KAVKAZ_IV_TOTALS.total_discharged, 3);
    expect(totalsRow.getCell(7).value).toBeCloseTo(KAVKAZ_IV_TOTALS.on_board, 3);
    expect(totalsRow.getCell(9).value).toBeCloseTo(KAVKAZ_IV_TOTALS.total_empty_98, 3);
  });

  it('AT-13: every numeric cell is 0.000 on all four sheets, except Empty Vol % (0.0, load plan J) and Hold # (0, OGV E)', async () => {
    await seedSofWithQuantities(db, voyageId);
    await seedCraneShift(db, voyageId);
    const wb = await loadXlsx(await new DocumentEngine(db).generateLoadPlan(voyageId));
    const loadPlan = wb.worksheets[0]!.name;

    const { violations, exceptions, numericCells } = auditNumberFormats(wb);
    expect(violations).toEqual([]);
    // The only cells that are not 0.000: one Empty Vol % per hold, one Hold # per OGV row.
    expect(exceptions).toEqual({
      '0.0': KAVKAZ_IV_HOLDS.map((_, i) => `${loadPlan}!J${7 + i}`),
      '0': ['OGV!E2', 'OGV!E3'],
    });
    // Every sheet contributed numeric cells: 4 SOF quantities, 2 OGV rows × 2, 2 shift lines × 4 + total × 3 + 2 working + 1 average.
    expect(numericCells).toMatchObject({ SOF: 4, OGV: 4, 'CRANE CORR.': 14 });
    expect(numericCells[loadPlan]).toBeGreaterThan(40);
  });

  it('contains no formula cells across all sheets (TZ §6 FR-22 / §8 rule 16)', async () => {
    const bytes = await new DocumentEngine(db).generateLoadPlan(voyageId);
    const wb = await loadXlsx(bytes);
    wb.eachSheet((sheet) => {
      sheet.eachRow((row) => {
        row.eachCell((cell) => {
          if (
            cell.value !== null &&
            typeof cell.value === 'object' &&
            'formula' in (cell.value as object)
          ) {
            throw new Error(`Found formula at ${sheet.name}!${cell.address}`);
          }
        });
      });
    });
  });

  it('SOF sheet contains the events inserted via SofService', async () => {
    const sof = new SofService(db);
    await sof.create({
      voyage_id: voyageId,
      event_date: '2026-04-30',
      time_from: '08:00',
      time_to: '12:00',
      category: 'Arrival',
      description: 'Vessel arrived at anchorage',
    });
    await sof.create({
      voyage_id: voyageId,
      event_date: '2026-05-01',
      time_from: '06:30',
      time_to: '08:00',
      category: 'NOR',
      description: 'Notice of Readiness tendered',
      daily_qty: 100,
      total_qty: 100,
    });

    const bytes = await new DocumentEngine(db).generateLoadPlan(voyageId);
    const wb = await loadXlsx(bytes);
    const sheet = wb.getWorksheet('SOF')!;

    // Header row.
    expect(sheet.getRow(1).getCell(1).value).toBe('Date');
    expect(sheet.getRow(1).getCell(1).font?.bold).toBe(true);
    expect(sheet.getRow(1).getCell(7).value).toBe('Total Qty');

    // Events sorted by (event_date, time_from).
    const r2 = sheet.getRow(2);
    expect(r2.getCell(1).value).toBe('2026-04-30');
    expect(r2.getCell(2).value).toBe('08:00');
    expect(r2.getCell(4).value).toBe('Arrival');
    expect(r2.getCell(5).value).toBe('Vessel arrived at anchorage');

    const r3 = sheet.getRow(3);
    expect(r3.getCell(1).value).toBe('2026-05-01');
    expect(r3.getCell(2).value).toBe('06:30');
    expect(r3.getCell(4).value).toBe('NOR');
    expect(r3.getCell(6).value).toBeCloseTo(100, 3);
    expect(r3.getCell(7).value).toBeCloseTo(100, 3);
  });

  it('OGV sheet contains the discharges from the KAVKAZ_IV fixture', async () => {
    const bytes = await new DocumentEngine(db).generateLoadPlan(voyageId);
    const wb = await loadXlsx(bytes);
    const sheet = wb.getWorksheet('OGV')!;

    // Header.
    expect(sheet.getRow(1).getCell(1).value).toBe('Date');
    expect(sheet.getRow(1).getCell(4).value).toBe('Source Vessel');
    expect(sheet.getRow(1).getCell(5).value).toBe('Hold #');
    expect(sheet.getRow(1).getCell(6).value).toBe('Discharged Tons');
    expect(sheet.getRow(1).getCell(1).font?.bold).toBe(true);

    // Two discharges in fixture: hold 3 → 1177 t and hold 5 → 824 t,
    // both dated 2026-05-01, both from source 'AGG'. Sort key is
    // (event_date, source_vessel, time_from, hold_no), so hold 3 first.
    const r2 = sheet.getRow(2);
    expect(r2.getCell(1).value).toBe('2026-05-01');
    expect(r2.getCell(4).value).toBe('AGG');
    expect(r2.getCell(5).value).toBe(3);
    expect(r2.getCell(6).value).toBeCloseTo(1177, 3);

    const r3 = sheet.getRow(3);
    expect(r3.getCell(1).value).toBe('2026-05-01');
    expect(r3.getCell(4).value).toBe('AGG');
    expect(r3.getCell(5).value).toBe(5);
    expect(r3.getCell(6).value).toBeCloseTo(824, 3);

    // No fourth row.
    expect(sheet.getRow(4).getCell(1).value).toBeFalsy();
  });

  it('CRANE CORR. sheet keeps both header rows when nothing is recorded', async () => {
    const bytes = await new DocumentEngine(db).generateLoadPlan(voyageId);
    const wb = await loadXlsx(bytes);
    const sheet = wb.getWorksheet('CRANE CORR.')!;

    const labels = (n: number): unknown[] => Array.from({ length: 9 }, (_, i) => sheet.getRow(n).getCell(i + 1).value ?? null);
    expect(labels(1)).toEqual([
      'Date', 'Mode', 'Crane', 'Scale Tons', 'Coefficient', 'Corrected Tons', 'Delta Tons', 'Operation', 'Note',
    ]);
    expect(sheet.getRow(1).getCell(1).font?.bold).toBe(true);
    expect(sheet.getRow(2).getCell(1).value).toBeFalsy();
    expect(labels(3).slice(0, 6)).toEqual(['Crane', 'Mode', 'Coefficient', 'Valid From', 'Average', 'Measurements']);
  });

  it('CRANE CORR. sheet: shift lines with scale ÷ k = corrected, a shift total, then working coefficients', async () => {
    const c1 = crypto.randomUUID();
    const c2 = crypto.randomUUID();
    await db.execute(`INSERT INTO cranes (id, name) VALUES (?, 'CRANE # 1'), (?, 'CRANE # 2')`, [c1, c2]);
    const cranes = new CraneShiftService(db);
    await cranes.setWorkingCoefficient({ crane_id: c1, mode: 'direct', coefficient: 1.13, valid_from: '2025-11-09' });
    await cranes.setWorkingCoefficient({ crane_id: c2, mode: 'from_own', coefficient: 0.96, valid_from: '2025-11-17' });
    await cranes.addMeasurement({ crane_id: c1, mode: 'direct', vessel_name: 'LYDIA V', measured_on: '2025-08-28', coefficient: 1.13 });
    await cranes.addMeasurement({ crane_id: c1, mode: 'direct', vessel_name: 'GAMMA', measured_on: '2025-02-14', coefficient: 1.07 });
    const outlier = await cranes.addMeasurement({ crane_id: c1, mode: 'direct', measured_on: '2025-10-19', coefficient: 1.39 });
    await cranes.setMeasurementExcluded(outlier.id, true);
    const [op] = await cranes.listDischargeOperations(voyageId);
    await cranes.recordShift({
      voyage_id: voyageId,
      shift_date: '2026-05-01',
      entries: [
        { crane_id: c2, mode: 'from_own', scale_tons: 824, operation_id: op!.id },
        { crane_id: c1, mode: 'direct', scale_tons: 2154, note: 'ALISA V' },
      ],
    });

    const wb = await loadXlsx(await new DocumentEngine(db).generateLoadPlan(voyageId));
    const sheet = wb.getWorksheet('CRANE CORR.')!;

    const fromOwn = sheet.getRow(2);
    expect(fromOwn.getCell(1).value).toBe('2026-05-01');
    expect(fromOwn.getCell(2).value).toBe('From own holds');
    expect(fromOwn.getCell(3).value).toBe('CRANE # 2');
    expect(fromOwn.getCell(5).value).toBe(0.96);
    expect(fromOwn.getCell(6).value).toBeCloseTo(858.333, 3);
    expect(String(fromOwn.getCell(8).value)).toMatch(/^2026-05-01 · Hold \d$/);

    const direct = sheet.getRow(3);
    expect(direct.getCell(2).value).toBe('Direct transfer');
    expect(direct.getCell(4).value).toBe(2154);
    expect(direct.getCell(6).value).toBeCloseTo(1906.195, 3);
    expect(direct.getCell(7).value).toBeCloseTo(-247.805, 3);
    expect(direct.getCell(9).value).toBe('ALISA V');
    for (const col of [4, 5, 6, 7]) expect(direct.getCell(col).numFmt).toBe('0.000');

    const total = sheet.getRow(4);
    expect(total.getCell(2).value).toBe('TOTAL');
    expect(total.getCell(4).value).toBe(2978);
    expect(total.getCell(6).value).toBeCloseTo(2764.528, 3);
    expect(total.getCell(2).font?.bold).toBe(true);

    expect(sheet.getRow(6).getCell(1).value).toBe('Crane');
    const w1 = sheet.getRow(7);
    expect([w1.getCell(1).value, w1.getCell(2).value, w1.getCell(3).value, w1.getCell(4).value]).toEqual([
      'CRANE # 1', 'Direct transfer', 1.13, '2025-11-09',
    ]);
    expect(w1.getCell(5).value).toBeCloseTo(1.1, 9);
    expect(w1.getCell(6).value).toBe('2 / 3');
    expect(sheet.getRow(8).getCell(1).value).toBe('CRANE # 2');
    expect(sheet.getRow(8).getCell(5).value).toBeFalsy();
  });

  it('throws on unknown voyage id', async () => {
    await expect(
      new DocumentEngine(db).generateLoadPlan('does-not-exist'),
    ).rejects.toThrow(/not found/);
  });
});

describe('DocumentEngine — S-9: the workbook of NORD STAR at the end of S-4', () => {
  let db: NodeDb;
  let voyageId: string;

  beforeEach(async () => {
    db = await openTestDb();
    ({ voyageId } = await seedAppendixCVoyage(db, {
      vesselName: 'NORD STAR',
      voyageNo: 'NS-01',
      sourceVessel: (holdNo) => `BARGE ${holdNo}`,
      dischargeDate: '2026-05-03',
    }));
  });

  afterEach(() => {
    db.close();
  });

  it('S-9: sheets Load Plan, SOF, OGV, CRANE CORR.; OGV rows 1177.000 (hold 3) and 824.000 (hold 5); on board 23683.955, TotalEmpty98 15881.924', async () => {
    const wb = await loadXlsx(await new DocumentEngine(db).generateLoadPlan(voyageId));
    expect(wb.worksheets.map((s) => s.name)).toEqual(['NORD STAR', 'SOF', 'OGV', 'CRANE CORR.']);

    const ogv = wb.getWorksheet('OGV')!;
    const ogvRows: unknown[][] = [];
    ogv.eachRow((row, n) => {
      if (n > 1) ogvRows.push([4, 5, 6].map((c) => row.getCell(c).value));
    });
    expect(ogvRows).toEqual([
      ['BARGE 3', 3, 1177],
      ['BARGE 5', 5, 824],
    ]);
    expect([ogv.getCell('F2').numFmt, ogv.getCell('F3').numFmt]).toEqual(['0.000', '0.000']);

    const loadPlan = wb.getWorksheet('NORD STAR')!;
    const totals = loadPlan.getRow(7 + KAVKAZ_IV_HOLDS.length);
    expect(totals.getCell(1).value).toBe('TOTAL');
    expect(totals.getCell(6).value).toBeCloseTo(2001, 3);
    expect(totals.getCell(7).value).toBeCloseTo(23683.955, 3);
    expect(totals.getCell(9).value).toBeCloseTo(15881.924, 3);
    expect([totals.getCell(7).numFmt, totals.getCell(9).numFmt]).toEqual(['0.000', '0.000']);
  });

  it('S-9: NORD STAR stands in the header cell and the sheet name; no cell and no sheet name carries the demo vessel name', async () => {
    const wb = await loadXlsx(await new DocumentEngine(db).generateLoadPlan(voyageId));
    expect(wb.worksheets[0]!.name).toBe('NORD STAR');
    expect(wb.worksheets[0]!.getCell('A1').value).toBe('m/v NORD STAR');

    expect(wb.worksheets.map((s) => s.name).filter((n) => n.includes(KAVKAZ_IV_VESSEL_NAME))).toEqual([]);
    const cells = allCellTexts(wb);
    expect(cells.length).toBeGreaterThan(60);
    expect(cells.filter((c) => c.includes(KAVKAZ_IV_VESSEL_NAME))).toEqual([]);
  });

  it('S-9: with SOF, OGV and crane rows present no cell is a formula and the number formats follow the exact rule', async () => {
    await seedSofWithQuantities(db, voyageId);
    await seedCraneShift(db, voyageId);
    const wb = await loadXlsx(await new DocumentEngine(db).generateLoadPlan(voyageId));

    expect(formulaCells(wb)).toEqual([]);
    const { violations, exceptions, numericCells } = auditNumberFormats(wb);
    expect(violations).toEqual([]);
    expect(exceptions).toEqual({
      '0.0': KAVKAZ_IV_HOLDS.map((_, i) => `NORD STAR!J${7 + i}`),
      '0': ['OGV!E2', 'OGV!E3'],
    });
    expect(numericCells).toMatchObject({ SOF: 4, OGV: 4, 'CRANE CORR.': 14 });
    expect(allCellTexts(wb).filter((c) => c.includes(KAVKAZ_IV_VESSEL_NAME))).toEqual([]);
  });
});

describe('DocumentEngine — protein in the Load Plan hold table (FR-19, D7)', () => {
  let db: NodeDb;

  beforeEach(async () => {
    db = await openTestDb();
  });

  afterEach(() => {
    db.close();
  });

  it.each([
    [10.5, 'WHEAT 10.5%'],
    [11.5, 'WHEAT 11.5%'],
    [12.5, 'WHEAT 12.5%'],
    [13.5, 'WHEAT 13.5%'],
    [null, 'WHEAT'],
  ])('protein %s → "%s" under Cargo / Protein', async (protein, expected) => {
    const seed = await seedReferenceData(db, { vesselName: 'NORD STAR', holdNos: [1], cargoName: 'WHEAT' });
    const voyage = await new VoyageService(db, NOOP_AUTO_BACKUP).create({ vessel_id: seed.vesselId, voyage_no: 'P-1' });
    await new CargoLotService(db).add({
      voyage_id: voyage.id,
      source_vessel: 'DIANA MARIA',
      cargo_id: seed.cargoId,
      hold_id: seed.holdIds[0]!,
      protein_percent: protein,
      sf: 1.25,
      planned_tons: 1000,
      loaded_tons: 1000,
    });

    const wb = await loadXlsx(await new DocumentEngine(db).generateLoadPlan(voyage.id));
    const sheet = wb.worksheets[0]!;
    expect(sheet.getCell(6, 2).value).toBe('Cargo / Protein');
    expect(sheet.getCell(7, 1).value).toBe('№1');
    expect(sheet.getCell(7, 2).value).toBe(expected);
  });
});

describe('DocumentEngine — loading and discharging ports in the Load Plan header (P1-1)', () => {
  let db: NodeDb;
  let vesselId: string;

  /** Ports with ids chosen so that the discharging port sorts before the loading port. */
  beforeEach(async () => {
    db = await openTestDb();
    vesselId = (await seedReferenceData(db, { vesselName: 'NORD STAR', holdNos: [1] })).vesselId;
    await db.execute(`INSERT INTO ports (id, name) VALUES ('f-load', 'NOVOROSSIYSK'), ('a-disch', 'ALEXANDRIA')`);
  });

  afterEach(() => db.close());

  async function header(loading: string | null, discharging: string | null): Promise<[unknown, unknown]> {
    const voyage = await new VoyageService(db, NOOP_AUTO_BACKUP).create({
      vessel_id: vesselId,
      voyage_no: `P-${crypto.randomUUID().slice(0, 8)}`,
      loading_port_id: loading,
      discharging_port_id: discharging,
    });
    const sheet = (await loadXlsx(await new DocumentEngine(db).generateLoadPlan(voyage.id))).worksheets[0]!;
    return [sheet.getCell('F2').value, sheet.getCell('F3').value];
  }

  it('a discharging port whose id sorts first is still printed as the discharging port', async () => {
    expect(await header('f-load', 'a-disch')).toEqual(['Loading port: NOVOROSSIYSK', 'Discharging port: ALEXANDRIA']);
  });

  it('only a discharging port: the loading port stays empty', async () => {
    expect(await header(null, 'a-disch')).toEqual(['Loading port: —', 'Discharging port: ALEXANDRIA']);
  });

  it('the same port for loading and discharging is printed on both lines', async () => {
    expect(await header('f-load', 'f-load')).toEqual(['Loading port: NOVOROSSIYSK', 'Discharging port: NOVOROSSIYSK']);
  });
});

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import ExcelJS from 'exceljs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { SqlValue } from '../db';
import type { NodeDb } from '../db-node';
import { AppError, isAppError } from '../errors';
import type { ImportRowError, ParsedCraneSheet, ParsedOgvSheet, ParsedSofSheet } from '../importSheets';
import { IMPORT_SOURCE_UNKNOWN, ImportService, type ParsedHold, type ParsedLoadPlan } from '../ImportService';
import { machineTimeZone } from '../PortService';
import { declaredUnpackedBytes, IMPORT_MAX_FILE_BYTES, IMPORT_MAX_UNPACKED_BYTES } from '../xlsxLimits';
import { NOOP_AUTO_BACKUP, openTestDb } from './helpers';

/**
 * FR-12 import (`ImportService`) rule by rule: which sheet is the load plan, how a cell becomes a
 * hold, a lot or a discharge, what is refused and with which cell and code, and what reaches SQLite.
 * Added by the mutation hunt of PROJ-0021/14: these rules had no test of their own beyond the one
 * committed workbook.
 */

const SOURCE_FILE = fileURLToPath(new URL('./fixtures/import/appendix-c-load-plan.xlsx', import.meta.url));
const NOW = new Date('2026-05-10T09:00:00Z');

let db: NodeDb;
let importer: ImportService;
beforeEach(async () => {
  db = await openTestDb();
  importer = new ImportService(db, NOOP_AUTO_BACKUP);
});
afterEach(() => db.close());

const codes = (rows: ImportRowError[]) => rows.map((r) => [r.sheet, r.cell, r.hold_no, isAppError(r.error) && r.error.code, isAppError(r.error) && r.error.params]);

async function bytesOf(build: (wb: ExcelJS.Workbook) => void): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  build(wb);
  return new Uint8Array((await wb.xlsx.writeBuffer()) as ArrayBuffer);
}

/** A load-plan sheet: row 4 is detectable (P4 hold, O4 SF). */
function loadPlan(wb: ExcelJS.Workbook, name = 'NORD STAR'): ExcelJS.Worksheet {
  const ws = wb.addWorksheet(name);
  ws.getCell('P4').value = 1;
  ws.getCell('O4').value = 1.25;
  ws.getCell('Q4').value = 5000;
  return ws;
}

// ───────────────────────────── parseLoadPlan ─────────────────────────────

describe('parseLoadPlan: the load plan sheet and its cells', () => {
  it('given vessel name cells B6, B2 and L12, when parsed, then the first filled one wins, an m/v prefix is dropped, else UNKNOWN VESSEL', async () => {
    const name = async (cells: Record<string, string>) =>
      (await importer.parseLoadPlan(await bytesOf((wb) => {
        const ws = loadPlan(wb);
        for (const [a, v] of Object.entries(cells)) ws.getCell(a).value = v;
      }))).vessel_name;
    expect(await name({ B6: 'm/v  NORD STAR', B2: 'B2 NAME', L12: 'L12 NAME' })).toBe('NORD STAR');
    expect(await name({ B2: ' M/V SOUTH WIND', L12: 'L12 NAME' })).toBe('SOUTH WIND');
    expect(await name({ L12: 'm/vEAST' })).toBe('EAST');
    expect(await name({ B6: 'm/vX NORD' })).toBe('X NORD');
    expect(await name({ B6: 'XM/V NORD' })).toBe('XM/V NORD');
    expect(await name({ B6: 'NORD m/v STAR' })).toBe('NORD m/v STAR');
    expect(await name({})).toBe('UNKNOWN VESSEL');
  });

  it('given J1, J2, J3, when parsed, then they are the loading port, the discharging port and the voyage number', async () => {
    const parsed = await importer.parseLoadPlan(await bytesOf((wb) => {
      const ws = loadPlan(wb);
      ws.getCell('J1').value = 'NOVOROSSIYSK';
      ws.getCell('J2').value = 'KAVKAZ RAID';
      ws.getCell('J3').value = 'V-7';
    }));
    expect([parsed.loading_port, parsed.discharging_port, parsed.voyage_no]).toEqual(['NOVOROSSIYSK', 'KAVKAZ RAID', 'V-7']);
  });

  it('given cargo cells with and without a protein tail, when parsed, then only a «/ 12.5» or « 12.5 %» tail of two digits is the protein', async () => {
    const cargoes = ['WHEAT / 12.5', 'WHEAT 12,5 %', 'WHEAT/13.5', 'WHEAT 12.55', 'WHEAT 105.5', 'WHEAT 12.5 extra', 'WHEAT-/11.5', '12.5', 'CORN'];
    const parsed = await importer.parseLoadPlan(await bytesOf((wb) => {
      const ws = wb.addWorksheet('NORD STAR');
      cargoes.forEach((c, i) => {
        const row = 4 + (i % 5);
        if (i >= 5) return;
        ws.getCell(`P${row}`).value = i + 1;
        ws.getCell(`O${row}`).value = 1.25;
        ws.getCell(`T${row}`).value = c;
      });
    }));
    expect(parsed.holds.slice(0, 5).map((h) => [h.cargo_name, h.protein_percent, h.protein_cell])).toEqual([
      ['WHEAT', 12.5, 'T4'],
      ['WHEAT', 12.5, 'T5'],
      ['WHEAT', 13.5, 'T6'],
      ['WHEAT', 12.55, 'T7'],
      ['WHEAT 105.5', null, 'T8'],
    ]);
    const more = await importer.parseLoadPlan(await bytesOf((wb) => {
      const ws = wb.addWorksheet('NORD STAR');
      cargoes.slice(5).forEach((c, i) => {
        ws.getCell(`P${4 + i}`).value = i + 1;
        ws.getCell(`O${4 + i}`).value = 1.25;
        ws.getCell(`T${4 + i}`).value = c;
      });
    }));
    expect(more.holds.slice(0, 4).map((h) => [h.cargo_name, h.protein_percent])).toEqual([
      ['WHEAT 12.5 extra', null],
      ['WHEAT-', 11.5],
      ['12.5', null],
      ['CORN', null],
    ]);
  });

  it('given the top table and the bottom table, when parsed, then SF, volume, Loaded, Discharged and lot rows land on their hold, holds sorted', async () => {
    const parsed = await importer.parseLoadPlan(await bytesOf((wb) => {
      const ws = wb.addWorksheet('NORD STAR');
      ws.getCell('P4').value = 3;
      ws.getCell('O4').value = 1.44;
      ws.getCell('Q4').value = 9000;
      ws.getCell('T4').value = 'WHEAT';
      ws.getCell('P5').value = null;
      ws.getCell('O5').value = 9.99;
      ws.getCell('P6').value = 7;
      ws.getCell('O6').value = 'n/a';
      // hold 3 = columns F|G
      ws.getCell('F22').value = 'DIANA MARIA';
      ws.getCell('G22').value = 1600;
      ws.getCell('F23').value = 'VELES';
      ws.getCell('G23').value = '1200';
      ws.getCell('F21').value = 'ZERO';
      ws.getCell('G21').value = 0;
      ws.getCell('F20').value = 'NEGATIVE';
      ws.getCell('G20').value = -5;
      ws.getCell('F19').value = 42;
      ws.getCell('G19').value = 10;
      ws.getCell('F18').value = '   ';
      ws.getCell('G18').value = 10;
      ws.getCell('F17').value = 'NO TONS';
      ws.getCell('G25').value = 2800;
      ws.getCell('G26').value = 500;
      // hold 1 = columns J|K
      ws.getCell('J14').value = 'BOTTOM';
      ws.getCell('K14').value = 10;
    }));
    expect(parsed.holds.map((h) => h.hold_no)).toEqual([1, 2, 3, 4, 5, 7]);
    const h3 = parsed.holds.find((h) => h.hold_no === 3)!;
    expect(h3).toEqual({
      hold_no: 3, volume_m3: 9000, sf: 1.44, cargo_name: 'WHEAT', loaded_tons: 2800, discharged_tons: 500,
      protein_percent: null, protein_cell: 'T4',
      lots: [{ source_vessel: 'DIANA MARIA', tons: 1600, cell: 'G22' }, { source_vessel: 'VELES', tons: 1200, cell: 'G23' }],
    });
    expect(parsed.holds.find((h) => h.hold_no === 1)!.lots).toEqual([{ source_vessel: 'BOTTOM', tons: 10, cell: 'K14' }]);
    expect(parsed.holds.find((h) => h.hold_no === 7)).toEqual({
      hold_no: 7, volume_m3: 0, sf: 0, cargo_name: '', loaded_tons: 0, discharged_tons: 0, protein_percent: null, protein_cell: 'T6', lots: [],
    });
    expect(parsed.holds.find((h) => h.hold_no === 2)).toEqual({
      hold_no: 2, volume_m3: 0, sf: 0, cargo_name: '', loaded_tons: 0, discharged_tons: 0, protein_percent: null, protein_cell: null, lots: [],
    });
  });

  it('given sibling sheets and other tabs, when parsed, then each sheet gets its kind and the load plan is the tab with a hold in P4 and an SF in O4', async () => {
    const parsed = await importer.parseLoadPlan(await bytesOf((wb) => {
      const notes = wb.addWorksheet('Notes');
      notes.getCell('P4').value = 1;
      notes.getCell('O4').value = 0;
      const sof = wb.addWorksheet('sof');
      sof.getCell('P4').value = 1;
      sof.getCell('O4').value = 1.2;
      wb.addWorksheet('SOFA');
      wb.addWorksheet('OGV');
      wb.addWorksheet('OGV 2');
      wb.addWorksheet('Crane corr.');
      wb.addWorksheet('My crane');
      wb.addWorksheet('XOGV');
      wb.addWorksheet('XSOF');
      loadPlan(wb, 'NORD STAR');
    }));
    expect(parsed.sheet_name).toBe('NORD STAR');
    expect(parsed.sheets.map((s) => [s.name, s.kind])).toEqual([
      ['Notes', 'other'],
      ['sof', 'sof'],
      ['SOFA', 'other'],
      ['OGV', 'ogv'],
      ['OGV 2', 'other'],
      ['Crane corr.', 'crane'],
      ['My crane', 'other'],
      ['XOGV', 'other'],
      ['XSOF', 'other'],
      ['NORD STAR', 'load_plan'],
    ]);
    expect(parsed.sof?.sheet_name).toBe('sof');
    expect(parsed.ogv?.sheet_name).toBe('OGV');
    expect(parsed.crane?.sheet_name).toBe('Crane corr.');
  });

  it('given no tab with P4 and O4, when parsed, then the first tab that is not SOF/OGV/CRANE is the load plan; with only siblings, the first tab', async () => {
    const a = await importer.parseLoadPlan(await bytesOf((wb) => {
      wb.addWorksheet('SOF');
      const crane = wb.addWorksheet('CRANE CORR.');
      crane.getCell('P4').value = 1;
      crane.getCell('O4').value = 1.2;
      const p = wb.addWorksheet('Plan');
      p.getCell('P4').value = 'one';
      p.getCell('O4').value = 1.2;
      const q = wb.addWorksheet('Plan 2');
      q.getCell('P4').value = 2;
      q.getCell('O4').value = -1;
    }));
    expect(a.sheet_name).toBe('Plan');
    const b = await importer.parseLoadPlan(await bytesOf((wb) => {
      wb.addWorksheet('OGV');
      wb.addWorksheet('SOF');
    }));
    expect(b.sheet_name).toBe('OGV');
    expect(b.sheets.map((s) => s.kind)).toEqual(['load_plan', 'sof']);
    expect(b.ogv).toBeNull();
  });

  it('given SOFA or XSOF first and no detectable tab, when parsed, then they are candidates for the load plan, not siblings', async () => {
    const first = async (names: string[]) => (await importer.parseLoadPlan(await bytesOf((wb) => names.forEach((n) => wb.addWorksheet(n))))).sheet_name;
    expect(await first(['SOFA', 'Plan'])).toBe('SOFA');
    expect(await first(['XSOF', 'Plan'])).toBe('XSOF');
  });

  it('given a tab with an SF in O4 but no hold in P4, or a padded sibling name, when parsed, then the detectable load plan after it wins', async () => {
    const parsed = await importer.parseLoadPlan(await bytesOf((wb) => {
      const pre = wb.addWorksheet('Pre');
      pre.getCell('O4').value = 1.2;
      const sof = wb.addWorksheet(' SOF ');
      sof.getCell('P4').value = 1;
      sof.getCell('O4').value = 1.2;
      loadPlan(wb, 'NORD STAR');
    }));
    expect(parsed.sheet_name).toBe('NORD STAR');
  });

  it('given a sheet name with spaces around it, when parsed, then the sibling is recognised by the trimmed name', async () => {
    const parsed = await importer.parseLoadPlan(await bytesOf((wb) => {
      loadPlan(wb);
      wb.addWorksheet(' SOF ');
      wb.addWorksheet(' ogv ');
    }));
    expect(parsed.sheets.map((s) => s.kind)).toEqual(['load_plan', 'sof', 'ogv']);
  });

  it('given a file over 20 MB, when parsed, then import.too_large names 20 MB; exactly 20 MB passes the size check', async () => {
    const over = await importer.parseLoadPlan(new Uint8Array(IMPORT_MAX_FILE_BYTES + 1)).catch((x: unknown) => x);
    expect(isAppError(over) && [over.code, over.params]).toEqual(['import.too_large', { limit_mb: 20 }]);
    // Exactly 20 MB passes the size check; the zeros are then refused as an archive of unknown size (100 MB limit).
    const at = await importer.parseLoadPlan(new Uint8Array(IMPORT_MAX_FILE_BYTES)).catch((x: unknown) => x);
    expect(isAppError(at) && [at.code, at.params]).toEqual(['import.too_large', { limit_mb: 100 }]);
  });

  it('given an archive declaring more than 100 MB unpacked, when parsed, then import.too_large names 100 MB; exactly 100 MB is not refused by size', async () => {
    const buf = readFileSync(SOURCE_FILE);
    const withDeclared = (total: number) => {
      const bomb = new Uint8Array(buf);
      const view = new DataView(bomb.buffer);
      let cd = -1;
      for (let i = bomb.length - 22; i >= 0; i--) if (view.getUint32(i, true) === 0x06054b50) { cd = view.getUint32(i + 16, true); break; }
      const first = view.getUint32(cd + 24, true);
      view.setUint32(cd + 24, first + total - declaredUnpackedBytes(bomb), true);
      expect(declaredUnpackedBytes(bomb)).toBe(total);
      return bomb;
    };
    const over = await importer.parseLoadPlan(withDeclared(IMPORT_MAX_UNPACKED_BYTES + 1)).catch((x: unknown) => x);
    expect(isAppError(over) && [over.code, over.params]).toEqual(['import.too_large', { limit_mb: 100 }]);
    const at = await importer.parseLoadPlan(withDeclared(IMPORT_MAX_UNPACKED_BYTES)).catch((x: unknown) => x);
    expect(isAppError(at) && at.code).not.toBe('import.too_large');
  });

  it('given a sheet of exactly the row limit, when parsed, then it is read', async () => {
    const parsed = await importer.parseLoadPlan(await bytesOf((wb) => {
      loadPlan(wb);
      const notes = wb.addWorksheet('Notes');
      for (let r = 1; r <= 20_000; r++) notes.getCell(`A${r}`).value = 1;
    }));
    expect(parsed.sheets.find((s) => s.name === 'Notes')!.rows).toBe(20_000);
  }, 30_000);
});

// ───────────────────────────── applyImport ─────────────────────────────

function hold(over: Partial<ParsedHold> & { hold_no: number }): ParsedHold {
  return {
    volume_m3: 10_000, sf: 1.25, cargo_name: 'WHEAT', loaded_tons: 0, discharged_tons: 0,
    protein_percent: 12.5, protein_cell: `T${3 + over.hold_no}`, lots: [], ...over,
  };
}

function plan(over: Partial<ParsedLoadPlan> = {}): ParsedLoadPlan {
  return {
    sheet_name: 'NORD STAR', vessel_name: 'NORD STAR', voyage_no: 'V-1', loading_port: null, discharging_port: null,
    holds: [], sheets: [], sof: null, ogv: null, crane: null, ...over,
  };
}

function ogvSheet(over: Partial<ParsedOgvSheet> = {}): ParsedOgvSheet {
  return { sheet_name: 'OGV', name: 'AAI PRELUDE', holds: [], barges: [], discharges: [], rejected: [], ...over };
}

function sofSheet(over: Partial<ParsedSofSheet> = {}): ParsedSofSheet {
  return { sheet_name: 'SOF', events: [], time_sheet: { shipping_company: null, cargo_description: null, charter_party: null }, rejected: [], ...over };
}

function craneSheet(over: Partial<ParsedCraneSheet> = {}): ParsedCraneSheet {
  return { sheet_name: 'CRANE CORR.', measurements: [], working: [], shifts: [], rejected: [], ...over };
}

const dt = (date: string, time: string) => ({ date, time });
const one = async <T,>(sql: string, params: SqlValue[] = []) => (await db.select<T>(sql, params))[0]!;
const count = async (table: string, where = '1 = 1', params: SqlValue[] = []) =>
  (await one<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`, params)).n;

describe('applyImport: refusals and warnings of a hold', () => {
  it('given rows the SOF, OGV and crane readers refused, when applied, then they head the rejected list in that order', async () => {
    const r = (sheet: string): ImportRowError => ({ sheet, cell: 'A1', hold_no: null, error: new AppError('import.sof_row_invalid', { value: '' }) });
    const result = await importer.applyImport(plan({
      sof: sofSheet({ rejected: [r('SOF')] }),
      ogv: ogvSheet({ holds: [], rejected: [r('OGV')] }),
      crane: craneSheet({ rejected: [r('CRANE')] }),
    }), NOW);
    expect(result.rejected.map((x) => x.sheet)).toEqual(['SOF', 'OGV', 'CRANE']);
  });

  it('given a protein outside the allowed set, when applied, then the hold is refused at its cargo cell (or no cell) with the value', async () => {
    const result = await importer.applyImport(plan({ holds: [
      hold({ hold_no: 1, loaded_tons: 100, protein_percent: 11 }),
      hold({ hold_no: 2, loaded_tons: 100, protein_percent: 9.5, protein_cell: null }),
    ] }), NOW);
    expect(codes(result.rejected)).toEqual([
      ['NORD STAR', 'T4', 1, 'protein.invalid', { value: 11 }],
      ['NORD STAR', '', 2, 'protein.invalid', { value: 9.5 }],
    ]);
    expect(await count('cargo_lots')).toBe(0);
  });

  it('given an empty hold without a cargo, when applied, then nothing is refused; a loaded one without cargo or SF is refused with its hold', async () => {
    const result = await importer.applyImport(plan({ holds: [
      hold({ hold_no: 1, loaded_tons: 0, cargo_name: '', sf: 0 }),
      hold({ hold_no: 2, loaded_tons: 100, cargo_name: '' }),
      hold({ hold_no: 3, loaded_tons: 100, cargo_name: '', protein_cell: null }),
      hold({ hold_no: 4, loaded_tons: 100, sf: 0 }),
      hold({ hold_no: 5, loaded_tons: 100, sf: 0, protein_cell: null }),
      hold({ hold_no: 7, loaded_tons: 100, cargo_name: '', protein_cell: null }),
    ] }), NOW);
    expect(codes(result.rejected)).toEqual([
      ['NORD STAR', 'T5', 2, 'import.no_cargo', { hold_no: 2 }],
      ['NORD STAR', 'G25', 3, 'import.no_cargo', { hold_no: 3 }],
      ['NORD STAR', 'O7', 4, 'import.no_sf', { hold_no: 4 }],
      ['NORD STAR', 'C25', 5, 'import.no_sf', { hold_no: 5 }],
      // A hold the bottom table has no column for: no column letter, the row only.
      ['NORD STAR', '25', 7, 'import.no_cargo', { hold_no: 7 }],
    ]);
    expect(await db.select('SELECT name FROM cargoes')).toEqual([{ name: 'WHEAT' }]);
  });

  it('given lot rows that differ from Loaded by exactly the tolerance, when applied, then they are accepted; by more, refused', async () => {
    const result = await importer.applyImport(plan({ holds: [
      hold({ hold_no: 1, loaded_tons: 0.001, lots: [{ source_vessel: 'VELES', tons: 0.002, cell: 'K23' }] }),
      hold({ hold_no: 2, loaded_tons: 100, lots: [{ source_vessel: 'VELES', tons: 100.5, cell: 'I23' }] }),
    ] }), NOW);
    expect(codes(result.rejected)).toEqual([['NORD STAR', 'I25', 2, 'import.lots_mismatch', { hold_no: 2, lots_tons: 100.5, loaded_tons: 100 }]]);
    expect(await count('cargo_lots')).toBe(1);
  });

  it('given OGV parts that differ from Discharged by exactly the tolerance, when applied, then they are written off and the layer is depleted', async () => {
    const result = await importer.applyImport(plan({
      holds: [hold({ hold_no: 3, loaded_tons: 0.002, discharged_tons: 0.001, lots: [{ source_vessel: 'VELES', tons: 0.002, cell: 'G23' }] })],
      ogv: ogvSheet({ holds: [{ hold_no: 1, planned_tons: 10 }], discharges: [{ cell: 'G60', ogv_hold_no: 1, tons: 0.002, hold_no: 3, started: dt('2026-05-01', '08:00'), completed: null }] }),
    }), NOW);
    expect(result.rejected).toEqual([]);
    expect(await one('SELECT remaining_tons, layer_status FROM cargo_layers')).toEqual({ remaining_tons: 0, layer_status: 'depleted' });
  });

  it('given OGV parts that differ from Discharged by more than the tolerance, when applied, then the hold is refused at its Discharged cell', async () => {
    const result = await importer.applyImport(plan({
      holds: [hold({ hold_no: 3, loaded_tons: 1000, discharged_tons: 500, lots: [{ source_vessel: 'VELES', tons: 1000, cell: 'G23' }] })],
      ogv: ogvSheet({ holds: [{ hold_no: 1, planned_tons: 10 }], discharges: [{ cell: 'G60', ogv_hold_no: 1, tons: 400, hold_no: 3, started: null, completed: null }] }),
    }), NOW);
    expect(codes(result.rejected)).toEqual([['NORD STAR', 'G26', 3, 'import.discharge_mismatch', { hold_no: 3, ogv_tons: 400, plan_tons: 500 }]]);
  });

  it('given a discharge part of zero tons, when applied, then the import fails as a whole instead of recording a short hold', async () => {
    const e = await importer.applyImport(plan({
      holds: [hold({ hold_no: 3, loaded_tons: 1000, discharged_tons: 0, lots: [{ source_vessel: 'VELES', tons: 1000, cell: 'G23' }] })],
      ogv: ogvSheet({ holds: [{ hold_no: 1, planned_tons: 10 }], discharges: [{ cell: 'G60', ogv_hold_no: 1, tons: 0, hold_no: 3, started: null, completed: null }] }),
    }), NOW).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(Error);
    expect(isAppError(e)).toBe(false);
    expect(await count('voyages')).toBe(0);
  });

  it('given a hold discharged beyond its lots, when applied, then it is refused with the short tons and nothing of it is written', async () => {
    const result = await importer.applyImport(plan({ holds: [
      hold({ hold_no: 3, loaded_tons: 100, discharged_tons: 150, lots: [{ source_vessel: 'VELES', tons: 100, cell: 'G23' }] }),
    ] }), NOW);
    expect(codes(result.rejected)).toEqual([['NORD STAR', 'G26', 3, 'ogv.insufficient_cargo', { hold_no: 3, short_tons: 50 }]]);
    expect(await count('cargo_lots')).toBe(0);
  });

  it('given a loaded hold without lot rows, wheat without protein, an overload and an undated discharge, when applied, then each is a warning with its cell', async () => {
    const result = await importer.applyImport(plan({ holds: [
      hold({ hold_no: 1, loaded_tons: 9000, discharged_tons: 100, protein_percent: null, volume_m3: 10_000 }),
      hold({ hold_no: 2, loaded_tons: 100, protein_percent: null, protein_cell: null, cargo_name: 'WHEAT' }),
    ] }), NOW);
    expect(result.rejected).toEqual([]);
    expect(codes(result.warnings)).toEqual([
      ['NORD STAR', 'K25', 1, 'import.source_unknown', { hold_no: 1 }],
      ['NORD STAR', 'T4', 1, 'import.protein_missing', { hold_no: 1 }],
      ['NORD STAR', 'K25', 1, 'import.overloaded', { hold_no: 1, overshoot_tons: expect.any(Number) }],
      ['NORD STAR', 'K26', 1, 'import.discharge_date_missing', { hold_no: 1 }],
      ['NORD STAR', 'I25', 2, 'import.source_unknown', { hold_no: 2 }],
      ['NORD STAR', 'I25', 2, 'import.protein_missing', { hold_no: 2 }],
    ]);
    expect(await one('SELECT source_vessel, loaded_tons FROM cargo_lots WHERE loaded_tons = 9000')).toEqual({ source_vessel: IMPORT_SOURCE_UNKNOWN, loaded_tons: 9000 });
    expect(await one('SELECT event_date, time_from, time_to FROM operations WHERE type = ?', ['discharge'])).toEqual({ event_date: '2026-05-10', time_from: null, time_to: null });
  });

  it('given a cargo the reference flags wheat or not, when applied, then the flag decides the protein warning, not the name', async () => {
    await db.execute(`INSERT INTO cargoes (id, name, is_wheat) VALUES ('c-durum', 'DURUM', 1), ('c-fake', 'WHEAT FEED', 0)`);
    const result = await importer.applyImport(plan({ holds: [
      hold({ hold_no: 1, loaded_tons: 100, protein_percent: null, cargo_name: 'DURUM', lots: [{ source_vessel: 'A', tons: 100, cell: 'K23' }] }),
      hold({ hold_no: 2, loaded_tons: 100, protein_percent: null, cargo_name: 'WHEAT FEED', lots: [{ source_vessel: 'A', tons: 100, cell: 'I23' }] }),
      hold({ hold_no: 3, loaded_tons: 100, protein_percent: null, cargo_name: 'durum', lots: [{ source_vessel: 'A', tons: 100, cell: 'G23' }] }),
      hold({ hold_no: 4, loaded_tons: 100, protein_percent: null, cargo_name: 'BARLEY', lots: [{ source_vessel: 'A', tons: 100, cell: 'E23' }] }),
    ] }), NOW);
    expect(codes(result.warnings)).toEqual([
      ['NORD STAR', 'T4', 1, 'import.protein_missing', { hold_no: 1 }],
      ['NORD STAR', 'T6', 3, 'import.protein_missing', { hold_no: 3 }],
    ]);
    expect(await count('cargoes')).toBe(3);
    expect(await one('SELECT is_wheat FROM cargoes WHERE name = ?', ['BARLEY'])).toEqual({ is_wheat: 0 });
  });
});

describe('applyImport: what reaches SQLite', () => {
  it('given two lots and two dated parts from one hold, when applied, then LIFO writes off the top lot across both parts, layers keep their sequence', async () => {
    const result = await importer.applyImport(plan({
      holds: [hold({ hold_no: 3, loaded_tons: 2800, discharged_tons: 1500.5, lots: [
        { source_vessel: 'DIANA MARIA', tons: 1600, cell: 'G22' },
        { source_vessel: 'VELES', tons: 1200, cell: 'G23' },
      ] })],
      ogv: ogvSheet({
        holds: [{ hold_no: 2, planned_tons: -5 }, { hold_no: 4, planned_tons: 3000 }],
        discharges: [
          { cell: 'G61', ogv_hold_no: 9, tons: 800, hold_no: 3, started: dt('2026-05-01', '22:00'), completed: dt('2026-05-02', '04:00') },
          { cell: 'G60', ogv_hold_no: 4, tons: 700, hold_no: 3, started: dt('2026-05-03', '08:00'), completed: dt('2026-05-03', '20:00') },
          { cell: 'G62', ogv_hold_no: 4, tons: 0.5, hold_no: 3, started: dt('2026-05-02', '08:00'), completed: null },
        ],
      }),
      crane: craneSheet({ working: [{ cell: 'F3', crane: 'Кран 1', mode: 'from_own', coefficient: 1.1 }], shifts: [{ cell: 'C3', crane: 'Кран 1', mode: 'from_own', scale_tons: 110 }] }),
    }), NOW);
    expect(result.rejected).toEqual([]);
    expect(result.warnings).toEqual([]);
    expect(result.counts).toEqual({ lots: 2, discharges: 3, sof_events: 0, ogv_receipts: 2, crane_measurements: 0, crane_shifts: 1 });
    expect(await db.select('SELECT source_vessel, load_sequence, remaining_tons, layer_status FROM cargo_layers ORDER BY load_sequence')).toEqual([
      { source_vessel: 'DIANA MARIA', load_sequence: 1, remaining_tons: 1299.5, layer_status: 'active' },
      { source_vessel: 'VELES', load_sequence: 2, remaining_tons: 0, layer_status: 'depleted' },
    ]);
    expect(await db.select('SELECT load_sequence FROM cargo_lots ORDER BY load_sequence')).toEqual([{ load_sequence: 1 }, { load_sequence: 2 }]);
    expect(await db.select(`SELECT event_date, time_from, time_to, tons FROM operations WHERE type = 'discharge' ORDER BY event_date`)).toEqual([
      { event_date: '2026-05-01', time_from: '22:00', time_to: null, tons: 800 },
      { event_date: '2026-05-02', time_from: '08:00', time_to: null, tons: 0.5 },
      { event_date: '2026-05-03', time_from: '08:00', time_to: '20:00', tons: 700 },
    ]);
    expect(await db.select('SELECT hold_no, planned_tons FROM ogv_holds ORDER BY hold_no')).toEqual([{ hold_no: 2, planned_tons: 0 }, { hold_no: 4, planned_tons: 3000 }]);
    const cargo = await one<{ id: string }>('SELECT id FROM cargoes');
    expect(await db.select('SELECT source_kind, source_name, cargo_id, tons, started_at, completed_at FROM ogv_receipts ORDER BY tons DESC')).toEqual([
      { source_kind: 'main_hold', source_name: 'Hold №3', cargo_id: cargo.id, tons: 700, started_at: '2026-05-03T08:00', completed_at: '2026-05-03T20:00' },
      { source_kind: 'main_hold', source_name: 'Hold №3', cargo_id: cargo.id, tons: 0.5, started_at: '2026-05-02T08:00', completed_at: null },
    ]);
    // The shift is dated by the latest dated discharge, neither the first nor the last one listed.
    const shift = await one<{ shift_date: string; coefficient: number; corrected_tons: number }>('SELECT shift_date, coefficient, corrected_tons FROM crane_shift_records');
    expect([shift.shift_date, shift.coefficient]).toEqual(['2026-05-03', 1.1]);
    expect(shift.corrected_tons).toBeCloseTo(100, 9);
    expect(await one('SELECT valid_from FROM crane_working_coefficients WHERE note = ?', ['Imported from XLSX'])).toEqual({ valid_from: '2026-05-03' });
  });

  it('given barges, an unnamed OGV and an OGV with neither holds nor discharges, when applied, then barges go to known OGV holds only and the unnamed OGV is a warning', async () => {
    const barge = (ogv_hold_no: number, tons: number) => ({ cell: 'G10', ogv_hold_no, tons, source_name: 'SEA BARGE', started: dt('2026-05-01', '06:00'), completed: null });
    await importer.applyImport(plan({ ogv: ogvSheet({ holds: [{ hold_no: 1, planned_tons: 100 }], barges: [barge(1, 50), barge(2, 60)] }) }), NOW);
    expect(await db.select('SELECT source_kind, source_name, tons, started_at, completed_at FROM ogv_receipts')).toEqual([
      { source_kind: 'barge', source_name: 'SEA BARGE', tons: 50, started_at: '2026-05-01T06:00', completed_at: null },
    ]);

    const unnamed = await importer.applyImport(plan({ voyage_no: 'V-2', ogv: ogvSheet({ name: null, holds: [{ hold_no: 1, planned_tons: 100 }] }) }), NOW);
    expect(codes(unnamed.warnings)).toEqual([['OGV', 'I58', null, 'import.ogv_unnamed', {}]]);
    const dischargesOnly = await importer.applyImport(plan({
      voyage_no: 'V-3',
      holds: [hold({ hold_no: 1, loaded_tons: 100, discharged_tons: 10, lots: [{ source_vessel: 'A', tons: 100, cell: 'K23' }] })],
      ogv: ogvSheet({ name: null, discharges: [{ cell: 'K60', ogv_hold_no: 1, tons: 10, hold_no: 1, started: dt('2026-05-02', '01:00'), completed: null }] }),
    }), NOW);
    expect(codes(dischargesOnly.warnings)).toEqual([['OGV', 'I58', null, 'import.ogv_unnamed', {}]]);
    const empty = await importer.applyImport(plan({ voyage_no: 'V-4', ogv: ogvSheet({ name: 'EMPTY' }) }), NOW);
    expect(empty.warnings).toEqual([]);
    expect(await db.select('SELECT name FROM ogv_vessels')).toEqual([{ name: 'AAI PRELUDE' }]);
  });

  it('given a named OGV with holds only, when applied, then the OGV and its plan are created', async () => {
    await importer.applyImport(plan({ ogv: ogvSheet({ holds: [{ hold_no: 1, planned_tons: 100 }] }) }), NOW);
    expect(await count('ogv_vessels')).toBe(1);
    expect(await count('ogv_holds')).toBe(1);
  });

  it('given a named OGV with discharges only, when applied, then the OGV is created without holds and the parts have no receipt', async () => {
    await importer.applyImport(plan({
      holds: [hold({ hold_no: 1, loaded_tons: 100, discharged_tons: 10, lots: [{ source_vessel: 'A', tons: 100, cell: 'K23' }] })],
      ogv: ogvSheet({ discharges: [{ cell: 'K60', ogv_hold_no: 1, tons: 10, hold_no: 1, started: dt('2026-05-02', '01:00'), completed: null }] }),
    }), NOW);
    expect(await count('ogv_vessels')).toBe(1);
    expect(await count('ogv_receipts')).toBe(0);
    expect(await count('operations', `type = 'discharge'`)).toBe(1);
  });

  it('given a discharge from row 26 while an OGV exists, when applied, then it has no OGV receipt', async () => {
    await importer.applyImport(plan({
      holds: [hold({ hold_no: 1, loaded_tons: 100, discharged_tons: 10, lots: [{ source_vessel: 'A', tons: 100, cell: 'K23' }] })],
      ogv: ogvSheet({ holds: [{ hold_no: 1, planned_tons: 100 }] }),
    }), NOW);
    expect(await count('ogv_receipts')).toBe(0);
  });

  it('given no voyage number, when applied, then the voyage is numbered IMPORT-<time>', async () => {
    const { voyage_id } = await importer.applyImport(plan({ voyage_no: null }), NOW);
    expect((await one<{ voyage_no: string }>('SELECT voyage_no FROM voyages WHERE id = ?', [voyage_id])).voyage_no).toMatch(/^IMPORT-\d{13}$/);
  });

  it('given ports named in any case, and the same hold twice, when applied, then each port and hold is created once, ports in the machine zone', async () => {
    await importer.applyImport(plan({
      loading_port: 'Novorossiysk',
      discharging_port: 'NOVOROSSIYSK',
      holds: [hold({ hold_no: 1, volume_m3: 3000 }), hold({ hold_no: 1, volume_m3: 9999 })],
    }), NOW);
    expect(await db.select('SELECT name, time_zone FROM ports')).toEqual([{ name: 'Novorossiysk', time_zone: machineTimeZone() }]);
    expect(await db.select('SELECT hold_no, volume_m3 FROM holds')).toEqual([{ hold_no: 1, volume_m3: 3000 }]);
    const v = await one<{ loading_port_id: string; discharging_port_id: string }>('SELECT loading_port_id, discharging_port_id FROM voyages');
    expect(v.loading_port_id).toBe(v.discharging_port_id);
  });

  it('given a cargo and a port named as the vessel, when applied, then each is its own row in its own table', async () => {
    await importer.applyImport(plan({
      loading_port: 'NORD STAR',
      holds: [hold({ hold_no: 1, cargo_name: 'NORD STAR', protein_percent: null, loaded_tons: 10, lots: [{ source_vessel: 'A', tons: 10, cell: 'K23' }] })],
    }), NOW);
    expect(await count('vessels', 'name = ?', ['NORD STAR'])).toBe(1);
    expect(await count('cargoes', 'name = ?', ['NORD STAR'])).toBe(1);
    expect(await count('ports', 'name = ?', ['NORD STAR'])).toBe(1);
    expect(await count('cargo_lots')).toBe(1);
  });

  it('given the same hold twice where the first is small, when the second is loaded, then the overload check uses the volume of the hold created first', async () => {
    const result = await importer.applyImport(plan({
      holds: [hold({ hold_no: 1, volume_m3: 100 }), hold({ hold_no: 1, volume_m3: 100_000, loaded_tons: 500, lots: [{ source_vessel: 'A', tons: 500, cell: 'K23' }] })],
    }), NOW);
    expect(codes(result.warnings).map((w) => w[3])).toEqual(['import.overloaded']);
  });

  it('given SOF header fields, when applied, then a time sheet row is written if any one is named and none otherwise', async () => {
    const ts = (charter_party: string | null) => sofSheet({
      events: [{ cell: 'F6', event_date: '2026-05-01', time_from: '22:00', time_to: '24:00', description: 'NOR' }],
      time_sheet: { shipping_company: null, cargo_description: null, charter_party },
    });
    const a = await importer.applyImport(plan({ sof: ts('GENCON') }), NOW);
    expect(a.counts.sof_events).toBe(1);
    expect(await db.select('SELECT shipping_company, cargo_description, charter_party FROM sof_time_sheets')).toEqual([
      { shipping_company: null, cargo_description: null, charter_party: 'GENCON' },
    ]);
    await importer.applyImport(plan({ voyage_no: 'V-2', sof: ts(null) }), NOW);
    expect(await count('sof_time_sheets')).toBe(1);
    expect(await db.select(`SELECT event_date, time_from, time_to, category, description FROM sof_events`)).toEqual([
      { event_date: '2026-05-01', time_from: '22:00', time_to: '24:00', category: 'other', description: 'NOR' },
      { event_date: '2026-05-01', time_from: '22:00', time_to: '24:00', category: 'other', description: 'NOR' },
    ]);
    const company = sofSheet({ time_sheet: { shipping_company: 'NORD', cargo_description: null, charter_party: null } });
    await importer.applyImport(plan({ voyage_no: 'V-3', sof: company }), NOW);
    const cargo = sofSheet({ time_sheet: { shipping_company: null, cargo_description: 'WHEAT', charter_party: null } });
    await importer.applyImport(plan({ voyage_no: 'V-4', sof: cargo }), NOW);
    expect(await count('sof_time_sheets')).toBe(3);
  });
});

describe('applyImport: CRANE CORR.', () => {
  const m = (coefficient: number, measured_on = '2026-04-01') =>
    ({ cell: 'G3', crane: 'Кран 1', mode: 'from_own' as const, vessel_name: 'VELES', measured_on, coefficient, excluded: coefficient > 1.5 });

  it('given measurements only, when applied, then they are added once each, a red one excluded, with no date warning', async () => {
    const result = await importer.applyImport(plan({ crane: craneSheet({ measurements: [m(1.1), m(1.1), m(1.9)] }) }), NOW);
    expect(result.warnings).toEqual([]);
    expect(result.counts.crane_measurements).toBe(2);
    expect(await db.select(`SELECT vessel_name, measured_on, coefficient, excluded FROM crane_measurements WHERE vessel_name = 'VELES' ORDER BY coefficient`)).toEqual([
      { vessel_name: 'VELES', measured_on: '2026-04-01', coefficient: 1.1, excluded: 0 },
      { vessel_name: 'VELES', measured_on: '2026-04-01', coefficient: 1.9, excluded: 1 },
    ]);
    const again = await importer.applyImport(plan({ voyage_no: 'V-2', crane: craneSheet({ measurements: [m(1.1)] }) }), NOW);
    expect(again.counts.crane_measurements).toBe(0);
  });

  it('given working coefficients without any dated discharge, when applied, then they are dated today and the first one carries the date warning', async () => {
    const w = (crane: string, coefficient: number, cell: string) => ({ cell, crane, mode: 'direct' as const, coefficient });
    const result = await importer.applyImport(plan({ crane: craneSheet({ working: [w('Кран 7', 1.2, 'F5'), w('Кран 7', 1.3, 'F6')] }) }), NOW);
    expect(codes(result.warnings)).toEqual([['CRANE CORR.', 'F5', null, 'import.crane_date_missing', {}]]);
    expect(await db.select(`SELECT coefficient, valid_from FROM crane_working_coefficients WHERE note = 'Imported from XLSX'`)).toEqual([
      { coefficient: 1.2, valid_from: '2026-05-10' },
    ]);
    const again = await importer.applyImport(plan({ voyage_no: 'V-2', crane: craneSheet({ working: [w('Кран 7', 1.4, 'F5')] }) }), NOW);
    expect(again.rejected).toEqual([]);
    expect(await count('crane_working_coefficients', `note = 'Imported from XLSX'`)).toBe(1);
  });

  it('given a shift without a working coefficient of its crane and mode, when applied, then it is refused with crane, mode and date; the warning points at the shift', async () => {
    const result = await importer.applyImport(plan({ crane: craneSheet({
      working: [{ cell: 'F9', crane: 'Кран 7', mode: 'direct', coefficient: 1.2 }],
      shifts: [{ cell: 'C4', crane: 'Кран 7', mode: 'from_own', scale_tons: 100 }],
    }) }), NOW);
    expect(codes(result.rejected)).toEqual([['CRANE CORR.', 'C4', null, 'crane.no_coefficient', { crane: 'Кран 7', mode: 'from_own', date: '2026-05-10' }]]);
    expect(codes(result.warnings)).toEqual([['CRANE CORR.', 'C4', null, 'import.crane_date_missing', {}]]);
    expect(result.counts.crane_shifts).toBe(0);
  });

  it('given only a shift and no dated discharge, when applied, then the date warning points at the shift and the shift is refused for want of k', async () => {
    const result = await importer.applyImport(plan({ crane: craneSheet({ shifts: [{ cell: 'C7', crane: 'Кран 7', mode: 'direct', scale_tons: 50 }] }) }), NOW);
    expect(codes(result.warnings)).toEqual([['CRANE CORR.', 'C7', null, 'import.crane_date_missing', {}]]);
    expect(codes(result.rejected)).toEqual([['CRANE CORR.', 'C7', null, 'crane.no_coefficient', { crane: 'Кран 7', mode: 'direct', date: '2026-05-10' }]]);
  });

  it('given a crane sheet with nothing in it, when applied, then no crane is created and no warning given', async () => {
    const result = await importer.applyImport(plan({ crane: craneSheet() }), NOW);
    expect(result.warnings).toEqual([]);
    expect(await count('cranes', `name = 'Кран 1'`)).toBe(0);
  });
});

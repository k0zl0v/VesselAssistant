/**
 * FR-12 — Import of the operators' "Load Stowage Plan + SOF" workbook into the local DB: the load
 * plan sheet, SOF, OGV and CRANE CORR. (layout of the last three: `importSheets.ts`,
 * `docs/ui/excel-reference.md`).
 *
 * The load plan sheet:
 *   - Header rows 1-3: vessel name (B6 / B2), voyage no (J3), loading port (J1), discharging port (J2).
 *   - Rows 4-8 ("top-of-sheet" per-hold table), columns N..T:
 *       N — SF in ft³/t (51, 44), the pair of O; not read
 *       O — SF in m³/t
 *       P — hold number (1..5)
 *       Q — volume m³ (formula resolved value)
 *       R — remain tons
 *       T — «Груз / Протеин»: the cargo name, and the protein when the cell carries one
 *           (`WHEAT / 12.5`). The working file names the cargo only: it has no protein anywhere.
 *   - Rows 14..23, column pairs B|C, D|E, F|G, H|I, J|K → holds 5/4/3/2/1:
 *       the lots of the hold, bottom layer first — the source vessel name on
 *       the left, its tons on the right (the original fills rows 22–23).
 *   - Rows 25/26 ("bottom-of-sheet"), columns C/E/G/I/K → holds 5/4/3/2/1:
 *       row 25: Loaded (the sum of the lot rows)
 *       row 26: Discharged (in the original a reference to the hold's sum on the OGV sheet)
 *
 * `parseLoadPlan` is pure: it only reads the bytes and returns structured data. `applyImport`
 * checks every hold first, then writes everything as one `executeBatch`.
 */

import ExcelJS from 'exceljs';
import { wouldOverload } from '../calc/capacity';
import { dischargeFromHold } from '../calc/discharge';
import { InsufficientCargoError } from '../calc/errors';
import { roundTo3 } from '../calc/round';
import { localDateTime } from '../calc/timeZone';
import type { Layer } from '../calc/types';
import type { AutoBackupHook } from './AutoBackupService';
import type { BatchStatement, Db } from './db';
import { AppError } from './errors';
import {
  asNumber,
  asString,
  cellValue,
  parseCraneSheet,
  parseOgvSheet,
  parseSofSheet,
  type ImportRowError,
  type ParsedCraneSheet,
  type ParsedOgvDischarge,
  type ParsedOgvSheet,
  type ParsedSofSheet,
} from './importSheets';
import { machineTimeZone } from './PortService';
import { PROTEIN_ALLOWED } from './types';
import { assertCanWrite } from './voyageGuard';
import { nameSaysWheat } from './wheat';
import {
  declaredUnpackedBytes,
  IMPORT_MAX_FILE_BYTES,
  IMPORT_MAX_SHEET_ROWS,
  IMPORT_MAX_UNPACKED_BYTES,
} from './xlsxLimits';

export type { ImportRowError } from './importSheets';

/** One lot row of a hold: the source vessel and its tons; `cell` is the tons cell (`K22`). */
export interface ParsedLot {
  source_vessel: string;
  tons: number;
  cell: string;
}

/** Recorded as the source vessel when the sheet lists no lot rows for a loaded hold. */
export const IMPORT_SOURCE_UNKNOWN = 'IMPORT';

export interface ParsedHold {
  hold_no: number;
  volume_m3: number;
  sf: number;
  cargo_name: string;
  loaded_tons: number;
  discharged_tons: number;
  protein_percent: number | null;
  /** Address of the cargo / protein cell (`T<row>`), null when the hold has no top-table row. */
  protein_cell: string | null;
  /** Lot rows 14..23, bottom layer first; empty when the sheet lists none. */
  lots: ParsedLot[];
}

export interface ImportResult {
  voyage_id: string;
  rejected: ImportRowError[];
  /** Imported as the file states, with something the operator should know (overload, unknown origin, no date). */
  warnings: ImportRowError[];
  /** What went into the database, by kind. */
  counts: {
    lots: number;
    discharges: number;
    sof_events: number;
    ogv_receipts: number;
    crane_measurements: number;
    crane_shifts: number;
  };
}

export type SheetKind = 'load_plan' | 'sof' | 'ogv' | 'crane' | 'other';

export interface ParsedLoadPlan {
  sheet_name: string;
  vessel_name: string;
  voyage_no: string | null;
  loading_port: string | null;
  discharging_port: string | null;
  holds: ParsedHold[];
  /** Every sheet of the workbook with what it is and its rows with values — the preview (FR-12). */
  sheets: { name: string; kind: SheetKind; rows: number }[];
  sof: ParsedSofSheet | null;
  ogv: ParsedOgvSheet | null;
  crane: ParsedCraneSheet | null;
}

/** Bottom-of-sheet column → hold number mapping; `name` is the column of the lot's source vessel. */
const BOTTOM_HOLD_COLUMNS: ReadonlyArray<{ col: string; name: string; hold_no: number }> = [
  { col: 'K', name: 'J', hold_no: 1 },
  { col: 'I', name: 'H', hold_no: 2 },
  { col: 'G', name: 'F', hold_no: 3 },
  { col: 'E', name: 'D', hold_no: 4 },
  { col: 'C', name: 'B', hold_no: 5 },
];

/** The rows `Loaded` (row 25) sums in the original: `=SUM(C14:C23)`. */
const LOT_ROWS: ReadonlyArray<number> = [14, 15, 16, 17, 18, 19, 20, 21, 22, 23];
const LOADED_ROW = 25;
const DISCHARGED_ROW = 26;
const TONS_TOLERANCE = 0.001;

const TOP_ROWS: ReadonlyArray<number> = [4, 5, 6, 7, 8];


/** `WHEAT / 12.5`, `WHEAT 12.5 %` → cargo and protein; a name without such a tail has no protein. */
function splitCargoProtein(text: string): { cargo: string; protein: number | null } {
  const m = /^(.*?)(?:\s*\/\s*|\s+)(\d{1,2}[.,]\d{1,2})\s*%?$/.exec(text);
  if (!m || !m[1]!.trim()) return { cargo: text, protein: null };
  return { cargo: m[1]!.trim(), protein: Number(m[2]!.replace(',', '.')) };
}

/** Strips a leading "m/v " / "M/V " prefix and collapses internal whitespace. */
function cleanVesselName(raw: string): string {
  return raw
    .replace(/^\s*m\/v\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function sheetKind(ws: ExcelJS.Worksheet, loadPlan: ExcelJS.Worksheet): SheetKind {
  if (ws === loadPlan) return 'load_plan';
  const name = ws.name.trim();
  if (/^sof$/i.test(name)) return 'sof';
  if (/^ogv$/i.test(name)) return 'ogv';
  if (/^crane/i.test(name)) return 'crane';
  return 'other';
}

/** The day the import runs, in this computer's zone (NFR-13) — the date of rows the file leaves undated. */
function importDay(now: Date): string {
  return localDateTime(now, machineTimeZone()).date;
}

export class ImportService {
  constructor(
    private readonly db: Db,
    private readonly autoBackup: AutoBackupHook,
  ) {}

  /**
   * Parses the bytes of a Load-St-Plan-style XLSX into structured data.
   * Pure — does not touch the DB. Refuses a file over the size or row limits before ExcelJS
   * inflates it (`import.too_large`, `import.too_many_rows`). Tolerant of missing/empty cells:
   * any field that is unparseable falls back to a default (volume_m3 / sf / loaded / discharged → 0;
   * cargo_name → ''; voyage_no / ports → null); rows of the other sheets the readers cannot use are
   * listed in their `rejected`.
   */
  async parseLoadPlan(bytes: Uint8Array): Promise<ParsedLoadPlan> {
    if (bytes.byteLength > IMPORT_MAX_FILE_BYTES) {
      throw new AppError('import.too_large', { limit_mb: IMPORT_MAX_FILE_BYTES / 1024 / 1024 });
    }
    if (declaredUnpackedBytes(bytes) > IMPORT_MAX_UNPACKED_BYTES) {
      throw new AppError('import.too_large', { limit_mb: IMPORT_MAX_UNPACKED_BYTES / 1024 / 1024 });
    }
    const wb = new ExcelJS.Workbook();
    // exceljs accepts ArrayBuffer/Buffer here.
    await wb.xlsx.load(
      bytes.buffer.slice(
        bytes.byteOffset,
        bytes.byteOffset + bytes.byteLength,
      ) as ArrayBuffer,
    );
    for (const sheet of wb.worksheets) {
      if (sheet.actualRowCount > IMPORT_MAX_SHEET_ROWS) {
        throw new AppError('import.too_many_rows', { sheet: sheet.name, rows: sheet.actualRowCount, limit: IMPORT_MAX_SHEET_ROWS });
      }
    }

    // The reference workbook has 4 sheets (SOF / KAVKAZ IV / OGV / CRANE
    // CORR.). The Load St Plan layout lives on the vessel-named sheet —
    // detect it by scanning for a row 4 that has a hold number in P4 and
    // an SF in O4. This keeps the parser portable across vessel names.
    const ws = pickLoadPlanSheet(wb);

    // Vessel name: try B6 (per the spec), then B2 (where the reference
    // file actually keeps it), then L12 (a header label inside the
    // bottom-table), in that order.
    const vesselRaw =
      asString(cellValue(ws, 'B6')) ??
      asString(cellValue(ws, 'B2')) ??
      asString(cellValue(ws, 'L12')) ??
      'UNKNOWN VESSEL';
    const vessel_name = cleanVesselName(vesselRaw);

    const voyage_no = asString(cellValue(ws, 'J3'));
    const loading_port = asString(cellValue(ws, 'J1'));
    const discharging_port = asString(cellValue(ws, 'J2'));

    // Top-of-sheet per-hold table → SF, volume, cargo name and protein (rows 4..8).
    const topByHold = new Map<
      number,
      { sf: number; volume_m3: number; cargo_name: string; protein_percent: number | null; protein_cell: string }
    >();
    for (const row of TOP_ROWS) {
      const hold_no = asNumber(cellValue(ws, `P${row}`));
      if (hold_no === null) continue;
      const sf = asNumber(cellValue(ws, `O${row}`)) ?? 0;
      const volume_m3 = asNumber(cellValue(ws, `Q${row}`)) ?? 0;
      const { cargo, protein } = splitCargoProtein(asString(cellValue(ws, `T${row}`)) ?? '');
      topByHold.set(hold_no, { sf, volume_m3, cargo_name: cargo, protein_percent: protein, protein_cell: `T${row}` });
    }

    // Bottom-of-sheet: lot rows (14..23), loaded (row 25) and discharged (row 26).
    const bottomByHold = new Map<
      number,
      { loaded_tons: number; discharged_tons: number; lots: ParsedLot[] }
    >();
    for (const { col, name, hold_no } of BOTTOM_HOLD_COLUMNS) {
      const loaded_tons = asNumber(cellValue(ws, `${col}${LOADED_ROW}`)) ?? 0;
      const discharged_tons = asNumber(cellValue(ws, `${col}${DISCHARGED_ROW}`)) ?? 0;
      const lots: ParsedLot[] = [];
      for (const row of LOT_ROWS) {
        const tons = asNumber(cellValue(ws, `${col}${row}`));
        const source = cellValue(ws, `${name}${row}`);
        // A lot row is a vessel name next to positive tons; numbers in the name column are not names.
        if (tons === null || tons <= 0 || typeof source !== 'string') continue;
        const source_vessel = asString(source);
        if (source_vessel) lots.push({ source_vessel, tons, cell: `${col}${row}` });
      }
      bottomByHold.set(hold_no, { loaded_tons, discharged_tons, lots });
    }

    const holdNos = new Set<number>([
      ...topByHold.keys(),
      ...bottomByHold.keys(),
    ]);
    const holds: ParsedHold[] = [...holdNos]
      .sort((a, b) => a - b)
      .map((hold_no) => {
        const top = topByHold.get(hold_no) ?? {
          sf: 0,
          volume_m3: 0,
          cargo_name: '',
          protein_percent: null,
          protein_cell: null,
        };
        const bottom = bottomByHold.get(hold_no) ?? {
          loaded_tons: 0,
          discharged_tons: 0,
          lots: [],
        };
        return {
          hold_no,
          volume_m3: top.volume_m3,
          sf: top.sf,
          cargo_name: top.cargo_name,
          loaded_tons: bottom.loaded_tons,
          discharged_tons: bottom.discharged_tons,
          protein_percent: top.protein_percent,
          protein_cell: top.protein_cell,
          lots: bottom.lots,
        };
      });

    const sheets = wb.worksheets.map((s) => ({ name: s.name, kind: sheetKind(s, ws), rows: s.actualRowCount }));
    const sheetOf = (kind: SheetKind) => wb.worksheets.find((s) => sheetKind(s, ws) === kind);
    const sofSheet = sheetOf('sof');
    const ogvSheet = sheetOf('ogv');
    const craneSheet = sheetOf('crane');

    return {
      sheet_name: ws.name,
      vessel_name,
      voyage_no,
      loading_port,
      discharging_port,
      holds,
      sheets,
      sof: sofSheet ? parseSofSheet(sofSheet) : null,
      ogv: ogvSheet ? parseOgvSheet(ogvSheet) : null,
      crane: craneSheet ? parseCraneSheet(craneSheet) : null,
    };
  }

  /**
   * Applies parsed data to the DB in one `executeBatch` (ADR-0002) — all or nothing:
   *  - find-or-create vessel (case-insensitive name match), holds (existing volume wins), cargoes,
   *    ports, cranes
   *  - create a new voyage (auto-numbered if voyage_no is null)
   *  - per hold: one lot, layer and loading operation per lot row with its source vessel (FR-18,
   *    FR-04), the hold's SF and protein, then the discharges written off LIFO (FR-17): one per part
   *    of the OGV sheet with its date and OGV hold, or one dated the import day when the sheet has none
   *  - the OGV with its plan, barge receipts and the receipts of the discharges; the SOF events and
   *    the time sheet header; crane measurements, working coefficients and the shift sheet
   *
   * Every hold is checked before anything is written. A loaded hold is rejected — neither loaded nor
   * discharged, reported in `rejected` with its cell — when it has no SF or no cargo, a protein
   * outside PROTEIN_ALLOWED, lot rows that do not add up to Loaded, OGV discharges that do not add up
   * to Discharged, or more discharged than it holds. A hold over 98 % is imported as the file states
   * and reported in `warnings`, as is a loaded hold without lot rows (one lot of unknown origin),
   * wheat without protein (imported without a value: the schema allows NULL, nothing is invented)
   * and a discharge without a date. Rows of the other sheets the readers refused are in `rejected`.
   */
  async applyImport(parsed: ParsedLoadPlan, now: Date = new Date()): Promise<ImportResult> {
    await assertCanWrite(this.db);
    await this.autoBackup.snapshot('import_excel');
    const rejected: ImportRowError[] = [
      ...(parsed.sof?.rejected ?? []),
      ...(parsed.ogv?.rejected ?? []),
      ...(parsed.crane?.rejected ?? []),
    ];
    const warnings: ImportRowError[] = [];
    const counts: ImportResult['counts'] = { lots: 0, discharges: 0, sof_events: 0, ogv_receipts: 0, crane_measurements: 0, crane_shifts: 0 };
    const reject = (h: ParsedHold, cell: string, error: AppError) =>
      rejected.push({ sheet: parsed.sheet_name, cell, hold_no: h.hold_no, error });
    const warn = (sheet: string, cell: string, hold_no: number | null, error: AppError) =>
      warnings.push({ sheet, cell, hold_no, error });
    const today = importDay(now);
    const stamp = now.toISOString();

    // Reference data and the voyage skeleton: lookups first, only missing rows are queued.
    const batch: BatchStatement[] = [];
    const vessel_id = await findOrQueue(this.db, batch, 'vessels', parsed.vessel_name);

    const holdByNo = new Map<number, { id: string; volume_m3: number }>();
    for (const h of parsed.holds) {
      holdByNo.set(h.hold_no, await findOrQueueHold(this.db, batch, vessel_id, h.hold_no, h.volume_m3));
    }

    const cargoIdByName = new Map<string, string>();
    /** FR-19: the reference's flag of a known cargo, the name rule of 0012 for a new one. */
    const wheatByName = new Map<string, boolean>();
    for (const h of parsed.holds) {
      if (!h.cargo_name || cargoIdByName.has(h.cargo_name)) continue;
      const id = await findOrQueue(this.db, batch, 'cargoes', h.cargo_name);
      cargoIdByName.set(h.cargo_name, id);
      const [known] = await this.db.select<{ is_wheat: number }>(`SELECT is_wheat FROM cargoes WHERE id = ?`, [id]);
      wheatByName.set(h.cargo_name, known ? known.is_wheat === 1 : nameSaysWheat(h.cargo_name));
    }

    const loading_port_id = parsed.loading_port
      ? await findOrQueue(this.db, batch, 'ports', parsed.loading_port)
      : null;
    const discharging_port_id = parsed.discharging_port
      ? await findOrQueue(this.db, batch, 'ports', parsed.discharging_port)
      : null;

    const voyage_id = crypto.randomUUID();
    const voyage_no = parsed.voyage_no ?? `IMPORT-${Date.now()}`;
    batch.push({
      sql: `INSERT INTO voyages (
         id, vessel_id, voyage_no,
         loading_port_id, discharging_port_id, status,
         created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, 'open', ?, ?)`,
      params: [voyage_id, vessel_id, voyage_no, loading_port_id, discharging_port_id, stamp, stamp],
    });

    // The OGV and its holds come before the discharges: a discharge part names the OGV hold it went into.
    const ogv = parsed.ogv;
    const ogvHoldIdByNo = new Map<number, string>();
    let ogv_id: string | null = null;
    if (ogv && (ogv.holds.length > 0 || ogv.discharges.length > 0)) {
      if (ogv.name) {
        ogv_id = crypto.randomUUID();
        batch.push({
          sql: `INSERT INTO ogv_vessels (id, voyage_id, name, status) VALUES (?, ?, ?, 'loading')`,
          params: [ogv_id, voyage_id, ogv.name],
        });
        for (const oh of ogv.holds) {
          const id = crypto.randomUUID();
          ogvHoldIdByNo.set(oh.hold_no, id);
          batch.push({
            sql: `INSERT INTO ogv_holds (id, ogv_id, hold_no, planned_tons) VALUES (?, ?, ?, ?)`,
            params: [id, ogv_id, oh.hold_no, Math.max(0, oh.planned_tons)],
          });
        }
        for (const b of ogv.barges) {
          const ogvHold = ogvHoldIdByNo.get(b.ogv_hold_no);
          if (!ogvHold) continue;
          batch.push({
            sql: `INSERT INTO ogv_receipts (id, ogv_id, ogv_hold_id, source_kind, source_name, tons, started_at, completed_at, note)
                  VALUES (?, ?, ?, 'barge', ?, ?, ?, ?, 'Imported from XLSX')`,
            params: [crypto.randomUUID(), ogv_id, ogvHold, b.source_name, b.tons, at(b.started), at(b.completed)],
          });
          counts.ogv_receipts++;
        }
      } else {
        warn(ogv.sheet_name, 'I58', null, new AppError('import.ogv_unnamed'));
      }
    }

    let latestDischarge: string | null = null;
    for (const h of parsed.holds) {
      const hold = holdByNo.get(h.hold_no)!;
      const cargo_id = h.cargo_name ? cargoIdByName.get(h.cargo_name) : undefined;
      const col = BOTTOM_HOLD_COLUMNS.find((c) => c.hold_no === h.hold_no)?.col ?? '';
      const loadedCell = `${col}${LOADED_ROW}`;
      if (h.protein_percent !== null && !PROTEIN_ALLOWED.includes(h.protein_percent)) {
        reject(h, h.protein_cell ?? '', new AppError('protein.invalid', { value: h.protein_percent }));
        continue;
      }
      if (!(h.loaded_tons > 0)) continue;
      if (!cargo_id) {
        reject(h, h.protein_cell ?? loadedCell, new AppError('import.no_cargo', { hold_no: h.hold_no }));
        continue;
      }
      if (!(h.sf > 0)) {
        reject(h, h.protein_cell ? `O${h.protein_cell.slice(1)}` : loadedCell, new AppError('import.no_sf', { hold_no: h.hold_no }));
        continue;
      }

      const lotsTons = h.lots.reduce((s, l) => s + l.tons, 0);
      if (h.lots.length > 0 && Math.abs(lotsTons - h.loaded_tons) > TONS_TOLERANCE) {
        reject(h, loadedCell, new AppError('import.lots_mismatch', {
          hold_no: h.hold_no, lots_tons: roundTo3(lotsTons), loaded_tons: roundTo3(h.loaded_tons),
        }));
        continue;
      }
      const lots = h.lots.length > 0 ? h.lots : [{ source_vessel: IMPORT_SOURCE_UNKNOWN, tons: h.loaded_tons, cell: loadedCell }];

      // Discharges: the parts the OGV sheet lists for this hold, else one undated part of row 26.
      const dischargedCell = `${col}${DISCHARGED_ROW}`;
      const fromOgv = (ogv?.discharges ?? []).filter((d) => d.hold_no === h.hold_no);
      const ogvTons = fromOgv.reduce((s, d) => s + d.tons, 0);
      if (fromOgv.length > 0 && Math.abs(ogvTons - h.discharged_tons) > TONS_TOLERANCE) {
        reject(h, dischargedCell, new AppError('import.discharge_mismatch', {
          hold_no: h.hold_no, ogv_tons: roundTo3(ogvTons), plan_tons: roundTo3(h.discharged_tons),
        }));
        continue;
      }
      const parts: (Pick<ParsedOgvDischarge, 'tons' | 'started' | 'completed'> & { cell: string; ogv_hold_no: number | null })[] =
        fromOgv.length > 0
          ? fromOgv
          : h.discharged_tons > 0
            ? [{ cell: dischargedCell, tons: h.discharged_tons, started: null, completed: null, ogv_hold_no: null }]
            : [];

      const layers: Layer[] = lots.map((lot, i) => ({
        id: crypto.randomUUID(),
        cargo_lot_id: crypto.randomUUID(),
        hold_id: hold.id,
        voyage_id,
        source_vessel: lot.source_vessel,
        loaded_tons: lot.tons,
        remaining_tons: lot.tons,
        load_sequence: i + 1,
        layer_status: 'active',
      }));
      const working = layers.map((l) => ({ ...l }));
      const discharges: { id: string; part: (typeof parts)[number]; allocations: ReturnType<typeof dischargeFromHold> }[] = [];
      let short: InsufficientCargoError | null = null;
      for (const part of parts) {
        const id = crypto.randomUUID();
        try {
          discharges.push({ id, part, allocations: dischargeFromHold(id, hold.id, part.tons, working) });
        } catch (e) {
          if (!(e instanceof InsufficientCargoError)) throw e;
          short = e;
          break;
        }
      }
      if (short) {
        reject(h, dischargedCell, new AppError('ogv.insufficient_cargo', { hold_no: h.hold_no, short_tons: short.short_tons }));
        continue;
      }

      if (h.lots.length === 0) warn(parsed.sheet_name, loadedCell, h.hold_no, new AppError('import.source_unknown', { hold_no: h.hold_no }));
      if (h.protein_percent === null && wheatByName.get(h.cargo_name)) {
        warn(parsed.sheet_name, h.protein_cell ?? loadedCell, h.hold_no, new AppError('import.protein_missing', { hold_no: h.hold_no }));
      }
      const overload = wouldOverload({
        hold_volume_m3: hold.volume_m3, sf: h.sf, fill_percent: 0.98, current_remain_tons: 0, current_volume_m3: 0, added_tons: h.loaded_tons,
      });
      if (overload.overloads) {
        warn(parsed.sheet_name, loadedCell, h.hold_no, new AppError('import.overloaded', { hold_no: h.hold_no, overshoot_tons: overload.overshoot_tons }));
      }

      for (const layer of layers) {
        batch.push(
          {
            sql: `INSERT INTO cargo_lots (
               id, voyage_id, source_vessel, cargo_id, hold_id,
               protein_percent, sf, planned_tons, loaded_tons, load_sequence, loaded_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            params: [
              layer.cargo_lot_id, voyage_id, layer.source_vessel, cargo_id, hold.id,
              h.protein_percent, h.sf, layer.loaded_tons, layer.loaded_tons, layer.load_sequence, stamp,
            ],
          },
          {
            sql: `INSERT INTO cargo_layers (
               id, cargo_lot_id, voyage_id, hold_id, source_vessel,
               loaded_tons, remaining_tons, load_sequence, layer_status
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active')`,
            params: [
              layer.id, layer.cargo_lot_id, voyage_id, hold.id, layer.source_vessel,
              layer.loaded_tons, layer.loaded_tons, layer.load_sequence,
            ],
          },
          {
            // FR-04: each lot comes with its loading operation; the file does not date loadings.
            sql: `INSERT INTO operations (id, voyage_id, type, event_date, target_hold, tons, description, cargo_lot_id)
                  VALUES (?, ?, 'loading', ?, ?, ?, ?, ?)`,
            params: [crypto.randomUUID(), voyage_id, today, hold.id, layer.loaded_tons, layer.source_vessel, layer.cargo_lot_id],
          },
        );
        counts.lots++;
      }
      // One SF and protein per hold, as in the sheet (CargoLotService.add writes the same row).
      batch.push({
        sql: `INSERT INTO hold_cargo_parameters
           (id, voyage_id, vessel_id, hold_id, cargo_id, protein_percent, sf, fill_percent)
         VALUES (?, ?, ?, ?, ?, ?, ?, 0.98)`,
        params: [crypto.randomUUID(), voyage_id, vessel_id, hold.id, cargo_id, h.protein_percent, h.sf],
      });

      const remaining = new Map(layers.map((l) => [l.id, l.remaining_tons]));
      for (const { id, part, allocations } of discharges) {
        const event_date = part.started?.date ?? today;
        if (!part.started) {
          warn(fromOgv.length > 0 ? ogv!.sheet_name : parsed.sheet_name, part.cell, h.hold_no, new AppError('import.discharge_date_missing', { hold_no: h.hold_no }));
        } else if (!latestDischarge || event_date > latestDischarge) {
          latestDischarge = event_date;
        }
        const time_to = part.completed && part.completed.date === event_date ? part.completed.time : null;
        batch.push({
          sql: `INSERT INTO operations (id, voyage_id, type, event_date, time_from, time_to, source_hold, tons, description)
                VALUES (?, ?, 'discharge', ?, ?, ?, ?, ?, 'Imported from XLSX')`,
          params: [id, voyage_id, event_date, part.started?.time ?? null, time_to, hold.id, part.tons],
        });
        counts.discharges++;
        for (const a of allocations) {
          batch.push({
            sql: `INSERT INTO discharge_allocations (
               id, operation_id, cargo_layer_id, cargo_lot_id, hold_id, source_vessel, discharged_tons
             ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
            params: [crypto.randomUUID(), id, a.cargo_layer_id, a.cargo_lot_id, hold.id, a.source_vessel, a.discharged_tons],
          });
          const left = remaining.get(a.cargo_layer_id)! - a.discharged_tons;
          remaining.set(a.cargo_layer_id, left);
          batch.push({
            sql: `UPDATE cargo_layers SET remaining_tons = ?, layer_status = ? WHERE id = ?`,
            params: [left, left === 0 ? 'depleted' : 'active', a.cargo_layer_id],
            expectRowsAffected: 1,
          });
        }
        const ogvHold = part.ogv_hold_no !== null ? ogvHoldIdByNo.get(part.ogv_hold_no) : undefined;
        if (ogv_id && ogvHold) {
          batch.push({
            sql: `INSERT INTO ogv_receipts (id, ogv_id, ogv_hold_id, source_kind, source_name, cargo_id, tons, started_at, completed_at, operation_id, note)
                  VALUES (?, ?, ?, 'main_hold', ?, ?, ?, ?, ?, ?, 'Imported from XLSX')`,
            params: [crypto.randomUUID(), ogv_id, ogvHold, `Hold №${h.hold_no}`, cargo_id, part.tons, at(part.started), at(part.completed), id],
          });
          counts.ogv_receipts++;
        }
      }
    }

    // SOF: the events of «Details of Daily Working» and the header fields the file names.
    if (parsed.sof) {
      for (const e of parsed.sof.events) {
        batch.push({
          sql: `INSERT INTO sof_events (id, voyage_id, event_date, time_from, time_to, category, description)
                VALUES (?, ?, ?, ?, ?, 'other', ?)`,
          params: [crypto.randomUUID(), voyage_id, e.event_date, e.time_from, e.time_to, e.description],
        });
        counts.sof_events++;
      }
      const ts = parsed.sof.time_sheet;
      if (ts.shipping_company || ts.cargo_description || ts.charter_party) {
        batch.push({
          sql: `INSERT INTO sof_time_sheets (id, voyage_id, shipping_company, cargo_description, charter_party) VALUES (?, ?, ?, ?, ?)`,
          params: [crypto.randomUUID(), voyage_id, ts.shipping_company, ts.cargo_description, ts.charter_party],
        });
      }
    }

    // CRANE CORR.: measurements and working coefficients are shared reference data — only what this
    // database lacks is added; the shift sheet belongs to the voyage.
    if (parsed.crane && (parsed.crane.measurements.length > 0 || parsed.crane.working.length > 0 || parsed.crane.shifts.length > 0)) {
      const crane = parsed.crane;
      const shiftDate = latestDischarge ?? today;
      if (!latestDischarge && (crane.shifts.length > 0 || crane.working.length > 0)) {
        warn(crane.sheet_name, crane.shifts[0]?.cell ?? crane.working[0]!.cell, null, new AppError('import.crane_date_missing'));
      }
      const craneIds = new Map<string, string>();
      for (const name of new Set([...crane.measurements, ...crane.working, ...crane.shifts].map((c) => c.crane))) {
        craneIds.set(name, await findOrQueue(this.db, batch, 'cranes', name));
      }
      const known = new Set(
        (await this.db.select<{ crane_id: string; mode: string; measured_on: string; coefficient: number }>(
          `SELECT crane_id, mode, measured_on, coefficient FROM crane_measurements`,
        )).map((m) => `${m.crane_id}|${m.mode}|${m.measured_on}|${m.coefficient}`),
      );
      for (const m of crane.measurements) {
        const crane_id = craneIds.get(m.crane)!;
        const key = `${crane_id}|${m.mode}|${m.measured_on}|${m.coefficient}`;
        if (known.has(key)) continue;
        known.add(key);
        batch.push({
          sql: `INSERT INTO crane_measurements (id, crane_id, mode, vessel_name, measured_on, coefficient, excluded) VALUES (?, ?, ?, ?, ?, ?, ?)`,
          params: [crypto.randomUUID(), crane_id, m.mode, m.vessel_name, m.measured_on, m.coefficient, m.excluded ? 1 : 0],
        });
        counts.crane_measurements++;
      }
      const workingKeys = new Set(
        (await this.db.select<{ crane_id: string; mode: string; valid_from: string }>(
          `SELECT crane_id, mode, valid_from FROM crane_working_coefficients`,
        )).map((w) => `${w.crane_id}|${w.mode}|${w.valid_from}`),
      );
      const workingBy = new Map<string, number>();
      for (const w of crane.working) {
        const crane_id = craneIds.get(w.crane)!;
        workingBy.set(`${crane_id}|${w.mode}`, w.coefficient);
        const key = `${crane_id}|${w.mode}|${shiftDate}`;
        if (workingKeys.has(key)) continue;
        workingKeys.add(key);
        batch.push({
          sql: `INSERT INTO crane_working_coefficients (id, crane_id, mode, coefficient, valid_from, note) VALUES (?, ?, ?, ?, ?, 'Imported from XLSX')`,
          params: [crypto.randomUUID(), crane_id, w.mode, w.coefficient, shiftDate],
        });
      }
      for (const s of crane.shifts) {
        const crane_id = craneIds.get(s.crane)!;
        const k = workingBy.get(`${crane_id}|${s.mode}`);
        if (k === undefined) {
          rejected.push({ sheet: crane.sheet_name, cell: s.cell, hold_no: null, error: new AppError('crane.no_coefficient', { crane: s.crane, mode: s.mode, date: shiftDate }) });
          continue;
        }
        batch.push({
          sql: `INSERT INTO crane_shift_records (id, voyage_id, shift_date, crane_id, mode, scale_tons, coefficient, corrected_tons, note)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Imported from XLSX')`,
          params: [crypto.randomUUID(), voyage_id, shiftDate, crane_id, s.mode, s.scale_tons, k, s.scale_tons / k],
        });
        counts.crane_shifts++;
      }
    }

    await this.db.executeBatch(batch);
    return { voyage_id, rejected, warnings, counts };
  }
}

/** `2026-05-01T12:05` — the stamp OgvService writes for a receipt's start and end. */
function at(dt: { date: string; time: string } | null): string | null {
  return dt ? `${dt.date}T${dt.time}` : null;
}

/**
 * Locates the Load Stowage Plan sheet inside `wb`. Strategy:
 *  1. Sheets whose name does not look like a sibling tab (SOF / OGV /
 *     CRANE CORR.) come first.
 *  2. Among those, prefer one whose row 4 has a numeric hold number in
 *     column P AND a numeric SF in column O.
 *  3. Fall back to the first worksheet so the caller still gets *some*
 *     parse attempt for unfamiliar layouts.
 */
function pickLoadPlanSheet(wb: ExcelJS.Workbook): ExcelJS.Worksheet {
  const SIBLINGS = /^(sof|ogv|crane.*)$/i;
  const candidates = wb.worksheets.filter((s) => !SIBLINGS.test(s.name.trim()));
  for (const ws of candidates) {
    const p4 = asNumber(cellValue(ws, 'P4'));
    const o4 = asNumber(cellValue(ws, 'O4'));
    if (p4 !== null && o4 !== null && o4 > 0) return ws;
  }
  return candidates[0] ?? wb.worksheets[0]!;
}

// ───────────────────────────────────────────── helpers ─────────────

type NamedTable = 'vessels' | 'cargoes' | 'ports' | 'cranes';

/**
 * Id of the row named `name` (case-insensitive) — existing, or a new id whose
 * INSERT is queued into `batch`. A name queued earlier in the same batch is reused.
 */
async function findOrQueue(
  db: Db,
  batch: BatchStatement[],
  table: NamedTable,
  name: string,
): Promise<string> {
  const rows = await db.select<{ id: string }>(
    `SELECT id FROM ${table} WHERE LOWER(name) = LOWER(?) LIMIT 1`,
    [name],
  );
  if (rows[0]) return rows[0].id;
  const pending = batch.find(
    (st) => st.sql.startsWith(`INSERT INTO ${table} `) && String(st.params[1]).toLowerCase() === name.toLowerCase(),
  );
  if (pending) return pending.params[0] as string;
  const id = crypto.randomUUID();
  if (table === 'cargoes') {
    // The workbook carries no wheat flag: a new cargo gets it by the rule migration 0012 applied (FR-19).
    batch.push({ sql: `INSERT INTO cargoes (id, name, is_wheat) VALUES (?, ?, ?)`, params: [id, name, nameSaysWheat(name) ? 1 : 0] });
  } else if (table === 'ports') {
    // A new port keeps its times in this computer's zone until the operator sets the port's own (NFR-13).
    batch.push({ sql: `INSERT INTO ports (id, name, time_zone) VALUES (?, ?, ?)`, params: [id, name, machineTimeZone()] });
  } else {
    batch.push({ sql: `INSERT INTO ${table} (id, name) VALUES (?, ?)`, params: [id, name] });
  }
  return id;
}

async function findOrQueueHold(
  db: Db,
  batch: BatchStatement[],
  vessel_id: string,
  hold_no: number,
  volume_m3: number,
): Promise<{ id: string; volume_m3: number }> {
  const rows = await db.select<{ id: string; volume_m3: number }>(
    `SELECT id, volume_m3 FROM holds WHERE vessel_id = ? AND hold_no = ? LIMIT 1`,
    [vessel_id, hold_no],
  );
  if (rows[0]) return rows[0];
  const pending = batch.find(
    (st) => st.sql.startsWith('INSERT INTO holds ') && st.params[1] === vessel_id && st.params[2] === hold_no,
  );
  if (pending) return { id: pending.params[0] as string, volume_m3: pending.params[3] as number };
  const id = crypto.randomUUID();
  batch.push({
    sql: `INSERT INTO holds (id, vessel_id, hold_no, volume_m3) VALUES (?, ?, ?, ?)`,
    params: [id, vessel_id, hold_no, volume_m3],
  });
  return { id, volume_m3 };
}

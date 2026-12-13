/**
 * FR-12 — Import of "Load Stowage Plan + SOF" XLSX into the local DB.
 *
 * The reference file has the structure:
 *   - Header rows 1-3: vessel name (B2 / B6), voyage no (J3), loading port
 *     (J1), discharging port (J2).
 *   - Rows 4-8 ("top-of-sheet" per-hold table), columns N..T:
 *       N — protein % (FR-19; outside PROTEIN_ALLOWED → the row is rejected)
 *       O — SF
 *       P — hold number (1..5)
 *       Q — volume m³ (formula resolved value)
 *       R — remain tons
 *       T — cargo name (SFM / WHEAT)
 *   - Rows 14..23, column pairs B|C, D|E, F|G, H|I, J|K → holds 5/4/3/2/1:
 *       the lots of the hold, bottom layer first — the source vessel name on
 *       the left, its tons on the right (the original fills rows 22–23).
 *   - Rows 25/26 ("bottom-of-sheet"), columns C/E/G/I/K → holds 5/4/3/2/1:
 *       row 25: Loaded (the sum of the lot rows)
 *       row 26: Discharged
 *
 * `parseLoadPlan` is pure: it only reads the bytes and returns structured
 * data. `applyImport` checks every hold first, then writes reference rows,
 * the voyage, lots, layers and LIFO discharges as one `executeBatch`.
 */

import ExcelJS from 'exceljs';
import { wouldOverload } from '../calc/capacity';
import { dischargeFromHold } from '../calc/discharge';
import { InsufficientCargoError } from '../calc/errors';
import type { Layer } from '../calc/types';
import type { AutoBackupHook } from './AutoBackupService';
import type { BatchStatement, Db } from './db';
import { AppError } from './errors';
import { PROTEIN_ALLOWED } from './types';
import { assertCanWrite } from './voyageGuard';
import { nameSaysWheat } from './wheat';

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
  /** Address of the protein cell (`N<row>`), null when the hold has no top-table row. */
  protein_cell: string | null;
  /** Lot rows 14..23, bottom layer first; empty when the sheet lists none. */
  lots: ParsedLot[];
}

/** A spreadsheet row `applyImport` refused; `error` renders through `describeError`. */
export interface ImportRowError {
  sheet: string;
  cell: string;
  hold_no: number;
  error: AppError;
}

export interface ImportResult {
  voyage_id: string;
  rejected: ImportRowError[];
  /** Holds imported as the file states, with something the operator should know (overload, unknown origin). */
  warnings: ImportRowError[];
}

export interface ParsedLoadPlan {
  sheet_name: string;
  vessel_name: string;
  voyage_no: string | null;
  loading_port: string | null;
  discharging_port: string | null;
  holds: ParsedHold[];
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

/**
 * Reads a cell's resolved value: handles plain primitives, formula cells
 * (returns `result`), and rich-text. Returns `null` when the cell is
 * empty or unparseable.
 */
function cellValue(ws: ExcelJS.Worksheet, address: string): unknown {
  const cell = ws.getCell(address);
  const v: unknown = cell.value;
  if (v === null || v === undefined) return null;
  if (typeof v === 'object') {
    const rec = v as Record<string, unknown>;
    if ('result' in rec) return rec.result ?? null;
    if ('richText' in rec && Array.isArray(rec.richText)) {
      return rec.richText.map((r) => (r as { text: string }).text).join('');
    }
    if ('text' in rec) return rec.text;
  }
  return v;
}

function asNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const n = Number(String(value).replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}

function asString(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const s = String(value).trim();
  return s.length > 0 ? s : null;
}

/** Strips a leading "m/v " / "M/V " prefix and collapses internal whitespace. */
function cleanVesselName(raw: string): string {
  return raw
    .replace(/^\s*m\/v\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export class ImportService {
  constructor(
    private readonly db: Db,
    private readonly autoBackup: AutoBackupHook,
  ) {}

  /**
   * Parses the bytes of a Load-St-Plan-style XLSX into structured data.
   * Pure — does not touch the DB. Tolerant of missing/empty cells: any
   * field that is unparseable falls back to a sensible default
   * (volume_m3 / sf / loaded / discharged → 0; cargo_name → '';
   * voyage_no / ports → null).
   */
  async parseLoadPlan(bytes: Uint8Array): Promise<ParsedLoadPlan> {
    const wb = new ExcelJS.Workbook();
    // exceljs accepts ArrayBuffer/Buffer here.
    await wb.xlsx.load(
      bytes.buffer.slice(
        bytes.byteOffset,
        bytes.byteOffset + bytes.byteLength,
      ) as ArrayBuffer,
    );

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

    // Top-of-sheet per-hold table → SF, volume, cargo name (rows 4..8).
    const topByHold = new Map<
      number,
      { sf: number; volume_m3: number; cargo_name: string; protein_percent: number | null; protein_cell: string }
    >();
    for (const row of TOP_ROWS) {
      const hold_no = asNumber(cellValue(ws, `P${row}`));
      if (hold_no === null) continue;
      const sf = asNumber(cellValue(ws, `O${row}`)) ?? 0;
      const volume_m3 = asNumber(cellValue(ws, `Q${row}`)) ?? 0;
      const cargo_name = asString(cellValue(ws, `T${row}`)) ?? '';
      const protein_cell = `N${row}`;
      const protein_percent = asNumber(cellValue(ws, protein_cell));
      topByHold.set(hold_no, { sf, volume_m3, cargo_name, protein_percent, protein_cell });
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

    return {
      sheet_name: ws.name,
      vessel_name,
      voyage_no,
      loading_port,
      discharging_port,
      holds,
    };
  }

  /**
   * Applies parsed data to the DB in one `executeBatch` (ADR-0002) — all or nothing:
   *  - find-or-create vessel (case-insensitive name match)
   *  - find-or-create one hold per parsed hold (existing volume wins)
   *  - find-or-create one cargo per distinct cargo_name
   *  - find-or-create ports (loading + discharging)
   *  - create a new voyage (auto-numbered if voyage_no is null)
   *  - per hold: one lot and layer per lot row with its source vessel (FR-18), the hold's SF
   *    and protein, then the discharged tons written off LIFO (FR-17)
   *
   * Every hold is checked before anything is written. A hold whose protein is outside
   * PROTEIN_ALLOWED, whose lot rows do not add up to Loaded, or which discharged more than it
   * holds is neither loaded nor discharged and is reported in `rejected`. A hold over 98 % is
   * imported as the file states — the file records what was physically loaded — and reported in
   * `warnings`, as is a loaded hold without lot rows (one lot of unknown origin).
   */
  async applyImport(parsed: ParsedLoadPlan): Promise<ImportResult> {
    await assertCanWrite(this.db);
    await this.autoBackup.snapshot('import_excel');
    const rejected: ImportRowError[] = [];
    const warnings: ImportRowError[] = [];
    const reject = (h: ParsedHold, cell: string, error: AppError) =>
      rejected.push({ sheet: parsed.sheet_name, cell, hold_no: h.hold_no, error });
    const warn = (h: ParsedHold, cell: string, error: AppError) =>
      warnings.push({ sheet: parsed.sheet_name, cell, hold_no: h.hold_no, error });

    // Reference data and the voyage skeleton: lookups first, only missing rows are queued.
    const batch: BatchStatement[] = [];
    const vessel_id = await findOrQueue(this.db, batch, 'vessels', parsed.vessel_name);

    const holdByNo = new Map<number, { id: string; volume_m3: number }>();
    for (const h of parsed.holds) {
      holdByNo.set(h.hold_no, await findOrQueueHold(this.db, batch, vessel_id, h.hold_no, h.volume_m3));
    }

    const cargoIdByName = new Map<string, string>();
    for (const h of parsed.holds) {
      if (!h.cargo_name || cargoIdByName.has(h.cargo_name)) continue;
      cargoIdByName.set(h.cargo_name, await findOrQueue(this.db, batch, 'cargoes', h.cargo_name));
    }

    const loading_port_id = parsed.loading_port
      ? await findOrQueue(this.db, batch, 'ports', parsed.loading_port)
      : null;
    const discharging_port_id = parsed.discharging_port
      ? await findOrQueue(this.db, batch, 'ports', parsed.discharging_port)
      : null;

    const voyage_id = crypto.randomUUID();
    const voyage_no = parsed.voyage_no ?? `IMPORT-${Date.now()}`;
    const now = new Date().toISOString();
    const today = now.slice(0, 10);
    batch.push({
      sql: `INSERT INTO voyages (
         id, vessel_id, voyage_no,
         loading_port_id, discharging_port_id, status,
         created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, 'open', ?, ?)`,
      params: [voyage_id, vessel_id, voyage_no, loading_port_id, discharging_port_id, now, now],
    });

    for (const h of parsed.holds) {
      const hold = holdByNo.get(h.hold_no)!;
      const cargo_id = h.cargo_name ? cargoIdByName.get(h.cargo_name) : undefined;
      if (h.protein_percent !== null && !PROTEIN_ALLOWED.includes(h.protein_percent)) {
        reject(h, h.protein_cell ?? '', new AppError('protein.invalid', { value: h.protein_percent }));
        continue;
      }
      if (!(h.loaded_tons > 0 && cargo_id && h.sf > 0)) continue;
      const col = BOTTOM_HOLD_COLUMNS.find((c) => c.hold_no === h.hold_no)?.col ?? '';
      const loadedCell = `${col}${LOADED_ROW}`;

      const lotsTons = h.lots.reduce((s, l) => s + l.tons, 0);
      if (h.lots.length > 0 && Math.abs(lotsTons - h.loaded_tons) > TONS_TOLERANCE) {
        reject(h, loadedCell, new AppError('import.lots_mismatch', {
          hold_no: h.hold_no, lots_tons: round3(lotsTons), loaded_tons: round3(h.loaded_tons),
        }));
        continue;
      }
      const lots = h.lots.length > 0 ? h.lots : [{ source_vessel: IMPORT_SOURCE_UNKNOWN, tons: h.loaded_tons, cell: loadedCell }];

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
      const operation_id = crypto.randomUUID();
      let allocations: ReturnType<typeof dischargeFromHold> = [];
      if (h.discharged_tons > 0) {
        try {
          allocations = dischargeFromHold(operation_id, hold.id, h.discharged_tons, layers.map((l) => ({ ...l })));
        } catch (e) {
          if (!(e instanceof InsufficientCargoError)) throw e;
          reject(h, `${col}${DISCHARGED_ROW}`, new AppError('ogv.insufficient_cargo', { hold_no: h.hold_no, short_tons: e.short_tons }));
          continue;
        }
      }

      if (h.lots.length === 0) warn(h, loadedCell, new AppError('import.source_unknown', { hold_no: h.hold_no }));
      const overload = wouldOverload({
        hold_volume_m3: hold.volume_m3, sf: h.sf, fill_percent: 0.98, current_remain_tons: 0, added_tons: h.loaded_tons,
      });
      if (overload.overloads) {
        warn(h, loadedCell, new AppError('import.overloaded', { hold_no: h.hold_no, overshoot_tons: overload.overshoot_tons }));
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
              h.protein_percent, h.sf, layer.loaded_tons, layer.loaded_tons, layer.load_sequence, now,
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
        );
      }
      // One SF and protein per hold, as in the sheet (CargoLotService.add writes the same row).
      batch.push({
        sql: `INSERT INTO hold_cargo_parameters
           (id, voyage_id, vessel_id, hold_id, cargo_id, protein_percent, sf, fill_percent)
         VALUES (?, ?, ?, ?, ?, ?, ?, 0.98)`,
        params: [crypto.randomUUID(), voyage_id, vessel_id, hold.id, cargo_id, h.protein_percent, h.sf],
      });

      if (allocations.length > 0) {
        batch.push({
          sql: `INSERT INTO operations (id, voyage_id, type, event_date, source_hold, tons, description)
                VALUES (?, ?, 'discharge', ?, ?, ?, 'Imported from XLSX')`,
          params: [operation_id, voyage_id, today, hold.id, h.discharged_tons],
        });
        for (const a of allocations) {
          batch.push({
            sql: `INSERT INTO discharge_allocations (
               id, operation_id, cargo_layer_id, cargo_lot_id, hold_id, source_vessel, discharged_tons
             ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
            params: [crypto.randomUUID(), operation_id, a.cargo_layer_id, a.cargo_lot_id, hold.id, a.source_vessel, a.discharged_tons],
          });
          const layer = layers.find((l) => l.id === a.cargo_layer_id)!;
          const remaining = layer.remaining_tons - a.discharged_tons;
          batch.push({
            sql: `UPDATE cargo_layers SET remaining_tons = ?, layer_status = ? WHERE id = ?`,
            params: [remaining, remaining === 0 ? 'depleted' : 'active', layer.id],
            expectRowsAffected: 1,
          });
        }
      }
    }

    await this.db.executeBatch(batch);
    return { voyage_id, rejected, warnings };
  }
}

function round3(x: number): number {
  return Math.round(x * 1000) / 1000;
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

type NamedTable = 'vessels' | 'cargoes' | 'ports';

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

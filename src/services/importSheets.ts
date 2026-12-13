/**
 * FR-12: readers of the sheets of the operators' workbook besides the load plan — SOF, OGV and
 * CRANE CORR. Layout: `docs/ui/excel-reference.md`. Pure: a worksheet in, plain data out; a cell the
 * reader cannot use becomes an `ImportRowError` with the sheet and the cell, nothing is guessed.
 */
import type ExcelJS from 'exceljs';
import { timeToMinutes } from '../calc/time';
import type { CraneMode } from './CraneShiftService';
import { AppError } from './errors';

/** A spreadsheet cell `applyImport` refused or warns about; `error` renders through `describeError`. */
export interface ImportRowError {
  sheet: string;
  cell: string;
  /** The hold of the main vessel the row belongs to; null for SOF, OGV and crane rows of no hold. */
  hold_no: number | null;
  error: AppError;
}

/** A cell's resolved value: the cached result of a formula, rich text joined, else the raw value. */
export function cellValue(ws: ExcelJS.Worksheet, address: string): unknown {
  const v: unknown = ws.getCell(address).value;
  if (v === null || v === undefined) return null;
  if (typeof v === 'object' && !(v instanceof Date)) {
    const rec = v as Record<string, unknown>;
    if ('result' in rec) return rec.result ?? null;
    if ('richText' in rec && Array.isArray(rec.richText)) return rec.richText.map((r) => (r as { text: string }).text).join('');
    if ('text' in rec) return rec.text;
    if ('formula' in rec || 'sharedFormula' in rec) return null;
  }
  return v;
}

export function asNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '' || value instanceof Date) return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const n = Number(String(value).trim().replace(',', '.'));
  return Number.isFinite(n) && String(value).trim() !== '' ? n : null;
}

export function asString(value: unknown): string | null {
  if (value === null || value === undefined || value instanceof Date) return null;
  const s = String(value).replace(/\s+/g, ' ').trim();
  return s.length > 0 ? s : null;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** `YYYY-MM-DD` of an Excel date cell (ExcelJS keeps the wall clock in UTC) or a `DD.MM.YYYY` text. */
export function excelDate(value: unknown): string | null | 'invalid' {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return 'invalid';
    return `${value.getUTCFullYear()}-${pad(value.getUTCMonth() + 1)}-${pad(value.getUTCDate())}`;
  }
  const s = String(value).trim();
  if (!s) return null;
  let m = /^(\d{1,2})[./](\d{1,2})[./](\d{4})$/.exec(s);
  if (m) return validDate(Number(m[3]), Number(m[2]), Number(m[1]));
  m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (m) return validDate(Number(m[1]), Number(m[2]), Number(m[3]));
  return 'invalid';
}

function validDate(y: number, mo: number, d: number): string | 'invalid' {
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return 'invalid';
  return `${y}-${pad(mo)}-${pad(d)}`;
}

/** `HH:MM` of a time cell: an Excel time (a date of 1899-12-30), a day fraction, `16:00`, `20.10`, `24:00`. */
export function excelTime(value: unknown): string | null | 'invalid' {
  if (value === null || value === undefined || value === '') return null;
  let text: string;
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return 'invalid';
    text = `${pad(value.getUTCHours())}:${pad(value.getUTCMinutes())}`;
  } else if (typeof value === 'number') {
    if (!(value >= 0 && value <= 1)) return 'invalid';
    const minutes = Math.round(value * 1440);
    text = `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
  } else {
    const m = /^(\d{1,2})[:.](\d{2})$/.exec(String(value).trim());
    if (!m) return String(value).trim() ? 'invalid' : null;
    text = `${pad(Number(m[1]))}:${m[2]}`;
  }
  try {
    timeToMinutes(text);
    return text;
  } catch {
    return 'invalid';
  }
}

/** Date and wall-clock time of an Excel date-time cell. */
export function excelDateTime(value: unknown): { date: string; time: string } | null {
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) return null;
  return {
    date: `${value.getUTCFullYear()}-${pad(value.getUTCMonth() + 1)}-${pad(value.getUTCDate())}`,
    time: `${pad(value.getUTCHours())}:${pad(value.getUTCMinutes())}`,
  };
}

const COLS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').concat(['AA', 'AB', 'AC']);

function lastRow(ws: ExcelJS.Worksheet): number {
  let last = 0;
  ws.eachRow({ includeEmpty: false }, (_row, n) => {
    last = n;
  });
  return last;
}

// ───────────────────────────────────────────── SOF ─────────────

export interface ParsedSofEvent {
  /** The description cell (`F57`). */
  cell: string;
  event_date: string;
  time_from: string | null;
  time_to: string | null;
  description: string;
}

export interface ParsedSofSheet {
  sheet_name: string;
  events: ParsedSofEvent[];
  /** Fields of the Standard Time Sheet header the file names (FR-07). */
  time_sheet: { shipping_company: string | null; cargo_description: string | null; charter_party: string | null };
  rejected: ImportRowError[];
}

/**
 * «Details of Daily Working»: a row under the `Date: / From: / To:` header is an event when it has a
 * description (F). The date (B) carries down to the following rows until the next one. From (D) and
 * To (E) are taken as the file has them — further down the working file an event often has only a
 * To, such as `24:00 C/O IN PROGRESS`; `24:00` ends a day, an end of `00:00` is read as `24:00`.
 */
export function parseSofSheet(ws: ExcelJS.Worksheet): ParsedSofSheet {
  const sheet = ws.name;
  const rejected: ImportRowError[] = [];
  const reject = (cell: string, value: unknown) =>
    rejected.push({ sheet, cell, hold_no: null, error: new AppError('import.sof_row_invalid', { value: String(value ?? '') }) });

  let header = 0;
  for (let r = 1; r <= 80 && !header; r++) {
    if (/^date/i.test(asString(cellValue(ws, `B${r}`)) ?? '') && /^from/i.test(asString(cellValue(ws, `D${r}`)) ?? '')) header = r;
  }
  const events: ParsedSofEvent[] = [];
  if (header) {
    let date: string | null = null;
    const end = lastRow(ws);
    for (let r = header + 1; r <= end; r++) {
      const rawDate = cellValue(ws, `B${r}`);
      const d = excelDate(rawDate);
      if (d === 'invalid') {
        reject(`B${r}`, rawDate);
        date = null;
        continue;
      }
      if (d) date = d;
      const description = asString(cellValue(ws, `F${r}`));
      if (!description) continue;
      if (!date) {
        reject(`B${r}`, rawDate);
        continue;
      }
      const rawFrom = cellValue(ws, `D${r}`);
      const rawTo = cellValue(ws, `E${r}`);
      const from = excelTime(rawFrom);
      let to = excelTime(rawTo);
      // `23:05 → 00:00` ends at midnight: the file's 00:00 as an end is this day's 24:00.
      if (to === '00:00' && from !== null && from !== 'invalid' && from !== '00:00') to = '24:00';
      if (from === 'invalid') {
        reject(`D${r}`, rawFrom);
        continue;
      }
      if (to === 'invalid' || (from !== null && to !== null && timeToMinutes(to)! < timeToMinutes(from)!) || from === '24:00') {
        reject(to === 'invalid' ? `E${r}` : `D${r}`, to === 'invalid' ? rawTo : `${from}–${to ?? ''}`);
        continue;
      }
      events.push({ cell: `F${r}`, event_date: date, time_from: from, time_to: to, description });
    }
  }

  const company = asString(cellValue(ws, 'B2'));
  const charter = asString(cellValue(ws, 'B15'));
  return {
    sheet_name: sheet,
    events,
    time_sheet: {
      shipping_company: company ? company.replace(/^\d+\.\s*/, '') || null : null,
      cargo_description: /cargo/i.test(asString(cellValue(ws, 'B11')) ?? '') ? asString(cellValue(ws, 'C11')) : null,
      charter_party: charter && /charter/i.test(charter) ? (charter.split(':').slice(1).join(':').trim() || null) : null,
    },
    rejected,
  };
}

// ───────────────────────────────────────────── OGV ─────────────

export interface ParsedOgvPart {
  cell: string;
  ogv_hold_no: number;
  tons: number;
}

export interface ParsedOgvDischarge extends ParsedOgvPart {
  /** Hold of the main vessel (column B of the «From Cargo Holds» block). */
  hold_no: number;
  /** Commenced (I) and Completed (J); null when the row has no date. */
  started: { date: string; time: string } | null;
  completed: { date: string; time: string } | null;
}

export interface ParsedOgvBarge extends ParsedOgvPart {
  source_name: string;
  started: { date: string; time: string } | null;
  completed: { date: string; time: string } | null;
}

export interface ParsedOgvSheet {
  sheet_name: string;
  /** The ocean-going vessel of the cargo plan (`m/v "AAI PRELUDE"`); null when the sheet names none. */
  name: string | null;
  /** Its holds with the sequence-plan tonnage of each. */
  holds: { hold_no: number; planned_tons: number }[];
  barges: ParsedOgvBarge[];
  discharges: ParsedOgvDischarge[];
  rejected: ImportRowError[];
}

/**
 * The OGV sheet (excel-reference §1): the holds of the OGV are the `Hold № N` columns of row 2;
 * the barge block («Transshipment from barges») and the block «From Cargo Holds» of the main vessel
 * give one part per non-empty hold cell; the row «TOTAL NEED TO LOAD ACCORDING SEQUENCE PLAN» gives
 * the plan per hold; `m/v "…"` next to «CARGO PLAN» names the vessel.
 */
export function parseOgvSheet(ws: ExcelJS.Worksheet): ParsedOgvSheet {
  const sheet = ws.name;
  const rejected: ImportRowError[] = [];
  const end = lastRow(ws);
  const text = (a: string) => asString(cellValue(ws, a)) ?? '';

  const holdCols: { col: string; hold_no: number }[] = [];
  for (let r = 1; r <= 5 && holdCols.length === 0; r++) {
    for (const col of COLS) {
      const m = /hold\s*№\s*(\d+)/i.exec(text(`${col}${r}`));
      if (m) holdCols.push({ col, hold_no: Number(m[1]) });
    }
  }
  const rowHas = (r: number, re: RegExp) => COLS.some((c) => re.test(text(`${c}${r}`)));
  const parts = (r: number, holdNo: number | null): ParsedOgvPart[] => {
    const out: ParsedOgvPart[] = [];
    for (const { col, hold_no } of holdCols) {
      const raw = cellValue(ws, `${col}${r}`);
      if (raw === null || raw === '' || (typeof raw === 'string' && !raw.trim())) continue;
      const tons = asNumber(raw);
      if (tons === null || tons < 0) {
        rejected.push({ sheet, cell: `${col}${r}`, hold_no: holdNo, error: new AppError('import.ogv_row_invalid', { value: String(raw) }) });
        continue;
      }
      if (tons > 0) out.push({ cell: `${col}${r}`, ogv_hold_no: hold_no, tons });
    }
    return out;
  };

  const barges: ParsedOgvBarge[] = [];
  const discharges: ParsedOgvDischarge[] = [];
  let mode: 'barge' | 'main' | null = null;
  let planned = new Map<number, number>();
  let name: string | null = null;
  for (let r = 1; r <= end; r++) {
    if (rowHas(r, /transshipment from barges/i)) {
      mode = 'barge';
      continue;
    }
    if (rowHas(r, /from cargo holds/i)) {
      mode = 'main';
      continue;
    }
    if (/^total$/i.test(text(`B${r}`))) mode = null;
    if (rowHas(r, /sequence plan|need to load/i)) {
      planned = new Map(holdCols.map(({ col, hold_no }) => [hold_no, asNumber(cellValue(ws, `${col}${r}`)) ?? 0]));
      continue;
    }
    if (!name && rowHas(r, /cargo plan/i)) {
      for (const c of COLS) {
        const m = /m\/v\s*"?\s*([^"]+?)\s*"?\s*$/i.exec(text(`${c}${r}`));
        if (m) {
          name = m[1]!.replace(/\s+/g, ' ').trim() || null;
          break;
        }
      }
    }
    if (holdCols.some(({ col }) => /hold\s*№/i.test(text(`${col}${r}`)))) {
      if (mode === 'barge') mode = null;
      continue;
    }
    if (mode === 'barge') {
      const found = parts(r, null);
      if (found.length === 0) continue;
      const source = asString(cellValue(ws, `C${r}`));
      if (!source) {
        rejected.push({ sheet, cell: `C${r}`, hold_no: null, error: new AppError('import.ogv_row_invalid', { value: '' }) });
        continue;
      }
      for (const p of found) {
        barges.push({ ...p, source_name: source, started: excelDateTime(cellValue(ws, `I${r}`)), completed: excelDateTime(cellValue(ws, `J${r}`)) });
      }
    } else if (mode === 'main') {
      const holdNo = asNumber(cellValue(ws, `B${r}`));
      const found = parts(r, holdNo);
      if (found.length === 0) continue;
      if (holdNo === null) {
        rejected.push({ sheet, cell: `B${r}`, hold_no: null, error: new AppError('import.ogv_row_invalid', { value: String(cellValue(ws, `B${r}`) ?? '') }) });
        continue;
      }
      for (const p of found) {
        discharges.push({ ...p, hold_no: holdNo, started: excelDateTime(cellValue(ws, `I${r}`)), completed: excelDateTime(cellValue(ws, `J${r}`)) });
      }
    }
  }
  return {
    sheet_name: sheet,
    name,
    holds: [...holdCols].sort((x, y) => x.hold_no - y.hold_no).map(({ hold_no }) => ({ hold_no, planned_tons: planned.get(hold_no) ?? 0 })),
    barges,
    discharges,
    rejected,
  };
}

// ───────────────────────────────────────────── CRANE CORR. ─────────────

export interface ParsedCraneMeasurement {
  cell: string;
  crane: string;
  mode: CraneMode;
  vessel_name: string | null;
  measured_on: string;
  coefficient: number;
  /** Marked red in the file: an outlier left out of the average (excel-reference §2). */
  excluded: boolean;
}

export interface ParsedCraneSheet {
  sheet_name: string;
  measurements: ParsedCraneMeasurement[];
  /** The coefficient taken into work (column F) per crane and mode. */
  working: { cell: string; crane: string; mode: CraneMode; coefficient: number }[];
  /** The shift's scale weight (column C) per crane and mode. */
  shifts: { cell: string; crane: string; mode: CraneMode; scale_tons: number }[];
  rejected: ImportRowError[];
}

const MEASUREMENT_COLS = ['G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O', 'P', 'Q'];

function craneMode(label: string, side: string): CraneMode | null {
  const l = label.toUpperCase();
  if (l === 'ИЗ СЕБЯ') return 'from_own';
  if (l.startsWith('ПРЯМ')) return 'direct';
  if (l === 'В СЕБЯ') {
    if (/port/i.test(side)) return 'into_own_port';
    if (/st/i.test(side)) return 'into_own_starboard';
  }
  return null;
}

/**
 * CRANE CORR. (excel-reference §2): a block per mode — header row `<mode> | ВЕСЫ | КОРР | dates…`,
 * the vessel names of the measurements in the row above it, then one row per crane: scale weight
 * (C), the coefficient taken into work (F) and one measured coefficient per date column, a red one
 * excluded. `В СЕБЯ` is split by the side in column A (`port side` / `st. side`).
 */
export function parseCraneSheet(ws: ExcelJS.Worksheet): ParsedCraneSheet {
  const sheet = ws.name;
  const out: ParsedCraneSheet = { sheet_name: sheet, measurements: [], working: [], shifts: [], rejected: [] };
  const reject = (cell: string, value: unknown) =>
    out.rejected.push({ sheet, cell, hold_no: null, error: new AppError('import.crane_row_invalid', { value: String(value ?? '') }) });
  const end = lastRow(ws);
  for (let r = 1; r <= end; r++) {
    if (!/^ВЕСЫ$/i.test(asString(cellValue(ws, `C${r}`)) ?? '')) continue;
    const label = asString(cellValue(ws, `B${r}`)) ?? '';
    const mode = craneMode(label, asString(cellValue(ws, `A${r}`)) ?? '');
    if (!mode) {
      reject(`B${r}`, label);
      continue;
    }
    const dates = MEASUREMENT_COLS.map((col) => ({ col, date: excelDate(cellValue(ws, `${col}${r}`)) })).filter(
      (d): d is { col: string; date: string } => d.date !== null && d.date !== 'invalid',
    );
    for (let c = r + 1; c <= Math.min(end, r + 4); c++) {
      const crane = asString(cellValue(ws, `B${c}`));
      if (!crane || !/кран|crane/i.test(crane)) break;
      const scale = cellValue(ws, `C${c}`);
      if (scale !== null) {
        const tons = asNumber(scale);
        if (tons === null || tons < 0) reject(`C${c}`, scale);
        else if (tons > 0) out.shifts.push({ cell: `C${c}`, crane, mode, scale_tons: tons });
      }
      const k = cellValue(ws, `F${c}`);
      if (k !== null) {
        const coefficient = asNumber(k);
        if (coefficient === null || coefficient <= 0) reject(`F${c}`, k);
        else out.working.push({ cell: `F${c}`, crane, mode, coefficient });
      }
      for (const { col, date } of dates) {
        const raw = cellValue(ws, `${col}${c}`);
        if (raw === null) continue;
        const coefficient = asNumber(raw);
        if (coefficient === null || coefficient <= 0) {
          reject(`${col}${c}`, raw);
          continue;
        }
        const color = ws.getCell(`${col}${c}`).font?.color?.argb ?? '';
        out.measurements.push({
          cell: `${col}${c}`,
          crane,
          mode,
          vessel_name: r > 1 ? asString(cellValue(ws, `${col}${r - 1}`)) : null,
          measured_on: date,
          coefficient,
          excluded: /^(FF)?FF0000$/i.test(color),
        });
      }
    }
  }
  return out;
}

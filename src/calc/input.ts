/**
 * Parsing of what an operator types into a form on a ship PC (PROJ-0021/04).
 * Pure: the UI fields and the services share these rules.
 */

/** Digit-group separators a pasted or typed number may carry: space, NBSP, narrow NBSP (U+202F). */
const GROUP_SEPARATORS = /[\s  ]/g;
const DECIMAL_RE = /^-?(\d+([.,]\d*)?|[.,]\d+)$/;

/**
 * `"1 200,5"`, `"1200.5"` and `"1 200.500"` all read 1200.5: the decimal comma is the
 * Excel habit, group separators are ignored. Empty or malformed → NaN, never a guess:
 * `"1,200.5"` (two separators) and `"12a"` are rejected rather than read as 1.2 or 12.
 */
export function parseDecimal(raw: string): number {
  const s = raw.replace(GROUP_SEPARATORS, '');
  if (!DECIMAL_RE.test(s)) return Number.NaN;
  return Number(s.replace(',', '.'));
}

/** The text a numeric field shows after it loses focus: `1200.5` → `1200.500` with `decimals = 3`. */
export function formatDecimalInput(raw: string, decimals: number): string {
  const n = parseDecimal(raw);
  return Number.isFinite(n) ? n.toFixed(decimals) : raw;
}

/**
 * A SOF time as typed: `0830`, `830`, `8.30`, `8,30`, `8 30`, `8:30` and `08:30` all mean
 * `08:30`; `8` and `08` mean `08:00`. Empty → null. Anything else, or an hour or minute out of
 * range (`25:00`, `12:60`, `24:30`), → 'invalid'. `24:00` stays allowed — the end of the day.
 */
export function parseTimeInput(raw: string): string | null | 'invalid' {
  const s = raw.trim();
  if (s === '') return null;
  let h: number;
  let m: number;
  const sep = /^(\d{1,2})[:.,\s](\d{2})$/.exec(s);
  if (sep) {
    h = Number(sep[1]);
    m = Number(sep[2]);
  } else if (/^\d{3,4}$/.test(s)) {
    h = Number(s.slice(0, s.length - 2));
    m = Number(s.slice(-2));
  } else if (/^\d{1,2}$/.test(s)) {
    h = Number(s);
    m = 0;
  } else {
    return 'invalid';
  }
  if (m > 59 || h > 24 || (h === 24 && m !== 0)) return 'invalid';
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/** `HH:MM` of a local wall-clock moment — the «now» button of a SOF time field. */
export function clockTime(d: Date): string {
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** `YYYY-MM-DD` that names a real calendar day: `2025-13-45` and `2026-02-30` are rejected. */
export function isCalendarDate(value: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1) return false;
  const last = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  return d <= last;
}

/** The calendar day after `YYYY-MM-DD` (a SOF event that ended at 24:00 is followed by one at 00:00 of it). */
export function nextIsoDate(value: string): string {
  const [y, m, d] = value.split('-').map(Number) as [number, number, number];
  const next = new Date(Date.UTC(y, m - 1, d + 1));
  return next.toISOString().slice(0, 10);
}

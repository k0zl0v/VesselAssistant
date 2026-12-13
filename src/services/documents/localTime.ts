const pad = (n: number): string => String(n).padStart(2, '0');

/**
 * «Generated» stamp of a document: the ship PC's local wall-clock time with its UTC offset,
 * `2026-12-13 16:05 UTC+03:00`. Never UTC ISO (TZ §7, Research/06 H-25).
 */
export function formatLocalStamp(d: Date): string {
  const offset = -d.getTimezoneOffset();
  const sign = offset < 0 ? '−' : '+';
  const abs = Math.abs(offset);
  const date = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  return `${date} ${pad(d.getHours())}:${pad(d.getMinutes())} UTC${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
}

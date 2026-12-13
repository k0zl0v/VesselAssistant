/**
 * NFR-13: the times of a voyage are the local times of its port. A port keeps an IANA zone
 * (`Europe/Moscow`); these helpers are pure — the instant and the zone are parameters.
 */

/** True for a zone the runtime's Intl knows (`Europe/Moscow`, `UTC`); false for `MSK+3`, ''. */
export function isValidTimeZone(zone: string): boolean {
  if (!zone.trim()) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

/** The wall-clock date `YYYY-MM-DD` and time `HH:MM` of `instant` in `zone`. */
export function localDateTime(instant: Date, zone: string): { date: string; time: string } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(instant);
  const get = (type: Intl.DateTimeFormatPartTypes): string => parts.find((p) => p.type === type)?.value ?? '';
  return { date: `${get('year')}-${get('month')}-${get('day')}`, time: `${get('hour')}:${get('minute')}` };
}

/** `UTC+03:00` — the offset of `zone` at `instant`, for the label next to local times. */
export function utcOffsetLabel(instant: Date, zone: string): string {
  const local = localDateTime(instant, zone);
  const asUtc = Date.UTC(
    Number(local.date.slice(0, 4)),
    Number(local.date.slice(5, 7)) - 1,
    Number(local.date.slice(8, 10)),
    Number(local.time.slice(0, 2)),
    Number(local.time.slice(3, 5)),
  );
  const minutes = Math.round((asUtc - Math.floor(instant.getTime() / 60_000) * 60_000) / 60_000);
  const sign = minutes < 0 ? '−' : '+';
  const abs = Math.abs(minutes);
  return `UTC${sign}${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`;
}

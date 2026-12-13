import { categoryGroup, weekdayOf, type SofGroup } from '../../calc/laytime';
import { t, type StringKey } from '../../i18n';
import type { SofEvent } from '../../services/SofService';
import { SOF_CATEGORIES } from '../../services/sofCategories';
import type { SofEventType } from '../../services/SofEventTypeService';
import { formatDate } from '../../shell/format';

/** The typical SOF events of the reference as last read (`useSofEventTypes`), by key. */
let known = new Map<string, Pick<SofEventType, 'key' | 'name'>>();

/** Called by `useSofEventTypes` after reading the reference, so every label follows the operator's names. */
export function rememberSofEventTypes(types: readonly Pick<SofEventType, 'key' | 'name'>[]): void {
  known = new Map(types.map((ty) => [ty.key, ty]));
}

/**
 * The name of a typical event: the operator's own name from the reference, else the localised
 * built-in label, else the key as stored.
 */
export function typeLabel(key: string, type?: Pick<SofEventType, 'name'>): string {
  const name = (type ?? known.get(key))?.name;
  if (name) return name;
  return SOF_CATEGORIES.some((c) => c.key === key) ? t(`sof.category.${key}` as StringKey) : key;
}

/** Category name of an event; `—` for none. */
export function categoryLabel(key: string | null): string {
  if (!key) return '—';
  return typeLabel(key);
}

export function groupClass(category: string | null): string {
  return `sof-g-${categoryGroup(category)}`;
}

export function groupLabel(group: SofGroup): string {
  return t(`sof.group.${group}` as StringKey);
}

/** `11:20–13:05`, `14:00` for an event without an end, `—` without times. */
export function timeRange(e: Pick<SofEvent, 'time_from' | 'time_to'>): string {
  if (e.time_from && e.time_to) return `${e.time_from}–${e.time_to}`;
  return e.time_from ?? e.time_to ?? '—';
}

/** `24.09` */
export function shortDate(iso: string): string {
  return formatDate(iso).slice(0, 5);
}

/** `24.09 Чт` — the day label of the timeline; `24.09.2026 Чт` with `fullDate`. */
export function dayLabel(iso: string, fullDate = false): string {
  return `${fullDate ? formatDate(iso) : shortDate(iso)} ${t(`sof.weekday.${weekdayOf(iso)}` as StringKey)}`;
}

/** `Погода 11:20–13:05` — how the overlap card and the delete prompt name an event. */
export function eventName(e: SofEvent): string {
  return `${categoryLabel(e.category)} ${timeRange(e)}`;
}
